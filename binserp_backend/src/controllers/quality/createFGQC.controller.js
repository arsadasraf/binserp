import { FGQCSchema } from "../../models/quality/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { fgGRNSchema, fgItemSchema, fgInventoryMonthlySchema } from "../../models/store/index.js";
import { jobSchema } from "../../models/ppc/index.js";
import { mrpPlanSchema } from "../../models/purchase/index.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";

export const createFGQC = asyncHandler(async (req, res) => {
  const companyId = req.company?._id || req.user?.company;
  if (!companyId) {
    throw new ApiError(400, "Company ID is required");
  }

  const {
    fgItemId,
    fgItemName,
    fgItemCode,
    productionJobId,
    jobCardNumber,
    fgGrnId,
    fgGrnItemId,
    fgGrnNumber,
    customerName,
    customerPoReference,
    batchNumber,
    heatNumber,
    unit,
    lotQuantity,
    inspectedQuantity,
    acceptedQuantity,
    rejectedQuantity,
    reworkQuantity,
    inspectionResults,
    overallStatus,
    remarks
  } = req.body;

  if (!fgItemName || lotQuantity === undefined) {
    throw new ApiError(400, "FG Item Name and Lot Quantity are required");
  }

  const acceptedQtyNum = Math.max(0, Number(acceptedQuantity) || 0);
  const rejectedQtyNum = Math.max(0, Number(rejectedQuantity) || 0);
  const reworkQtyNum = Math.max(0, Number(reworkQuantity) || 0);
  const processedQtyNum = parseFloat((acceptedQtyNum + rejectedQtyNum + reworkQtyNum).toFixed(4));
  const lotQtyNum = Number(lotQuantity) || 0;

  if (processedQtyNum <= 0) {
    throw new ApiError(400, "Accepted + Rejected + Rework quantity must be greater than 0");
  }

  const FGQC = req.getModel("FGQC", FGQCSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const FGGRN = req.getModel("FGGRN", fgGRNSchema);
  const FGInventoryMonthly = req.getModel("FGInventoryMonthly", fgInventoryMonthlySchema);
  const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
  const Job = req.getModel("Job", jobSchema);

  // Generate certificate number
  const certNumber = `PDI/${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

  const fgQCRecord = await withAcidTransaction(req, async (session) => {
    const sOpts = (extra = {}) => sessionOpts(session, extra);

    // ================= 0. VALIDATE FG GRN & OVER-INSPECTION GUARD =================
    let fgGrnDoc = null;
    let itemIndex = -1;
    let linkedMrpPlanId = null;
    let linkedMrpNumber = null;

    if (fgGrnId) {
      fgGrnDoc = await FGGRN.findById(fgGrnId).session(session || null);
      if (fgGrnDoc) {
        linkedMrpPlanId = fgGrnDoc.mrpPlan;
        linkedMrpNumber = fgGrnDoc.mrpNumber;

        if (fgGrnItemId) {
          itemIndex = fgGrnDoc.items.findIndex(i => i._id.toString() === fgGrnItemId.toString());
        }
        if (itemIndex === -1 && fgItemId) {
          itemIndex = fgGrnDoc.items.findIndex(i => i.fgItem?.toString() === fgItemId.toString());
        }

        if (itemIndex > -1) {
          const line = fgGrnDoc.items[itemIndex];
          const target = Number(line.receivedQuantity || line.quantity || 0);
          const alreadyProcessed = (Number(line.acceptedQuantity) || 0) + (Number(line.rejectedQuantity) || 0);
          const remaining = Math.max(0, parseFloat((target - alreadyProcessed).toFixed(4)));
          if (target > 0 && processedQtyNum > remaining + 0.0001) {
            throw new ApiError(
              400,
              `Cannot inspect ${processedQtyNum} ${line.unit || "PCS"}: only ${remaining} ${line.unit || "PCS"} remaining pending QC on FG GRN #${fgGrnDoc.grnNumber}`
            );
          }
        }
      }
    }

    const fgLine = (fgGrnDoc && itemIndex > -1) ? fgGrnDoc.items[itemIndex] : null;
    const resolvedUnit = fgLine?.unit || unit || "PCS";
    const resolvedHasSec = Boolean((fgLine?.hasSecondaryUnit && fgLine?.secondaryUnit) || (req.body.hasSecondaryUnit && req.body.secondaryUnit));
    const resolvedSecUnit = resolvedHasSec ? String(fgLine?.secondaryUnit || req.body.secondaryUnit || "").trim() : "";
    const resolvedConv = Number(fgLine?.conversionFactor || req.body.conversionFactor) || 1;
    const resolvedSelUnit = String(fgLine?.selectedUnit || req.body.selectedUnit || resolvedUnit).trim();

    const createdArr = await FGQC.create([{
      company: companyId,
      fgItemId,
      fgItemName,
      fgItemCode,
      productionJobId,
      jobCardNumber,
      fgGrnId,
      fgGrnNumber,
      customerName,
      customerPoReference,
      batchNumber: batchNumber || `BATCH-${Date.now().toString().slice(-6)}`,
      heatNumber,
      unit: resolvedUnit,
      selectedUnit: resolvedSelUnit,
      hasSecondaryUnit: resolvedHasSec,
      secondaryUnit: resolvedSecUnit,
      conversionFactor: resolvedConv,
      lotQuantity: lotQtyNum,
      inspectedQuantity: Number(inspectedQuantity) || processedQtyNum || lotQtyNum,
      acceptedQuantity: acceptedQtyNum,
      rejectedQuantity: rejectedQtyNum,
      reworkQuantity: reworkQtyNum,
      secondaryLotQuantity: resolvedHasSec ? parseFloat((lotQtyNum * resolvedConv).toFixed(4)) : 0,
      secondaryAcceptedQuantity: resolvedHasSec ? parseFloat((acceptedQtyNum * resolvedConv).toFixed(4)) : 0,
      secondaryRejectedQuantity: resolvedHasSec ? parseFloat((rejectedQtyNum * resolvedConv).toFixed(4)) : 0,
      secondaryReworkQuantity: resolvedHasSec ? parseFloat((reworkQtyNum * resolvedConv).toFixed(4)) : 0,
      inspectionResults: Array.isArray(inspectionResults) ? inspectionResults : [],
      overallStatus: overallStatus || (rejectedQtyNum > 0 ? (acceptedQtyNum > 0 ? "Conditional" : "Rejected") : (reworkQtyNum > 0 ? "Rework" : "Accepted")),
      certificateNumber: certNumber,
      inspector: req.user?._id || req.user?.id,
      remarks
    }], sOpts());
    const createdQc = Array.isArray(createdArr) ? createdArr[0] : createdArr;

    // ================= 1. RECONCILE STORE FG GRN (WITH DUAL-UOM & ACCURATE REJECTED STATUS) =================
    let grnLineDualMeta = { hasSecondaryUnit: false, secondaryUnit: "", conversionFactor: 1 };
    if (fgGrnDoc) {
      if (itemIndex > -1) {
        const line = fgGrnDoc.items[itemIndex];
        const hasSec = Boolean(line.hasSecondaryUnit && line.secondaryUnit);
        const conv = Number(line.conversionFactor) || 1;
        grnLineDualMeta = { hasSecondaryUnit: hasSec, secondaryUnit: hasSec ? line.secondaryUnit : "", conversionFactor: conv };

        line.acceptedQuantity = parseFloat(((Number(line.acceptedQuantity) || 0) + acceptedQtyNum).toFixed(4));
        // Count both rejected and rework quantities as non-accepted inspected qty so GRN does not stay stuck in Partial
        const nonAcceptedDelta = parseFloat((rejectedQtyNum + reworkQtyNum).toFixed(4));
        line.rejectedQuantity = parseFloat(((Number(line.rejectedQuantity) || 0) + nonAcceptedDelta).toFixed(4));

        if (hasSec) {
          line.secondaryAcceptedQuantity = parseFloat(((Number(line.secondaryAcceptedQuantity) || 0) + (acceptedQtyNum * conv)).toFixed(4));
          line.secondaryRejectedQuantity = parseFloat(((Number(line.secondaryRejectedQuantity) || 0) + (nonAcceptedDelta * conv)).toFixed(4));
        }
      }

      const allInspected = fgGrnDoc.items.every(i => {
        const processed = (Number(i.acceptedQuantity) || 0) + (Number(i.rejectedQuantity) || 0);
        const target = Number(i.receivedQuantity || i.quantity || 0);
        return processed + 0.0001 >= target;
      });

      const anyInspected = fgGrnDoc.items.some(i => (Number(i.acceptedQuantity) || 0) + (Number(i.rejectedQuantity) || 0) > 0);
      const totalAcceptedAll = fgGrnDoc.items.reduce((s, i) => s + (Number(i.acceptedQuantity) || 0), 0);
      const totalRejectedAll = fgGrnDoc.items.reduce((s, i) => s + (Number(i.rejectedQuantity) || 0), 0);

      if (allInspected) {
        fgGrnDoc.qcStatus = "Completed";
        fgGrnDoc.status = (totalAcceptedAll <= 0 && totalRejectedAll > 0) ? "Rejected" : "Accepted";
      } else if (anyInspected) {
        fgGrnDoc.qcStatus = "Partial";
      }

      await fgGrnDoc.save(sOpts());
    }

    // ================= 2. RECONCILE PPC PRODUCTION JOB =================
    if (productionJobId) {
      await Job.findByIdAndUpdate(
        productionJobId,
        {
          qaStatus: overallStatus || "Accepted",
          qaInspectionId: createdQc._id
        },
        sOpts()
      );
    }

    // ================= 3. SYNCHRONIZE FINISHED GOODS STOCK (ACCEPTED ONLY) =================
    if (acceptedQtyNum > 0 && fgItemId) {
      const existingFG = await FGItem.findById(fgItemId).session(session || null);
      const previousStock = existingFG ? (Number(existingFG.quantity) || 0) : 0;
      const newStock = previousStock + acceptedQtyNum;

      await FGItem.findByIdAndUpdate(
        fgItemId,
        { $set: { quantity: newStock } },
        sOpts()
      );

      const currentDate = new Date();
      const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
      await FGInventoryMonthly.findOneAndUpdate(
        { company: companyId, fgItem: fgItemId, month: currentMonthStr },
        { $inc: { totalInwardQuantity: acceptedQtyNum } },
        sOpts({ new: true, upsert: true })
      );

      await recordStockTransaction(req, {
        itemType: "FGItem",
        item: fgItemId,
        itemName: fgItemName || existingFG?.name || "Finished Good",
        unit: unit || existingFG?.unit || "Nos",
        hasSecondaryUnit: grnLineDualMeta.hasSecondaryUnit,
        secondaryUnit: grnLineDualMeta.secondaryUnit,
        secondaryQuantity: grnLineDualMeta.hasSecondaryUnit ? parseFloat((acceptedQtyNum * grnLineDualMeta.conversionFactor).toFixed(4)) : 0,
        conversionFactor: grnLineDualMeta.conversionFactor,
        movementType: "INWARD",
        transactionCategory: "FG_QC_RELEASE_INWARD",
        quantity: acceptedQtyNum,
        previousStock,
        newStock,
        referenceDocType: "FGQC",
        referenceDocId: createdQc._id,
        referenceDocNumber: certNumber,
        recipientOrSource: customerName || "Finished Goods QC Clearance",
        purpose: remarks || `FG Quality Inspection Clearance (${overallStatus || 'Accepted'})`,
        performedBy: req.user?._id || req.user?.id,
        session,
      });

      // ================= 4. RECONCILE MRP PLAN RECEIPTS IF LINKED =================
      if (linkedMrpPlanId || linkedMrpNumber) {
        const query = { company: companyId };
        if (linkedMrpPlanId) query._id = linkedMrpPlanId;
        else if (linkedMrpNumber) query.mrpNumber = linkedMrpNumber;

        const plan = await MRPPlan.findOne(query).session(session || null);
        if (plan && Array.isArray(plan.fgItems)) {
          const matchedFg = plan.fgItems.find(f => f.fgItem?.toString() === fgItemId.toString() || f.name === fgItemName);
          if (matchedFg) {
            matchedFg.receivedQuantity = (matchedFg.receivedQuantity || 0) + acceptedQtyNum;
            matchedFg.pendingQuantity = Math.max(0, (matchedFg.plannedQuantity || 0) - matchedFg.receivedQuantity);

            const allFgComplete = plan.fgItems.every(f => (f.receivedQuantity || 0) >= (f.plannedQuantity || 0));
            const anyFgStarted = plan.fgItems.some(f => (f.receivedQuantity || 0) > 0);

            if (allFgComplete) {
              plan.status = "Completed";
            } else if (anyFgStarted && plan.status === "Pending") {
              plan.status = "In Progress";
            }
            await plan.save(sOpts());
          }
        }
      }
    }

    // ================= 5. LOG FG REJECTION / REWORK IN STOCK LEDGER (QUARANTINE TRACEABILITY) =================
    if ((rejectedQtyNum > 0 || reworkQtyNum > 0) && fgItemId) {
      const totalDefect = parseFloat((rejectedQtyNum + reworkQtyNum).toFixed(4));
      await recordStockTransaction(req, {
        itemType: "FGItem",
        item: fgItemId,
        itemName: fgItemName || "Finished Good",
        unit: unit || "Nos",
        hasSecondaryUnit: grnLineDualMeta.hasSecondaryUnit,
        secondaryUnit: grnLineDualMeta.secondaryUnit,
        secondaryQuantity: grnLineDualMeta.hasSecondaryUnit ? parseFloat((totalDefect * grnLineDualMeta.conversionFactor).toFixed(4)) : 0,
        conversionFactor: grnLineDualMeta.conversionFactor,
        movementType: "INWARD",
        transactionCategory: "FG_QC_REJECTED",
        quantity: totalDefect,
        previousStock: 0,
        newStock: totalDefect,
        sourceLocation: "FG Inspection Bay",
        destinationLocation: "FG Quarantine / MRB Rejection Bay",
        referenceDocType: "FGQC",
        referenceDocId: createdQc._id,
        referenceDocNumber: certNumber,
        recipientOrSource: "FG Quarantine Hold (MRB)",
        purpose: remarks || `FG QC Rejection/Rework Hold (${rejectedQtyNum} Rej, ${reworkQtyNum} Rework)`,
        performedBy: req.user?._id || req.user?.id,
        session,
      });
    }

    return createdQc;
  });

  return res.status(201).json(new ApiResponse(201, fgQCRecord, "Finished Goods Quality Inspection recorded and stock synchronized successfully"));
});
