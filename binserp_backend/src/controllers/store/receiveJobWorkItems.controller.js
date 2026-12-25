import mongoose from "mongoose";
import { purchaseBillSchema, purchaseOrderSchema } from "../../models/purchase/index.js";
import { 
  jobWorkSchema, vendorSchema, fgItemSchema, 
  fgInventoryMonthlySchema, rmInventoryMonthlySchema 
} from "../../models/store/index.js";
import { updateInventoryStock, extractDualUomOptions } from "./updateInventoryStock.controller.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { reconcileJobWorkBilling } from "../../services/jobWorkBillingReconciler.service.js";
import { jobSchema, componentSchema } from "../../models/ppc/index.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

export const receiveJobWorkItems = async (req, res) => {
  try {
    const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
    const Vendor = req.getModel("Vendor", vendorSchema);
    const FGItem = req.getModel("FGItem", fgItemSchema);
    const Job = req.getModel("Job", jobSchema);
    const Component = req.getModel("Component", componentSchema);

    const companyId = getCompanyId(req);
    const { id } = req.params;
    let { 
      items: receivedItems,
      grnNumber: customGrnNumber,
      returnDocType = "dc",
      customerDcNumber,
      vendorDcNumber,
      vendorInvoiceDate,
      invoiceNumber,
      invoiceDate,
      pdfDocument,
      vehicleNo,
      qcRequired = false,
      qcStatus,
      remarks,
      documents = [],
      autoCreateBill = false,
      billNumber: customBillNumber,
      taxRate: customTaxRate = 18
    } = req.body;

    if (qcRequired === 'true') qcRequired = true;
    else if (qcRequired === 'false') qcRequired = false;
    else qcRequired = !!qcRequired;

    const jobWork = await JobWorkChallan.findById(id).populate("vendor");
    if (!jobWork) return res.status(404).json({ message: "Job Work Challan not found" });

    const vendorName = jobWork.vendor?.name || "Subcontractor Vendor";
    const now = new Date();
    const generatedGrnNumber = customGrnNumber || `JWGRN-${now.getFullYear()}${(now.getMonth() + 1).toString().padStart(2, '0')}${now.getDate().toString().padStart(2, '0')}-${Math.floor(1000 + Math.random() * 9000)}`;

    const isRouteCard = jobWork.jobWorkType === "route-card";
    const isStoreConversion = jobWork.jobWorkType === "store-conversion" || jobWork.jobWorkType === "inventory-conversion" || !jobWork.jobWorkType;
    const isWipWorkflow = jobWork.jobWorkType === "store-to-wip" || jobWork.jobWorkType === "wip-to-wip";

    const collectedBillItems = [];
    const cleanId = (val) => {
      if (!val) return "";
      const s = String(val).trim();
      return s.includes('_') ? s.split('_').slice(1).join('_') : s;
    };

    let createdBill = null;
    await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

    for (const recItem of receivedItems || []) {
      const { 
        itemId, 
        returningItemId, 
        quantity, 
        acceptedQuantity, 
        rejectedQuantity, 
        reworkQuantity, 
        rejectionReason, 
        batchNumber 
      } = recItem;

      const qtyNum = Number(quantity) || 0;
      if (qtyNum <= 0) continue;

      const rawItemId = itemId ? String(itemId).trim() : "";
      const rawRetId = returningItemId ? String(returningItemId).trim() : "";
      const cItemId = cleanId(itemId);
      const cRetId = cleanId(returningItemId);

      let matchedItemName = "Returned Item";
      let targetItemDoc = null;
      let targetItemType = "fg";
      let matchedItemRate = 0;
      let matchedItemUnit = "PCS";
      let matchedPrimaryUnit = "PCS";
      let matchedDualUomMeta = null;

      // 1. Locate returning item and update inward counters on Challan
      if (jobWork.operationMode === "assembly") {
        let matchedGrp = null;
        if (Array.isArray(jobWork.assemblyGroups) && jobWork.assemblyGroups.length > 0) {
          matchedGrp = jobWork.assemblyGroups.find(g => 
            String(g._id) === String(cRetId || cItemId) ||
            String(g.assemblyOutputItem?._id) === String(cRetId || cItemId) ||
            String(g.assemblyOutputItem?.item) === String(cRetId || cItemId) ||
            String(g._id) === String(rawRetId || rawItemId) ||
            String(g.assemblyOutputItem?._id) === String(rawRetId || rawItemId) ||
            String(g.assemblyOutputItem?.item) === String(rawRetId || rawItemId)
          );
        }

        if (matchedGrp && matchedGrp.assemblyOutputItem) {
          const out = matchedGrp.assemblyOutputItem;
          matchedItemName = out.itemName || matchedItemName;
          targetItemDoc = out.item;
          targetItemType = (out.itemType || "fg").toLowerCase();
          matchedItemRate = Number(out.processRate) || 0;
          const isOutSec = Boolean(out.hasSecondaryUnit && out.secondaryUnit && out.selectedUnit === out.secondaryUnit);
          matchedPrimaryUnit = out.receivingUnit || out.unit || "PCS";
          matchedItemUnit = isOutSec ? out.secondaryUnit : matchedPrimaryUnit;
          if (out.hasSecondaryUnit) {
            matchedDualUomMeta = {
              hasSecondaryUnit: true,
              secondaryUnit: out.secondaryUnit || "",
              conversionFactor: Number(out.conversionFactor) || 1,
              isSecSelected: isOutSec,
            };
          }

          if (isOutSec) {
            out.secondaryQuantityReceived = (out.secondaryQuantityReceived || 0) + qtyNum;
            const factor = Number(out.conversionFactor) || 1;
            out.quantityReceived = (out.quantityReceived || 0) + (qtyNum / factor);
            const targetSec = Number(out.secondaryQuantityToBeReceived) || (Number(out.quantityToBeReceived || 0) * factor);
            if (out.secondaryQuantityReceived >= targetSec) {
              out.status = "Completed";
            } else {
              out.status = "Partial";
            }
          } else {
            out.quantityReceived = (out.quantityReceived || 0) + qtyNum;
            if (out.hasSecondaryUnit && out.secondaryUnit) {
              out.secondaryQuantityReceived = (out.secondaryQuantityReceived || 0) + (qtyNum * (Number(out.conversionFactor) || 1));
            }
            if (out.quantityReceived >= (out.quantityToBeReceived || 0)) {
              out.status = "Completed";
            } else {
              out.status = "Partial";
            }
          }

          const isGrpComplete = matchedGrp.assemblyOutputItem.status === "Completed";
          (matchedGrp.items || []).forEach(it => {
            it.quantityReceived = (it.quantityReceived || 0) + qtyNum;
            if (it.hasSecondaryUnit && it.secondaryUnit) {
              const itConv = Number(it.conversionFactor) || 1;
              it.secondaryQuantityReceived = isGrpComplete
                ? (Number(it.secondaryQuantitySent) || parseFloat(((Number(it.quantitySent) || 0) * itConv).toFixed(4)))
                : parseFloat(((it.quantityReceived || 0) * itConv).toFixed(4));
            }
            it.status = isGrpComplete ? "Completed" : "Partial";
          });

          // Also advance root items status if this was the group's items
          const allGroupsComplete = jobWork.assemblyGroups.every(
            g => g.assemblyOutputItem?.status === "Completed" || 
                 (g.assemblyOutputItem?.quantityReceived || 0) >= (g.assemblyOutputItem?.quantityToBeReceived || 0)
          );
          jobWork.items.forEach(it => {
            if (allGroupsComplete) it.status = "Completed";
          });

          // Sync first group with legacy assemblyOutputItem if present
          if (jobWork.assemblyOutputItem && String(jobWork.assemblyGroups[0]?._id) === String(matchedGrp._id)) {
            jobWork.assemblyOutputItem.quantityReceived = matchedGrp.assemblyOutputItem.quantityReceived;
            jobWork.assemblyOutputItem.secondaryQuantityReceived = matchedGrp.assemblyOutputItem.secondaryQuantityReceived;
            jobWork.assemblyOutputItem.status = matchedGrp.assemblyOutputItem.status;
          }
        } else if (jobWork.assemblyOutputItem) {
          const out = jobWork.assemblyOutputItem;
          matchedItemName = out.itemName || matchedItemName;
          targetItemDoc = out.item;
          targetItemType = (out.itemType || "fg").toLowerCase();
          matchedItemRate = Number(out.processRate) || 0;
          const isOutSec = Boolean(out.hasSecondaryUnit && out.secondaryUnit && out.selectedUnit === out.secondaryUnit);
          matchedPrimaryUnit = out.receivingUnit || out.unit || "PCS";
          matchedItemUnit = isOutSec ? out.secondaryUnit : matchedPrimaryUnit;
          if (out.hasSecondaryUnit) {
            matchedDualUomMeta = {
              hasSecondaryUnit: true,
              secondaryUnit: out.secondaryUnit || "",
              conversionFactor: Number(out.conversionFactor) || 1,
              isSecSelected: isOutSec,
            };
          }

          if (isOutSec) {
            out.secondaryQuantityReceived = (out.secondaryQuantityReceived || 0) + qtyNum;
            const factor = Number(out.conversionFactor) || 1;
            out.quantityReceived = (out.quantityReceived || 0) + (qtyNum / factor);
            const targetSec = Number(out.secondaryQuantityToBeReceived) || (Number(out.quantityToBeReceived || 0) * factor);
            if (out.secondaryQuantityReceived >= targetSec) {
              out.status = "Completed";
            } else {
              out.status = "Partial";
            }
          } else {
            out.quantityReceived = (out.quantityReceived || 0) + qtyNum;
            if (out.hasSecondaryUnit && out.secondaryUnit) {
              out.secondaryQuantityReceived = (out.secondaryQuantityReceived || 0) + (qtyNum * (Number(out.conversionFactor) || 1));
            }
            if (out.quantityReceived >= (out.quantityToBeReceived || 0)) {
              out.status = "Completed";
            } else {
              out.status = "Partial";
            }
          }

          // Also advance sent items status in proportion or mark completed if output is completed
          const isComplete = jobWork.assemblyOutputItem.status === "Completed";
          jobWork.items.forEach(it => {
            it.quantityReceived = (it.quantityReceived || 0) + qtyNum;
            if (it.hasSecondaryUnit && it.secondaryUnit) {
              const itConv = Number(it.conversionFactor) || 1;
              it.secondaryQuantityReceived = isComplete
                ? (Number(it.secondaryQuantitySent) || parseFloat(((Number(it.quantitySent) || 0) * itConv).toFixed(4)))
                : parseFloat(((it.quantityReceived || 0) * itConv).toFixed(4));
            }
            it.status = isComplete ? "Completed" : "Partial";
          });
        }
      } else {
        for (const jwItem of jobWork.items) {
          if (jwItem.returningItems && jwItem.returningItems.length > 0) {
            let retDoc = (cRetId || cItemId) && mongoose.Types.ObjectId.isValid(cRetId || cItemId) 
              ? jwItem.returningItems.id(cRetId || cItemId) 
              : null;
            if (!retDoc) {
              retDoc = jwItem.returningItems.find(r => 
                String(r._id) === String(cRetId || cItemId) ||
                String(r.receivedItem) === String(cRetId || cItemId) ||
                String(r._id) === String(rawRetId || rawItemId) ||
                String(r.receivedItem) === String(rawRetId || rawItemId)
              );
            }
            if (retDoc) {
              matchedItemName = retDoc.receivedItemName || jwItem.itemName || matchedItemName;
              targetItemDoc = retDoc.receivedItem;
              targetItemType = (retDoc.receivedItemType || "fg").toLowerCase();
              matchedItemRate = Number(retDoc.processRate != null ? retDoc.processRate : (jwItem.processRate || 0)) || 0;
              const isRetSec = Boolean(retDoc.hasSecondaryUnit && retDoc.secondaryUnit && retDoc.selectedUnit === retDoc.secondaryUnit);
              matchedPrimaryUnit = retDoc.receivingUnit || jwItem.unit || "PCS";
              matchedItemUnit = isRetSec ? retDoc.secondaryUnit : matchedPrimaryUnit;
              if (retDoc.hasSecondaryUnit) {
                matchedDualUomMeta = {
                  hasSecondaryUnit: true,
                  secondaryUnit: retDoc.secondaryUnit || "",
                  conversionFactor: Number(retDoc.conversionFactor) || 1,
                  isSecSelected: isRetSec,
                };
              }

              if (isRetSec) {
                retDoc.secondaryQuantityReceived = (retDoc.secondaryQuantityReceived || 0) + qtyNum;
                const factor = Number(retDoc.conversionFactor) || 1;
                retDoc.quantityReceived = (retDoc.quantityReceived || 0) + (qtyNum / factor);
                const targetSec = Number(retDoc.secondaryQuantityToBeReceived) || (Number(retDoc.quantityToBeReceived != null ? retDoc.quantityToBeReceived : jwItem.quantitySent) * factor);
                if (retDoc.secondaryQuantityReceived >= targetSec) {
                  retDoc.status = "Completed";
                } else {
                  retDoc.status = "Partial";
                }
              } else {
                retDoc.quantityReceived = (retDoc.quantityReceived || 0) + qtyNum;
                if (retDoc.hasSecondaryUnit && retDoc.secondaryUnit) {
                  retDoc.secondaryQuantityReceived = (retDoc.secondaryQuantityReceived || 0) + (qtyNum * (Number(retDoc.conversionFactor) || 1));
                }
                const targetQty = Number(retDoc.quantityToBeReceived != null ? retDoc.quantityToBeReceived : jwItem.quantitySent) || 0;
                if (retDoc.quantityReceived >= targetQty) {
                  retDoc.status = "Completed";
                } else {
                  retDoc.status = "Partial";
                }
              }

              const allRetCompleted = jwItem.returningItems.every(
                r => r.status === "Completed" || (r.quantityReceived || 0) >= r.quantityToBeReceived
              );
              const receivedPriDelta = isRetSec ? (qtyNum / (Number(retDoc.conversionFactor) || 1)) : qtyNum;
              jwItem.quantityReceived = (jwItem.quantityReceived || 0) + receivedPriDelta;
              if (jwItem.hasSecondaryUnit && jwItem.secondaryUnit) {
                const jwConv = Number(jwItem.conversionFactor) || 1;
                jwItem.secondaryQuantityReceived = allRetCompleted
                  ? (Number(jwItem.secondaryQuantitySent) || parseFloat(((Number(jwItem.quantitySent) || 0) * jwConv).toFixed(4)))
                  : parseFloat(((jwItem.quantityReceived || 0) * jwConv).toFixed(4));
              }
              jwItem.status = allRetCompleted ? "Completed" : "Partial";
              break;
            }
          }

          if (String(jwItem._id) === String(cItemId) || String(jwItem.item) === String(cItemId) || String(jwItem._id) === String(rawItemId) || String(jwItem.item) === String(rawItemId)) {
            matchedItemName = jwItem.itemName || matchedItemName;
            targetItemDoc = jwItem.receivedItem || jwItem.item;
            targetItemType = (jwItem.receivedItemType || jwItem.itemType || "fg").toLowerCase();
            matchedItemRate = Number(jwItem.processRate) || 0;
            matchedPrimaryUnit = jwItem.receivingUnit || jwItem.unit || "PCS";
            matchedItemUnit = matchedPrimaryUnit;
            if (jwItem.hasSecondaryUnit) {
              matchedDualUomMeta = {
                hasSecondaryUnit: true,
                secondaryUnit: jwItem.secondaryUnit || "",
                conversionFactor: Number(jwItem.conversionFactor) || 1,
                isSecSelected: Boolean(jwItem.secondaryUnit && jwItem.selectedUnit === jwItem.secondaryUnit),
              };
            }

            const isJwSec = Boolean(jwItem.hasSecondaryUnit && jwItem.secondaryUnit && jwItem.selectedUnit === jwItem.secondaryUnit);
            const jwConv = Number(jwItem.conversionFactor) || 1;
            if (isJwSec) {
              jwItem.secondaryQuantityReceived = (jwItem.secondaryQuantityReceived || 0) + qtyNum;
              jwItem.quantityReceived = (jwItem.quantityReceived || 0) + parseFloat((qtyNum / jwConv).toFixed(4));
            } else {
              jwItem.quantityReceived = (jwItem.quantityReceived || 0) + qtyNum;
              if (jwItem.hasSecondaryUnit && jwItem.secondaryUnit) {
                jwItem.secondaryQuantityReceived = (jwItem.secondaryQuantityReceived || 0) + parseFloat((qtyNum * jwConv).toFixed(4));
              }
            }
            const targetQty = jwItem.quantityToBeReceived || jwItem.quantitySent;
            if (jwItem.quantityReceived >= targetQty) {
              jwItem.status = "Completed";
            } else {
              jwItem.status = "Partial";
            }
            break;
          }
        }
      }

      // Allow user-edited rate from Return Inward modal to override default Challan rate
      const submittedRate =
        recItem.rate !== undefined && recItem.rate !== null && recItem.rate !== ""
          ? Number(recItem.rate)
          : recItem.processRate !== undefined && recItem.processRate !== null && recItem.processRate !== ""
          ? Number(recItem.processRate)
          : undefined;
      if (submittedRate !== undefined && !isNaN(submittedRate) && submittedRate >= 0) {
        matchedItemRate = submittedRate;
      }

      // 2. STOCK UPDATE LOGIC:
      // If QC is required: hold in QC Pending state, DO NOT increment available stock yet!
      // If QC is not required: immediately increment available stock.
      if (!qcRequired) {
        // QC SKIPPED: Direct Stock Release
        const directAcceptedQty = Number(acceptedQuantity !== undefined ? acceptedQuantity : qtyNum) || qtyNum;
        const dualConv = matchedDualUomMeta?.conversionFactor || 1;
        const primaryAcceptedQty = matchedDualUomMeta?.isSecSelected
          ? parseFloat((directAcceptedQty / dualConv).toFixed(4))
          : directAcceptedQty;
        const secondaryAcceptedQty = matchedDualUomMeta?.hasSecondaryUnit
          ? (matchedDualUomMeta.isSecSelected ? directAcceptedQty : parseFloat((directAcceptedQty * dualConv).toFixed(4)))
          : 0;

        if (isStoreConversion) {
          if (targetItemType === "bo" || targetItemType === "rm" || targetItemType === "consumable") {
            if (targetItemDoc && mongoose.Types.ObjectId.isValid(targetItemDoc)) {
              const stockItemType = targetItemType === "bo" ? "BoughtOut" : (targetItemType === "consumable" ? "Consumable" : "RawMaterial");
              await updateInventoryStock(
                req,
                targetItemDoc,
                primaryAcceptedQty,
                matchedPrimaryUnit || "PCS",
                undefined,
                extractDualUomOptions(
                  matchedDualUomMeta ? { ...matchedDualUomMeta, secondaryQuantity: secondaryAcceptedQty } : null,
                  {
                    itemType: stockItemType,
                    transactionCategory: "RM_CONVERSION_INWARD",
                    referenceDocType: "GRN",
                    referenceDocId: jobWork._id,
                    referenceDocNumber: generatedGrnNumber,
                    recipientOrSource: vendorName,
                    purpose: `RM Conversion Direct Inward from ${vendorName} (Challan #${jobWork.challanNumber})`,
                    performedBy: req.user?.id || req.user?._id,
                  }
                )
              );

              const currentDate = new Date();
              const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
              const RMInventoryMonthly = req.getModel('RMInventoryMonthly', rmInventoryMonthlySchema);
              try {
                await RMInventoryMonthly.findOneAndUpdate(
                  { company: companyId, material: targetItemDoc, month: currentMonthStr },
                  { $inc: { totalInwardQuantity: primaryAcceptedQty } },
                  { new: true, upsert: true }
                );
              } catch (mErr) {
                console.error("Error updating RM monthly inward quantity on JW GRN:", mErr);
              }
            }
          } else {
            // FG Item Direct Inward (atomic $inc)
            if (targetItemDoc && mongoose.Types.ObjectId.isValid(targetItemDoc)) {
              const fgDoc = await FGItem.findById(targetItemDoc);
              if (fgDoc) {
                const previousStock = fgDoc.quantity || 0;
                const updatedFg = await FGItem.findByIdAndUpdate(
                  targetItemDoc,
                  { $inc: { quantity: primaryAcceptedQty } },
                  sOpts({ new: true })
                );
                const newStock = updatedFg ? (updatedFg.quantity || 0) : (previousStock + primaryAcceptedQty);

                const currentDate = new Date();
                const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
                const FGInventoryMonthly = req.getModel('FGInventoryMonthly', fgInventoryMonthlySchema);
                
                try {
                  await FGInventoryMonthly.findOneAndUpdate(
                    { company: companyId, fgItem: targetItemDoc, month: currentMonthStr },
                    { $inc: { totalInwardQuantity: directAcceptedQty } },
                    { new: true, upsert: true }
                  );
                } catch (mErr) {
                  console.error("Error updating FG monthly inward quantity on JW GRN:", mErr);
                }

                await recordStockTransaction(req, {
                  itemType: "FGItem",
                  item: targetItemDoc,
                  itemName: matchedItemName,
                  unit: fgDoc.unit || "Nos",
                  movementType: "INWARD",
                  transactionCategory: "JOB_WORK_FG_INWARD",
                  quantity: directAcceptedQty,
                  previousStock,
                  newStock,
                  referenceDocType: "JobWorkChallan",
                  referenceDocId: jobWork._id,
                  referenceDocNumber: generatedGrnNumber,
                  recipientOrSource: vendorName,
                  purpose: `Job Work FG Return Direct Inward to Main Store (Challan #${jobWork.challanNumber})`,
                  performedBy: req.user?.id || req.user?._id,
                });
              }
            }
          }
        } else if (isWipWorkflow) {
          // Direct WIP Release: Returns directly back into Shopfloor WIP (WIP stock is tracked in Shopfloor WIP without mutating warehouse stock)
          await recordStockTransaction(req, {
            itemType: (targetItemType === "rm" || targetItemType === "rawmaterial") ? "RawMaterial" : (targetItemType === "bo" || targetItemType === "boughtout" ? "BoughtOut" : (targetItemType === "fg" ? "FGItem" : "Component")),
            item: targetItemDoc || jobWork._id,
            itemName: matchedItemName,
            unit: matchedItemUnit || "PCS",
            movementType: "INWARD",
            transactionCategory: "JOB_WORK_WIP_RETURN",
            quantity: directAcceptedQty,
            previousStock: 0,
            newStock: directAcceptedQty,
            referenceDocType: "JobWorkChallan",
            referenceDocId: jobWork._id,
            referenceDocNumber: jobWork.challanNumber,
            recipientOrSource: `Shopfloor Active WIP (${jobWork.mrpNumber || 'In-Process'})`,
            purpose: `Returned to Shopfloor WIP under MRP ${jobWork.mrpNumber || 'Production'} from ${vendorName}`,
            performedBy: req.user?.id || req.user?._id,
          });
        } else if (isRouteCard) {
          // Route-Card Subcontracting direct release
          try {
            const jobId = jobWork.routeCardRef?.job;
            if (jobId && mongoose.Types.ObjectId.isValid(jobId)) {
              const jobDoc = await Job.findById(jobId);
              if (jobDoc && Array.isArray(jobDoc.processHistory)) {
                const seq = jobWork.routeCardRef?.operationSequence;
                const op = jobDoc.processHistory.find((p) => p.sequence === seq || p.isJobWork);
                if (op) {
                  op.status = "Completed";
                  op.endTime = now;
                  await jobDoc.save();
                }
              }
            }
          } catch (jobErr) {
            console.error("Error updating PPC Job processHistory for Job Work return:", jobErr);
          }

          await recordStockTransaction(req, {
            itemType: "Component",
            item: targetItemDoc && mongoose.Types.ObjectId.isValid(targetItemDoc) ? targetItemDoc : jobWork._id,
            itemName: matchedItemName,
            unit: "PCS",
            movementType: "INWARD",
            transactionCategory: "JOB_WORK_RETURN_INWARD",
            quantity: directAcceptedQty,
            previousStock: 0,
            newStock: directAcceptedQty,
            referenceDocType: "JobWorkChallan",
            referenceDocId: jobWork._id,
            referenceDocNumber: generatedGrnNumber,
            recipientOrSource: "Shop Floor Production Line",
            purpose: `PPC Route-Card Subcontracting Direct Return (Challan #${jobWork.challanNumber})`,
            performedBy: req.user?.id || req.user?._id,
          });
        }
      } else {
        // QC REQUIRED: Log Pending Quality Inward (Does NOT touch available stock)
        await recordStockTransaction(req, {
          itemType: targetItemType === "fg" ? "FGItem" : (targetItemType === "bo" || targetItemType === "rm" ? "RawMaterial" : "Component"),
          item: targetItemDoc && mongoose.Types.ObjectId.isValid(targetItemDoc) ? targetItemDoc : jobWork._id,
          itemName: matchedItemName,
          unit: "PCS",
          movementType: "INWARD",
          transactionCategory: "JOB_WORK_QC_PENDING_INWARD",
          quantity: qtyNum,
          previousStock: 0,
          newStock: 0,
          referenceDocType: "JobWorkChallan",
          referenceDocId: jobWork._id,
          referenceDocNumber: generatedGrnNumber,
          recipientOrSource: vendorName,
          purpose: `Job Work Return Awaiting QC Inspection (Challan #${jobWork.challanNumber})`,
          performedBy: req.user?.id || req.user?._id,
        });
      }

      // 3. Record Inward Entry in receiveHistory
      if (!jobWork.receiveHistory) jobWork.receiveHistory = [];

      const effectiveDcNumber = customerDcNumber || vendorDcNumber || "";
      const effectiveDcDate = vendorInvoiceDate ? new Date(vendorInvoiceDate) : undefined;
      const effectiveInvDate = invoiceDate ? new Date(invoiceDate) : undefined;

      const formattedPdf = (pdfDocument && pdfDocument.url) ? {
        url: pdfDocument.url,
        filename: pdfDocument.filename || "return_document.pdf",
        fileType: pdfDocument.fileType || "application/pdf",
        sizeKb: Number(pdfDocument.sizeKb) || 0
      } : undefined;

      let mergedDocs = Array.isArray(documents) ? [...documents] : [];
      if (formattedPdf && !mergedDocs.some(d => d.url === formattedPdf.url)) {
        mergedDocs.unshift({
          url: formattedPdf.url,
          filename: formattedPdf.filename,
          fileType: formattedPdf.fileType
        });
      }
      
      collectedBillItems.push({
        itemId,
        targetItemDoc,
        targetItemType,
        matchedItemName,
        matchedItemRate,
        matchedItemUnit,
        qtyNum
      });

      jobWork.receiveHistory.push({
        date: now,
        grnNumber: generatedGrnNumber,
        returnDocType: returnDocType || "dc",
        customerDcNumber: effectiveDcNumber,
        vendorDcNumber: effectiveDcNumber,
        vendorInvoiceDate: effectiveDcDate,
        invoiceNumber: invoiceNumber || "",
        invoiceDate: effectiveInvDate,
        pdfDocument: formattedPdf,
        vehicleNo: vehicleNo || "",
        itemId: itemId,
        returningItemId: returningItemId || undefined,
        masterItemId: (targetItemDoc && mongoose.Types.ObjectId.isValid(targetItemDoc)) ? targetItemDoc : undefined,
        itemName: matchedItemName,
        quantity: qtyNum,
        rate: matchedItemRate,
        amount: qtyNum * matchedItemRate,
        acceptedQuantity: qcRequired ? 0 : qtyNum,
        rejectedQuantity: 0,
        reworkQuantity: 0,
        rejectionReason: rejectionReason || "",
        qcRequired: qcRequired,
        qcStatus: qcRequired ? "Pending" : "Skipped",
        batchNumber: batchNumber || "",
        documents: mergedDocs,
        photos: (req.body.photos && Array.isArray(req.body.photos)) ? req.body.photos : [],
        remarks: remarks || "",
        receivedBy: req.user?.id || req.user?._id
      });
    }

    // Update Main Job Work Status
    let anyPending = false;
    if (jobWork.operationMode === "assembly") {
      if (Array.isArray(jobWork.assemblyGroups) && jobWork.assemblyGroups.length > 0) {
        anyPending = jobWork.assemblyGroups.some(
          g => g.assemblyOutputItem?.status !== "Completed" && 
               (g.assemblyOutputItem?.quantityReceived || 0) < (g.assemblyOutputItem?.quantityToBeReceived || 0)
        );
      } else if (jobWork.assemblyOutputItem) {
        anyPending = jobWork.assemblyOutputItem.status !== "Completed" && 
                     (jobWork.assemblyOutputItem.quantityReceived || 0) < jobWork.assemblyOutputItem.quantityToBeReceived;
      }
    } else {
      anyPending = jobWork.items.some(i => i.status !== "Completed");
    }
    jobWork.status = anyPending ? "Partial" : "Closed";

    // Auto-create Job Work Service Bill ONLY when return comes with an Invoice (invoice / both) and user opted in (NEVER for DC-only)
    const hasInvoiceDoc =
      (returnDocType === "invoice" || returnDocType === "both") &&
      Boolean(String(invoiceNumber || "").trim());
    const shouldCreateBill =
      hasInvoiceDoc && Boolean(autoCreateBill === true || autoCreateBill === "true");

    if (shouldCreateBill && collectedBillItems.length > 0) {
      try {
        const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
        const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);

        // Resolve linked Job Work PO (by poId, poNumber, jobWorkChallan._id, or challanNumber)
        const poLookupOr = [];
        const requestedPoId = req.body.poId && mongoose.Types.ObjectId.isValid(String(req.body.poId)) ? req.body.poId : null;
        const requestedPoNum = String(req.body.poNumber || jobWork.poNumber || "").trim();
        if (requestedPoId) poLookupOr.push({ _id: requestedPoId });
        if (requestedPoNum) poLookupOr.push({ poNumber: requestedPoNum });
        poLookupOr.push({ jobWorkChallan: jobWork._id });
        if (jobWork.challanNumber) poLookupOr.push({ challanNumber: jobWork.challanNumber });

        const linkedPO = poLookupOr.length > 0
          ? await PurchaseOrder.findOne({
              company: companyId,
              poType: "jobwork",
              $or: poLookupOr,
            })
          : null;

        const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
        const randomSuffix = Math.floor(1000 + Math.random() * 9000);
        const finalBillNumber = (customBillNumber || "").trim() || `JWBILL-${todayStr}-${randomSuffix}`;
        const taxPct = Number(customTaxRate) >= 0 ? Number(customTaxRate) : 18;

        const billLineItems = collectedBillItems.map(it => {
          let effectiveRate = Number(it.matchedItemRate || 0);
          if (effectiveRate <= 0 && linkedPO && Array.isArray(linkedPO.items)) {
            const normName = String(it.matchedItemName || "").trim().toLowerCase();
            const poMatch =
              linkedPO.items.find((pi) => String(pi.materialName || "").trim().toLowerCase() === normName) ||
              (linkedPO.items.length === 1 ? linkedPO.items[0] : null);
            if (poMatch && Number(poMatch.rate || 0) > 0) {
              effectiveRate = Number(poMatch.rate);
            }
          }
          const lineAmt = Number(((it.qtyNum || 0) * effectiveRate).toFixed(2));
          const lineTax = Number(((lineAmt * taxPct) / 100).toFixed(2));
          return {
            material: (it.targetItemType === 'rm' || it.targetItemType === 'bo') && mongoose.Types.ObjectId.isValid(it.targetItemDoc) ? it.targetItemDoc : undefined,
            materialName: it.matchedItemName,
            serviceName: jobWork.purpose || jobWork.natureOfProcess || "Job Work Service",
            processType: jobWork.purpose || jobWork.natureOfProcess || "",
            processNote: remarks || "",
            description: it.matchedItemName,
            quantity: it.qtyNum,
            unit: it.matchedItemUnit || "PCS",
            rate: effectiveRate,
            amount: lineAmt,
            taxRate: taxPct,
            taxAmount: lineTax,
            sourceChallanId: jobWork._id,
            sourceChallanNumber: jobWork.challanNumber || "",
            sourcePoId: linkedPO?._id || undefined,
            sourcePoNumber: linkedPO?.poNumber || requestedPoNum || "",
          };
        });

        const subtotal = Number(billLineItems.reduce((sum, item) => sum + (item.amount || 0), 0).toFixed(2));
        const totalTax = Number(billLineItems.reduce((sum, item) => sum + (item.taxAmount || 0), 0).toFixed(2));
        const grandTotal = Math.round((subtotal + totalTax) * 100) / 100;
        const resolvedPoNumber = linkedPO?.poNumber || requestedPoNum || "";
        const resolvedPoRef = linkedPO?._id ? String(linkedPO._id) : "";

        const billDateVal = invoiceDate && !isNaN(new Date(invoiceDate).getTime()) ? new Date(invoiceDate) : now;
        const rawCreatorId = req.user?.id || req.user?._id;
        const validCreatorId = rawCreatorId && mongoose.Types.ObjectId.isValid(String(rawCreatorId)) ? rawCreatorId : undefined;

        createdBill = new PurchaseBill({
          company: companyId,
          billNumber: finalBillNumber,
          supplierInvoiceNumber: String(invoiceNumber).trim(),
          date: billDateVal,
          vendor: jobWork.vendor?._id || jobWork.vendor,
          vendorName: vendorName,
          vendorAddress: jobWork.vendor?.address || "",
          vendorGst: jobWork.vendor?.gstNumber || jobWork.vendor?.gstin || "",
          poNumber: resolvedPoNumber,
          poReference: resolvedPoRef,
          poReferences: linkedPO?._id ? [linkedPO._id] : [],
          poNumbers: resolvedPoNumber ? [resolvedPoNumber] : [],
          billType: "job-work-service",
          serviceCategory: jobWork.purpose || jobWork.natureOfProcess || "Job Work Service",
          jobWorkChallan: jobWork._id,
          jobWorkChallanNumber: jobWork.challanNumber,
          jobWorkChallans: [jobWork._id],
          jobWorkChallanNumbers: jobWork.challanNumber ? [jobWork.challanNumber] : [],
          jobWorkGrnNumber: generatedGrnNumber,
          items: billLineItems,
          subtotal,
          taxRate: taxPct,
          taxAmount: totalTax,
          totalTax,
          grandTotal,
          netPayableAmount: grandTotal,
          balanceAmount: grandTotal,
          paymentTerms: "30 Days Net",
          creditDays: 30,
          remarks: remarks || `Auto-created from Job Work Return Challan #${jobWork.challanNumber}${resolvedPoNumber ? ` / PO #${resolvedPoNumber}` : ""}`,
          ...(validCreatorId ? { createdBy: validCreatorId } : {}),
          createdByName: req.user?.name || req.user?.username || "User",
        });
        await createdBill.save(sOpts());

        if (Array.isArray(jobWork.receiveHistory)) {
          for (const h of jobWork.receiveHistory) {
            if (h.grnNumber === generatedGrnNumber) {
              h.billId = createdBill._id;
              h.billNumber = createdBill.billNumber;
            }
          }
        }
      } catch (billErr) {
        console.error("Auto-create PurchaseBill error during Job Work return:", billErr);
      }
    }

    await jobWork.save(sOpts());
    });

    // Bidirectional reconciliation of Job Work Challan + linked Job Work PO after auto-bill creation
    if (createdBill) {
      try {
        const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
        const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
        await reconcileJobWorkBilling({
          PurchaseBill,
          JobWorkChallan,
          PurchaseOrder,
          companyId,
          challanIds: [jobWork._id],
          challanNumbers: [jobWork.challanNumber].filter(Boolean),
          poIds: createdBill.poReferences || [],
          poNumbers: createdBill.poNumbers || [jobWork.poNumber].filter(Boolean),
          actorName: req.user?.name || req.user?.username || "User",
        });
      } catch (recErr) {
        console.error("Error reconciling Job Work PO/Challan status after return bill:", recErr);
      }
    }

    res.status(200).json({
      message: qcRequired 
        ? "Job Work Inward Receipt created and queued for Quality QC inspection" 
        : "Job Work Return GRN processed & stock updated successfully",
      grnNumber: generatedGrnNumber,
      createdBill,
      jobWork
    });

  } catch (error) {
    console.error("Receive JobWork GRN Error:", error);
    res.status(500).json({ message: error.message || "Failed to process WIP Return GRN" });
  }
};
