import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema, rmInventoryMonthlySchema, stockTransactionSchema } from "../../models/store/index.js";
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

// ========== Inventory ==========


export const getInventory = async (req, res) => {
  const Inventory = req.getModel('Inventory', inventorySchema);
  // Ensure related models are registered for population
  req.getModel('Location', locationSchema);
  req.getModel('Category', categorySchema);

  try {
    const companyId = getCompanyId(req);
    const { lowStock } = req.query;

    let query = { company: companyId };
    if (lowStock === "true") {
      // Find items below reorder level directly in MongoDB (no full-collection JS scan)
      const lowStockItems = await Inventory.find({
        company: companyId,
        $expr: { $lte: ["$currentStock", "$reorderLevel"] },
      })
        .populate("locationId", "name code")
        .populate("categoryId", "name code")
        .lean();
      return res.status(200).json({
        inventory: lowStockItems,
        count: lowStockItems.length,
      });
    }

    // Fetch monthly tracking for the current month
    const currentDate = new Date();
    const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
    const startOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
    const endOfMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0, 23, 59, 59, 999);

    const RMInventoryMonthly = req.getModel('RMInventoryMonthly', rmInventoryMonthlySchema);
    const GRN = req.getModel('GRN', grnSchema);
    const MaterialIssue = req.getModel('MaterialIssue', materialIssueSchema);
    const StockTransaction = req.getModel('StockTransaction', stockTransactionSchema);
    const DeliveryChallan = req.getModel('DeliveryChallan', deliveryChallanSchema);
    const Invoice = req.getModel('Invoice', invoiceSchema);

    // Run all 5 independent current-month queries in parallel
    const [inventory, monthlyRecords, currentMonthGrns, currentMonthIssues, rawMonthTx] = await Promise.all([
      Inventory.find(query)
        .populate("locationId", "name code")
        .populate("categoryId", "name code")
        .sort({ materialName: 1 })
        .lean(),
      RMInventoryMonthly.find({ company: companyId, month: currentMonthStr }).lean(),
      GRN.find({
        company: companyId,
        status: { $in: ["Received", "Accepted"] },
        $or: [
          { date: { $gte: startOfMonth, $lte: endOfMonth } },
          { createdAt: { $gte: startOfMonth, $lte: endOfMonth } }
        ]
      }).select("items.material items.consumable items.fgItem items.component items.materialName items.quantity items.receivedQuantity").lean(),
      MaterialIssue.find({
        company: companyId,
        status: "Issued",
        $or: [
          { date: { $gte: startOfMonth, $lte: endOfMonth } },
          { createdAt: { $gte: startOfMonth, $lte: endOfMonth } }
        ]
      }).select("items.material items.consumable items.fgItem items.component items.materialName items.quantity").lean(),
      StockTransaction.find({
        company: companyId,
        timestamp: { $gte: startOfMonth, $lte: endOfMonth }
      }).select("item itemName movementType quantity referenceDocType referenceDocId referenceDocNumber").lean(),
    ]);

    const monthlyMap = new Map();
    for (const rec of monthlyRecords) {
        if (rec.material) {
            monthlyMap.set(rec.material.toString(), rec);
        }
    }

    const grnInwardMap = new Map();
    for (const grn of currentMonthGrns) {
      if (Array.isArray(grn.items)) {
        for (const item of grn.items) {
          const qty = Number(item.quantity || item.receivedQuantity || 0);
          if (qty > 0) {
            const keys = [
              item.material?.toString(),
              item.consumable?.toString(),
              item.fgItem?.toString(),
              item.component?.toString(),
              item.materialName?.toLowerCase().trim()
            ].filter(Boolean);

            for (const k of keys) {
              grnInwardMap.set(k, (grnInwardMap.get(k) || 0) + qty);
            }
          }
        }
      }
    }

    const issueOutwardMap = new Map();
    for (const issue of currentMonthIssues) {
      if (Array.isArray(issue.items)) {
        for (const item of issue.items) {
          const qty = Number(item.quantity || 0);
          if (qty > 0) {
            const keys = [
              item.material?.toString(),
              item.consumable?.toString(),
              item.fgItem?.toString(),
              item.component?.toString(),
              item.materialName?.toLowerCase().trim()
            ].filter(Boolean);

            for (const k of keys) {
              issueOutwardMap.set(k, (issueOutwardMap.get(k) || 0) + qty);
            }
          }
        }
      }
    }

    // Targeted lookup: query ONLY the specific DCs & Invoices referenced in current-month StockTransactions
    const refDcIds = new Set();
    const refDcNums = new Set();
    const refInvIds = new Set();
    const refInvNums = new Set();

    for (const tx of rawMonthTx) {
      if (tx.referenceDocType === "DeliveryChallan") {
        if (tx.referenceDocId && mongoose.Types.ObjectId.isValid(tx.referenceDocId)) refDcIds.add(tx.referenceDocId);
        if (tx.referenceDocNumber) refDcNums.add(String(tx.referenceDocNumber));
      } else if (tx.referenceDocType === "Invoice") {
        if (tx.referenceDocId && mongoose.Types.ObjectId.isValid(tx.referenceDocId)) refInvIds.add(tx.referenceDocId);
        if (tx.referenceDocNumber) refInvNums.add(String(tx.referenceDocNumber));
      }
    }

    const dcOr = [];
    if (refDcIds.size > 0) dcOr.push({ _id: { $in: Array.from(refDcIds) } });
    if (refDcNums.size > 0) dcOr.push({ dcNumber: { $in: Array.from(refDcNums) } });

    const invOr = [];
    if (refInvIds.size > 0) invOr.push({ _id: { $in: Array.from(refInvIds) } });
    if (refInvNums.size > 0) invOr.push({ invoiceNumber: { $in: Array.from(refInvNums) } });

    const [activeDCs, activeInvoices] = await Promise.all([
      dcOr.length > 0
        ? DeliveryChallan.find({ company: companyId, status: { $ne: "Cancelled" }, $or: dcOr }).select("_id dcNumber").lean()
        : Promise.resolve([]),
      invOr.length > 0
        ? Invoice.find({ company: companyId, status: { $ne: "Cancelled" }, $or: invOr }).select("_id invoiceNumber").lean()
        : Promise.resolve([]),
    ]);

    const activeDcIds = new Set(activeDCs.map(d => String(d._id)));
    const activeDcNums = new Set(activeDCs.map(d => String(d.dcNumber || "")));
    const activeInvIds = new Set(activeInvoices.map(i => String(i._id)));
    const activeInvNums = new Set(activeInvoices.map(i => String(i.invoiceNumber || "")));

    const currentMonthTx = rawMonthTx.filter(tx => {
      if (tx.referenceDocType === "DeliveryChallan") {
        const isActive = (tx.referenceDocId && activeDcIds.has(String(tx.referenceDocId))) ||
                         (tx.referenceDocNumber && activeDcNums.has(String(tx.referenceDocNumber)));
        return isActive && tx.movementType === "OUTWARD";
      }
      if (tx.referenceDocType === "Invoice") {
        const isActive = (tx.referenceDocId && activeInvIds.has(String(tx.referenceDocId))) ||
                         (tx.referenceDocNumber && activeInvNums.has(String(tx.referenceDocNumber)));
        return isActive && tx.movementType === "OUTWARD";
      }
      return true;
    });

    const txInwardMap = new Map();
    const txOutwardMap = new Map();

    for (const tx of currentMonthTx) {
      const qty = Number(tx.quantity || 0);
      if (qty > 0 && tx.item) {
        const itemKey = tx.item.toString();
        const nameKey = tx.itemName ? tx.itemName.toLowerCase().trim() : null;

        if (tx.movementType === "INWARD") {
          txInwardMap.set(itemKey, (txInwardMap.get(itemKey) || 0) + qty);
          if (nameKey) txInwardMap.set(nameKey, (txInwardMap.get(nameKey) || 0) + qty);
        } else if (tx.movementType === "OUTWARD") {
          txOutwardMap.set(itemKey, (txOutwardMap.get(itemKey) || 0) + qty);
          if (nameKey) txOutwardMap.set(nameKey, (txOutwardMap.get(nameKey) || 0) + qty);
        }
      }
    }

    const inventoryWithMonthly = inventory.map(inv => {
        const matIdStr = inv.materialId?._id?.toString() || inv.materialId?.toString();
        const invIdStr = inv._id?.toString();
        const nameKey = inv.materialName?.toLowerCase().trim();

        const itemMonthly = (matIdStr && monthlyMap.get(matIdStr)) || (invIdStr && monthlyMap.get(invIdStr));
        
        const grnInward = (matIdStr && grnInwardMap.get(matIdStr)) || (nameKey && grnInwardMap.get(nameKey)) || 0;
        const txInward = (matIdStr && txInwardMap.get(matIdStr)) || (nameKey && txInwardMap.get(nameKey)) || 0;
        const totalInward = Math.max(itemMonthly?.totalInwardQuantity || 0, grnInward, txInward);

        const issueOutward = (matIdStr && issueOutwardMap.get(matIdStr)) || (nameKey && issueOutwardMap.get(nameKey)) || 0;
        const txOutward = (matIdStr && txOutwardMap.get(matIdStr)) || (nameKey && txOutwardMap.get(nameKey)) || 0;
        const totalOutward = Math.max(itemMonthly?.totalOutwardQuantity || 0, issueOutward, txOutward);

        const opening = itemMonthly?.openingStock || 0;

        return {
            ...inv,
            monthlyData: {
                openingStock: opening,
                received: totalInward,
                issued: totalOutward,
                totalInwardQuantity: totalInward,
                totalOutwardQuantity: totalOutward,
                closingStock: inv.currentStock || 0
            }
        };
    });

    res.status(200).json({
      inventory: inventoryWithMonthly,
      count: inventoryWithMonthly.length,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Update Inventory
