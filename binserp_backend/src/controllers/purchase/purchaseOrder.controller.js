import { purchaseOrderSchema, mrpPlanSchema } from "../../models/purchase/index.js";
import { vendorSchema, grnSchema, rmBoItemSchema, rawMaterialSchema, boughtOutSchema, consumableItemSchema, fgItemSchema, storePrefixSchema, jobWorkSchema } from "../../models/store/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { syncMRPPlanFinancials } from "./mrpPlan.controller.js";
import { enrichDocsWithMrpPlanNames } from "../../utils/mrpPlanNameEnricher.js";
import { computeDualUomLinePricing, computePOTaxAndGrandTotals } from "../../utils/dualUomHelper.js";
import { reconcileOutwardPOs } from "../../services/outwardPoReconciler.service.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

import mongoose from "mongoose";

const isValidObjectId = (id) => id && mongoose.Types.ObjectId.isValid(String(id));

const syncJobWorkChallanPO = async (req, companyId, poDoc, prevChallanId = null, prevChallanNumber = "") => {
  try {
    const JobWork = req.getModel('JobWorkChallan', jobWorkSchema);
    const currChallanId = poDoc?.jobWorkChallan && isValidObjectId(poDoc.jobWorkChallan) ? String(poDoc.jobWorkChallan) : null;
    const currChallanNumber = poDoc?.challanNumber ? String(poDoc.challanNumber).trim() : "";

    // 1. If a previous challan was linked and is now unlinked or changed, clear its poNumber if it pointed to this PO
    const prevIdStr = prevChallanId && isValidObjectId(prevChallanId) ? String(prevChallanId) : null;
    const prevNumStr = prevChallanNumber ? String(prevChallanNumber).trim() : "";
    const isPrevChanged = (prevIdStr && prevIdStr !== currChallanId) || (prevNumStr && prevNumStr !== currChallanNumber);
    if (isPrevChanged && poDoc?.poNumber) {
      const prevFilter = { company: companyId, poNumber: poDoc.poNumber };
      if (prevIdStr) prevFilter._id = prevIdStr;
      else if (prevNumStr) prevFilter.challanNumber = prevNumStr;
      await JobWork.updateMany(prevFilter, { $set: { poNumber: "" } });
    }

    // 2. Attach poNumber (and sync process rates) onto the linked JobWork Challan
    if ((currChallanId || currChallanNumber) && poDoc?.poNumber) {
      const challanFilter = { company: companyId };
      if (currChallanId) challanFilter._id = currChallanId;
      else challanFilter.challanNumber = currChallanNumber;

      const challan = await JobWork.findOne(challanFilter).lean();
      if (challan) {
        const poItems = Array.isArray(poDoc.items) ? poDoc.items : [];
        const updatedItems = Array.isArray(challan.items) ? challan.items.map((it) => ({
          ...it,
          returningItems: Array.isArray(it.returningItems) ? it.returningItems.map((r) => ({ ...r })) : [],
        })) : [];
        const updatedAssemblyGroups = Array.isArray(challan.assemblyGroups)
          ? challan.assemblyGroups.map((g) => ({
              ...g,
              assemblyOutputItem: g.assemblyOutputItem ? { ...g.assemblyOutputItem } : g.assemblyOutputItem,
            }))
          : [];
        let updatedAssemblyOutput = challan.assemblyOutputItem ? { ...challan.assemblyOutputItem } : null;

        let totalJobWorkCharges = Number(challan.totalJobWorkCharges || 0);

        if (poItems.length > 0) {
          // Case 1: Assembly mode — sync rates/units to assemblyGroups[].assemblyOutputItem or assemblyOutputItem
          if (challan.operationMode === 'assembly') {
            if (updatedAssemblyGroups.length > 0) {
              updatedAssemblyGroups.forEach((grp, idx) => {
                const out = grp.assemblyOutputItem;
                if (!out) return;
                const matchedPoItem =
                  poItems.find(
                    (pIt) =>
                      (pIt.material && out.item && String(pIt.material) === String(out.item)) ||
                      (pIt.materialName && out.itemName && String(pIt.materialName).trim().toLowerCase() === String(out.itemName).trim().toLowerCase())
                  ) || poItems[idx];
                if (matchedPoItem) {
                  const rateVal = Number(matchedPoItem.rate || 0);
                  if (rateVal > 0) {
                    out.processRate = rateVal;
                    out.processAmount = Number(matchedPoItem.amount || (Number(out.quantityToBeReceived || 1) * rateVal));
                  }
                  if (matchedPoItem.selectedUnit || matchedPoItem.unit) {
                    out.selectedUnit = matchedPoItem.selectedUnit || matchedPoItem.unit;
                  }
                }
              });
              updatedAssemblyOutput = updatedAssemblyGroups[0]?.assemblyOutputItem || updatedAssemblyOutput;
              totalJobWorkCharges = updatedAssemblyGroups.reduce((sum, g) => sum + Number(g.assemblyOutputItem?.processAmount || 0), 0);
            } else if (updatedAssemblyOutput) {
              const matchedPoItem = poItems[0];
              if (matchedPoItem) {
                const rateVal = Number(matchedPoItem.rate || 0);
                if (rateVal > 0) {
                  updatedAssemblyOutput.processRate = rateVal;
                  updatedAssemblyOutput.processAmount = Number(matchedPoItem.amount || (Number(updatedAssemblyOutput.quantityToBeReceived || 1) * rateVal));
                }
                if (matchedPoItem.selectedUnit || matchedPoItem.unit) {
                  updatedAssemblyOutput.selectedUnit = matchedPoItem.selectedUnit || matchedPoItem.unit;
                }
                totalJobWorkCharges = Number(updatedAssemblyOutput.processAmount || 0);
              }
            }
          }
          // Case 2: Discrete mode — sync to returningItems[] when present & matched, otherwise sent items[]
          else if (updatedItems.length > 0) {
            const hasAnyReturning = updatedItems.some((cItem) => Array.isArray(cItem.returningItems) && cItem.returningItems.length > 0);
            const useOutputSync = hasAnyReturning && poDoc.pricingBasis !== 'input';

            if (useOutputSync) {
              let runningCharges = 0;
              updatedItems.forEach((cItem) => {
                if (Array.isArray(cItem.returningItems) && cItem.returningItems.length > 0) {
                  let itemCharges = 0;
                  cItem.returningItems.forEach((ret) => {
                    const matchedPoItem = poItems.find(
                      (pIt) =>
                        (pIt.returningItemId && ret._id && String(pIt.returningItemId) === String(ret._id)) ||
                        (pIt.material && ret.receivedItem && String(pIt.material) === String(ret.receivedItem)) ||
                        (pIt.materialName && ret.receivedItemName && String(pIt.materialName).trim().toLowerCase() === String(ret.receivedItemName).trim().toLowerCase())
                    );
                    if (matchedPoItem) {
                      const rateVal = Number(matchedPoItem.rate || 0);
                      if (rateVal > 0) {
                        ret.processRate = rateVal;
                        ret.processAmount = Number(matchedPoItem.amount || (Number(ret.quantityToBeReceived || 1) * rateVal));
                      }
                      if (matchedPoItem.selectedUnit || matchedPoItem.unit) {
                        ret.selectedUnit = matchedPoItem.selectedUnit || matchedPoItem.unit;
                      }
                    }
                    itemCharges += Number(ret.processAmount || 0);
                  });
                  if (itemCharges > 0) {
                    cItem.processAmount = Number(itemCharges.toFixed(2));
                  }
                  runningCharges += Number(cItem.processAmount || 0);
                } else {
                  const matchedPoItem = poItems.find(
                    (pIt) =>
                      (pIt.material && cItem.item && String(pIt.material) === String(cItem.item)) ||
                      (pIt.materialName && cItem.itemName && String(pIt.materialName).trim().toLowerCase() === String(cItem.itemName).trim().toLowerCase())
                  );
                  if (matchedPoItem) {
                    const rateVal = Number(matchedPoItem.rate || 0);
                    if (rateVal > 0) {
                      cItem.processRate = rateVal;
                      cItem.processAmount = Number(matchedPoItem.amount || (Number(cItem.quantitySent || 1) * rateVal));
                    }
                    if (matchedPoItem.selectedUnit || matchedPoItem.unit) {
                      cItem.selectedUnit = matchedPoItem.selectedUnit || matchedPoItem.unit;
                    }
                  }
                  runningCharges += Number(cItem.processAmount || 0);
                }
              });
              if (runningCharges > 0) totalJobWorkCharges = Number(runningCharges.toFixed(2));
            } else {
              let runningCharges = 0;
              updatedItems.forEach((cItem, idx) => {
                const matchedPoItem =
                  poItems.find(
                    (pIt) =>
                      (pIt.material && cItem.item && String(pIt.material) === String(cItem.item)) ||
                      (pIt.materialName && cItem.itemName && String(pIt.materialName).trim().toLowerCase() === String(cItem.itemName).trim().toLowerCase())
                  ) || poItems[idx];
                if (matchedPoItem) {
                  const rateVal = Number(matchedPoItem.rate || 0);
                  if (rateVal > 0) {
                    cItem.processRate = rateVal;
                    cItem.processAmount = Number(matchedPoItem.amount || (Number(cItem.quantitySent || 1) * rateVal));
                  }
                  if (matchedPoItem.selectedUnit || matchedPoItem.unit) {
                    cItem.selectedUnit = matchedPoItem.selectedUnit || matchedPoItem.unit;
                  }
                }
                runningCharges += Number(cItem.processAmount || 0);
              });
              if (runningCharges > 0) totalJobWorkCharges = Number(runningCharges.toFixed(2));
            }
          }
        }

        const challanSetPayload = {
          poNumber: poDoc.poNumber,
          items: updatedItems,
          totalJobWorkCharges,
        };
        if (updatedAssemblyGroups.length > 0) challanSetPayload.assemblyGroups = updatedAssemblyGroups;
        if (updatedAssemblyOutput) challanSetPayload.assemblyOutputItem = updatedAssemblyOutput;

        await JobWork.updateOne(
          { _id: challan._id, company: companyId },
          { $set: challanSetPayload }
        );

        // Ensure both jobWorkChallan and challanNumber are populated on the PO document if one was missing
        const poUpdateFields = {};
        if (!poDoc.challanNumber && challan.challanNumber) {
          poUpdateFields.challanNumber = challan.challanNumber;
          poDoc.challanNumber = challan.challanNumber;
        }
        if (!poDoc.jobWorkChallan && challan._id) {
          poUpdateFields.jobWorkChallan = challan._id;
          poDoc.jobWorkChallan = challan._id;
        }
        if (Object.keys(poUpdateFields).length > 0) {
          const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
          await PurchaseOrder.updateOne({ _id: poDoc._id }, { $set: poUpdateFields });
        }
      }
    }
  } catch (err) {
    console.warn("Failed to sync JobWork Challan PO reference:", err.message);
  }
};

