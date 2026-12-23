import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { updateInventoryStock, extractDualUomOptions } from "./updateInventoryStock.controller.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { getUserAudit } from "../../utils/userAudit.helper.js";
import { componentSchema } from "../../models/ppc/index.js";
import { 
  rawMaterialSchema, 
  boughtOutSchema, 
  rmBoItemSchema, 
  fgItemSchema,
  inventorySchema,
  fgInventoryMonthlySchema,
  locationSchema,
  fgGRNSchema
} from "../../models/store/index.js";
import { mrpPlanSchema } from "../../models/purchase/index.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const isValidObjectId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);

/**
 * Return unused material from Shopfloor WIP back to Main Store
 */
export const returnWipToStore = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    materialId,
    materialName,
    itemType = "rm", // 'rm', 'bo', 'fg'
    quantity,
    unit = "PCS",
    locationId,
    mrpNumber,
    remarks
  } = req.body;

  const returnQty = Number(quantity);
  if (!returnQty || returnQty <= 0) {
    throw new ApiError(400, "Valid return quantity is required");
  }

  if (!materialId && !materialName) {
    throw new ApiError(400, "Material identification is required");
  }

  const docNumber = `WIP-RET-${Date.now()}`;
  const normalizedType = itemType.toLowerCase();

  const hasSec = Boolean(req.body.hasSecondaryUnit);
  const secUnit = req.body.secondaryUnit || "";
  const convFactor = Number(req.body.conversionFactor) || 1;
  const secQty = Number(req.body.secondaryQuantity) || (hasSec && convFactor > 0 ? parseFloat((returnQty * convFactor).toFixed(4)) : 0);

  // ACID Transaction: Stock increment + WIP return StockTransaction commit or roll back together
  await withAcidTransaction(req, async (session) => {
    const sOpts = (extra = {}) => sessionOpts(session, extra);

    if (normalizedType === "fg" || normalizedType === "component" || normalizedType === "inhouse") {
      if (materialId && isValidObjectId(materialId.toString())) {
        const Component = req.getModel("Component", componentSchema);
        await Component.findByIdAndUpdate(materialId, { $inc: { quantity: returnQty } }, sOpts());
      }
    } else {
      const masterType = normalizedType === "bo" ? "BoughtOut" : "RawMaterial";
      await updateInventoryStock(
        req,
        materialId,
        returnQty,
        unit,
        locationId,
        extractDualUomOptions(
          hasSec ? { hasSecondaryUnit: true, secondaryUnit: secUnit, conversionFactor: convFactor, secondaryQuantity: secQty } : null,
          {
            session,
            itemType: masterType,
            transactionCategory: "WIP_RETURN_TO_STORE",
            referenceDocType: "WIPReturn",
            referenceDocNumber: docNumber,
            recipientOrSource: "Main Store",
            purpose: remarks || `Unused material returned from Shopfloor WIP${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
            performedBy: userId,
            performedByName: userName,
          }
        )
      );
    }

    await recordStockTransaction(req, {
      itemType: normalizedType === "bo" ? "BoughtOut" : (normalizedType === "fg" ? "Component" : "RawMaterial"),
      item: materialId && isValidObjectId(materialId.toString()) ? materialId : undefined,
      itemName: materialName || "Returned Material",
      unit: unit,
      movementType: "INWARD",
      transactionCategory: "WIP_RETURN_TO_STORE",
      quantity: returnQty,
      hasSecondaryUnit: hasSec,
      secondaryUnit: secUnit,
      secondaryQuantity: secQty,
      conversionFactor: convFactor,
      referenceDocType: "WIPReturn",
      referenceDocNumber: docNumber,
      recipientOrSource: "Main Store Stock",
      purpose: remarks || `Unused material returned from Shopfloor WIP${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
      performedBy: userId,
      performedByName: userName,
      session,
    });
  });

  return res.status(200).json(new ApiResponse(200, { docNumber, returnQty }, "Material successfully returned from WIP to Main Store"));
});

/**
 * Record Shopfloor Cutting Scrap / Process Waste Write-off
 */
export const recordWipScrap = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    materialId,
    materialName,
    itemType = "rm",
    quantity,
    unit = "PCS",
    scrapReason = "Process Waste / Offcut",
    mrpNumber,
    remarks
  } = req.body;

  const scrapQty = Number(quantity);
  if (!scrapQty || scrapQty <= 0) {
    throw new ApiError(400, "Valid scrap quantity is required");
  }

  const docNumber = `WIP-SCRAP-${Date.now()}`;
  const normalizedType = itemType.toLowerCase();

  // Log scrap deduction in StockTransaction
  await recordStockTransaction(req, {
    itemType: normalizedType === "bo" ? "BoughtOut" : (normalizedType === "fg" ? "Component" : "RawMaterial"),
    item: materialId && isValidObjectId(materialId.toString()) ? materialId : undefined,
    itemName: materialName || "Scrapped Material",
    unit: unit,
    movementType: "OUTWARD",
    transactionCategory: "WIP_SCRAP_WRITEOFF",
    quantity: scrapQty,
    hasSecondaryUnit: Boolean(req.body.hasSecondaryUnit),
    secondaryUnit: req.body.secondaryUnit,
    secondaryQuantity: Number(req.body.secondaryQuantity) || 0,
    conversionFactor: Number(req.body.conversionFactor) || 1,
    referenceDocType: "WIPScrap",
    referenceDocNumber: docNumber,
    recipientOrSource: `Shop Floor Scrap Register (${scrapReason})`,
    purpose: remarks ? `${scrapReason} - ${remarks}` : scrapReason,
    performedBy: userId,
    performedByName: userName
  });

  return res.status(200).json(new ApiResponse(200, { docNumber, scrapQty }, "Shopfloor scrap write-off recorded successfully"));
});

