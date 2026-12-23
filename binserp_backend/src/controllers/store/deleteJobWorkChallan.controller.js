import mongoose from "mongoose";
import { 
  jobWorkSchema, vendorSchema, rmBoItemSchema, 
  rmInventoryMonthlySchema, fgItemSchema, stockTransactionSchema 
} from "../../models/store/index.js";
import { updateInventoryStock, extractDualUomOptions } from './updateInventoryStock.controller.js';
import { componentSchema, jobSchema } from "../../models/ppc/index.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

export const deleteJobWorkChallan = async (req, res) => {
  try {
    const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;

    const existingChallan = await JobWorkChallan.findOne({ _id: id, company: companyId });
    if (!existingChallan) {
      return res.status(404).json({ message: "Job Work Challan not found" });
    }

    // 1. Block delete if already partially or fully received
    if (existingChallan.status === "Closed") {
      return res.status(400).json({ message: "Cannot delete a closed Job Work Challan." });
    }
    if (Array.isArray(existingChallan.receiveHistory) && existingChallan.receiveHistory.length > 0) {
      return res.status(400).json({ message: "This Challan has recorded return receipts. Please delete/rollback the inward return receipts first before deleting the challan." });
    }

    // 2. Dynamic time lock governance
    const lockCheck = await checkTimeLockGovernance(req, 'jobWorkChallan', existingChallan.createdAt, 'delete');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    // 3. Revert outward stock for all sent items
    const currentDate = new Date();
    const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
    const RMInventoryMonthly = req.getModel('RMInventoryMonthly', rmInventoryMonthlySchema);
    const vendorDoc = await req.getModel("Vendor", vendorSchema).findById(existingChallan.vendor);
    const vendorName = vendorDoc ? vendorDoc.name : "Subcontractor Vendor";

    // ACID Transaction: Stock reversal + WIP tx cleanup + PPC route card reset + Challan deletion
    await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      for (const item of (existingChallan.items || [])) {
        const isStoreMat = item.itemType === "bo" || item.itemType === "rm" || item.itemType === "consumable" || item.itemType === "Consumable" || item.itemType === "fg" || item.itemType === "inhouse" || item.itemType === "Component" || item.itemType === "component";
        if (existingChallan.jobWorkType !== "route-card" && existingChallan.jobWorkType !== "wip-to-wip" && isStoreMat && item.item) {
          const stockType = (item.itemType === "consumable" || item.itemType === "Consumable")
            ? "Consumable"
            : (item.itemType === "bo" ? "BoughtOut" : ((item.itemType === "fg" || item.itemType === "inhouse" || item.itemType === "Component" || item.itemType === "component") ? "FinishedGoods" : "RawMaterial"));

          await updateInventoryStock(
            req,
            item.item,
            Number(item.quantitySent),
            item.unit || "PCS",
            undefined,
            extractDualUomOptions(item, {
              session,
              itemType: stockType,
              transactionCategory: "RETURNABLE_DC_DELETE_REVERSAL",
              referenceDocType: "JobWorkChallan",
              referenceDocId: existingChallan._id,
              referenceDocNumber: existingChallan.challanNumber,
              recipientOrSource: vendorName,
              purpose: `Reverted Returnable DC Deletion (${existingChallan.challanNumber})`,
              performedBy: req.user?.id || req.user?._id,
            })
          );

          if (item.itemType === "bo" || item.itemType === "rm") {
            await RMInventoryMonthly.findOneAndUpdate(
              { company: companyId, material: item.item, month: currentMonthStr },
              { $inc: { totalOutwardQuantity: -Number(item.quantitySent) } },
              sOpts()
            );
          }
        }
      }

      if (existingChallan.jobWorkType === "wip-to-wip") {
        const StockTransaction = req.getModel("StockTransaction", stockTransactionSchema);
        await StockTransaction.deleteMany({
          company: companyId,
          referenceDocType: "JobWorkChallan",
          referenceDocId: existingChallan._id,
        }, sOpts());
      }

      if (existingChallan.jobWorkType === "route-card" && existingChallan.routeCardRef?.job) {
        const Job = req.getModel("Job", jobSchema);
        const jobDoc = await Job.findById(existingChallan.routeCardRef.job, null, sOpts());
        if (jobDoc && Array.isArray(jobDoc.processHistory)) {
          const op = jobDoc.processHistory.find(
            (p) => p.sequence === existingChallan.routeCardRef.operationSequence || p.isJobWork
          );
          if (op) {
            op.status = "Pending";
            op.isJobWork = false;
            op.assignedVendor = undefined;
            await jobDoc.save(sOpts());
          }
        }
      }

      await JobWorkChallan.findOneAndDelete({ _id: id, company: companyId }, sOpts());
    });

    res.status(200).json({ message: "Job Work Challan deleted and stock restored successfully" });
  } catch (error) {
    console.error("Delete JobWork Error:", error);
    res.status(500).json({ message: error.message });
  }
};
