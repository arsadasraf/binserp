import mongoose from "mongoose";
import { invoiceSchema, incomingPOSchema } from "../../models/sales/index.js";
import { validateSalesItemsStock, deductSalesItemsStock, reverseSalesItemsStock } from "./salesStockHelper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { computeProfessionalTotalWithRoundOff } from "../../utils/roundingHelper.js";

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

    // 2. Multi-PO Customer PO Sync (rollback all previously linked POs, then apply across all newly linked POs)
    const collectPoTokens = (sourceObj) => {
      const tokens = [];
      if (Array.isArray(sourceObj.incomingPOs)) {
        sourceObj.incomingPOs.forEach((id) => { if (id) tokens.push(String(id)); });
      }
      if (sourceObj.incomingPO) tokens.push(String(sourceObj.incomingPO));
      if (Array.isArray(sourceObj.customerPoReferences)) {
        sourceObj.customerPoReferences.forEach((r) => { if (r && String(r).trim()) tokens.push(String(r).trim()); });
      }
      if (sourceObj.customerPoReference && String(sourceObj.customerPoReference).trim()) {
        String(sourceObj.customerPoReference)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .forEach((r) => tokens.push(r));
      }
      if (Array.isArray(sourceObj.items)) {
        sourceObj.items.forEach((it) => {
          if (it?.poId) tokens.push(String(it.poId));
          if (it?.poNumber && String(it.poNumber).trim()) tokens.push(String(it.poNumber).trim());
        });
      }
      return [...new Set(tokens)];
    };

    const findMatchedPOs = async (tokens) => {
      if (!tokens || tokens.length === 0) return [];
      const ids = tokens.filter((t) => mongoose.Types.ObjectId.isValid(t));
      const nums = tokens.filter((t) => !mongoose.Types.ObjectId.isValid(t));
      const orClauses = [];
      if (ids.length > 0) orClauses.push({ _id: { $in: ids } });
      if (nums.length > 0) orClauses.push({ poNumber: { $in: nums } });
      return orClauses.length > 0 ? IncomingPO.find({ company: companyId, $or: orClauses }) : [];
    };

    // Rollback old PO billed & dispatched quantities across all previously linked POs
    const oldTokens = collectPoTokens(existingInvoice);
    const oldPOs = await findMatchedPOs(oldTokens);
    for (const oldPO of oldPOs) {
      if (Array.isArray(oldPO.items) && Array.isArray(existingInvoice.items)) {
        const poIdStr = oldPO._id.toString();
        const poNumStr = (oldPO.poNumber || "").trim().toLowerCase();
        for (const invItem of existingInvoice.items) {
          const itemPoId = invItem.poId ? String(invItem.poId) : "";
          const itemPoNum = invItem.poNumber ? String(invItem.poNumber).trim().toLowerCase() : "";
          if (itemPoId && itemPoId !== poIdStr) continue;
          if (!itemPoId && itemPoNum && poNumStr && itemPoNum !== poNumStr) continue;
          if (!itemPoId && !itemPoNum && oldPOs.length > 1 && !invItem.poItemId) continue;

          const poItem = oldPO.items.find((i) =>
            (invItem.poItemId && i._id && i._id.toString() === invItem.poItemId.toString()) ||
            (i.productName && invItem.materialName && i.productName.trim().toLowerCase() === invItem.materialName.trim().toLowerCase()) ||
            (invItem.fgItem && i.fgItem && i.fgItem.toString() === invItem.fgItem.toString()) ||
            (invItem.material && i.material && i.material.toString() === invItem.material.toString())
          );
          if (poItem) {
            poItem.billedQuantity = Math.max(0, (poItem.billedQuantity || 0) - Number(invItem.quantity || 0));
            poItem.dispatchedQuantity = Math.max(0, (poItem.dispatchedQuantity || 0) - Number(invItem.quantity || 0));
          }
        }
        const totalOrdered = oldPO.items.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
        const totalFulfilled = oldPO.items.reduce((acc, item) => acc + Math.max(Number(item.dispatchedQuantity || 0), Number(item.billedQuantity || 0)), 0);

        let oldStatus = oldPO.status;
        if (totalFulfilled <= 0) {
          oldStatus = oldPO.salesOrderGenerated ? "Sales Order Generated" : "Received";
        } else if (totalFulfilled < totalOrdered) {
          oldStatus = "Partially Dispatched";
        } else {
          oldStatus = "Completed";
        }

        if (oldPO.status !== oldStatus) {
          oldPO.status = oldStatus;
          oldPO.statusHistory = oldPO.statusHistory || [];
          oldPO.statusHistory.push({
            status: oldStatus,
            updatedBy: userId,
            updatedAt: new Date()
          });
        }
        await oldPO.save();
      }
    }

    // Apply new PO billed & dispatched quantities across all newly linked POs
    const newTokens = collectPoTokens(req.body);
    const newPOs = await findMatchedPOs(newTokens);
    const resolvedNewPoIds = [];
    const resolvedNewPoNumbers = [];

    for (const newPO of newPOs) {
      const poIdStr = newPO._id.toString();
      const poNumStr = (newPO.poNumber || "").trim();
      resolvedNewPoIds.push(newPO._id);
      if (poNumStr) resolvedNewPoNumbers.push(poNumStr);

      if (Array.isArray(req.body.items) && Array.isArray(newPO.items)) {
        for (const invItem of req.body.items) {
          const itemPoId = invItem.poId ? String(invItem.poId) : "";
          const itemPoNum = invItem.poNumber ? String(invItem.poNumber).trim().toLowerCase() : "";
          if (itemPoId && itemPoId !== poIdStr) continue;
          if (!itemPoId && itemPoNum && poNumStr && itemPoNum !== poNumStr.toLowerCase()) continue;
          if (!itemPoId && !itemPoNum && newPOs.length > 1 && !invItem.poItemId) continue;

          const poItem = newPO.items.find((i) =>
            (invItem.poItemId && i._id && i._id.toString() === invItem.poItemId.toString()) ||
            (i.productName && invItem.materialName && i.productName.trim().toLowerCase() === invItem.materialName.trim().toLowerCase()) ||
            (invItem.fgItem && i.fgItem && i.fgItem.toString() === invItem.fgItem.toString()) ||
            (invItem.material && i.material && i.material.toString() === invItem.material.toString())
          );
          if (poItem) {
            poItem.billedQuantity = (poItem.billedQuantity || 0) + Number(invItem.quantity || 0);
            poItem.dispatchedQuantity = (poItem.dispatchedQuantity || 0) + Number(invItem.quantity || 0);
          }
        }
        const totalOrdered = newPO.items.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
        const totalFulfilled = newPO.items.reduce((acc, item) => acc + Math.max(Number(item.dispatchedQuantity || 0), Number(item.billedQuantity || 0)), 0);

        let newStatus = newPO.status;
        if (totalOrdered > 0) {
          if (totalFulfilled >= totalOrdered) {
            newStatus = "Completed";
          } else if (totalFulfilled > 0) {
            newStatus = "Partially Dispatched";
          }
        }

        if (newPO.status !== newStatus) {
          newPO.status = newStatus;
          newPO.statusHistory = newPO.statusHistory || [];
          newPO.statusHistory.push({
            status: newStatus,
            updatedBy: userId,
            updatedAt: new Date()
          });
        }
        await newPO.save();
      }
    }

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

    const updatedInvoice = await Invoice.findByIdAndUpdate(
      id,
      {
        ...req.body,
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

    res.status(200).json({ message: "Invoice updated successfully", invoice: updatedInvoice });
  } catch (error) {
    console.error("Error in updateInvoice:", error);
    res.status(500).json({ message: error.message || "Failed to update Invoice" });
  }
};