export const createPO = asyncHandler(async (req, res) => {
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const companyId = getCompanyId(req);

  const {
    poNumber, date, vendor, vendorName, quotation, quotationNumber, rfqNumber,
    mrpPlanId, mrpNumber,
    items, material, component, materialName, quantity, unit, rate, amount, category, status,
    transportType, transportCharge, packingType, packingCharge, subtotal, totalTax, grandTotal, remarks, description,
    gstType, cgstAmount, sgstAmount, igstAmount,
    poType, processType, sacCode, expectedDeliveryDate,
    jobWorkChallan, challanNumber, pricingBasis
  } = req.body;

  if (!poNumber) {
    throw new ApiError(400, "PO Number is required");
  }

  if (!vendor) {
    throw new ApiError(400, "Vendor is required to create PO");
  }

  // Prevent duplicate active Job Work PO for the same Job Work Challan (once deleted/cancelled, a new PO can be created)
  const cleanChallanNum = challanNumber ? String(challanNumber).trim() : "";
  if (isValidObjectId(jobWorkChallan) || cleanChallanNum) {
    const dupOr = [];
    if (isValidObjectId(jobWorkChallan)) dupOr.push({ jobWorkChallan });
    if (cleanChallanNum) dupOr.push({ challanNumber: cleanChallanNum });
    const existingChallanPO = await PurchaseOrder.findOne({
      company: companyId,
      status: { $ne: "Cancelled" },
      $or: dupOr,
    }).lean();
    if (existingChallanPO) {
      throw new ApiError(
        409,
        `A Job Work PO (${existingChallanPO.poNumber}) already exists for Challan ${cleanChallanNum || existingChallanPO.challanNumber || ""}. Please edit the existing PO instead of creating a duplicate.`
      );
    }
  }

  const userName = req.user?.name || req.user?.username || req.user?.email || 'Admin';

  const poData = {
    company: companyId,
    poNumber,
    poType: poType || 'standard',
    jobWorkChallan: isValidObjectId(jobWorkChallan) ? jobWorkChallan : undefined,
    challanNumber: challanNumber ? String(challanNumber).trim() : '',
    pricingBasis: pricingBasis === 'input' ? 'input' : 'output',
    processType: processType || '',
    sacCode: sacCode || '',
    expectedDeliveryDate: expectedDeliveryDate ? new Date(expectedDeliveryDate) : undefined,
    date: date || new Date(),
    vendor: isValidObjectId(vendor) ? vendor : vendor,
    vendorName,
    quotation: isValidObjectId(quotation) ? quotation : undefined,
    quotationNumber,
    rfqNumber,
    mrpPlanId: isValidObjectId(mrpPlanId) ? mrpPlanId : undefined,
    mrpNumber: mrpNumber || undefined,
    description: description || '',
    transportType: transportType || 'Road Freight',
    transportCharge: transportCharge != null ? Number(transportCharge) : 0,
    isTransportationTaxable: req.body.isTransportationTaxable !== undefined
      ? (req.body.isTransportationTaxable === true || req.body.isTransportationTaxable === 'true')
      : true,
    transportationTaxRate: req.body.taxRate != null ? Number(req.body.taxRate) : 18,
    transportationTaxAmount: 0,
    packingType: packingType || 'Standard Packaging',
    packingCharge: packingCharge != null ? Number(packingCharge) : 0,
    isPackingTaxable: req.body.isPackingTaxable !== undefined
      ? (req.body.isPackingTaxable === true || req.body.isPackingTaxable === 'true')
      : true,
    packingTaxRate: req.body.taxRate != null ? Number(req.body.taxRate) : 18,
    packingTaxAmount: 0,
    gstType: gstType || 'intra_state',
    taxRate: req.body.taxRate != null ? Number(req.body.taxRate) : 18,
    cgstRate: req.body.cgstRate != null ? Number(req.body.cgstRate) : 9,
    sgstRate: req.body.sgstRate != null ? Number(req.body.sgstRate) : 9,
    igstRate: req.body.igstRate != null ? Number(req.body.igstRate) : 18,
    cgstAmount: cgstAmount != null ? Number(cgstAmount) : 0,
    sgstAmount: sgstAmount != null ? Number(sgstAmount) : 0,
    igstAmount: igstAmount != null ? Number(igstAmount) : 0,
    subtotal: subtotal != null ? Number(subtotal) : 0,
    totalTax: totalTax != null ? Number(totalTax) : 0,
    grandTotal: grandTotal != null ? Number(grandTotal) : 0,
    remarks: remarks || '',
    createdBy: req.user?.id || req.user?._id,
    createdByName: userName,
    updatedBy: req.user?.id || req.user?._id,
    updatedByName: userName,
    status: status || "Released",
    history: [{
      status: status || "Released",
      updatedBy: userName,
      updatedAt: new Date()
    }]
  };

  if (items && items.length > 0) {
    poData.items = items.map(item => {
      const qty = Number(item.quantity || 0);
      const recQty = Number(item.receivedQuantity || 0);
      const pendQty = item.pendingQuantity !== undefined ? Number(item.pendingQuantity) : Math.max(0, qty - recQty);
      const iStatus = recQty >= qty ? "Completed" : recQty > 0 ? "Partially Received" : "Pending";
      const validMatId = isValidObjectId(item.material) ? item.material : undefined;
      const validCompId = isValidObjectId(item.component) ? item.component : undefined;
      const matName = item.materialName || (!validMatId && item.material ? String(item.material) : 'Item');

      const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
      const secUnit = hasSec ? String(item.secondaryUnit).trim() : '';
      const convFactor = Number(item.conversionFactor) || 1;
      const secQty = hasSec ? Number(item.secondaryQuantity || 0) : undefined;
      const rateUnit = (item.rateUnit === 'secondary' && hasSec) ? 'secondary' : 'primary';
      const enteredRate = Number(item.rate || 0);

      const pricing = computeDualUomLinePricing({
        quantity: qty,
        unit: item.unit ? item.unit.trim() : 'KG',
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        secondaryQuantity: secQty,
        rateUnit: rateUnit,
        rate: enteredRate,
      });

      return {
        ...item,
        material: validMatId,
        component: validCompId,
        materialName: matName,
        itemType: (item.itemType || 'rm').toLowerCase(),
        description: item.description || item.itemDescription || item.remarks || item.specifications || description || '',
        processType: item.processType || processType || '',
        processNote: item.processNote || '',
        hsnCode: item.hsnCode || item.sacCode || item.hsn || '',
        sacCode: item.sacCode || item.hsnCode || sacCode || '',
        pieceCount: Number(item.pieceCount || item.count || 0),
        quantity: pricing.quantity,
        unit: item.unit ? item.unit.trim() : 'KG',
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        secondaryQuantity: pricing.secondaryQuantity,
        rateUnit: pricing.rateUnit,
        selectedUnit: pricing.selectedUnit,
        primaryRate: pricing.primaryRate,
        secondaryRate: pricing.secondaryRate,
        rate: pricing.rate,
        amount: pricing.amount,
        receivedQuantity: recQty,
        pendingQuantity: pendQty,
        itemStatus: iStatus,
        taxRate: item.taxRate != null ? Number(item.taxRate) : (req.body.taxRate != null ? Number(req.body.taxRate) : 18),
      };
    });

    const transportCharge = Number(req.body.transportCharge || 0);
    const packingCharge = Number(req.body.packingCharge || 0);
    const taxRate = req.body.taxRate != null ? Number(req.body.taxRate) : 18;
    const isInterState = req.body.gstType === 'inter_state';

    const isRoundOffEnabled = req.body.isRoundOff !== undefined 
      ? Boolean(req.body.isRoundOff) 
      : (req.body.isRoundOffEnabled !== undefined ? Boolean(req.body.isRoundOffEnabled) : true);
    const roundingMode = req.body.roundingMode || 'nearest';

    const isTransportationTaxable = poData.isTransportationTaxable;
    const isPackingTaxable = poData.isPackingTaxable;

    const totals = computePOTaxAndGrandTotals(
      poData.items,
      transportCharge,
      packingCharge,
      taxRate,
      isInterState,
      isRoundOffEnabled,
      roundingMode,
      isTransportationTaxable,
      isPackingTaxable
    );

    poData.subtotal = totals.subtotal;
    poData.totalTax = totals.totalTax;
    poData.transportationTaxRate = isTransportationTaxable ? taxRate : 0;
    poData.transportationTaxAmount = totals.transportationTaxAmount;
    poData.packingTaxRate = isPackingTaxable ? taxRate : 0;
    poData.packingTaxAmount = totals.packingTaxAmount;
    poData.preRoundTotal = totals.preRoundTotal;
    poData.isRoundOff = totals.isRoundOffEnabled;
    poData.roundOff = totals.roundOff;
    poData.roundingMode = totals.roundingMode;
    poData.grandTotal = totals.grandTotal;
    poData.totalAmount = totals.grandTotal;
    poData.cgstAmount = totals.cgstAmount;
    poData.sgstAmount = totals.sgstAmount;
    poData.igstAmount = totals.igstAmount;
  } else if (material || component || materialName) {
    const qty = Number(quantity || 0);
    const recQty = Number(req.body.receivedQuantity || 0);
    const pendQty = Math.max(0, qty - recQty);
    const validMatId = isValidObjectId(material) ? material : undefined;
    const validCompId = isValidObjectId(component) ? component : undefined;
    const matName = materialName || (!validMatId && material ? String(material) : 'Item');

    poData.material = validMatId;
    poData.component = validCompId;
    poData.materialName = matName;
    poData.quantity = qty;
    poData.receivedQuantity = recQty;
    poData.pendingQuantity = pendQty;
    poData.unit = unit || 'KG';
    poData.rate = rate;
    poData.amount = amount;
    poData.category = category;
    
    const subtotal = amount || (qty * (rate || 0));
    const transportCharge = Number(req.body.transportCharge || 0);
    const packingCharge = Number(req.body.packingCharge || 0);
    const isTransportationTaxable = poData.isTransportationTaxable;
    const isPackingTaxable = poData.isPackingTaxable;
    const taxableLogistics = (isTransportationTaxable ? transportCharge : 0) + (isPackingTaxable ? packingCharge : 0);
    const nonTaxableLogistics = (isTransportationTaxable ? 0 : transportCharge) + (isPackingTaxable ? 0 : packingCharge);
    const taxableAmount = subtotal + taxableLogistics;
    const taxRate = req.body.taxRate != null ? Number(req.body.taxRate) : 18;
    const totalTax = taxableAmount * (taxRate / 100);
    const grandTotal = taxableAmount + totalTax + nonTaxableLogistics;

    poData.subtotal = subtotal;
    poData.totalTax = totalTax;
    poData.transportationTaxRate = isTransportationTaxable ? taxRate : 0;
    poData.transportationTaxAmount = isTransportationTaxable ? Number(((transportCharge * taxRate) / 100).toFixed(2)) : 0;
    poData.packingTaxRate = isPackingTaxable ? taxRate : 0;
    poData.packingTaxAmount = isPackingTaxable ? Number(((packingCharge * taxRate) / 100).toFixed(2)) : 0;
    poData.grandTotal = req.body.grandTotal || grandTotal;
    poData.totalAmount = req.body.grandTotal || req.body.totalAmount || grandTotal;
    poData.items = [{
      material: validMatId,
      component: validCompId,
      materialName: matName,
      description: description || '',
      quantity: qty,
      receivedQuantity: recQty,
      pendingQuantity: pendQty,
      itemStatus: recQty >= qty ? "Completed" : recQty > 0 ? "Partially Received" : "Pending",
      unit: unit || "KG",
      rate: rate || 0,
      taxRate: req.body.taxRate != null ? Number(req.body.taxRate) : 18,
      amount: amount || (qty * (rate || 0))
    }];
  } else {
    throw new ApiError(400, "Either items array or single material details are required");
  }

  const po = await PurchaseOrder.create(poData);

  if (po.jobWorkChallan || po.challanNumber) {
    await syncJobWorkChallanPO(req, companyId, po);
  }

  if (po.mrpPlanId || po.mrpNumber) {
    try {
      await syncMRPPlanFinancials(po.mrpPlanId || po.mrpNumber, req);
    } catch (e) {
      console.warn("Failed to sync MRP Plan financials on PO creation:", e.message);
    }
  }

  res.status(201).json(new ApiResponse(201, po, "Purchase Order created successfully"));
});

