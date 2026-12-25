import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema, fgItemSchema, fgInventoryMonthlySchema } from "../../models/store/index.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { incomingRFQSchema, quotationSchema, incomingPOSchema, salesOrderSchema, salesOrderDispatchHistorySchema, deliveryChallanSchema, invoiceSchema } from "../../models/sales/index.js";
import { validateSalesItemsStock, deductSalesItemsStock } from "./salesStockHelper.js";
import { computeProfessionalTotalWithRoundOff } from "../../utils/roundingHelper.js";
import { collectPoTokensFromDoc, resolveLinkedPOsFromTokens, reconcileCustomerPOs } from "../../services/customerPoReconciler.service.js";

import { storePrefixSchema } from "../../models/store/index.js";
import { componentSchema, jobSchema, processSchema } from "../../models/ppc/index.js";
import { uploadOnS3, deleteFromS3, signPhotos } from "../../utils/s3.js";
import fs from 'fs';
import path from 'path';

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const getCompanyLoginId = (req) => {
  return req.company?.companyId || req.user?.companyId || req.user?.company?.companyId || "";
};

// Helper function to update COMPONENT stock (InHouse)
const updateComponentStock = async (req, componentId, quantity) => {
  try {
    const companyId = getCompanyId(req); // Derive companyId from req
    const Component = req.getModel("Component", componentSchema);
    const component = await Component.findById(componentId);
    if (!component) {
      console.error(`Component not found: ${componentId}`);
      return null;
    }

    // Update quantity
    await Component.findByIdAndUpdate(componentId, {
      $inc: { quantity: quantity }
    });

    return true;
  } catch (error) {
    console.error("Error updating component stock:", error);
    throw error;
  }
};



// ========== GRN (Goods Receipt Note) ==========


