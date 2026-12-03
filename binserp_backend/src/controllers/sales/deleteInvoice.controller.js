import mongoose from "mongoose";
import { fgItemSchema } from "../../models/store/index.js";
import { incomingPOSchema, invoiceSchema } from "../../models/sales/index.js";
import { reverseSalesItemsStock } from "./salesStockHelper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

export const deleteInvoice = async (req, res) => {
  try {
    const Invoice = req.getModel('Invoice', invoiceSchema);
    const IncomingPO = req.getModel('IncomingPO', incomingPOSchema);

    const companyId = getCompanyId(req);
    const { id } = req.params;
    const invoice = await Invoice.findOne({ _id: id, company: companyId });
    if (!invoice) return res.status(404).json({ message: "Invoice not found" });

    // Dynamic time lock governance
    const lockCheck = await checkTimeLockGovernance(req, 'invoice', invoice.createdAt || invoice.date, 'delete');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    // Check if invoice was a direct standalone sales invoice (not created from DC, and not Job Work / Service)
    const isLinkedToDC = !!(invoice.deliveryChallan || invoice.dcNumber || invoice.isLinkedToDC || invoice.deliveryChallanId);
    const isNonInventory = invoice.invoiceType === "jobwork" || invoice.invoiceType === "service";

    // If direct sales invoice had deducted stock, reverse stock across FG, RM, BO, and Consumables (including Monthly Flow & Issue History)
    if (!isNonInventory && !isLinkedToDC && invoice.status !== "Cancelled" && Array.isArray(invoice.items) && invoice.items.length > 0) {
      await reverseSalesItemsStock(req, invoice.items, {
        companyId,
        refDocType: "Invoice",
        refDocId: invoice._id,
        refDocNumber: invoice.invoiceNumber,
        recipientName: invoice.customerName || "Customer",
        performedBy: req.user?.id || req.user?._id,
        docDate: invoice.date || invoice.createdAt,
        actionType: "delete"
      });
    }

    // If invoice had single or multiple linked Customer POs, reverse billedQuantity & dispatchedQuantity across ALL linked POs
    const poTokens = [];
    if (Array.isArray(invoice.incomingPOs)) {
      invoice.incomingPOs.forEach((pid) => { if (pid) poTokens.push(String(pid)); });
    }
    if (invoice.incomingPO) poTokens.push(String(invoice.incomingPO));
    if (Array.isArray(invoice.customerPoReferences)) {
      invoice.customerPoReferences.forEach((r) => { if (r && String(r).trim()) poTokens.push(String(r).trim()); });
    }
    if (invoice.customerPoReference && String(invoice.customerPoReference).trim()) {
      String(invoice.customerPoReference)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((r) => poTokens.push(r));
    }
    if (Array.isArray(invoice.items)) {
      invoice.items.forEach((it) => {
        if (it?.poId) poTokens.push(String(it.poId));
        if (it?.poNumber && String(it.poNumber).trim()) poTokens.push(String(it.poNumber).trim());
      });
    }
    const uniqueTokens = [...new Set(poTokens)];

    if (uniqueTokens.length > 0) {
      const validIds = uniqueTokens.filter((t) => mongoose.Types.ObjectId.isValid(t));
      const poNums = uniqueTokens.filter((t) => !mongoose.Types.ObjectId.isValid(t));
      const orClauses = [];
      if (validIds.length > 0) orClauses.push({ _id: { $in: validIds } });
      if (poNums.length > 0) orClauses.push({ poNumber: { $in: poNums } });

      const linkedPOs = orClauses.length > 0
        ? await IncomingPO.find({ company: companyId, $or: orClauses })
        : [];

      for (const po of linkedPOs) {
        if (Array.isArray(po.items) && Array.isArray(invoice.items)) {
          const poIdStr = po._id.toString();
          const poNumStr = (po.poNumber || "").trim().toLowerCase();
          for (const invItem of invoice.items) {
            const itemPoId = invItem.poId ? String(invItem.poId) : "";
            const itemPoNum = invItem.poNumber ? String(invItem.poNumber).trim().toLowerCase() : "";
            if (itemPoId && itemPoId !== poIdStr) continue;
            if (!itemPoId && itemPoNum && poNumStr && itemPoNum !== poNumStr) continue;
            if (!itemPoId && !itemPoNum && linkedPOs.length > 1 && !invItem.poItemId) continue;

            const poItem = po.items.find((i) =>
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
          const totalOrdered = po.items.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
          const totalFulfilled = po.items.reduce((acc, item) => acc + Math.max(Number(item.dispatchedQuantity || 0), Number(item.billedQuantity || 0)), 0);

          let newStatus = po.status;
          if (totalFulfilled <= 0) {
            newStatus = po.salesOrderGenerated ? "Sales Order Generated" : "Received";
          } else if (totalFulfilled < totalOrdered) {
            newStatus = "Partially Dispatched";
          } else {
            newStatus = "Completed";
          }

          if (po.status !== newStatus) {
            po.status = newStatus;
            po.statusHistory = po.statusHistory || [];
            po.statusHistory.push({
              status: newStatus,
              updatedBy: req.user?.id || req.user?._id,
              updatedAt: new Date()
            });
          }
          await po.save();
        }
      }
    }

    await Invoice.findByIdAndDelete(id);
    res.status(200).json({ message: "Invoice deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to delete Invoice" });
  }
};