export const getAllPOs = asyncHandler(async (req, res) => {
  req.getModel('Vendor', vendorSchema);
  req.getModel('RawMaterial', rawMaterialSchema);
  req.getModel('BoughtOut', boughtOutSchema);
  req.getModel('ConsumableItem', consumableItemSchema);
  req.getModel('RmBoItem', rmBoItemSchema);
  const GRN = req.getModel('GRN', grnSchema);
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);

  const companyId = getCompanyId(req);
  const filter = { company: companyId };
  if (req.query.poType) {
    if (req.query.poType === 'jobwork') {
      filter.poType = 'jobwork';
    } else if (req.query.poType === 'service') {
      filter.poType = 'service';
    } else if (req.query.poType === 'standard') {
      filter.poType = { $in: ['standard', null, undefined] };
    }
  }
  const pos = await PurchaseOrder.find(filter)
    .populate("vendor", "name code email phone address gst")
    .populate("material", "name code descriptions description specification")
    .populate("items.material", "name code unit category descriptions description specification")
    .populate("createdBy", "name username email")
    .populate("updatedBy", "name username email")
    .populate("followUps.authorId", "name username email")
    .sort({ createdAt: -1 })
    .lean();

  // Fetch all GRNs linked to these POs
  const poIds = pos.map(p => p._id);
  const poNumbers = pos.map(p => p.poNumber).filter(Boolean);

  const grns = await GRN.find({
    company: companyId,
    $or: [
      { purchaseOrder: { $in: poIds } },
      { poNumber: { $in: poNumbers } }
    ]
  })
    .populate("receivedBy", "name username email")
    .sort({ date: -1, createdAt: -1 })
    .lean();

  // Build lookup map of GRNs by PO ID and poNumber
  const grnMap = {};
  grns.forEach(gObj => {
    const keyId = gObj.purchaseOrder?.toString();
    const keyNum = gObj.poNumber;

    if (keyId) {
      if (!grnMap[keyId]) grnMap[keyId] = [];
      grnMap[keyId].push(gObj);
    }
    if (keyNum) {
      if (!grnMap[keyNum]) grnMap[keyNum] = [];
      grnMap[keyNum].push(gObj);
    }
  });

  const posWithVendorName = pos.map(poObj => {
    if (poObj.vendor) {
      poObj.vendorName = poObj.vendor.name;
    }

    // Attach linked GRNs (deduplicated)
    const rawGrns = (grnMap[poObj._id.toString()] || []).concat(
      poObj.poNumber && grnMap[poObj.poNumber] ? grnMap[poObj.poNumber] : []
    );

    const uniqueGrnsMap = {};
    rawGrns.forEach(g => { uniqueGrnsMap[g._id.toString()] = g; });
    poObj.linkedGrns = Object.values(uniqueGrnsMap);

    // Ensure items have received & pending quantity computed for UI
    if (Array.isArray(poObj.items)) {
      poObj.items = poObj.items.map(it => ({
        ...it,
        receivedQuantity: it.receivedQuantity || 0,
        pendingQuantity: it.pendingQuantity !== undefined ? it.pendingQuantity : Math.max(0, (it.quantity || 0) - (it.receivedQuantity || 0)),
        itemStatus: it.itemStatus || ((it.receivedQuantity || 0) >= (it.quantity || 0) ? "Completed" : (it.receivedQuantity || 0) > 0 ? "Partially Received" : "Pending")
      }));
    }
    return poObj;
  });

  const enrichedPos = await enrichDocsWithMrpPlanNames(req, companyId, posWithVendorName);
  res.status(200).json({ pos: enrichedPos, data: enrichedPos, count: pos.length });
});

