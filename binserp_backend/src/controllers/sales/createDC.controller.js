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


export const createDC = async (req, res) => {
  try {
    const DeliveryChallan = req.getModel('DeliveryChallan', deliveryChallanSchema);

    const companyId = getCompanyId(req);
    const { dcNumber, date, customer, items, status, customerPoReference, customerPoReferences, incomingPO, incomingPOs } = req.body;
    const rawDcType = String(req.body.dcType || 'sales').toLowerCase().trim();
    const resolvedDcType = (rawDcType === 'jobwork' || rawDcType === 'service') ? rawDcType : 'sales';
    const isNonInventoryDC = resolvedDcType === 'jobwork' || resolvedDcType === 'service';

    console.log("Creating DC:", { dcNumber, dcType: resolvedDcType, companyId });

    const shouldReduceStock = !isNonInventoryDC && req.body.reduceStock !== false && req.body.reduceStock !== 'false';

    // Validate inventory stock across FG, RM, BO, and Consumables BEFORE mutating Customer PO (skipped for Job Work / Service DCs)
    if (shouldReduceStock && status !== "Cancelled" && Array.isArray(items)) {
      const validation = await validateSalesItemsStock(req, items, companyId);
      if (!validation.valid) {
        return res.status(400).json({ message: validation.message });
      }
    }

    // Collect and resolve all linked Customer PO references/IDs (supports Multi-PO + legacy single-PO)
    const poTokens = collectPoTokensFromDoc(req.body);
    const userId = req.user?.id || req.user?._id;
    const { pos: linkedPOs, poIds: resolvedPoIds, poNumbers: resolvedPoNumbers } = await resolveLinkedPOsFromTokens(
      req,
      poTokens,
      companyId
    );

    // Preserve any custom/manual PO ref strings not in IncomingPO collection
    const finalPoRefsList = Array.from(new Set([
      ...resolvedPoNumbers,
      ...(Array.isArray(customerPoReferences) ? customerPoReferences.map(s => String(s).trim()).filter(s => s && !mongoose.Types.ObjectId.isValid(s)) : []),
      ...(customerPoReference ? String(customerPoReference).split(',').map(s => s.trim()).filter(s => s && !mongoose.Types.ObjectId.isValid(s)) : []),
    ]));
    const finalPoReference = finalPoRefsList.join(', ');
    const incomingPoDocId = resolvedPoIds.length > 0 ? resolvedPoIds[0] : null;
    const linkedPO = linkedPOs.length > 0 ? linkedPOs[0] : null;

    const dcCurrency = req.body.currency || (linkedPO ? linkedPO.currency : undefined) || 'INR';

    // Resolve Company Master defaults if bankDetails or termsAndConditions are not supplied
    let dcBankDetails = req.body.bankDetails;
    let dcTerms = req.body.termsAndConditions;
    if (!dcBankDetails || !dcBankDetails.bankName || !dcTerms) {
      const CompanyInfo = req.getModel('CompanyInfo', companyInfoSchema);
      const compInfo = await CompanyInfo.findOne({ company: companyId });
      if (compInfo) {
        if (!dcBankDetails || !dcBankDetails.bankName) {
          dcBankDetails = {
            accountName: compInfo.bankDetails?.accountName || compInfo.companyName || "",
            bankName: compInfo.bankDetails?.bankName || "",
            accountNumber: compInfo.bankDetails?.accountNumber || "",
            ifscCode: compInfo.bankDetails?.ifscCode || "",
            branch: compInfo.bankDetails?.branch || compInfo.bankDetails?.branchName || ""
          };
        }
        if (!dcTerms) {
          dcTerms = compInfo.printSettings?.dc?.termsAndConditions || compInfo.printSettings?.invoice?.termsAndConditions || compInfo.commercialTerms || "";
        }
      }
    }

    const isRoundOffEnabled = req.body.isRoundOff !== undefined ? Boolean(req.body.isRoundOff) : true;
    const roundingMode = req.body.roundingMode || (isRoundOffEnabled ? 'nearest' : 'none');
    const itemsList = Array.isArray(items) ? items : [];
    const subtotal = req.body.subtotal !== undefined 
      ? Number(req.body.subtotal || 0) 
      : itemsList.reduce((sum, it) => sum + (Number(it.amount) || (Number(it.quantity || 0) * Number(it.rate || 0))), 0);
    const transport = Number(req.body.transportationCharges || 0);
    const packaging = Number(req.body.packagingCharges || 0);
    const discount = Number(req.body.discount || 0);

    const rounding = computeProfessionalTotalWithRoundOff({
      subtotal,
      totalTax: 0,
      transportationCharges: transport,
      packagingCharges: packaging,
      discount,
      isRoundOffEnabled,
      roundingMode
    });

    const resolvedPartyType = req.body.partyType === 'vendor' ? 'vendor' : 'customer';
    const resolvedCustomerId = resolvedPartyType === 'customer' && customer && mongoose.Types.ObjectId.isValid(customer) ? customer : undefined;
    const resolvedVendorId = resolvedPartyType === 'vendor' && req.body.vendor && mongoose.Types.ObjectId.isValid(req.body.vendor) ? req.body.vendor : undefined;

    const dc = await DeliveryChallan.create({
      company: companyId,
      dcNumber,
      dcType: resolvedDcType,
      date,
      customerName: req.body.customerName,
      partyType: resolvedPartyType,
      customer: resolvedCustomerId,
      vendor: resolvedVendorId,
      customerAddress: req.body.customerAddress,
      customerPoReference: finalPoReference,
      customerPoReferences: finalPoRefsList,
      incomingPO: incomingPoDocId,
      incomingPOs: resolvedPoIds,
      currency: dcCurrency,
      exchangeRateToINR: Number(req.body.exchangeRateToINR || 1),
      items,
      subtotal: rounding.subtotal !== undefined ? rounding.subtotal : subtotal,
      discount: req.body.discount,
      transportationType: req.body.transportationType,
      transportationCharges: req.body.transportationCharges,
      vehicleNumber: req.body.vehicleNumber,
      packagingType: req.body.packagingType,
      packagingCharges: req.body.packagingCharges,
      preRoundTotal: rounding.preRoundTotal,
      isRoundOff: rounding.isRoundOffEnabled,
      roundOff: rounding.roundOff,
      roundingMode: rounding.roundingMode,
      totalAmount: rounding.roundedGrandTotal,
      bankDetails: dcBankDetails,
      termsAndConditions: dcTerms,
      otherDetails: req.body.otherDetails,
      reduceStock: shouldReduceStock,
      stockDeducted: shouldReduceStock && status !== "Cancelled",
      status: status || 'Draft',
      preparedBy: req.user?.id || req.user?._id,
      createdBy: req.user?.id || req.user?._id
    });

    // Auto-deduct inventory stock across FG, RM, BO, and Consumables if shouldReduceStock is true
    if (shouldReduceStock && dc.status !== "Cancelled") {
      await deductSalesItemsStock(req, items, {
        companyId,
        refDocType: "DeliveryChallan",
        refDocId: dc._id,
        refDocNumber: dcNumber,
        recipientName: req.body.customerName || "Customer",
        performedBy: req.user?.id || req.user?._id,
        docDate: dc.date || dc.createdAt
      });
    }

    // Deterministically reconcile all linked Customer POs from saved DB documents
    if (resolvedPoIds.length > 0 || poTokens.length > 0) {
      await reconcileCustomerPOs(req, [...resolvedPoIds, ...poTokens], companyId, userId);
    }

    res.status(201).json({ message: "DC created successfully", dc });

  } catch (error) {
    console.error("Error creating DC:", error);
    res.status(500).json({ message: error.message });
  }
};

