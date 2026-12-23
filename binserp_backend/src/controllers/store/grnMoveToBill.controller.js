import { grnSchema } from "../../models/store/index.js";
import { purchaseBillSchema } from "../../models/purchase/index.js";
import { isCommercialGRN, syncGRNToPurchaseBill } from "../../utils/purchaseBillSync.helper.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

/**
 * POST /api/store/grn/:id/move-to-bill
 * Explicitly moves a commercial GRN (RM, BO, Consumable) into Purchase Bills.
 * Works regardless of the 24h GRN edit/delete time-lock.
 */
export const moveGRNToPurchaseBill = async (req, res) => {
  try {
    const GRN = req.getModel("GRN", grnSchema);
    const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;

    const grn = await GRN.findOne({ _id: id, company: companyId });
    if (!grn) {
      return res.status(404).json({ message: "GRN not found" });
    }

    if (!isCommercialGRN(grn.type)) {
      return res.status(400).json({
        message: "Only RM, Bought-Out, and Consumable GRNs can be moved to Purchase Bills.",
      });
    }

    const { bill, updatedGrn } = await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      const existingBill = await PurchaseBill.findOne(
        {
          company: companyId,
          $or: [
            ...(grn.purchaseBill ? [{ _id: grn.purchaseBill }] : []),
            { grn: grn._id },
            { grnNumber: grn.grnNumber },
          ],
        },
        null,
        sOpts()
      );

      const syncedBill = existingBill
        ? await syncGRNToPurchaseBill(req, grn, "update", { session })
        : await syncGRNToPurchaseBill(req, grn, "create", { session });

      if (!syncedBill) {
        throw new Error("Failed to create Purchase Bill from GRN.");
      }

      const nextGrn = await GRN.findByIdAndUpdate(
        grn._id,
        {
          $set: {
            movedToBill: true,
            movedToBillAt: grn.movedToBillAt || new Date(),
            isBilled: true,
            billingStatus: "Fully Billed",
            purchaseBill: syncedBill._id,
            purchaseBillNumber: syncedBill.billNumber,
          },
        },
        sOpts({ new: true })
      );

      return { bill: syncedBill, updatedGrn: nextGrn };
    });

    return res.status(200).json({
      message: `GRN ${grn.grnNumber} moved to Purchase Bills (${bill.billNumber}).`,
      grn: updatedGrn,
      purchaseBill: bill,
    });
  } catch (error) {
    console.error("[moveGRNToPurchaseBill] Error:", error);
    return res.status(500).json({ message: error.message || "Failed to move GRN to Purchase Bill" });
  }
};

/**
 * POST /api/store/grn/:id/undo-move-to-bill
 * Reverses a GRN's move to Purchase Bills by removing the linked Purchase Bill,
 * provided no payment has been recorded against that bill.
 */
export const undoMoveGRNToPurchaseBill = async (req, res) => {
  try {
    const GRN = req.getModel("GRN", grnSchema);
    const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;

    const grn = await GRN.findOne({ _id: id, company: companyId });
    if (!grn) {
      return res.status(404).json({ message: "GRN not found" });
    }

    const linkedBills = await PurchaseBill.find({
      company: companyId,
      $or: [
        ...(grn.purchaseBill ? [{ _id: grn.purchaseBill }] : []),
        { grn: grn._id },
        { grnNumber: grn.grnNumber },
      ],
    });

    // Accounting safety guard: block undo if any payment has already been recorded on the bill
    const paidBill = linkedBills.find(
      (b) =>
        Number(b.paidAmount || 0) > 0 ||
        (Array.isArray(b.paymentHistory) && b.paymentHistory.length > 0) ||
        b.paymentStatus === "Paid" ||
        b.paymentStatus === "Partially Paid"
    );

    if (paidBill) {
      return res.status(400).json({
        message: `Cannot undo: Payment has already been recorded against Purchase Bill ${paidBill.billNumber} (Paid: ₹${Number(paidBill.paidAmount || 0).toFixed(2)}).`,
      });
    }

    const { updatedGrn, removedBillsCount } = await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      if (linkedBills.length > 0) {
        const idsToDelete = linkedBills.map((b) => b._id);
        await PurchaseBill.deleteMany({ _id: { $in: idsToDelete }, company: companyId }, sOpts());
      }

      const nextGrn = await GRN.findByIdAndUpdate(
        grn._id,
        {
          $set: {
            movedToBill: false,
            movedToBillAt: null,
            isBilled: false,
            billingStatus: "Unbilled",
            purchaseBillNumber: "",
          },
          $unset: {
            purchaseBill: "",
          },
        },
        sOpts({ new: true })
      );

      return { updatedGrn: nextGrn, removedBillsCount: linkedBills.length };
    });

    return res.status(200).json({
      message: `GRN ${grn.grnNumber} removed from Purchase Bills.`,
      grn: updatedGrn,
      removedBillsCount,
    });
  } catch (error) {
    console.error("[undoMoveGRNToPurchaseBill] Error:", error);
    return res.status(500).json({ message: error.message || "Failed to undo Move to Bill" });
  }
};