export const getVendorActivePOs = asyncHandler(async (req, res) => {
  const Vendor = req.getModel('Vendor', vendorSchema);
  const RmBoItem = req.getModel('RmBoItem', rmBoItemSchema);
  const RawMaterial = req.getModel('RawMaterial', rawMaterialSchema);
  const BoughtOut = req.getModel('BoughtOut', boughtOutSchema);
  const ConsumableItem = req.getModel('ConsumableItem', consumableItemSchema);
  const FGItem = req.getModel('FGItem', fgItemSchema);
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const companyId = getCompanyId(req);
  const { vendorId } = req.params;

  const query = {
    company: companyId,
    status: { $ne: "Cancelled" }
  };
  if (vendorId && vendorId !== 'all') {
    query.vendor = vendorId;
  }

  const pos = await PurchaseOrder.find(query)
    .populate("vendor", "name code email phone address gst")
    .sort({ date: -1 })
    .lean();

  // Collect all material & FG IDs referenced in POs (both top-level and in items)
  const materialIdSet = new Set();
  pos.forEach(po => {
    if (po.material && isValidObjectId(po.material)) {
      materialIdSet.add(po.material.toString());
    }
    if (Array.isArray(po.items)) {
      po.items.forEach(it => {
        const matVal = typeof it.material === 'object' && it.material !== null ? it.material._id : it.material;
        if (matVal && isValidObjectId(matVal)) {
          materialIdSet.add(matVal.toString());
        }
        const fgVal = typeof it.fgItem === 'object' && it.fgItem !== null ? it.fgItem._id : it.fgItem;
        if (fgVal && isValidObjectId(fgVal)) {
          materialIdSet.add(fgVal.toString());
        }
      });
    }
  });

  const validObjectIds = Array.from(materialIdSet);

  // Query separated material & FG collections in parallel
  const [rawMaterials, boughtOuts, consumables, fgItemsList, rmBoItems] = await Promise.all([
    validObjectIds.length > 0
      ? RawMaterial.find({ company: companyId, _id: { $in: validObjectIds } })
          .select('name code unit category descriptions description specification photos minimumStock')
          .populate('categoryId', 'name unit')
          .lean()
      : [],
    validObjectIds.length > 0
      ? BoughtOut.find({ company: companyId, _id: { $in: validObjectIds } })
          .select('name code unit category descriptions description specification photos minimumStock')
          .populate('categoryId', 'name unit')
          .lean()
      : [],
    validObjectIds.length > 0
      ? ConsumableItem.find({ company: companyId, _id: { $in: validObjectIds } })
          .select('name code unit category descriptions description specification photos minimumStock')
          .populate('categoryId', 'name unit')
          .lean()
      : [],
    validObjectIds.length > 0
      ? FGItem.find({ company: companyId, _id: { $in: validObjectIds } })
          .select('name code unit category description descriptions specification hsnCode')
          .lean()
      : [],
    validObjectIds.length > 0
      ? RmBoItem.find({ company: companyId, _id: { $in: validObjectIds } })
          .select('name code unit category descriptions description specification photos itemType')
          .populate('categoryId', 'name unit')
          .lean()
      : []
  ]);

  // Build unified lookup map
  const materialMap = new Map();
  rmBoItems.forEach(item => {
    materialMap.set(item._id.toString(), {
      ...item,
      itemCategory: (item.itemType || '').toLowerCase().includes('bought') ? 'bo' : 'rm'
    });
  });
  rawMaterials.forEach(item => materialMap.set(item._id.toString(), { ...item, itemCategory: 'rm' }));
  boughtOuts.forEach(item => materialMap.set(item._id.toString(), { ...item, itemCategory: 'bo' }));
  consumables.forEach(item => materialMap.set(item._id.toString(), { ...item, itemCategory: 'consumable' }));
  fgItemsList.forEach(item => materialMap.set(item._id.toString(), { ...item, itemCategory: 'fg' }));

  const posFormatted = pos.map(po => {
    const poObj = { ...po };

    // Format top-level material if present
    const topMatId = poObj.material ? (typeof poObj.material === 'object' ? poObj.material._id?.toString() : poObj.material.toString()) : null;
    const topResolvedMat = topMatId ? materialMap.get(topMatId) : null;

    if (topResolvedMat) {
      poObj.material = {
        _id: topResolvedMat._id,
        name: topResolvedMat.name,
        code: topResolvedMat.code || '',
        unit: topResolvedMat.unit || (typeof topResolvedMat.categoryId === 'object' ? topResolvedMat.categoryId?.unit : '') || 'PCS',
        category: typeof topResolvedMat.category === 'object' ? topResolvedMat.category?.name : (topResolvedMat.category || (typeof topResolvedMat.categoryId === 'object' ? topResolvedMat.categoryId?.name : '')),
        description: topResolvedMat.descriptions || topResolvedMat.description || '',
        descriptions: topResolvedMat.descriptions || topResolvedMat.description || '',
        specification: topResolvedMat.specification || '',
        itemCategory: topResolvedMat.itemCategory || 'rm'
      };
    }

    // Process items array or synthesize from top-level
    if (Array.isArray(poObj.items) && poObj.items.length > 0) {
      poObj.items = poObj.items.map(it => {
        const matIdStr = it.material
          ? (typeof it.material === 'object' ? it.material._id?.toString() : it.material.toString())
          : (it.fgItem ? (typeof it.fgItem === 'object' ? it.fgItem._id?.toString() : it.fgItem.toString()) : null);
        const resolved = matIdStr ? materialMap.get(matIdStr) : null;

        const resolvedMaterialObj = resolved ? {
          _id: resolved._id,
          name: resolved.name,
          code: resolved.code || '',
          unit: resolved.unit || (typeof resolved.categoryId === 'object' ? resolved.categoryId?.unit : '') || 'PCS',
          category: typeof resolved.category === 'object' ? resolved.category?.name : (resolved.category || (typeof resolved.categoryId === 'object' ? resolved.categoryId?.name : '')),
          description: resolved.descriptions || resolved.description || '',
          descriptions: resolved.descriptions || resolved.description || '',
          specification: resolved.specification || '',
          itemCategory: resolved.itemCategory || 'rm'
        } : (typeof it.material === 'object' && it.material !== null ? it.material : null);

        const materialName = it.materialName || resolvedMaterialObj?.name || (typeof it.material === 'string' ? '' : '') || 'Material Item';
        const description = it.description || it.descriptions || resolvedMaterialObj?.descriptions || resolvedMaterialObj?.description || '';
        const unit = it.unit || resolvedMaterialObj?.unit || 'PCS';
        const rate = it.rate != null && !isNaN(Number(it.rate)) ? Number(it.rate) : (it.unitPrice != null ? Number(it.unitPrice) : (it.price != null ? Number(it.price) : (poObj.rate != null ? Number(poObj.rate) : 0)));
        const qty = Number(it.quantity || 0);
        const recQty = Number(it.receivedQuantity || 0);
        const pendQty = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - recQty);

        return {
          ...it,
          material: resolvedMaterialObj || it.material,
          materialName,
          description,
          descriptions: description,
          unit,
          rate,
          quantity: qty,
          receivedQuantity: recQty,
          pendingQuantity: pendQty,
        };
      });
    } else if (poObj.material || poObj.materialName) {
      // Synthesize single item array for legacy or single-item POs
      const matName = poObj.materialName || topResolvedMat?.name || 'Material Item';
      const desc = poObj.description || topResolvedMat?.descriptions || topResolvedMat?.description || '';
      const unit = poObj.unit || topResolvedMat?.unit || 'PCS';
      const rate = Number(poObj.rate || 0);
      const qty = Number(poObj.quantity || 0);
      const recQty = Number(poObj.receivedQuantity || 0);
      const pendQty = poObj.pendingQuantity !== undefined ? Number(poObj.pendingQuantity) : Math.max(0, qty - recQty);

      poObj.items = [{
        material: poObj.material || undefined,
        materialName: matName,
        description: desc,
        descriptions: desc,
        unit,
        rate,
        quantity: qty,
        receivedQuantity: recQty,
        pendingQuantity: pendQty,
        amount: poObj.amount || (qty * rate)
      }];
    }

    return poObj;
  }).filter(poObj => {
    if (poObj.status === "Cancelled") return false;
    const itemsArr = Array.isArray(poObj.items) ? poObj.items : [];
    if (itemsArr.length === 0) return poObj.status !== "Completed";
    return itemsArr.some(it => Number(it.quantity || 0) > Number(it.receivedQuantity || 0));
  });

  res.status(200).json(new ApiResponse(200, posFormatted, "Active Vendor POs retrieved successfully"));
});