/**
 * Consume Shopfloor WIP stock directly against an MRP Plan (or general production)
 */
export const consumeWipStock = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    materialId,
    materialName,
    itemType = "rm", // 'rm', 'bo', 'fg'
    quantity,
    unit = "PCS",
    mrpPlanId,
    mrpNumber,
    remarks
  } = req.body;

  const consumeQty = Number(quantity);
  if (!consumeQty || consumeQty <= 0) {
    throw new ApiError(400, "Valid consume quantity greater than 0 is required");
  }

  if (!materialId && !materialName) {
    throw new ApiError(400, "Material identification is required");
  }

  let resolvedMrpPlanId = mrpPlanId && isValidObjectId(String(mrpPlanId)) ? mrpPlanId : undefined;
  let resolvedMrpNumber = mrpNumber ? String(mrpNumber).trim() : "";

  if (resolvedMrpPlanId && !resolvedMrpNumber) {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const planDoc = await MRPPlan.findOne({ _id: resolvedMrpPlanId, company: companyId }).select("mrpNumber").lean();
    if (planDoc?.mrpNumber) resolvedMrpNumber = String(planDoc.mrpNumber).trim();
  } else if (resolvedMrpNumber && !resolvedMrpPlanId) {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const planDoc = await MRPPlan.findOne({ company: companyId, mrpNumber: resolvedMrpNumber }).select("_id").lean();
    if (planDoc?._id) resolvedMrpPlanId = planDoc._id;
  }

  const docNumber = `WIP-CONS-${Date.now()}`;
  const normalizedType = String(itemType || "rm").toLowerCase();

  const hasSec = Boolean(req.body.hasSecondaryUnit);
  const secUnit = req.body.secondaryUnit || "";
  const convFactor = Number(req.body.conversionFactor) || 1;
  const secQty = Number(req.body.secondaryQuantity) || (hasSec && convFactor > 0 ? parseFloat((consumeQty * convFactor).toFixed(4)) : 0);

  await recordStockTransaction(req, {
    itemType: normalizedType === "bo" ? "BoughtOut" : (normalizedType === "fg" ? "Component" : "RawMaterial"),
    item: materialId && isValidObjectId(String(materialId)) ? materialId : undefined,
    itemName: materialName || "Consumed Material",
    unit: unit,
    movementType: "OUTWARD",
    transactionCategory: "WIP_CONSUMPTION_OUTWARD",
    quantity: consumeQty,
    hasSecondaryUnit: hasSec,
    secondaryUnit: secUnit,
    secondaryQuantity: secQty,
    conversionFactor: convFactor,
    referenceDocType: "WIPConsumption",
    referenceDocNumber: docNumber,
    mrpPlan: resolvedMrpPlanId,
    mrpNumber: resolvedMrpNumber,
    recipientOrSource: resolvedMrpNumber ? `MRP Consumption (${resolvedMrpNumber})` : "Shopfloor Production Consumption",
    purpose: remarks
      ? (resolvedMrpNumber ? `MRP ${resolvedMrpNumber} - ${remarks}` : remarks)
      : (resolvedMrpNumber ? `Shopfloor WIP consumed for MRP ${resolvedMrpNumber}` : "Shopfloor WIP consumed in production"),
    performedBy: userId,
    performedByName: userName
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      { docNumber, consumeQty, mrpNumber: resolvedMrpNumber, mrpPlanId: resolvedMrpPlanId },
      resolvedMrpNumber
        ? `Consumed ${consumeQty} ${unit} from Shopfloor WIP for MRP ${resolvedMrpNumber}`
        : `Consumed ${consumeQty} ${unit} from Shopfloor WIP`
    )
  );
});

/**
 * Convert Shopfloor RM / BO WIP into In-house FG Component WIP
 * (Enables cutting, blanking, pre-machining to create a Component in WIP,
 * which can then be dispatched on a WIP-to-WIP Returnable DC)
 */
