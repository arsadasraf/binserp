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


export const getAllInvoices = async (req, res) => {
  try {
    req.getModel('RmBoItem', rmBoItemSchema);
    req.getModel('Customer', customerSchema);
    req.getModel('Vendor', vendorSchema);
    const Invoice = req.getModel('Invoice', invoiceSchema);

    const companyId = getCompanyId(req);
    const filter = { company: companyId };
    if (req.query.invoiceType && req.query.invoiceType !== 'all') {
      const reqType = String(req.query.invoiceType).toLowerCase();
      if (reqType === 'sales') {
        filter.invoiceType = { $in: ['sales', null, undefined] };
      } else if (reqType === 'jobwork' || reqType === 'service') {
        filter.invoiceType = reqType;
      }
    }

    const invoices = await Invoice.find(filter)
      .populate('items.material')
      .populate('customer')
      .populate('vendor')
      .populate('createdBy', 'name email username')
      .populate('updatedBy', 'name email username')
      .populate('preparedBy', 'name email username')
      .sort({ createdAt: -1 })
      .lean();

    const IncomingPO = req.getModel('IncomingPO', incomingPOSchema);
    const poList = await IncomingPO.find({ company: companyId }, 'poNumber _id').lean();
    const poMap = new Map();
    poList.forEach(p => poMap.set(p._id.toString(), p.poNumber));

    const formattedInvoices = invoices.map(docObj => {
      if (docObj.customerPoReference && mongoose.Types.ObjectId.isValid(docObj.customerPoReference)) {
        const resolvedPoNumber = poMap.get(docObj.customerPoReference.toString());
        if (resolvedPoNumber) {
          docObj.customerPoReference = resolvedPoNumber;
        }
      }
      if (Array.isArray(docObj.customerPoReferences) && docObj.customerPoReferences.length > 0) {
        docObj.customerPoReferences = docObj.customerPoReferences.map((ref) =>
          mongoose.Types.ObjectId.isValid(ref) ? (poMap.get(ref.toString()) || ref) : ref
        );
        if (!docObj.customerPoReference) {
          docObj.customerPoReference = docObj.customerPoReferences.join(", ");
        }
      }
      if (!docObj.invoiceType) {
        docObj.invoiceType = 'sales';
      }
      return docObj;
    });

    console.log(`Found ${invoices.length} Invoices`);

    // using 'data' key to ensure useStoreData hook picks it up correctly
    res.status(200).json({ data: formattedInvoices, count: formattedInvoices.length });
  } catch (error) {
    console.error("Error fetching Invoices:", error);
    res.status(500).json({ message: error.message });
  }
};

