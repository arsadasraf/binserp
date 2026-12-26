import { JobWorkQCSchema } from "../../models/quality/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import {
  jobWorkSchema, fgItemSchema,
  fgInventoryMonthlySchema, rmInventoryMonthlySchema
} from "../../models/store/index.js";
import { componentSchema, jobSchema } from "../../models/ppc/index.js";
import { updateInventoryStock } from "../store/updateInventoryStock.controller.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";

export const createJobWorkQC = asyncHandler(async (req, res) => {
  const companyId = req.company?._id || req.user?.company;
  if (!companyId) {
    throw new ApiError(400, "Company ID is required");
  }

  const {
    jobWorkChallanId,
    challanNumber,
    receiveHistoryId,
    grnNumber,
    vendorDcNumber,
    vendorInvoiceDate,
    vendor,
    vendorName,
    itemId,
    returningItemId,
    itemName,
    itemCode,
    partNumber,
    itemType,
    processType,
    jobWorkType = "store-conversion",
    unit,
    quantitySent,
    receivedQuantity,
    inspectedQuantity,
    acceptedQuantity,
    rejectedQuantity,
    reworkQuantity,
    scrapQuantity,
    inspectionResults,
    overallStatus,
    rejectionReason,
    defectCategory,
    dispositionAction,
    remarks
  } = req.body;

  if (!challanNumber || receivedQuantity === undefined) {
    throw new ApiError(400, "Job Work Challan Number and Received Quantity are required");
  }

  const acceptedQtyNum = Math.max(0, Number(acceptedQuantity) || 0);
  const rejectedQtyNum = Math.max(0, Number(rejectedQuantity) || 0);
  const reworkQtyNum = Math.max(0, Number(reworkQuantity) || 0);
  const scrapQtyNum = Math.max(0, Number(scrapQuantity) || 0);
  const processedQtyNum = parseFloat((acceptedQtyNum + rejectedQtyNum + reworkQtyNum).toFixed(4));
  const recQtyNum = Number(receivedQuantity) || 0;

  if (processedQtyNum <= 0) {
    throw new ApiError(400, "Accepted + Rejected + Rework quantity must be greater than 0");
  }

  const JobWorkQC = req.getModel("JobWorkQC", JobWorkQCSchema);
  const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);
  const Job = req.getModel("Job", jobSchema);

  // Generate unique certificate number
  const certNumber = `JW-SCN/${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.floor(1000 + Math.random() * 9000)}`;

  let resolvedPartNo = itemCode || partNumber || "";
  if (!resolvedPartNo && itemId) {
    try {
      const comp = await Component.findById(itemId).select('componentCode');
      if (comp?.componentCode) resolvedPartNo = comp.componentCode;
      else {
        const fg = await FGItem.findById(itemId).select('code');
        if (fg?.code) resolvedPartNo = fg.code;
      }
    } catch (e) {}
  }

  const jwQCRecord = await withAcidTransaction(req, async (session) => {
    const sOpts = (extra = {}) => sessionOpts(session, extra);

    let resolvedJobWorkType = jobWorkType || "store-conversion";
    let resolvedRouteCardRef = null;

    // 1. Validate & reconcile JobWorkChallan receiveHistory with over-inspection guard
    if (jobWorkChallanId) {
      const jwDoc = await JobWorkChallan.findById(jobWorkChallanId).session(session || null);
      if (jwDoc) {
        resolvedJobWorkType = jwDoc.jobWorkType || resolvedJobWorkType;
        resolvedRouteCardRef = jwDoc.routeCardRef;

        if (Array.isArray(jwDoc.receiveHistory)) {
          const histItem = receiveHistoryId
            ? jwDoc.receiveHistory.id(receiveHistoryId)
            : jwDoc.receiveHistory.find(h =>
                (h.grnNumber && h.grnNumber === grnNumber) ||
                (h.masterItemId && itemId && h.masterItemId.toString() === itemId?.toString()) ||
                (h.itemId && itemId && h.itemId.toString() === itemId?.toString()) ||
                (h.returningItemId && itemId && h.returningItemId.toString() === itemId?.toString()) ||
                (h.itemName && itemName && h.itemName.trim().toLowerCase() === itemName.trim().toLowerCase())
              );

          if (histItem) {
            const alreadyProcessed = (Number(histItem.acceptedQuantity) || 0) + (Number(histItem.rejectedQuantity) || 0) + (Number(histItem.reworkQuantity) || 0);
            const targetQty = Number(histItem.quantity) || 0;
            const remaining = Math.max(0, parseFloat((targetQty - alreadyProcessed).toFixed(4)));
            if (targetQty > 0 && processedQtyNum > remaining + 0.0001) {
              throw new ApiError(
                400,
                `Cannot inspect ${processedQtyNum} ${unit || "PCS"}: only ${remaining} ${unit || "PCS"} remaining pending QC on Challan #${challanNumber}`
              );
            }

            histItem.acceptedQuantity = parseFloat(((Number(histItem.acceptedQuantity) || 0) + acceptedQtyNum).toFixed(4));
            histItem.rejectedQuantity = parseFloat(((Number(histItem.rejectedQuantity) || 0) + rejectedQtyNum).toFixed(4));
            histItem.reworkQuantity = parseFloat(((Number(histItem.reworkQuantity) || 0) + reworkQtyNum).toFixed(4));
            histItem.rejectionReason = rejectionReason || defectCategory || "";

            const totalProcessed = (histItem.acceptedQuantity || 0) + (histItem.rejectedQuantity || 0) + (histItem.reworkQuantity || 0);
            if (totalProcessed + 0.0001 >= targetQty) {
              histItem.qcStatus = (histItem.rejectedQuantity > 0 || histItem.reworkQuantity > 0)
                ? (histItem.acceptedQuantity > 0 ? "Partial" : "Rejected")
                : "Passed";
            } else {
              histItem.qcStatus = "Partial";
            }
          }
        }

        await jwDoc.save(sOpts());
      }
    }

    const jwHasSec = Boolean(req.body.hasSecondaryUnit && req.body.secondaryUnit);
    const jwSecUnit = jwHasSec ? String(req.body.secondaryUnit).trim() : "";
    const jwConv = Number(req.body.conversionFactor) || 1;
    const jwPriUnit = unit || "PCS";
    const jwSelUnit = String(req.body.selectedUnit || jwPriUnit).trim();

    const createdArr = await JobWorkQC.create([{
      company: companyId,
      jobWorkChallanId,
      challanNumber,
      grnNumber,
      vendorDcNumber,
      vendorInvoiceDate,
      vendor,
      vendorName: vendorName || "Subcontractor Vendor",
      itemId,
      itemName: itemName || "Job Work Item",
      itemCode: resolvedPartNo,
      partNumber: resolvedPartNo,
      itemType: (itemType || "fg").toLowerCase(),
      processType: processType || "Conversion / Machining",
      jobWorkType: resolvedJobWorkType,
      unit: jwPriUnit,
      selectedUnit: jwSelUnit,
      hasSecondaryUnit: jwHasSec,
      secondaryUnit: jwSecUnit,
      conversionFactor: jwConv,
      quantitySent: Number(quantitySent) || 0,
      receivedQuantity: recQtyNum,
      inspectedQuantity: Number(inspectedQuantity) || processedQtyNum || recQtyNum,
      acceptedQuantity: acceptedQtyNum,
      rejectedQuantity: rejectedQtyNum,
      reworkQuantity: reworkQtyNum,
      scrapQuantity: scrapQtyNum,
      secondaryReceivedQuantity: jwHasSec ? parseFloat((recQtyNum * jwConv).toFixed(4)) : 0,
      secondaryAcceptedQuantity: jwHasSec ? parseFloat((acceptedQtyNum * jwConv).toFixed(4)) : 0,
      secondaryRejectedQuantity: jwHasSec ? parseFloat((rejectedQtyNum * jwConv).toFixed(4)) : 0,
      secondaryReworkQuantity: jwHasSec ? parseFloat((reworkQtyNum * jwConv).toFixed(4)) : 0,
      inspectionResults: Array.isArray(inspectionResults) ? inspectionResults : [],
      overallStatus: overallStatus || (rejectedQtyNum > 0 ? (acceptedQtyNum > 0 ? "Conditional" : "Rejected") : (reworkQtyNum > 0 ? "Rework" : "Accepted")),
      certificateNumber: certNumber,
      rejectionReason,
      defectCategory,
      dispositionAction: dispositionAction || (rejectedQtyNum > 0 ? "Vendor Rework / Debit Note" : "Store Inward"),
      inspector: req.user?._id || req.user?.id,
      remarks
    }], sOpts());
    const createdQc = Array.isArray(createdArr) ? createdArr[0] : createdArr;

    // ================= 2. SYNCHRONIZE RESPECTIVE STORE / WIP STOCK (ACCEPTED ONLY) =================
    if (acceptedQtyNum > 0 && itemId) {
      const resolvedType = (itemType || "fg").toLowerCase();
      const isStoreConversion = resolvedJobWorkType === "store-conversion" || resolvedJobWorkType === "inventory-conversion" || !resolvedJobWorkType;
      const isWipWorkflow = resolvedJobWorkType === "store-to-wip" || resolvedJobWorkType === "wip-to-wip";
      const isRouteCard = resolvedJobWorkType === "route-card";

      if (isStoreConversion) {
        if (resolvedType === "fg") {
          const FGInventoryMonthly = req.getModel("FGInventoryMonthly", fgInventoryMonthlySchema);
          const existingFG = await FGItem.findById(itemId).session(session || null);
          const previousStock = existingFG ? (Number(existingFG.quantity) || 0) : 0;
          const newStock = previousStock + acceptedQtyNum;

          await FGItem.findByIdAndUpdate(
            itemId,
            { $set: { quantity: newStock } },
            sOpts()
          );

          const currentDate = new Date();
          const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
          await FGInventoryMonthly.findOneAndUpdate(
            { company: companyId, fgItem: itemId, month: currentMonthStr },
            { $inc: { totalInwardQuantity: acceptedQtyNum } },
            sOpts({ new: true, upsert: true })
          );

          await recordStockTransaction(req, {
            itemType: "FGItem",
            item: itemId,
            itemName: itemName || existingFG?.name || "Finished Good",
            unit: unit || existingFG?.unit || "Nos",
            movementType: "INWARD",
            transactionCategory: "JOBWORK_QC_RELEASE_INWARD",
            quantity: acceptedQtyNum,
            previousStock,
            newStock,
            referenceDocType: "JobWorkChallan",
            referenceDocId: jobWorkChallanId,
            referenceDocNumber: challanNumber,
            recipientOrSource: vendorName || "Subcontractor Vendor",
            purpose: remarks || `Job Work QC Release to FG Store (${processType})`,
            performedBy: req.user?._id || req.user?.id,
            session,
          });
        } else if (
          resolvedType === "bo" ||
          resolvedType === "boughtout" ||
          resolvedType === "rm" ||
          resolvedType === "rawmaterial" ||
          resolvedType === "consumable" ||
          resolvedType === "consumableitem"
        ) {
          const stockItemType = (resolvedType === "consumable" || resolvedType === "consumableitem")
            ? "Consumable"
            : ((resolvedType === "bo" || resolvedType === "boughtout") ? "BoughtOut" : "RawMaterial");

          await updateInventoryStock(
            req,
            itemId,
            acceptedQtyNum,
            unit || "PCS",
            undefined,
            {
              itemType: stockItemType,
              transactionCategory: "RM_CONVERSION_INWARD",
              referenceDocType: "JobWorkChallan",
              referenceDocId: jobWorkChallanId,
              referenceDocNumber: challanNumber,
              recipientOrSource: vendorName || "Subcontractor Vendor",
              purpose: remarks || `Job Work QC Approved Inward from ${vendorName} (Challan #${challanNumber})`,
              performedBy: req.user?._id || req.user?.id,
              session,
            }
          );

          if (stockItemType !== "Consumable") {
            const currentDate = new Date();
            const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
            const RMInventoryMonthly = req.getModel("RMInventoryMonthly", rmInventoryMonthlySchema);
            await RMInventoryMonthly.findOneAndUpdate(
              { company: companyId, material: itemId, month: currentMonthStr },
              { $inc: { totalInwardQuantity: acceptedQtyNum } },
              sOpts({ new: true, upsert: true })
            );
          }
        }
      } else if (isWipWorkflow) {
        const qcItemType = (resolvedType === "rm" || resolvedType === "rawmaterial")
          ? "RawMaterial"
          : (resolvedType === "bo" || resolvedType === "boughtout"
            ? "BoughtOut"
            : (resolvedType === "consumable" || resolvedType === "consumableitem"
              ? "ConsumableItem"
              : (resolvedType === "fg" ? "FGItem" : "Component")));
        await recordStockTransaction(req, {
          itemType: qcItemType,
          item: itemId,
          itemName: itemName || "WIP Component",
          unit: unit || "Nos",
          movementType: "INWARD",
          transactionCategory: "JOBWORK_QC_WIP_RELEASE",
          quantity: acceptedQtyNum,
          previousStock: 0,
          newStock: acceptedQtyNum,
          referenceDocType: "JobWorkChallan",
          referenceDocId: jobWorkChallanId,
          referenceDocNumber: challanNumber,
          recipientOrSource: "Shopfloor Active WIP",
          purpose: remarks || `Job Work QC Release to Shopfloor Active WIP (${processType})`,
          performedBy: req.user?._id || req.user?.id,
          session,
        });
      } else if (isRouteCard && resolvedRouteCardRef?.job) {
        const jobDoc = await Job.findById(resolvedRouteCardRef.job).session(session || null);
        if (jobDoc && Array.isArray(jobDoc.processHistory)) {
          const seq = resolvedRouteCardRef.operationSequence;
          const op = jobDoc.processHistory.find((p) => p.sequence === seq || p.isJobWork);
          if (op) {
            op.status = "Completed";
            op.endTime = new Date();
            await jobDoc.save(sOpts());
          }
        }

        await recordStockTransaction(req, {
          itemType: "Component",
          item: itemId || jobWorkChallanId,
          itemName: itemName || "Route Card Component",
          unit: unit || "PCS",
          movementType: "INWARD",
          transactionCategory: "JOBWORK_QC_ROUTE_CARD_RELEASE",
          quantity: acceptedQtyNum,
          previousStock: 0,
          newStock: acceptedQtyNum,
          referenceDocType: "JobWorkChallan",
          referenceDocId: jobWorkChallanId,
          referenceDocNumber: challanNumber,
          recipientOrSource: "Shopfloor Active WIP",
          purpose: remarks || `Job Work QC Passed -> PPC Shopfloor WIP (${processType})`,
          performedBy: req.user?._id || req.user?.id,
          session,
        });
      }
    }

    // 3. Record Rejection / Rework in Stock Ledger & Move into WIP Job Work Rejection Bin
    if ((rejectedQtyNum > 0 || reworkQtyNum > 0) && itemId) {
      const totalDefect = parseFloat((rejectedQtyNum + reworkQtyNum).toFixed(4));
      await recordStockTransaction(req, {
        itemType: "Component",
        item: itemId,
        itemName: itemName || "Job Work Component",
        unit: unit || "Nos",
        movementType: "INWARD",
        transactionCategory: "JOBWORK_QC_REJECTED",
        quantity: totalDefect,
        previousStock: 0,
        newStock: totalDefect,
        sourceLocation: "Job Work Receiving Dock",
        destinationLocation: "WIP Job Work Rejection Bin",
        referenceDocType: "JobWorkChallan",
        referenceDocId: jobWorkChallanId,
        referenceDocNumber: challanNumber,
        recipientOrSource: `Subcontractor Rejection (${vendorName || "Subcontractor"})`,
        purpose: rejectionReason || defectCategory || `Returnable DC Quality Rejection (${totalDefect} ${unit || 'Nos'} held in WIP Rejection Bin)`,
        performedBy: req.user?._id || req.user?.id,
        session,
      });
    }

    return createdQc;
  });

  return res.status(201).json(new ApiResponse(201, jwQCRecord, "Job Work Quality Inspection recorded and respective stock synchronized successfully"));
});
