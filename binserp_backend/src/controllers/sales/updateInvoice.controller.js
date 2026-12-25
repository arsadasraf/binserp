import mongoose from "mongoose";
import { invoiceSchema, incomingPOSchema } from "../../models/sales/index.js";
import { validateSalesItemsStock, deductSalesItemsStock, reverseSalesItemsStock } from "./salesStockHelper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { computeProfessionalTotalWithRoundOff } from "../../utils/roundingHelper.js";
import { collectPoTokensFromDoc, resolveLinkedPOsFromTokens, reconcileCustomerPOs } from "../../services/customerPoReconciler.service.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

export const updateInvoice = async (req, res) => {
  try {
    const Invoice = req.getModel('Invoice', invoiceSchema);
    const IncomingPO = req.getModel('IncomingPO', incomingPOSchema);

    const companyId = getCompanyId(req);
    const { id } = req.params;
    const userId = req.user?.id || req.user?._id;

    const existingInvoice = await Invoice.findOne({ _id: id, company: companyId });
    if (!existingInvoice) {
      return res.status(404).json({ message: "Invoice not found" });
    }

    // Dynamic time lock governance
    const lockCheck = await checkTimeLockGovernance(req, 'invoice', existingInvoice.createdAt || existingInvoice.date, 'edit');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    const existingType = ["sales", "jobwork", "service"].includes(String(existingInvoice.invoiceType || "").toLowerCase())
      ? String(existingInvoice.invoiceType).toLowerCase()
      : "sales";
    const nextInvoiceType = ["sales", "jobwork", "service"].includes(String(req.body.invoiceType || "").toLowerCase())
      ? String(req.body.invoiceType).toLowerCase()
      : existingType;
    const wasNonInventory = existingType === "jobwork" || existingType === "service";
    const isNextNonInventory = nextInvoiceType === "jobwork" || nextInvoiceType === "service";

    const isLinkedToDC = !!(existingInvoice.deliveryChallan || existingInvoice.dcNumber || existingInvoice.isLinkedToDC || existingInvoice.deliveryChallanId);
    const wasStockDeducted = !wasNonInventory && !isLinkedToDC && existingInvoice.status !== "Cancelled";
    const nextStatus = req.body.status || existingInvoice.status || "Draft";
    const shouldDeductNext = !isNextNonInventory && !isLinkedToDC && nextStatus !== "Cancelled";
    const itemsToDeduct = Array.isArray(req.body.items) ? req.body.items : existingInvoice.items;

    // 1. Stock Adjustment for direct invoices (with Monthly Flow & Stock Transaction History sync)
    if (wasStockDeducted || shouldDeductNext) {
      // Step A: Reverse previous items stock if it was deducted
      if (wasStockDeducted && Array.isArray(existingInvoice.items) && existingInvoice.items.length > 0) {
        await reverseSalesItemsStock(req, existingInvoice.items, {
          companyId,
          refDocType: "Invoice",
          refDocId: existingInvoice._id,
          refDocNumber: existingInvoice.invoiceNumber,
          recipientName: existingInvoice.customerName || "Customer",
          performedBy: userId,
          docDate: existingInvoice.date || existingInvoice.createdAt,
          actionType: nextStatus === "Cancelled" ? "cancel" : "edit"
        });
      }

      // Step B & C: Validate and deduct updated items stock
      if (shouldDeductNext && Array.isArray(itemsToDeduct) && itemsToDeduct.length > 0) {
        const validation = await validateSalesItemsStock(req, itemsToDeduct, companyId);
        if (!validation.valid) {
          // Re-apply previous items stock if validation fails
          if (wasStockDeducted && Array.isArray(existingInvoice.items) && existingInvoice.items.length > 0) {
            await deductSalesItemsStock(req, existingInvoice.items, {
              companyId,
              refDocType: "Invoice",
              refDocId: existingInvoice._id,
              refDocNumber: existingInvoice.invoiceNumber,
              recipientName: existingInvoice.customerName || "Customer",
              performedBy: userId,
              docDate: existingInvoice.date || existingInvoice.createdAt
            });
          }
          return res.status(400).json({ message: validation.message });
        }

        await deductSalesItemsStock(req, itemsToDeduct, {
          companyId,
          refDocType: "Invoice",
          refDocId: existingInvoice._id,
          refDocNumber: req.body.invoiceNumber || existingInvoice.invoiceNumber,
          recipientName: req.body.customerName || existingInvoice.customerName || "Customer",
          performedBy: userId,
          docDate: req.body.date || existingInvoice.date || existingInvoice.createdAt
        });
      }
    }

    // 2. Resolve linked Customer POs (reconciliation runs deterministically after Invoice update)
    const oldTokens = collectPoTokensFromDoc(existingInvoice);
    const newTokens = collectPoTokensFromDoc(req.body);
    const { poIds: resolvedNewPoIds, poNumbers: resolvedNewPoNumbers } = await resolveLinkedPOsFromTokens(
      req,
      newTokens,
      companyId
    );

    const finalPoNumbersArray = resolvedNewPoNumbers.length > 0
      ? [...new Set(resolvedNewPoNumbers)]
      : newTokens.filter((t) => !mongoose.Types.ObjectId.isValid(t));
    const finalPoReference = finalPoNumbersArray.length > 0
      ? finalPoNumbersArray.join(", ")
      : (req.body.customerPoReference || "");
    const incomingPoDocId = resolvedNewPoIds[0] || null;

    const isRoundOffEnabled = req.body.isRoundOff !== undefined 
      ? Boolean(req.body.isRoundOff) 
      : (existingInvoice.isRoundOff !== undefined ? existingInvoice.isRoundOff : true);
    const roundingMode = req.body.roundingMode || existingInvoice.roundingMode || (isRoundOffEnabled ? 'nearest' : 'none');
    const itemsList = Array.isArray(req.body.items) ? req.body.items : (existingInvoice.items || []);
    const subtotal = Number(req.body.subtotal !== undefined ? req.body.subtotal : (existingInvoice.subtotal || 0));
    const transport = Number(req.body.transportationCharges !== undefined ? req.body.transportationCharges : (existingInvoice.transportationCharges || 0));
    const packaging = Number(req.body.packagingCharges !== undefined ? req.body.packagingCharges : (existingInvoice.packagingCharges || 0));
    const isTransportTaxable = req.body.isTransportTaxable !== undefined ? Boolean(req.body.isTransportTaxable) : Boolean(existingInvoice.isTransportTaxable);
    const transportTaxRate = Number(req.body.transportTaxRate !== undefined ? req.body.transportTaxRate : (existingInvoice.transportTaxRate ?? 18));
    const transportTaxAmount = isTransportTaxable ? parseFloat(((transport * transportTaxRate) / 100).toFixed(2)) : 0;
    const isPackagingTaxable = req.body.isPackagingTaxable !== undefined ? Boolean(req.body.isPackagingTaxable) : Boolean(existingInvoice.isPackagingTaxable);
    const packagingTaxRate = Number(req.body.packagingTaxRate !== undefined ? req.body.packagingTaxRate : (existingInvoice.packagingTaxRate ?? 18));
    const packagingTaxAmount = isPackagingTaxable ? parseFloat(((packaging * packagingTaxRate) / 100).toFixed(2)) : 0;
    const itemsTax = itemsList.reduce((sum, it) => {
      const lineAmt = Number(it.amount) || (Number(it.quantity || 0) * Number(it.rate || 0));
      return sum + (it.taxAmount !== undefined ? Number(it.taxAmount || 0) : (lineAmt * Number(it.taxRate || 0)) / 100);
    }, 0);
    const taxAmount = Number(req.body.taxAmount !== undefined ? req.body.taxAmount : parseFloat((itemsTax + transportTaxAmount + packagingTaxAmount).toFixed(2)));
    const gstSupplyType = (req.body.gstSupplyType || existingInvoice.gstSupplyType) === "inter" ? "inter" : "intra";
    const cgstAmount = gstSupplyType === "intra" ? parseFloat((taxAmount / 2).toFixed(2)) : 0;
    const sgstAmount = gstSupplyType === "intra" ? parseFloat((taxAmount - cgstAmount).toFixed(2)) : 0;
    const igstAmount = gstSupplyType === "inter" ? parseFloat(taxAmount.toFixed(2)) : 0;
    const discount = Number(req.body.discount !== undefined ? req.body.discount : (existingInvoice.discount || 0));

    const rounding = computeProfessionalTotalWithRoundOff({
      subtotal,
      totalTax: taxAmount,
      transportationCharges: transport,
      packagingCharges: packaging,
      discount,
      isRoundOffEnabled,
      roundingMode
    });

    const nextPartyType = req.body.partyType === "vendor"
      ? "vendor"
      : (req.body.partyType === "customer" ? "customer" : (existingInvoice.partyType || "customer"));
    const normalizedCustomer = nextPartyType === "vendor"
      ? undefined
      : (req.body.customer && mongoose.Types.ObjectId.isValid(req.body.customer) ? req.body.customer : existingInvoice.customer);
    const normalizedVendor = nextPartyType === "vendor"
      ? (req.body.vendor && mongoose.Types.ObjectId.isValid(req.body.vendor) ? req.body.vendor : existingInvoice.vendor)
      : undefined;

    const updatedInvoice = await Invoice.findByIdAndUpdate(
      id,
      {
        ...req.body,
        partyType: nextPartyType,
        customer: normalizedCustomer,
        vendor: normalizedVendor,
        invoiceType: nextInvoiceType,
        subtotal,
        taxAmount,
        gstSupplyType,
        cgstAmount,
        sgstAmount,
        igstAmount,
        isTransportTaxable,
        transportTaxRate,
        transportTaxAmount,
        isPackagingTaxable,
        packagingTaxRate,
        packagingTaxAmount,
        preRoundTotal: rounding.preRoundTotal,
        isRoundOff: rounding.isRoundOffEnabled,
        roundOff: rounding.roundOff,
        roundingMode: rounding.roundingMode,
        totalAmount: rounding.roundedGrandTotal,
        customerPoReference: finalPoReference,
        customerPoReferences: finalPoNumbersArray,
        incomingPO: incomingPoDocId,
        incomingPOs: resolvedNewPoIds,
        updatedBy: userId
      },
      { new: true }
    );

    // Deterministically reconcile all previously and newly linked Customer POs
    const allAffectedTokens = [...oldTokens, ...newTokens, ...resolvedNewPoIds];
    if (allAffectedTokens.length > 0) {
      await reconcileCustomerPOs(req, allAffectedTokens, companyId, userId);
    }

    res.status(200).json({ message: "Invoice updated successfully", invoice: updatedInvoice });
  } catch (error) {
    console.error("Error in updateInvoice:", error);
    res.status(500).json({ message: error.message || "Failed to update Invoice" });
  }
};