export const createInvoice = async (req, res) => {
  try {
    const Invoice = req.getModel('Invoice', invoiceSchema);

    const companyId = getCompanyId(req);
    console.log("Creating Invoice:", req.body.invoiceNumber);

    let { customerPoReference, items, customer } = req.body;
    const invoiceType = ["sales", "jobwork", "service"].includes(String(req.body.invoiceType || "").toLowerCase())
      ? String(req.body.invoiceType).toLowerCase()
      : "sales";
    const isNonInventoryInvoice = invoiceType === "jobwork" || invoiceType === "service";

    const resolvedPartyType = req.body.partyType === "vendor" ? "vendor" : "customer";
    req.body.partyType = resolvedPartyType;
    if (resolvedPartyType === "vendor") {
      req.body.customer = undefined;
      if (!req.body.vendor || req.body.vendor === "" || !mongoose.Types.ObjectId.isValid(req.body.vendor)) {
        req.body.vendor = undefined;
      }
    } else {
      req.body.vendor = undefined;
      if (!customer || customer === "" || !mongoose.Types.ObjectId.isValid(customer)) {
        req.body.customer = undefined;
      }
    }

    // Clean items payload
    if (Array.isArray(items)) {
      req.body.items = items.map(item => {
        const cleaned = { ...item };
        if (!cleaned.material || cleaned.material === "" || !mongoose.Types.ObjectId.isValid(cleaned.material)) delete cleaned.material;
        if (!cleaned.component || cleaned.component === "" || !mongoose.Types.ObjectId.isValid(cleaned.component)) delete cleaned.component;
        if (!cleaned.fgItem || cleaned.fgItem === "" || !mongoose.Types.ObjectId.isValid(cleaned.fgItem)) delete cleaned.fgItem;
        return cleaned;
      });
    }

    // Check if linked to a Delivery Challan where stock was already deducted
    let isStockAlreadyDeducted = false;
    const dcIdOrNum = req.body.deliveryChallan || req.body.deliveryChallanId || req.body.dcNumber;
    if (dcIdOrNum) {
      const DeliveryChallan = req.getModel('DeliveryChallan', deliveryChallanSchema);
      const dcDoc = await DeliveryChallan.findOne({
        company: companyId,
        $or: [
          { _id: mongoose.Types.ObjectId.isValid(dcIdOrNum) ? dcIdOrNum : null },
          { dcNumber: dcIdOrNum }
        ]
      });
      if (dcDoc && dcDoc.stockDeducted) {
        isStockAlreadyDeducted = true;
      }
    }

    // Validate inventory stock across FG, RM, BO, and Consumables BEFORE mutating Customer PO (Sales invoices only; Job Work & Service invoices are non-inventory)
    if (!isNonInventoryInvoice && !isStockAlreadyDeducted && req.body.status !== "Cancelled" && Array.isArray(req.body.items)) {
      const validation = await validateSalesItemsStock(req, req.body.items, companyId);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
    }

    // Collect and resolve all linked Customer PO references/IDs (supports single PO & multi-PO invoicing)
    const uniquePoTokens = collectPoTokensFromDoc(req.body);
    const { poIds: resolvedPoIds, poNumbers: resolvedPoNumbers } = await resolveLinkedPOsFromTokens(
      req,
      uniquePoTokens,
      companyId
    );
    const poNumbersLookup = uniquePoTokens.filter((t) => !mongoose.Types.ObjectId.isValid(t));

    const finalPoNumbersArray = resolvedPoNumbers.length > 0
      ? [...new Set(resolvedPoNumbers)]
      : poNumbersLookup;
    const finalPoReference = finalPoNumbersArray.length > 0
      ? finalPoNumbersArray.join(", ")
      : (customerPoReference || "");
    const incomingPoDocId = resolvedPoIds[0] || null;

    // Resolve Bank Details & Terms and Conditions from CompanyInfo if not provided
    let finalBankDetails = req.body.bankDetails;
    let finalTermsAndConditions = req.body.termsAndConditions;

    if (!finalBankDetails || !finalBankDetails.bankName || !finalTermsAndConditions) {
      try {
        const CompanyInfo = req.getModel('CompanyInfo', companyInfoSchema);
        const compInfoDoc = await CompanyInfo.findOne({ company: companyId });
        if (compInfoDoc) {
          if (!finalBankDetails || !finalBankDetails.bankName) {
            finalBankDetails = compInfoDoc.bankDetails || finalBankDetails;
          }
          if (!finalTermsAndConditions) {
            finalTermsAndConditions = compInfoDoc.printSettings?.invoice?.termsAndConditions || compInfoDoc.commercialTerms || "";
          }
        }
      } catch (err) {
        console.warn("Could not retrieve companyInfo for invoice defaults:", err);
      }
    }

    const isRoundOffEnabled = req.body.isRoundOff !== undefined ? Boolean(req.body.isRoundOff) : true;
    const roundingMode = req.body.roundingMode || (isRoundOffEnabled ? 'nearest' : 'none');
    const itemsList = Array.isArray(req.body.items) ? req.body.items : [];
    const subtotal = req.body.subtotal !== undefined
      ? Number(req.body.subtotal || 0)
      : itemsList.reduce((sum, it) => sum + (Number(it.amount) || (Number(it.quantity || 0) * Number(it.rate || 0))), 0);
    const itemsTax = itemsList.reduce((sum, it) => {
      const lineAmt = Number(it.amount) || (Number(it.quantity || 0) * Number(it.rate || 0));
      return sum + (it.taxAmount !== undefined ? Number(it.taxAmount || 0) : (lineAmt * Number(it.taxRate || 0)) / 100);
    }, 0);
    const transport = Number(req.body.transportationCharges || 0);
    const packaging = Number(req.body.packagingCharges || 0);
    const isTransportTaxable = Boolean(req.body.isTransportTaxable);
    const transportTaxRate = Number(req.body.transportTaxRate !== undefined ? req.body.transportTaxRate : 18);
    const transportTaxAmount = isTransportTaxable ? parseFloat(((transport * transportTaxRate) / 100).toFixed(2)) : 0;
    const isPackagingTaxable = Boolean(req.body.isPackagingTaxable);
    const packagingTaxRate = Number(req.body.packagingTaxRate !== undefined ? req.body.packagingTaxRate : 18);
    const packagingTaxAmount = isPackagingTaxable ? parseFloat(((packaging * packagingTaxRate) / 100).toFixed(2)) : 0;
    const taxAmount = req.body.taxAmount !== undefined
      ? Number(req.body.taxAmount || 0)
      : parseFloat((itemsTax + transportTaxAmount + packagingTaxAmount).toFixed(2));
    const gstSupplyType = req.body.gstSupplyType === "inter" ? "inter" : "intra";
    const cgstAmount = gstSupplyType === "intra" ? parseFloat((taxAmount / 2).toFixed(2)) : 0;
    const sgstAmount = gstSupplyType === "intra" ? parseFloat((taxAmount - cgstAmount).toFixed(2)) : 0;
    const igstAmount = gstSupplyType === "inter" ? parseFloat(taxAmount.toFixed(2)) : 0;
    const discount = Number(req.body.discount || 0);

    const rounding = computeProfessionalTotalWithRoundOff({
      subtotal,
      totalTax: taxAmount,
      transportationCharges: transport,
      packagingCharges: packaging,
      discount,
      isRoundOffEnabled,
      roundingMode
    });

    const invoice = await Invoice.create({
      company: companyId,
      ...req.body,
      invoiceType,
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
      bankDetails: finalBankDetails,
      termsAndConditions: finalTermsAndConditions,
      exchangeRateToINR: Number(req.body.exchangeRateToINR || 1),
      customerPoReference: finalPoReference,
      customerPoReferences: finalPoNumbersArray,
      incomingPO: incomingPoDocId,
      incomingPOs: resolvedPoIds,
      preparedBy: req.user?.id || req.user?._id,
      createdBy: req.user?.id || req.user?._id
    });

    // Deduct stock across FG, RM, BO, and Consumables if not already deducted by DC (Sales invoices only)
    if (!isNonInventoryInvoice && !isStockAlreadyDeducted && invoice.status !== "Cancelled" && (invoice.status === "Sent" || invoice.status === "Paid" || !invoice.status || invoice.status === "Draft")) {
      await deductSalesItemsStock(req, items, {
        companyId,
        refDocType: "Invoice",
        refDocId: invoice._id,
        refDocNumber: invoice.invoiceNumber,
        recipientName: req.body.customerName || "Customer",
        performedBy: req.user?.id || req.user?._id,
        docDate: invoice.date || invoice.createdAt
      });
    }

    // Reconcile all linked Customer POs deterministically from saved DB documents
    if (resolvedPoIds.length > 0 || uniquePoTokens.length > 0) {
      await reconcileCustomerPOs(
        req,
        [...resolvedPoIds, ...uniquePoTokens],
        companyId,
        req.user?.id || req.user?._id
      );
    }

    res.status(201).json({ message: "Invoice created successfully", invoice });

  } catch (error) {
    console.error("Error creating Invoice:", error);
    res.status(500).json({ message: error.message || "Failed to create Invoice" });
  }
};


