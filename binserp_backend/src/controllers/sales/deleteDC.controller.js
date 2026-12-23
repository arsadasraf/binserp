import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema, fgItemSchema, fgInventoryMonthlySchema } from "../../models/store/index.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { incomingRFQSchema, quotationSchema, incomingPOSchema, salesOrderSchema, salesOrderDispatchHistorySchema, deliveryChallanSchema, invoiceSchema } from "../../models/sales/index.js";
import { reverseSalesItemsStock } from "./salesStockHelper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { collectPoTokensFromDoc, reconcileCustomerPOs } from "../../services/customerPoReconciler.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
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


export const deleteDC = async (req, res) => {
  try {
    const DeliveryChallan = req.getModel('DeliveryChallan', deliveryChallanSchema);
    const FGItem = req.getModel('FGItem', fgItemSchema);
    const IncomingPO = req.getModel('IncomingPO', incomingPOSchema);

    const companyId = getCompanyId(req);
    const { id } = req.params;
    const dc = await DeliveryChallan.findOne({ _id: id, company: companyId });
    if (!dc) return res.status(404).json({ message: "DC not found" });

    // Dynamic time lock governance
    const lockCheck = await checkTimeLockGovernance(req, 'deliveryChallan', dc.createdAt || dc.date, 'delete');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    // Collect linked Customer PO tokens before deleting
    const poTokens = collectPoTokensFromDoc(dc);

    // ACID Transaction: Stock restoration + DC deletion commit or roll back atomically
    await withAcidTransaction(req, async (session) => {
      const wasStockDeducted = dc.stockDeducted !== undefined
        ? Boolean(dc.stockDeducted)
        : (dc.reduceStock !== false && dc.status !== "Cancelled");
      if (wasStockDeducted && Array.isArray(dc.items) && dc.items.length > 0) {
        await reverseSalesItemsStock(req, dc.items, {
          companyId,
          refDocType: "DeliveryChallan",
          refDocId: dc._id,
          refDocNumber: dc.dcNumber,
          recipientName: dc.customerName || "Customer",
          performedBy: req.user?.id || req.user?._id,
          docDate: dc.date || dc.createdAt,
          actionType: "delete",
          session
        });
      }

      await DeliveryChallan.findByIdAndDelete(id, sessionOpts(session));
    });

    if (poTokens.length > 0) {
      await reconcileCustomerPOs(req, poTokens, companyId, req.user?.id || req.user?._id);
    }

    res.status(200).json({ message: "DC deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};


// ========== INVOICE / BILLING ==========