export const getVendorPOBucket = asyncHandler(async (req, res) => {
  req.getModel('RmBoItem', rmBoItemSchema);
  const Vendor = req.getModel('Vendor', vendorSchema);
  const GRN = req.getModel('GRN', grnSchema);
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const companyId = getCompanyId(req);

  const vendors = await Vendor.find({ company: companyId }).sort({ name: 1 });
  const pos = await PurchaseOrder.find({ company: companyId })
    .populate("vendor", "name code email phone address gst")
    .populate("items.material", "name code")
    .sort({ createdAt: -1 });

  const grns = await GRN.find({ company: companyId })
    .select("grnNumber date supplier purchaseOrder poNumber items status qcStatus")
    .sort({ date: -1 });

  // Map GRNs by PO ID or poNumber
  const grnByPoMap = {};
  grns.forEach(grn => {
    const key = grn.purchaseOrder ? grn.purchaseOrder.toString() : grn.poNumber;
    if (key) {
      if (!grnByPoMap[key]) grnByPoMap[key] = [];
      grnByPoMap[key].push(grn.toObject());
    }
  });

  // Group POs by Vendor
  const bucketMap = {};

  vendors.forEach(v => {
    bucketMap[v._id.toString()] = {
      vendor: {
        _id: v._id,
        name: v.name,
        code: v.code,
        email: v.email,
        phone: v.phone,
        address: v.address || v.billingAddress || '',
        gst: v.gst
      },
      metrics: {
        totalPOs: 0,
        releasedPOs: 0,
        partiallyReceivedPOs: 0,
        completedPOs: 0,
        totalOrderedValue: 0,
        totalReceivedValue: 0,
        totalPendingValue: 0
      },
      pos: []
    };
  });

  // Process POs into buckets
  pos.forEach(po => {
    const poObj = po.toObject();
    const vendorId = poObj.vendor?._id ? poObj.vendor._id.toString() : (typeof poObj.vendor === 'string' ? poObj.vendor : null);

    // Compute item level received & pending quantities if missing
    let poTotalOrderedVal = Number(poObj.totalAmount || 0);
    let poTotalReceivedVal = 0;
    let poTotalPendingVal = 0;

    if (Array.isArray(poObj.items) && poObj.items.length > 0) {
      poObj.items = poObj.items.map(it => {
        const qty = Number(it.quantity || 0);
        const recQty = Number(it.receivedQuantity || 0);
        const pendQty = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - recQty);
        const rate = Number(it.rate || 0);

        poTotalReceivedVal += recQty * rate;
        poTotalPendingVal += pendQty * rate;

        return {
          ...it,
          quantity: qty,
          receivedQuantity: recQty,
          pendingQuantity: pendQty,
          itemStatus: it.itemStatus || (recQty >= qty ? "Completed" : recQty > 0 ? "Partially Received" : "Pending")
        };
      });
    } else {
      const qty = Number(poObj.quantity || 0);
      const recQty = Number(poObj.receivedQuantity || 0);
      const pendQty = Math.max(0, qty - recQty);
      const rate = Number(poObj.rate || 0);

      poTotalReceivedVal = recQty * rate;
      poTotalPendingVal = pendQty * rate;
      poObj.items = [{
        materialName: poObj.materialName || "Material Item",
        quantity: qty,
        receivedQuantity: recQty,
        pendingQuantity: pendQty,
        unit: poObj.unit || "PCS",
        rate: rate,
        amount: poObj.amount || (qty * rate),
        itemStatus: recQty >= qty ? "Completed" : recQty > 0 ? "Partially Received" : "Pending"
      }];
    }

    poObj.poTotalReceivedVal = poTotalReceivedVal;
    poObj.poTotalPendingVal = poTotalPendingVal;

    // Attach linked GRNs
    const linkedGrns = (grnByPoMap[poObj._id.toString()] || []).concat(
      (poObj.poNumber && grnByPoMap[poObj.poNumber]) ? grnByPoMap[poObj.poNumber] : []
    );

    // Deduplicate GRNs
    const uniqueGrnsMap = {};
    linkedGrns.forEach(g => { uniqueGrnsMap[g._id.toString()] = g; });
    poObj.transactions = Object.values(uniqueGrnsMap);

    if (vendorId && bucketMap[vendorId]) {
      const bucket = bucketMap[vendorId];
      bucket.pos.push(poObj);
      bucket.metrics.totalPOs += 1;
      if (poObj.status === "Completed") bucket.metrics.completedPOs += 1;
      else if (poObj.status === "Partially Received") bucket.metrics.partiallyReceivedPOs += 1;
      else bucket.metrics.releasedPOs += 1;

      bucket.metrics.totalOrderedValue += poTotalOrderedVal;
      bucket.metrics.totalReceivedValue += poTotalReceivedVal;
      bucket.metrics.totalPendingValue += poTotalPendingVal;
    }
  });

  const vendorBuckets = Object.values(bucketMap).filter(b => b.metrics.totalPOs > 0 || vendors.length <= 10);

  // Overall Global Summary
  const globalMetrics = {
    totalVendors: vendors.length,
    vendorsWithActivePOs: vendorBuckets.filter(b => b.metrics.releasedPOs > 0 || b.metrics.partiallyReceivedPOs > 0).length,
    totalPOs: pos.length,
    totalOrderedValue: pos.reduce((s, p) => s + (p.totalAmount || 0), 0),
    totalReceivedValue: vendorBuckets.reduce((s, b) => s + b.metrics.totalReceivedValue, 0),
    totalPendingValue: vendorBuckets.reduce((s, b) => s + b.metrics.totalPendingValue, 0)
  };

  res.status(200).json(new ApiResponse(200, { buckets: vendorBuckets, globalMetrics }, "Vendor PO Bucket retrieved successfully"));
});

