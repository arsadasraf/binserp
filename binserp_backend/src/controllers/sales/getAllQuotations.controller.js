import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema } from "../../models/store/index.js";
import { incomingRFQSchema, quotationSchema, incomingPOSchema, salesOrderSchema, salesOrderDispatchHistorySchema, deliveryChallanSchema, invoiceSchema } from "../../models/sales/index.js";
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


export const getAllQuotations = async (req, res) => {
  try {
    const Quotation = req.getModel('Quotation', quotationSchema);
    req.getModel('Component', componentSchema); // Ensure Component is registered for populate

    const companyId = getCompanyId(req);
    const quotations = await Quotation.find({ company: companyId })
      .populate("preparedBy", "name email")
      .populate("createdBy", "name email")
      .populate("updatedBy", "name email")
      .populate("statusHistory.updatedBy", "name email")
      .populate("customer", "name customerName companyName email phone city code gst")
      .populate("rfq", "rfqNumber status")
      .populate("items.component", "componentName componentCode description specification specifications")
      .populate("items.fgItem", "name code unit description descriptions specification specifications")
      .sort({ createdAt: -1 })
      .lean();
    res.status(200).json({ quotations, count: quotations.length });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

