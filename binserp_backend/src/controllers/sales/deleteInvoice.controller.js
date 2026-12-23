import mongoose from "mongoose";
import { fgItemSchema } from "../../models/store/index.js";
import { incomingPOSchema, invoiceSchema } from "../../models/sales/index.js";
import { reverseSalesItemsStock } from "./salesStockHelper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { collectPoTokensFromDoc, reconcileCustomerPOs } from "../../services/customerPoReconciler.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";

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

    // Collect linked Customer PO tokens before deleting
    const uniqueTokens = collectPoTokensFromDoc(invoice);

    // ACID Transaction: Stock restoration + Invoice deletion commit or roll back atomically
    await withAcidTransaction(req, async (session) => {
      if (!isNonInventory && !isLinkedToDC && invoice.status !== "Cancelled" && Array.isArray(invoice.items) && invoice.items.length > 0) {
        await reverseSalesItemsStock(req, invoice.items, {
          companyId,
          refDocType: "Invoice",
          refDocId: invoice._id,
          refDocNumber: invoice.invoiceNumber,
          recipientName: invoice.customerName || "Customer",
          performedBy: req.user?.id || req.user?._id,
          docDate: invoice.date || invoice.createdAt,
          actionType: "delete",
          session
        });
      }

      await Invoice.findByIdAndDelete(id, sessionOpts(session));
    });

    if (uniqueTokens.length > 0) {
      await reconcileCustomerPOs(req, uniqueTokens, companyId, req.user?.id || req.user?._id);
    }

    res.status(200).json({ message: "Invoice deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message || "Failed to delete Invoice" });
  }
};