export const updatePO = asyncHandler(async (req, res) => {
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;
  const userName = req.user?.name || req.user?.username || req.user?.email || 'Admin';

  const existingPO = await PurchaseOrder.findOne({ _id: id, company: companyId });
  if (!existingPO) {
    throw new ApiError(404, "PO not found");
  }

  // Check if this update is purely a follow-up comment, status progression, or MRP plan linking
  const bodyKeys = Object.keys(req.body);
  const isOnlyFollowUpOrStatus = bodyKeys.length > 0 && bodyKeys.every(k => ['newFollowUp', 'followUps', 'status', 'remarks', 'mrpNumber', 'mrpPlanId'].includes(k));

  if (!isOnlyFollowUpOrStatus) {
    // 1. Check if GRN exists for this PO
    const GRN = req.getModel('GRN', grnSchema);
    const grnExists = await GRN.exists({
      company: companyId,
      $or: [{ purchaseOrder: id }, { poNumber: existingPO.poNumber }]
    });
    if (grnExists) {
      throw new ApiError(400, "Cannot edit Purchase Order core line items/vendor because an Inward GRN receipt has already been created.");
    }

    // 2. Check timeLock governance from Prefix Settings
    const entityKey = existingPO.poType === 'jobwork' ? 'jobWorkPo' : 'purchasePo';
    const governance = await checkTimeLockGovernance(req, entityKey, existingPO.createdAt || existingPO.date, 'edit');
    if (!governance.allowed) {
      throw new ApiError(403, governance.message || "Purchase Order cannot be edited due to prefix policy time lock.");
    }
  }

  // Determine if this PO was already approved (immutable historical approval snapshot)
  const alreadyApproved = Boolean(
    existingPO.isApproved ||
    existingPO.approvedBy ||
    existingPO.approvedByName ||
    existingPO.approvedAt ||
    ["Approved", "Partially Received", "Completed"].includes(existingPO.status)
  );

  // Check Approval Governance from Store Settings (only for pending / unapproved POs)
  if (req.body.status === "Approved" && !alreadyApproved) {
    try {
      const StorePrefix = req.getModel('StorePrefix', storePrefixSchema);
      const prefixDoc = await StorePrefix.findOne({ company: companyId }).lean();
      const poApproval = existingPO.poType === 'jobwork'
        ? (prefixDoc?.approvalSettings?.jobWorkPo || prefixDoc?.approvalSettings?.outwardPo)
        : prefixDoc?.approvalSettings?.outwardPo;

      if (poApproval?.enabled && !poApproval.allowAllUsers) {
        const approvers = Array.isArray(poApproval.approvers) ? poApproval.approvers.map(String) : [];
        const approverNames = Array.isArray(poApproval.approverNames) ? poApproval.approverNames : [];
        const currentUserId = String(req.user?.id || req.user?._id || '');
        const currentUserName = (req.user?.name || req.user?.username || '').trim().toLowerCase();
        const currentUserEmail = (req.user?.email || '').trim().toLowerCase();

        const isIdMatch = approvers.includes(currentUserId);
        const isNameMatch = approverNames.some(n => {
          const low = n.trim().toLowerCase();
          return low === currentUserName || low === currentUserEmail;
        });

        if (!isIdMatch && !isNameMatch) {
          const approverLabel = approverNames.length > 0 ? approverNames.join(', ') : "the designated approver";
          throw new ApiError(403, `Only ${approverLabel} can approve this Outward Purchase Order. Please ask ${approverLabel} to approve it.`);
        }
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      console.warn("Approval governance check error in PO update:", err);
    }
  }

  const updateData = { ...req.body };
  delete updateData.newFollowUp; // Handled separately via $push
  // Never allow client payloads or subsequent edits to overwrite an existing approval snapshot
  delete updateData.isApproved;
  delete updateData.approvedBy;
  delete updateData.approvedByName;
  delete updateData.approvedByEmail;
  delete updateData.approvedAt;

  updateData.updatedBy = req.user?.id || req.user?._id;
  updateData.updatedByName = userName;

  // Write-once immutable approval snapshot: locked to the user who first approved this PO
  if (req.body.status === "Approved" && !alreadyApproved) {
    updateData.isApproved = true;
    updateData.approvedBy = req.user?.id || req.user?._id;
    updateData.approvedByName = userName;
    updateData.approvedByEmail = req.user?.email || "";
    updateData.approvedAt = new Date();
  }

  if (req.body.vendor) {
    updateData.vendor = isValidObjectId(req.body.vendor) ? req.body.vendor : existingPO.vendor;
  }

  if (req.body.jobWorkChallan !== undefined) {
    updateData.jobWorkChallan = isValidObjectId(req.body.jobWorkChallan) ? req.body.jobWorkChallan : null;
  }
  if (req.body.challanNumber !== undefined) {
    updateData.challanNumber = req.body.challanNumber ? String(req.body.challanNumber).trim() : '';
  }

  // Prevent linking this PO to a Challan that already has another active Job Work PO
  const nextChallanId = updateData.jobWorkChallan !== undefined ? updateData.jobWorkChallan : existingPO.jobWorkChallan;
  const nextChallanNum = updateData.challanNumber !== undefined ? updateData.challanNumber : existingPO.challanNumber;
  if ((isValidObjectId(nextChallanId) || (nextChallanNum && String(nextChallanNum).trim())) && (req.body.status || existingPO.status) !== "Cancelled") {
    const dupOr = [];
    if (isValidObjectId(nextChallanId)) dupOr.push({ jobWorkChallan: nextChallanId });
    if (nextChallanNum && String(nextChallanNum).trim()) dupOr.push({ challanNumber: String(nextChallanNum).trim() });
    const conflictingPO = await PurchaseOrder.findOne({
      company: companyId,
      _id: { $ne: id },
      status: { $ne: "Cancelled" },
      $or: dupOr,
    }).lean();
    if (conflictingPO) {
      throw new ApiError(
        409,
        `Challan ${String(nextChallanNum || conflictingPO.challanNumber || "").trim()} is already linked to Job Work PO (${conflictingPO.poNumber}). Please edit that PO or delete it before linking a new one.`
      );
    }
  }
  if (req.body.pricingBasis !== undefined) {
    updateData.pricingBasis = req.body.pricingBasis === 'input' ? 'input' : 'output';
  }

  // Handle explicit or manual MRP Plan linking
  if (req.body.mrpNumber !== undefined || req.body.mrpPlanId !== undefined) {
    const rawNum = req.body.mrpNumber ? String(req.body.mrpNumber).trim() : "";
    if (rawNum || (req.body.mrpPlanId && isValidObjectId(req.body.mrpPlanId))) {
      updateData.mrpNumber = rawNum;
      if (isValidObjectId(req.body.mrpPlanId)) {
        updateData.mrpPlanId = req.body.mrpPlanId;
      } else {
        const MRPPlan = req.getModel('MRPPlan', mrpPlanSchema);
        const planDoc = await MRPPlan.findOne({ company: companyId, mrpNumber: rawNum }).select('_id').lean();
        updateData.mrpPlanId = planDoc?._id || null;
      }
    } else {
      updateData.mrpNumber = "";
      updateData.mrpPlanId = null;
    }
  }

  if (Array.isArray(req.body.items) && req.body.items.length > 0) {
    updateData.items = req.body.items.map(item => {
      const qty = Number(item.quantity || 0);
      const recQty = Number(item.receivedQuantity || 0);
      const pendQty = item.pendingQuantity !== undefined ? Number(item.pendingQuantity) : Math.max(0, qty - recQty);
      const iStatus = recQty >= qty ? "Completed" : recQty > 0 ? "Partially Received" : "Pending";
      const validMatId = isValidObjectId(item.material) ? item.material : undefined;
      const validCompId = isValidObjectId(item.component) ? item.component : undefined;
      const matName = item.materialName || (!validMatId && item.material ? String(item.material) : 'Item');

      const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
      const secUnit = hasSec ? String(item.secondaryUnit).trim() : '';
      const convFactor = Number(item.conversionFactor) || 1;
      const secQty = hasSec ? Number(item.secondaryQuantity || 0) : undefined;
      const rateUnit = (item.rateUnit === 'secondary' && hasSec) ? 'secondary' : 'primary';
      const enteredRate = Number(item.rate || 0);

      const pricing = computeDualUomLinePricing({
        quantity: qty,
        unit: item.unit ? item.unit.trim() : 'KG',
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        secondaryQuantity: secQty,
        rateUnit: rateUnit,
        rate: enteredRate,
      });

      return {
        ...item,
        material: validMatId,
        component: validCompId,
        materialName: matName,
        itemType: (item.itemType || 'rm').toLowerCase(),
        description: item.description || item.itemDescription || item.remarks || item.specifications || '',
        processType: item.processType || req.body.processType || existingPO.processType || '',
        processNote: item.processNote || '',
        hsnCode: item.hsnCode || item.sacCode || item.hsn || '',
        sacCode: item.sacCode || item.hsnCode || req.body.sacCode || existingPO.sacCode || '',
        pieceCount: Number(item.pieceCount || item.count || 0),
        quantity: pricing.quantity,
        unit: item.unit ? item.unit.trim() : 'KG',
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        secondaryQuantity: pricing.secondaryQuantity,
        rateUnit: pricing.rateUnit,
        selectedUnit: pricing.selectedUnit,
        primaryRate: pricing.primaryRate,
        secondaryRate: pricing.secondaryRate,
        rate: pricing.rate,
        amount: pricing.amount,
        receivedQuantity: recQty,
        pendingQuantity: pendQty,
        itemStatus: iStatus,
        taxRate: item.taxRate != null ? Number(item.taxRate) : (req.body.taxRate != null ? Number(req.body.taxRate) : 18),
      };
    });

    const transportCharge = Number(req.body.transportCharge !== undefined ? req.body.transportCharge : (existingPO.transportCharge || 0));
    const packingCharge = Number(req.body.packingCharge !== undefined ? req.body.packingCharge : (existingPO.packingCharge || 0));
    const taxRate = req.body.taxRate != null ? Number(req.body.taxRate) : (existingPO.taxRate != null ? Number(existingPO.taxRate) : 18);
    const isInterState = (req.body.gstType || existingPO.gstType) === 'inter_state';

    const isRoundOffEnabled = req.body.isRoundOff !== undefined 
      ? Boolean(req.body.isRoundOff) 
      : (req.body.isRoundOffEnabled !== undefined 
          ? Boolean(req.body.isRoundOffEnabled) 
          : (existingPO.isRoundOff !== undefined ? existingPO.isRoundOff : true));
    const roundingMode = req.body.roundingMode || existingPO.roundingMode || 'nearest';

    const isTransportationTaxable = req.body.isTransportationTaxable !== undefined
      ? (req.body.isTransportationTaxable === true || req.body.isTransportationTaxable === 'true')
      : (existingPO.isTransportationTaxable !== undefined ? existingPO.isTransportationTaxable : true);
    const isPackingTaxable = req.body.isPackingTaxable !== undefined
      ? (req.body.isPackingTaxable === true || req.body.isPackingTaxable === 'true')
      : (existingPO.isPackingTaxable !== undefined ? existingPO.isPackingTaxable : true);

    const totals = computePOTaxAndGrandTotals(
      updateData.items,
      transportCharge,
      packingCharge,
      taxRate,
      isInterState,
      isRoundOffEnabled,
      roundingMode,
      isTransportationTaxable,
      isPackingTaxable
    );

    updateData.isTransportationTaxable = isTransportationTaxable;
    updateData.transportationTaxRate = isTransportationTaxable ? taxRate : 0;
    updateData.transportationTaxAmount = totals.transportationTaxAmount;
    updateData.isPackingTaxable = isPackingTaxable;
    updateData.packingTaxRate = isPackingTaxable ? taxRate : 0;
    updateData.packingTaxAmount = totals.packingTaxAmount;
    updateData.subtotal = totals.subtotal;
    updateData.totalTax = totals.totalTax;
    updateData.preRoundTotal = totals.preRoundTotal;
    updateData.isRoundOff = totals.isRoundOffEnabled;
    updateData.roundOff = totals.roundOff;
    updateData.roundingMode = totals.roundingMode;
    updateData.grandTotal = totals.grandTotal;
    updateData.totalAmount = totals.grandTotal;
    updateData.cgstAmount = totals.cgstAmount;
    updateData.sgstAmount = totals.sgstAmount;
    updateData.igstAmount = totals.igstAmount;
  }

  // Handle followUp appending
  if (req.body.newFollowUp && req.body.newFollowUp.comment) {
    const followUpEntry = {
      comment: String(req.body.newFollowUp.comment).trim(),
      category: req.body.newFollowUp.category || "General",
      author: userName,
      authorId: req.user?.id || req.user?._id,
      createdAt: new Date()
    };
    if (!updateData.$push) updateData.$push = {};
    updateData.$push.followUps = followUpEntry;
  }

  if (req.body.status && req.body.status !== existingPO.status) {
    const newHistoryItem = {
      status: req.body.status,
      updatedBy: userName,
      updatedAt: new Date()
    };
    if (!updateData.$push) updateData.$push = {};
    updateData.$push.history = newHistoryItem;
  }

  const po = await PurchaseOrder.findOneAndUpdate(
    { _id: id, company: companyId },
    updateData,
    { new: true }
  );

  if (po?.jobWorkChallan || po?.challanNumber || existingPO?.jobWorkChallan || existingPO?.challanNumber) {
    await syncJobWorkChallanPO(req, companyId, po, existingPO.jobWorkChallan, existingPO.challanNumber);
  }

  const prevPlanId = existingPO?.mrpPlanId ? String(existingPO.mrpPlanId) : null;
  const prevPlanNum = existingPO?.mrpNumber ? String(existingPO.mrpNumber).trim() : "";
  const currPlanId = po?.mrpPlanId ? String(po.mrpPlanId) : null;
  const currPlanNum = po?.mrpNumber ? String(po.mrpNumber).trim() : "";

  const affectedPlans = new Set([prevPlanId, prevPlanNum, currPlanId, currPlanNum].filter(Boolean));
  for (const planRef of affectedPlans) {
    try {
      await syncMRPPlanFinancials(planRef, req);
    } catch (e) {
      console.warn(`Failed to sync MRP Plan financials for ${planRef} on PO update:`, e.message);
    }
  }

  res.status(200).json(new ApiResponse(200, po, "PO updated successfully"));
});

export const deletePO = asyncHandler(async (req, res) => {
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const GRN = req.getModel('GRN', grnSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;

  const po = await PurchaseOrder.findOne({ _id: id, company: companyId });
  if (!po) {
    throw new ApiError(404, "PO not found");
  }

  // 1. Check if GRN exists for this PO
  const grnExists = await GRN.exists({
    company: companyId,
    $or: [{ purchaseOrder: id }, { poNumber: po.poNumber }]
  });
  if (grnExists) {
    throw new ApiError(400, "Cannot delete Purchase Order because an Inward GRN receipt has already been created for it.");
  }

  // 2. Check dynamic timeLock governance from Prefix Settings
  const entityKey = po.poType === 'jobwork' ? 'jobWorkPo' : 'purchasePo';
  const governance = await checkTimeLockGovernance(req, entityKey, po.createdAt || po.date, 'delete');
  if (!governance.allowed) {
    throw new ApiError(403, governance.message || "Purchase Order cannot be deleted due to prefix policy time lock.");
  }

  const userName = req.user?.name || req.user?.username || req.user?.email || 'Admin';
  console.log(`[PO Audit] PO ${po.poNumber} (${id}) deleted by ${userName} (${req.user?.id || req.user?._id}) at ${new Date().toISOString()}`);

  await PurchaseOrder.deleteOne({ _id: id, company: companyId });

  if (po.jobWorkChallan || po.challanNumber || po.poNumber) {
    try {
      const JobWork = req.getModel('JobWorkChallan', jobWorkSchema);
      const unlinkOr = [];
      if (po.poNumber) unlinkOr.push({ poNumber: po.poNumber });
      if (isValidObjectId(po.jobWorkChallan)) unlinkOr.push({ _id: po.jobWorkChallan, poNumber: po.poNumber });
      if (po.challanNumber) unlinkOr.push({ challanNumber: po.challanNumber, poNumber: po.poNumber });
      if (unlinkOr.length > 0) {
        await JobWork.updateMany({ company: companyId, $or: unlinkOr }, { $set: { poNumber: "" } });
      }
    } catch (e) {
      console.warn("Failed to unlink JobWork Challan on PO deletion:", e.message);
    }
  }

  const poPlanId = po.mrpPlanId ? String(po.mrpPlanId) : null;
  const poPlanNum = po.mrpNumber ? String(po.mrpNumber).trim() : "";
  const affectedPlans = new Set([poPlanId, poPlanNum].filter(Boolean));
  for (const planRef of affectedPlans) {
    try {
      await syncMRPPlanFinancials(planRef, req);
    } catch (e) {
      console.warn(`Failed to sync MRP Plan financials for ${planRef} on PO deletion:`, e.message);
    }
  }

  res.status(200).json(new ApiResponse(200, {
    deletedPoNumber: po.poNumber,
    deletedBy: userName,
    deletedAt: new Date()
  }, "PO deleted successfully"));
});

export const addPOFollowUp = asyncHandler(async (req, res) => {
  const PurchaseOrder = req.getModel('PurchaseOrder', purchaseOrderSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;
  const { comment, category = "General" } = req.body;

  if (!comment || !String(comment).trim()) {
    throw new ApiError(400, "Follow-up comment is required");
  }

  const existingPO = await PurchaseOrder.findOne({ _id: id, company: companyId });
  if (!existingPO) {
    throw new ApiError(404, "Purchase Order not found");
  }

  const userName = req.user?.name || req.user?.username || req.user?.email || "Authorized User";
  const followUpEntry = {
    comment: String(comment).trim(),
    category: category || "General",
    author: userName,
    authorId: req.user?.id || req.user?._id,
    createdAt: new Date(),
  };

  if (!Array.isArray(existingPO.followUps)) {
    existingPO.followUps = [];
  }
  existingPO.followUps.push(followUpEntry);
  await existingPO.save();

  res.status(200).json(new ApiResponse(200, {
    poId: existingPO._id,
    followUps: existingPO.followUps,
    newFollowUp: followUpEntry
  }, "Follow-up note added successfully"));
});

export const reconcileAllOutwardPOs = asyncHandler(async (req, res) => {
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  const companyId = getCompanyId(req);
  const userId = req.user?.id || req.user?._id;
  const userName = req.user?.name || req.user?.username || req.user?.email || "Admin";

  const poIds = (
    await PurchaseOrder.find({ company: companyId, status: { $ne: "Cancelled" } }).select("_id").lean()
  ).map((p) => p._id);

  const reconciled = poIds.length > 0
    ? await reconcileOutwardPOs(req, poIds, companyId, userId, userName)
    : [];

  res.status(200).json(
    new ApiResponse(
      200,
      { reconciledCount: reconciled.length },
      `Reconciled GRN receipts and status for ${reconciled.length} outward PO(s)`
    )
  );
});

