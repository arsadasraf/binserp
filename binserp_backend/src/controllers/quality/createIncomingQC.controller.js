import { QualityMasterSchema, IncomingQCSchema, ProcessQCSchema } from "../../models/quality/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { updateInventoryStock } from "../store/index.js";
import { extractDualUomOptions } from "../store/updateInventoryStock.controller.js";
import { grnSchema, inventorySchema } from "../../models/store/index.js";
import { componentSchema, jobSchema } from "../../models/ppc/index.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
import { signPhotos } from "../../utils/s3.js";

// --- Master Management (Standards) ---

export const createIncomingQC = asyncHandler(async (req, res) => {
    if (!req.company?._id && !req.user?.company) {
        throw new ApiError(400, "Company ID is missing from request context");
    }

    const companyId = req.company?._id || req.user?.company;

    const {
        materialName, receivedQuantity, inspectedQuantity,
        acceptedQuantity, rejectedQuantity, overallStatus,
        rejectionReason, remarks
    } = req.body;

    if (!materialName || receivedQuantity === undefined) {
        throw new ApiError(400, "Material Name and Received Quantity are required");
    }

    const accQty = Math.max(0, Number(acceptedQuantity) || 0);
    const rejQty = Math.max(0, Number(rejectedQuantity) || 0);
    const processedQty = parseFloat((accQty + rejQty).toFixed(4));

    if (processedQty <= 0) {
        throw new ApiError(400, "Accepted Quantity + Rejected Quantity must be greater than 0");
    }

    const IncomingQC = req.getModel("IncomingQC", IncomingQCSchema);

    const incoming = await withAcidTransaction(req, async (session) => {
        const sOpts = (extra = {}) => sessionOpts(session, extra);

        let grn = null;
        let itemIndex = -1;
        let grnItem = null;

        // 1. Validate GRN & Over-Inspection Guard BEFORE writing any records
        if (req.body.grnId && req.body.grnItemId) {
            const GRN = req.getModel("GRN", grnSchema);
            grn = await GRN.findById(req.body.grnId).session(session || null);

            if (grn) {
                itemIndex = grn.items.findIndex(item => item._id.toString() === String(req.body.grnItemId));
                if (itemIndex > -1) {
                    grnItem = grn.items[itemIndex];
                    const targetQty = Number(grnItem.receivedQuantity || grnItem.quantity || 0);
                    const alreadyProcessed = (Number(grnItem.acceptedQuantity) || 0) + (Number(grnItem.rejectedQuantity) || 0);
                    const remainingPending = Math.max(0, parseFloat((targetQty - alreadyProcessed).toFixed(4)));

                    if (targetQty > 0 && processedQty > remainingPending + 0.0001) {
                        throw new ApiError(
                            400,
                            `Cannot inspect ${processedQty} ${grnItem.unit || "PCS"}: only ${remainingPending} ${grnItem.unit || "PCS"} remaining pending QC on GRN #${grn.grnNumber}`
                        );
                    }
                }
            }
        }

        // 2. Resolve Dual-UOM & selectedUnit metadata from GRN item (or request body fallback)
        const resolvedUnit = grnItem?.unit || req.body.unit || "PCS";
        const resolvedHasSec = Boolean((grnItem?.hasSecondaryUnit && grnItem?.secondaryUnit) || (req.body.hasSecondaryUnit && req.body.secondaryUnit));
        const resolvedSecUnit = resolvedHasSec ? String(grnItem?.secondaryUnit || req.body.secondaryUnit || "").trim() : "";
        const resolvedConv = Number(grnItem?.conversionFactor || req.body.conversionFactor) || 1;
        const resolvedSelUnit = String(grnItem?.selectedUnit || req.body.selectedUnit || resolvedUnit).trim();
        const recQtyNum = Number(receivedQuantity) || processedQty;
        const secRecQty = resolvedHasSec ? (Number(req.body.secondaryReceivedQuantity) || parseFloat((recQtyNum * resolvedConv).toFixed(4))) : 0;
        const secAccQtyReport = resolvedHasSec ? (Number(req.body.secondaryAcceptedQuantity) || parseFloat((accQty * resolvedConv).toFixed(4))) : 0;
        const secRejQtyReport = resolvedHasSec ? (Number(req.body.secondaryRejectedQuantity) || parseFloat((rejQty * resolvedConv).toFixed(4))) : 0;

        // Create Incoming QC Report atomically
        const createdArr = await IncomingQC.create([{
            company: companyId,
            ...req.body,
            unit: resolvedUnit,
            selectedUnit: resolvedSelUnit,
            hasSecondaryUnit: resolvedHasSec,
            secondaryUnit: resolvedSecUnit,
            conversionFactor: resolvedConv,
            acceptedQuantity: accQty,
            rejectedQuantity: rejQty,
            secondaryReceivedQuantity: secRecQty,
            secondaryAcceptedQuantity: secAccQtyReport,
            secondaryRejectedQuantity: secRejQtyReport,
            inspectedQuantity: Number(inspectedQuantity) || processedQty,
            inspector: req.user?._id || req.user?.id
        }], sOpts());
        const createdIncoming = Array.isArray(createdArr) ? createdArr[0] : createdArr;

        // 3. Reconcile GRN & Stock (Accepted -> Usable Stock; Rejected -> Quarantine; Pending QC ALWAYS decremented by accQty + rejQty)
        if (grn && grnItem && itemIndex > -1) {
            const hasSec = Boolean(grnItem.hasSecondaryUnit && grnItem.secondaryUnit);
            const convFactor = Number(grnItem.conversionFactor) || 1;
            const secAccQty = hasSec ? parseFloat((accQty * convFactor).toFixed(4)) : 0;
            const secRejQty = hasSec ? parseFloat((rejQty * convFactor).toFixed(4)) : 0;
            const secProcessedQty = hasSec ? parseFloat((processedQty * convFactor).toFixed(4)) : 0;

            grnItem.acceptedQuantity = parseFloat(((Number(grnItem.acceptedQuantity) || 0) + accQty).toFixed(4));
            grnItem.rejectedQuantity = parseFloat(((Number(grnItem.rejectedQuantity) || 0) + rejQty).toFixed(4));
            if (hasSec) {
                grnItem.secondaryAcceptedQuantity = parseFloat(((Number(grnItem.secondaryAcceptedQuantity) || 0) + secAccQty).toFixed(4));
                grnItem.secondaryRejectedQuantity = parseFloat(((Number(grnItem.secondaryRejectedQuantity) || 0) + secRejQty).toFixed(4));
            }

            // Auto-update GRN QC Status
            const allInspected = grn.items.every(item => {
                const totalProcessed = (Number(item.acceptedQuantity) || 0) + (Number(item.rejectedQuantity) || 0);
                const targetQty = Number(item.receivedQuantity || item.quantity || 0);
                return totalProcessed + 0.0001 >= targetQty;
            });

            const anyInspected = grn.items.some(item => (Number(item.acceptedQuantity) || 0) + (Number(item.rejectedQuantity) || 0) > 0);

            if (allInspected) {
                grn.qcStatus = "Completed";
            } else if (anyInspected) {
                grn.qcStatus = "Partial";
            }

            await grn.save(sOpts());

            const matId = req.body.materialId || grnItem.component || grnItem.consumable || grnItem.material;
            const itemTypeOption = grn.type === 'inhouse'
                ? 'Component'
                : (grn.type === 'consumable' ? 'Consumable' : (grn.type === 'bo' ? 'BoughtOut' : 'RawMaterial'));

            // Update Usable Stock (only accQty) & ALWAYS decrement qcPendingStock by processedQty (even on 100% rejection!)
            if (grn.type === 'inhouse') {
                if (accQty > 0) {
                    const compId = req.body.componentId || matId;
                    const Component = req.getModel("Component", componentSchema);
                    await Component.findByIdAndUpdate(compId, { $inc: { quantity: accQty } }, sOpts());
                }
            } else if (matId) {
                const dualOpts = extractDualUomOptions(grnItem, {
                    itemType: itemTypeOption,
                    isQCRelease: true,
                    inspectedQuantity: processedQty,
                    ...(hasSec ? { secondaryQuantity: secAccQty, secondaryInspectedQuantity: secProcessedQty } : {}),
                    ...(accQty > 0 ? {
                        transactionCategory: "QC_RELEASE_INWARD",
                        referenceDocType: "GRN",
                        referenceDocId: grn._id,
                        referenceDocNumber: grn.grnNumber,
                        recipientOrSource: grn.supplierName || "Supplier",
                        purpose: remarks || `Incoming QC Accepted Release (GRN #${grn.grnNumber})`,
                        performedBy: req.user?._id || req.user?.id,
                    } : {}),
                    session,
                });

                await updateInventoryStock(
                    req,
                    matId,
                    accQty,
                    grnItem.unit || "PCS",
                    grnItem.locationId,
                    dualOpts
                );
            }

            // Record Rejection in Quarantine Bin (`Inventory.rejectedStock`) & Stock Ledger
            if (rejQty > 0 && matId) {
                const Inventory = req.getModel("Inventory", inventorySchema);
                await Inventory.findOneAndUpdate(
                    { company: companyId, materialId: matId },
                    { $inc: { rejectedStock: rejQty } },
                    sOpts()
                );

                const vendorLabel = grn.supplierName || grn.supplier?.name || "Supplier";
                await recordStockTransaction(req, {
                    itemType: itemTypeOption === 'BoughtOut' ? 'RmBoItem' : (itemTypeOption === 'Consumable' ? 'ConsumableItem' : (itemTypeOption === 'Component' ? 'Component' : 'RawMaterial')),
                    item: matId,
                    itemName: materialName,
                    unit: grnItem.unit || "PCS",
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: hasSec ? grnItem.secondaryUnit : "",
                    secondaryQuantity: secRejQty,
                    conversionFactor: convFactor,
                    movementType: "INWARD",
                    transactionCategory: "INCOMING_QC_REJECTED",
                    quantity: rejQty,
                    previousStock: 0,
                    newStock: rejQty,
                    sourceLocation: "Incoming Dock",
                    destinationLocation: "Store Quarantine Bin / Rejection Bay",
                    referenceDocType: "GRN",
                    referenceDocId: grn._id,
                    referenceDocNumber: grn.grnNumber,
                    recipientOrSource: `Quarantine Hold (${vendorLabel})`,
                    purpose: rejectionReason || remarks || `Incoming Quality Inspection Rejection / Quarantine Hold (GRN #${grn.grnNumber})`,
                    performedBy: req.user?._id || req.user?.id,
                    session,
                });
            }
        }

        return createdIncoming;
    });

    return res.status(201).json(new ApiResponse(201, incoming, "Incoming QC Record Created"));
});