export const convertWipMaterialToComponent = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    materialId,
    materialName,
    itemType = "rm", // 'rm' or 'bo'
    quantity, // source RM/BO quantity consumed from WIP
    unit = "PCS",
    hasSecondaryUnit,
    secondaryUnit,
    secondaryQuantity,
    conversionFactor,
    targetComponentId,
    targetComponentName,
    targetComponentCode,
    targetDescription,
    targetType = "Component",
    targetQuantity, // produced FG/Component quantity in WIP
    targetUnit = "PCS",
    targetHasSecondaryUnit,
    targetSecondaryUnit,
    targetSecondaryQuantity,
    targetConversionFactor,
    remarks,
    mrpNumber
  } = req.body;

  const sourceQty = Number(quantity);
  if (!sourceQty || sourceQty <= 0) {
    throw new ApiError(400, "Valid source quantity consumed from WIP is required");
  }

  const producedQty = Number(targetQuantity);
  if (!producedQty || producedQty <= 0) {
    throw new ApiError(400, "Valid target quantity produced is required");
  }

  const cleanTargetName = (targetComponentName || "").trim();
  if (!cleanTargetName) {
    throw new ApiError(400, "Target Component / Sub-assembly name is required");
  }

  // Sanitize source materialId (strip 'rm_' or 'bo_' prefixes from virtual WIP keys)
  let cleanMaterialId = materialId;
  if (typeof cleanMaterialId === 'string' && cleanMaterialId.includes('_')) {
    cleanMaterialId = cleanMaterialId.split('_').slice(1).join('_');
  }

  const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
  const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
  const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);

  if (!cleanMaterialId || !isValidObjectId(cleanMaterialId.toString())) {
    const foundDoc = await RawMaterial.findOne({ company: companyId, name: materialName })
      || await BoughtOut.findOne({ company: companyId, name: materialName })
      || await RmBoItem.findOne({ company: companyId, name: materialName })
      || await Component.findOne({ company: companyId, componentName: materialName })
      || await FGItem.findOne({ company: companyId, name: materialName });
    if (foundDoc) {
      cleanMaterialId = foundDoc._id;
    }
  }

  let resolvedComponentId = null;
  let resolvedItemType = "Component";

  // Sanitize targetComponentId if passed with prefix (e.g. 'fg_...' or 'comp_...')
  let cleanTargetCompId = targetComponentId;
  if (typeof cleanTargetCompId === 'string' && cleanTargetCompId.includes('_')) {
    cleanTargetCompId = cleanTargetCompId.split('_').slice(1).join('_');
  }

  let existingTarget = null;
  if (cleanTargetCompId && isValidObjectId(cleanTargetCompId.toString())) {
    existingTarget = await FGItem.findOne({ _id: cleanTargetCompId, company: companyId })
      || await Component.findOne({ _id: cleanTargetCompId, company: companyId });
  }

  if (!existingTarget) {
    // 1. Check FGItem master catalog first to prevent duplicate component creation
    existingTarget = await FGItem.findOne({
      company: companyId,
      $or: [
        { name: new RegExp(`^${cleanTargetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") },
        ...(targetComponentCode ? [{ code: new RegExp(`^${targetComponentCode.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") }] : [])
      ]
    });
  }

  if (!existingTarget) {
    // 2. Check Component catalog
    existingTarget = await Component.findOne({
      company: companyId,
      $or: [
        { componentName: new RegExp(`^${cleanTargetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") },
        ...(targetComponentCode ? [{ componentCode: new RegExp(`^${targetComponentCode.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") }] : [])
      ]
    });
  }

  if (existingTarget) {
    resolvedComponentId = existingTarget._id;
    resolvedItemType = (existingTarget.name && !existingTarget.componentName) ? "FGItem" : "Component";
    // NOTE: Conversion is an in-process Shopfloor WIP event.
    // Do NOT mutate warehouse stock (existingTarget.quantity). WIP stock is increased via StockTransaction below.
  } else {
    // Only if not found in any master catalog, create a new Component catalog reference with quantity: 0 (WIP only)
    const compCode = targetComponentCode?.trim() || `COMP-${Date.now().toString().slice(-6)}`;
    const newComp = await Component.create({
      company: companyId,
      componentCode: compCode,
      componentName: cleanTargetName,
      description: targetDescription || `In-house WIP Component converted from ${materialName || "Material"}`,
      type: targetType || "Component",
      unit: targetUnit || "PCS",
      hasSecondaryUnit: Boolean(targetHasSecondaryUnit),
      secondaryUnit: targetSecondaryUnit || "",
      conversionFactor: Number(targetConversionFactor) || 1,
      quantity: 0, // 0 warehouse inventory; WIP stock is tracked via WIP_COMPONENT_CONVERT_INWARD
      isInventoryItem: true
    });
    resolvedComponentId = newComp._id;
    resolvedItemType = "Component";
  }

  const docNumber = `WIP-CONV-${Date.now()}`;
  const normalizedType = (itemType || "rm").toLowerCase();
  let sourceCategory = "RawMaterial";
  if (normalizedType === "bo" || normalizedType === "boughtout") {
    sourceCategory = "BoughtOut";
  } else if (normalizedType === "fg" || normalizedType === "component" || normalizedType === "subassembly") {
    sourceCategory = "Component";
  }

  const isSourceDual = Boolean(hasSecondaryUnit);
  const sourceSecFactor = Number(conversionFactor) || 1;
  const resolvedSourceSecQty = Number(secondaryQuantity) || (isSourceDual && sourceSecFactor > 0 ? parseFloat((sourceQty * sourceSecFactor).toFixed(4)) : 0);

  const isTargetDual = Boolean(targetHasSecondaryUnit);
  const targetSecFactor = Number(targetConversionFactor) || 1;
  const resolvedTargetSecQty = Number(targetSecondaryQuantity) || (isTargetDual && targetSecFactor > 0 ? parseFloat((producedQty * targetSecFactor).toFixed(4)) : 0);

  // ACID Transaction: Outward RM/BO WIP deduction + Inward Component WIP addition commit or roll back atomically
  await withAcidTransaction(req, async (session) => {
    // 1. Log Outward RM/BO/FG deduction from Shopfloor WIP
    await recordStockTransaction(req, {
      itemType: sourceCategory,
      item: cleanMaterialId && isValidObjectId(cleanMaterialId.toString()) ? cleanMaterialId : undefined,
      itemName: materialName || "Shopfloor WIP Item",
      unit: unit,
      movementType: "OUTWARD",
      transactionCategory: "WIP_RM_CONVERT_OUTWARD",
      quantity: sourceQty,
      hasSecondaryUnit: isSourceDual,
      secondaryUnit: secondaryUnit || "",
      secondaryQuantity: resolvedSourceSecQty,
      conversionFactor: sourceSecFactor,
      referenceDocType: "WIPConversion",
      referenceDocNumber: docNumber,
      recipientOrSource: `Shopfloor Component WIP (${cleanTargetName})`,
      purpose: remarks || `Converted ${sourceQty} ${unit} into ${producedQty} ${targetUnit} ${cleanTargetName}${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
      performedBy: userId,
      performedByName: userName,
      session,
    });

    // 2. Log Inward Component addition into Shopfloor WIP (Increases WIP Stock Only)
    await recordStockTransaction(req, {
      itemType: resolvedItemType,
      item: resolvedComponentId,
      itemName: cleanTargetName,
      unit: targetUnit || "PCS",
      movementType: "INWARD",
      transactionCategory: "WIP_COMPONENT_CONVERT_INWARD",
      quantity: producedQty,
      hasSecondaryUnit: isTargetDual,
      secondaryUnit: targetSecondaryUnit || "",
      secondaryQuantity: resolvedTargetSecQty,
      conversionFactor: targetSecFactor,
      referenceDocType: "WIPConversion",
      referenceDocNumber: docNumber,
      recipientOrSource: `Shopfloor Conversion (${materialName || "Material"})`,
      purpose: remarks || `In-house WIP Component produced from ${sourceQty} ${unit} of ${materialName || "Material"}${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
      performedBy: userId,
      performedByName: userName,
      session,
    });
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        docNumber,
        sourceConsumedQty: sourceQty,
        producedQty: producedQty,
        targetComponentId: resolvedComponentId,
        targetComponentName: cleanTargetName
      },
      `Successfully converted ${sourceQty} ${unit} of ${materialName} into ${producedQty} ${targetUnit} of ${cleanTargetName} in Shopfloor WIP`
    )
  );
});

/**
 * Convert Multiple Shopfloor RM & BO WIP Items into One In-house WIP FG / Component
 * (Enables assembly, fabrication, and multi-component production directly on the shop floor)
 */
export const convertMultipleWipToFg = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    targetItemId,
    targetItemName,
    targetItemCode,
    targetDescription,
    targetType = "Component",
    targetQuantity,
    targetUnit = "PCS",
    targetHasSecondaryUnit,
    targetSecondaryUnit,
    targetSecondaryQuantity,
    targetConversionFactor,
    consumedItems = [],
    remarks,
    mrpNumber
  } = req.body;

  const producedQty = Number(targetQuantity);
  if (!producedQty || producedQty <= 0) {
    throw new ApiError(400, "Valid target quantity produced is required");
  }

  const cleanTargetName = (targetItemName || "").trim();
  if (!cleanTargetName) {
    throw new ApiError(400, "Target WIP FG / Component name is required");
  }

  if (!Array.isArray(consumedItems) || consumedItems.length === 0) {
    throw new ApiError(400, "At least one RM or BO item must be selected to consume");
  }

  // Validate each consumed item
  for (let i = 0; i < consumedItems.length; i++) {
    const item = consumedItems[i];
    const qty = Number(item.quantity);
    if (!qty || qty <= 0) {
      throw new ApiError(400, `Item #${i + 1} (${item.materialName || "Material"}): Valid consumed quantity greater than 0 is required`);
    }
  }

  const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
  const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
  const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);

  // Resolve target item in FGItem or Component catalogs
  let resolvedComponentId = null;
  let resolvedItemType = "Component";

  let cleanTargetId = targetItemId;
  if (typeof cleanTargetId === 'string' && cleanTargetId.includes('_')) {
    cleanTargetId = cleanTargetId.split('_').slice(1).join('_');
  }

  let existingTarget = null;
  if (cleanTargetId && isValidObjectId(cleanTargetId.toString())) {
    existingTarget = await FGItem.findOne({ _id: cleanTargetId, company: companyId })
      || await Component.findOne({ _id: cleanTargetId, company: companyId });
  }

  if (!existingTarget) {
    existingTarget = await FGItem.findOne({
      company: companyId,
      $or: [
        { name: new RegExp(`^${cleanTargetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") },
        ...(targetItemCode ? [{ code: new RegExp(`^${targetItemCode.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") }] : [])
      ]
    });
  }

  if (!existingTarget) {
    existingTarget = await Component.findOne({
      company: companyId,
      $or: [
        { componentName: new RegExp(`^${cleanTargetName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") },
        ...(targetItemCode ? [{ componentCode: new RegExp(`^${targetItemCode.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, "i") }] : [])
      ]
    });
  }

  if (existingTarget) {
    resolvedComponentId = existingTarget._id;
    resolvedItemType = (existingTarget.name && !existingTarget.componentName) ? "FGItem" : "Component";
    // NOTE: Conversion is an in-process Shopfloor WIP event. Do NOT mutate warehouse stock.
  } else {
    // Create new Component catalog reference with quantity: 0 (WIP only)
    const compCode = targetItemCode?.trim() || `COMP-${Date.now().toString().slice(-6)}`;
    const newComp = await Component.create({
      company: companyId,
      componentCode: compCode,
      componentName: cleanTargetName,
      description: targetDescription || `In-house WIP Component assembled from ${consumedItems.length} items`,
      type: targetType || "Component",
      unit: targetUnit || "PCS",
      hasSecondaryUnit: Boolean(targetHasSecondaryUnit),
      secondaryUnit: targetSecondaryUnit || "",
      conversionFactor: Number(targetConversionFactor) || 1,
      quantity: 0,
      isInventoryItem: true
    });
    resolvedComponentId = newComp._id;
    resolvedItemType = "Component";
  }

  const docNumber = `WIP-CONV-${Date.now()}`;
  const recordedOutwardTransactions = [];

  const isTargetDual = Boolean(targetHasSecondaryUnit);
  const targetSecFactor = Number(targetConversionFactor) || 1;
  const resolvedTargetSecQty = Number(targetSecondaryQuantity) || (isTargetDual && targetSecFactor > 0 ? parseFloat((producedQty * targetSecFactor).toFixed(4)) : 0);

  // ACID Transaction: All consumed WIP outward deductions + produced WIP FG inward commit or roll back atomically
  await withAcidTransaction(req, async (session) => {
    // 1. Log Outward RM & BO deductions from Shopfloor WIP
    for (const item of consumedItems) {
      const consumedQty = Number(item.quantity);
      let cleanMatId = item.materialId;
      if (typeof cleanMatId === 'string' && cleanMatId.includes('_')) {
        cleanMatId = cleanMatId.split('_').slice(1).join('_');
      }

      if (!cleanMatId || !isValidObjectId(cleanMatId.toString())) {
        const foundDoc = await RawMaterial.findOne({ company: companyId, name: item.materialName })
          || await BoughtOut.findOne({ company: companyId, name: item.materialName })
          || await RmBoItem.findOne({ company: companyId, name: item.materialName })
          || await Component.findOne({ company: companyId, componentName: item.materialName })
          || await FGItem.findOne({ company: companyId, name: item.materialName });
        if (foundDoc) {
          cleanMatId = foundDoc._id;
        }
      }

      const normType = (item.itemType || "rm").toLowerCase();
      let sourceCategory = "RawMaterial";
      if (normType === "bo" || normType === "boughtout" || normType === "bought out") {
        sourceCategory = "BoughtOut";
      } else if (normType === "fg" || normType === "component" || normType === "subassembly") {
        sourceCategory = "Component";
      }

      const isItemDual = Boolean(item.hasSecondaryUnit);
      const itemSecFactor = Number(item.conversionFactor) || 1;
      const resolvedItemSecQty = Number(item.secondaryQuantity) || (isItemDual && itemSecFactor > 0 ? parseFloat((consumedQty * itemSecFactor).toFixed(4)) : 0);

      const tx = await recordStockTransaction(req, {
        itemType: sourceCategory,
        item: cleanMatId && isValidObjectId(cleanMatId.toString()) ? cleanMatId : undefined,
        itemName: item.materialName || "Shopfloor Consumed Item",
        unit: item.unit || "PCS",
        movementType: "OUTWARD",
        transactionCategory: "WIP_RM_CONVERT_OUTWARD",
        quantity: consumedQty,
        hasSecondaryUnit: isItemDual,
        secondaryUnit: item.secondaryUnit || "",
        secondaryQuantity: resolvedItemSecQty,
        conversionFactor: itemSecFactor,
        referenceDocType: "WIPConversion",
        referenceDocNumber: docNumber,
        recipientOrSource: `Shopfloor Assembly (${cleanTargetName})`,
        purpose: remarks || `Consumed ${consumedQty} ${item.unit || "PCS"} to produce ${producedQty} ${targetUnit} of ${cleanTargetName}${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
        performedBy: userId,
        performedByName: userName,
        session,
      });
      recordedOutwardTransactions.push(tx);
    }

    // 2. Log Inward WIP FG addition into Shopfloor WIP (Increases WIP Stock Only)
    await recordStockTransaction(req, {
      itemType: resolvedItemType,
      item: resolvedComponentId,
      itemName: cleanTargetName,
      unit: targetUnit || "PCS",
      movementType: "INWARD",
      transactionCategory: "WIP_COMPONENT_CONVERT_INWARD",
      quantity: producedQty,
      hasSecondaryUnit: isTargetDual,
      secondaryUnit: targetSecondaryUnit || "",
      secondaryQuantity: resolvedTargetSecQty,
      conversionFactor: targetSecFactor,
      referenceDocType: "WIPConversion",
      referenceDocNumber: docNumber,
      recipientOrSource: `Shopfloor Assembly Line (${consumedItems.length} items)`,
      purpose: remarks || `In-house WIP FG produced from ${consumedItems.length} RM/BO components${mrpNumber ? ` (MRP #${mrpNumber})` : ""}`,
      performedBy: userId,
      performedByName: userName,
      session,
    });
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        docNumber,
        consumedCount: consumedItems.length,
        producedQty,
        targetComponentId: resolvedComponentId,
        targetComponentName: cleanTargetName
      },
      `Successfully assembled ${producedQty} ${targetUnit} of ${cleanTargetName} from ${consumedItems.length} RM/BO items in Shopfloor WIP`
    )
  );
});

/**
 * Move Finished Goods (FG) item directly from Shopfloor WIP into Main FG Inventory
 */
export const moveWipToFgInventory = asyncHandler(async (req, res) => {
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);
  const {
    materialId,
    materialName,
    quantity,
    unit = "PCS",
    hasSecondaryUnit,
    secondaryUnit,
    secondaryQuantity,
    conversionFactor,
    locationId,
    location,
    mrpPlanId,
    mrpNumber,
    remarks
  } = req.body;

  const transferQty = Number(quantity);
  if (!transferQty || transferQty <= 0) {
    throw new ApiError(400, "Valid transfer quantity greater than 0 is required");
  }

  if (!materialId && !materialName) {
    throw new ApiError(400, "Finished Goods item identification is required");
  }

  let cleanId = materialId;
  if (typeof cleanId === "string" && cleanId.includes("_")) {
    cleanId = cleanId.split("_").slice(1).join("_");
  }

  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);
  const Inventory = req.getModel("Inventory", inventorySchema);
  const FGInventoryMonthly = req.getModel("FGInventoryMonthly", fgInventoryMonthlySchema);
  const Location = req.getModel("Location", locationSchema);
  const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
  const FGGRN = req.getModel("FGGRN", fgGRNSchema);

  // 1. Resolve item in FGItem or Component catalog
  let fgDoc = null;
  let itemModelType = "FGItem";

  if (cleanId && isValidObjectId(cleanId.toString())) {
    fgDoc = await FGItem.findOne({ _id: cleanId, company: companyId })
      || await Component.findOne({ _id: cleanId, company: companyId });
  }

  if (!fgDoc && materialName) {
    const cleanName = materialName.trim();
    fgDoc = await FGItem.findOne({
      company: companyId,
      name: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
    }) || await Component.findOne({
      company: companyId,
      componentName: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
    });
  }

  if (fgDoc && fgDoc.componentName && !fgDoc.name) {
    itemModelType = "Component";
  }

  const targetName = fgDoc?.name || fgDoc?.componentName || materialName || "Finished Goods";
  const targetCode = fgDoc?.code || fgDoc?.componentCode || "";
  const targetUnit = unit || fgDoc?.unit || "PCS";
  const isDual = Boolean(hasSecondaryUnit || fgDoc?.hasSecondaryUnit);
  const resolvedSecUnit = secondaryUnit || fgDoc?.secondaryUnit || "";
  const resolvedConvFactor = Number(conversionFactor || fgDoc?.conversionFactor) || 1;
  const resolvedSecQty = Number(secondaryQuantity) || (isDual && resolvedConvFactor > 0 ? parseFloat((transferQty * resolvedConvFactor).toFixed(4)) : 0);

  // 2. If MRP Plan is linked, strictly validate item existence and quantity cap
  let linkedPlan = null;
  let matchingFgItemInPlan = null;

  if (mrpPlanId || mrpNumber) {
    const planQuery = { company: companyId };
    if (mrpPlanId && isValidObjectId(mrpPlanId.toString())) {
      planQuery._id = mrpPlanId;
    } else if (mrpNumber) {
      planQuery.mrpNumber = mrpNumber.trim();
    }

    linkedPlan = await MRPPlan.findOne(planQuery);
    if (!linkedPlan) {
      throw new ApiError(404, `Linked MRP Plan not found (${mrpPlanId || mrpNumber})`);
    }

    const targetFgIdStr = fgDoc?._id ? fgDoc._id.toString() : (cleanId && isValidObjectId(cleanId.toString()) ? cleanId.toString() : "");
    const targetNameLow = targetName.trim().toLowerCase();
    const targetCodeLow = targetCode.trim().toLowerCase();

    matchingFgItemInPlan = (linkedPlan.fgItems || []).find(fg => {
      const fgRefId = fg.fgItem ? String(fg.fgItem?._id || fg.fgItem) : "";
      const fgNameLow = (fg.fgItemName || fg.name || "").trim().toLowerCase();
      const fgCodeLow = (fg.fgItemCode || fg.code || "").trim().toLowerCase();

      if (targetFgIdStr && fgRefId && targetFgIdStr === fgRefId) return true;
      if (targetCodeLow && fgCodeLow && targetCodeLow === fgCodeLow) return true;
      if (targetNameLow && fgNameLow && targetNameLow === fgNameLow) return true;
      return false;
    });

    if (!matchingFgItemInPlan) {
      throw new ApiError(
        400,
        `Item "${targetName}" does not exist in MRP Plan #${linkedPlan.mrpNumber}. Please select an MRP Plan that contains this Finished Good.`
      );
    }

    const plannedQty = Number(matchingFgItemInPlan.quantity) || 0;
    const alreadyReceivedQty = Number(matchingFgItemInPlan.receivedQuantity) || 0;
    const remainingPendingMRP = Math.max(0, plannedQty - alreadyReceivedQty);

    if (transferQty > remainingPendingMRP) {
      throw new ApiError(
        400,
        `Transfer quantity (${transferQty} ${targetUnit}) exceeds the remaining pending quantity (${remainingPendingMRP} ${targetUnit}) in MRP Plan #${linkedPlan.mrpNumber}. Over-fulfillment is not allowed.`
      );
    }
  }

  // ACID Transaction: FGItem/Component + Inventory + Monthly FG + MRPPlan + FGGRN + StockTransaction
  let previousStock = 0;
  let newStock = transferQty;
  const docNumber = `WIP-FG-TRF-${Date.now()}`;

  // 4. Resolve Destination Location if provided (read-only)
  let resolvedLocationName = location || "";
  let resolvedLocationId = locationId && isValidObjectId(locationId.toString()) ? locationId : undefined;
  if (resolvedLocationId && !resolvedLocationName) {
    const locDoc = await Location.findOne({ _id: resolvedLocationId, company: companyId });
    if (locDoc) resolvedLocationName = locDoc.name;
  }

  await withAcidTransaction(req, async (session) => {
    const sOpts = (extra = {}) => sessionOpts(session, extra);

    // 3. Increment stock in Master Catalog (FGItem or Component)
    if (fgDoc) {
      previousStock = Number(fgDoc.quantity || 0);
      newStock = previousStock + transferQty;
      if (itemModelType === "FGItem") {
        await FGItem.findByIdAndUpdate(fgDoc._id, { $inc: { quantity: transferQty } }, sOpts());
      } else {
        await Component.findByIdAndUpdate(fgDoc._id, { $inc: { quantity: transferQty } }, sOpts());
      }
    }

    // 5. Update or Upsert in Inventory Collection
    let invQuery = {
      company: companyId,
      $or: []
    };
    if (fgDoc?._id) invQuery.$or.push({ materialId: fgDoc._id });
    if (targetCode) invQuery.$or.push({ materialCode: targetCode.trim() });
    if (targetName) invQuery.$or.push({ materialName: targetName.trim() });

    let inventory = null;
    if (invQuery.$or.length > 0) {
      inventory = await Inventory.findOne(invQuery, null, sOpts());
    }

    if (inventory) {
      const updateFields = {
        $inc: { 
          currentStock: transferQty,
          ...(isDual ? { secondaryCurrentStock: resolvedSecQty } : {})
        }
      };
      if (resolvedLocationName) updateFields.$set = { ...(updateFields.$set || {}), location: resolvedLocationName };
      if (resolvedLocationId) updateFields.$set = { ...(updateFields.$set || {}), locationId: resolvedLocationId };
      
      await Inventory.findByIdAndUpdate(inventory._id, updateFields, sOpts());
    } else if (fgDoc) {
      await Inventory.create([{
        company: companyId,
        materialId: fgDoc._id,
        materialCode: targetCode || `FG-${Date.now().toString().slice(-6)}`,
        materialName: targetName,
        unit: targetUnit,
        hasSecondaryUnit: isDual,
        secondaryUnit: resolvedSecUnit,
        conversionFactor: resolvedConvFactor,
        currentStock: transferQty,
        secondaryCurrentStock: resolvedSecQty,
        itemType: "Finished Goods",
        location: resolvedLocationName || "Main Store",
        locationId: resolvedLocationId
      }], sOpts());
    }

    // 6. Update Monthly FG Inventory Tracking
    if (fgDoc && itemModelType === "FGItem") {
      const currentDate = new Date();
      const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, "0")}`;
      await FGInventoryMonthly.findOneAndUpdate(
        { company: companyId, fgItem: fgDoc._id, month: currentMonthStr },
        { $inc: { totalInwardQuantity: transferQty } },
        sOpts({ upsert: true, new: true })
      );
    }

    // 7. If MRP Plan is linked, synchronize FG receipt and update status
    if (linkedPlan && matchingFgItemInPlan) {
      const currentReceived = Number(matchingFgItemInPlan.receivedQuantity) || 0;
      matchingFgItemInPlan.receivedQuantity = currentReceived + transferQty;

      const totalPlannedQty = (linkedPlan.fgItems || []).reduce((acc, f) => acc + (Number(f.quantity) || 0), 0);
      const totalReceivedQty = (linkedPlan.fgItems || []).reduce((acc, f) => acc + (Number(f.receivedQuantity) || 0), 0);

      const previousStatus = linkedPlan.status;
      let newStatus = previousStatus;

      if (totalPlannedQty > 0 && totalReceivedQty >= totalPlannedQty) {
        newStatus = "Completed";
        if (!linkedPlan.completedAt) linkedPlan.completedAt = new Date();
      } else if (totalReceivedQty > 0) {
        newStatus = "Partially Received";
        linkedPlan.completedAt = null;
      } else if (previousStatus === "Planned") {
        newStatus = "In Production";
      }

      linkedPlan.status = newStatus;

      if (!linkedPlan.editHistory) linkedPlan.editHistory = [];
      linkedPlan.editHistory.push({
        updatedBy: userId,
        updatedByName: userName,
        updatedAt: new Date(),
        action: "WIP to FG Store Transfer",
        remarks: `Transferred ${transferQty} ${targetUnit} of "${targetName}" from Shopfloor WIP to Main Store FG. Progress: ${matchingFgItemInPlan.receivedQuantity}/${matchingFgItemInPlan.quantity}. Status: '${previousStatus}' → '${newStatus}'.`
      });

      await linkedPlan.save(sOpts());

      // Create formal FGGRN document for audit trail
      const grnNumber = `FG-GRN-${Date.now().toString().slice(-6)}`;
      await FGGRN.create([{
        company: companyId,
        grnNumber,
        date: new Date(),
        mrpPlan: linkedPlan._id,
        mrpNumber: linkedPlan.mrpNumber,
        qcRequired: false,
        status: "Received",
        remarks: remarks || `Moved from Shopfloor WIP to Main Store FG (MRP #${linkedPlan.mrpNumber})`,
        items: [
          {
            fgItem: fgDoc?._id,
            itemName: targetName,
            quantity: transferQty,
            receivedQuantity: transferQty,
            acceptedQuantity: transferQty,
            unit: targetUnit,
            hasSecondaryUnit: isDual,
            secondaryUnit: resolvedSecUnit,
            conversionFactor: resolvedConvFactor,
            secondaryQuantity: resolvedSecQty,
          }
        ]
      }], sOpts());
    }

    // 8. Record StockTransaction for Audit Trail & Movement Tracking
    await recordStockTransaction(req, {
      itemType: itemModelType,
      item: fgDoc?._id || (cleanId && isValidObjectId(cleanId.toString()) ? cleanId : undefined),
      itemName: targetName,
      unit: targetUnit,
      hasSecondaryUnit: isDual,
      secondaryUnit: resolvedSecUnit,
      secondaryQuantity: resolvedSecQty,
      conversionFactor: resolvedConvFactor,
      movementType: "INWARD",
      transactionCategory: "WIP_TO_FG_STORE_TRANSFER",
      quantity: transferQty,
      previousStock,
      newStock,
      referenceDocType: "WIPTransfer",
      referenceDocNumber: docNumber,
      mrpPlan: linkedPlan?._id || undefined,
      mrpNumber: linkedPlan?.mrpNumber || (mrpNumber ? String(mrpNumber).trim() : ""),
      recipientOrSource: "Main Store FG Inventory",
      purpose: remarks || `FG transferred from Shopfloor WIP to Main Store Inventory${linkedPlan ? ` (MRP #${linkedPlan.mrpNumber})` : ""}`,
      performedBy: userId,
      performedByName: userName,
      session,
    });
  });

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        docNumber,
        transferQty,
        itemName: targetName,
        newStock,
        mrpNumber: linkedPlan?.mrpNumber,
        mrpStatus: linkedPlan?.status
      },
      linkedPlan
        ? `Successfully transferred ${transferQty} ${targetUnit} of ${targetName} to FG Store & updated MRP #${linkedPlan.mrpNumber} status to '${linkedPlan.status}'`
        : `Successfully transferred ${transferQty} ${targetUnit} of ${targetName} from Shopfloor WIP to Main Store FG Inventory`
    )
  );
});

