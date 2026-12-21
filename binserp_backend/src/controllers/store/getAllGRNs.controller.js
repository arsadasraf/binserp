import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, consumableItemSchema, fgItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema } from "../../models/store/index.js";
import { purchaseBillSchema } from "../../models/purchase/index.js";
import { userSchema } from "../../models/user/index.js";
import { deliveryChallanSchema, invoiceSchema, quotationSchema } from "../../models/sales/index.js";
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

export const getAllGRNs = async (req, res) => {
  const GRN = req.getModel('GRN', grnSchema);
  // Ensure referenced models are registered for population
  req.getModel('Vendor', vendorSchema);
  req.getModel('Customer', customerSchema);
  req.getModel('RmBoItem', rmBoItemSchema);
  req.getModel('ConsumableItem', consumableItemSchema);
  req.getModel('FGItem', fgItemSchema);
  req.getModel('Component', componentSchema);
  req.getModel('User', userSchema);

  try {
    const companyId = getCompanyId(req);
    const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);

    const [grns, linkedBills] = await Promise.all([
      GRN.find({ company: companyId })
        .populate("receivedBy", "name userId email")
        .populate("createdBy", "name userId email")
        .populate("updatedBy", "name userId email")
        .populate("supplier", "name code")
        .populate("customer", "name code")
        .populate("items.material", "name code itemType category categoryId descriptions description specification hsnCode")
        .populate("items.consumable", "name code category categoryId descriptions description specification hsnCode")
        .populate("items.fgItem", "name code descriptions description specification hsnCode")
        .populate("items.component", "componentName componentCode descriptions description specification hsnCode")
        .sort({ createdAt: -1 })
        .lean(),
      PurchaseBill.find({
        company: companyId,
        $or: [{ grn: { $ne: null } }, { grnNumber: { $exists: true, $ne: "" } }],
      })
        .select("_id billNumber grn grnNumber paidAmount paymentStatus paymentHistory")
        .lean(),
    ]);

    const billByGrnId = new Map();
    const billByGrnNumber = new Map();
    (linkedBills || []).forEach((b) => {
      if (b.grn) billByGrnId.set(String(b.grn), b);
      if (b.grnNumber) billByGrnNumber.set(String(b.grnNumber).trim().toLowerCase(), b);
    });

    // Sign photos and pdfs for preview & attach live Purchase Bill link status
    const signedGrns = await Promise.all(grns.map(async (grn) => {
      const grnObj = { ...grn };
      if (grnObj.photos && grnObj.photos.length > 0) grnObj.photos = await signPhotos(grnObj.photos);
      if (grnObj.pdf) grnObj.pdf = (await signPhotos([grnObj.pdf]))[0];

      const matchedBill =
        billByGrnId.get(String(grnObj._id)) ||
        (grnObj.grnNumber ? billByGrnNumber.get(String(grnObj.grnNumber).trim().toLowerCase()) : null);

      grnObj.isMovedToBill = Boolean(matchedBill);
      grnObj.movedToBill = Boolean(matchedBill);
      grnObj.linkedBillId = matchedBill ? String(matchedBill._id) : null;
      grnObj.linkedBillNumber = matchedBill ? matchedBill.billNumber : "";
      grnObj.linkedBillPaidAmount = matchedBill ? Number(matchedBill.paidAmount || 0) : 0;
      grnObj.linkedBillPaymentStatus = matchedBill ? matchedBill.paymentStatus : "";
      grnObj.linkedBillHasPayments = Boolean(
        matchedBill &&
          (Number(matchedBill.paidAmount || 0) > 0 ||
            (Array.isArray(matchedBill.paymentHistory) && matchedBill.paymentHistory.length > 0) ||
            matchedBill.paymentStatus === "Paid" ||
            matchedBill.paymentStatus === "Partially Paid")
      );
      return grnObj;
    }));

    res.status(200).json({ grns: signedGrns, count: signedGrns.length });
  } catch (error) {
    console.error("Error in getAllGRNs:", error);
    res.status(500).json({ message: error.message });
  }
};

// ========== MATERIAL ISSUE ==========


