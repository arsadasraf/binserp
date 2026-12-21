import mongoose from "mongoose";
import {
  jobWorkSchema,
  rmBoItemSchema,
  rawMaterialSchema,
  boughtOutSchema,
  consumableItemSchema,
  materialIssueSchema,
  fgItemSchema,
  inventorySchema,
  stockTransactionSchema,
} from "../models/store/index.js";
import { componentSchema } from "../models/ppc/index.js";

/**
 * Escapes special RegExp characters so user/item names containing (), [], +, *, ., / etc.
 * never cause RegExp SyntaxError or wildcard probing (AGENTS.md Rule 6).
 */
export const escapeRegex = (str = "") =>
  String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const cleanItemId = (val) => {
  if (!val) return null;
  const raw = typeof val === "object" && val !== null ? (val._id || val.id || "") : String(val);
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const stripped = trimmed.includes("_") ? trimmed.split("_").slice(1).join("_") : trimmed;
  return mongoose.Types.ObjectId.isValid(stripped) ? stripped : null;
};

export const normalizeJobWorkItemType = (rawType = "") => {
  const t = String(rawType || "").trim().toLowerCase();
  if (t === "bo" || t === "boughtout" || t === "bought out") return "bo";
  if (t === "rm" || t === "rawmaterial" || t === "raw material") return "rm";
  if (t === "consumable" || t === "consumables") return "consumable";
  if (
    t === "fg" ||
    t === "inhouse" ||
    t === "finishedgoods" ||
    t === "component" ||
    t === "subassembly" ||
    t === "assembly"
  ) {
    return "fg";
  }
  return "rm";
};

/**
 * Resolves the master document across all item collections (RawMaterial, BoughtOut,
 * ConsumableItem, RmBoItem, FGItem, Component) to get canonical name, code, and fallback stock.
 */
export const resolveMasterItemInfo = async (req, companyId, { itemId, itemName, itemType }) => {
  const validId = cleanItemId(itemId);
  const normType = normalizeJobWorkItemType(itemType);

  const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
  const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
  const ConsumableItem = req.getModel("ConsumableItem", consumableItemSchema);
  const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);

  let doc = null;
  if (validId) {
    if (normType === "fg") {
      doc = (await FGItem.findById(validId).lean()) || (await Component.findById(validId).lean());
    } else if (normType === "consumable") {
      doc = (await ConsumableItem.findById(validId).lean()) || (await RmBoItem.findById(validId).lean());
    } else if (normType === "bo") {
      doc = (await BoughtOut.findById(validId).lean()) || (await RmBoItem.findById(validId).lean());
    } else {
      doc = (await RawMaterial.findById(validId).lean()) || (await RmBoItem.findById(validId).lean());
    }
    // Broad fallback in case itemType was misclassified on client
    if (!doc) {
      doc =
        (await RmBoItem.findById(validId).lean()) ||
        (await RawMaterial.findById(validId).lean()) ||
        (await BoughtOut.findById(validId).lean()) ||
        (await ConsumableItem.findById(validId).lean()) ||
        (await FGItem.findById(validId).lean()) ||
        (await Component.findById(validId).lean());
    }
  }

  const resolvedName = (doc?.name || doc?.componentName || itemName || "").trim();
  const resolvedCode = (doc?.code || doc?.componentCode || "").trim();
  const masterFallbackStock = doc
    ? Number(doc.currentStock !== undefined ? doc.currentStock : doc.quantity) || 0
    : 0;

  return {
    validId,
    normType,
    doc,
    resolvedName,
    resolvedCode,
    masterFallbackStock,
  };
};

/**
 * Computes live Main Store available stock consistently with getWipInventory / Main Store Inventory.
 * Checks Inventory by materialId/_id, then materialCode, then exact escaped materialName,
 * falling back to the master document stock only if no Inventory record exists.
 */
export const getMainStoreAvailableStock = async (
  req,
  companyId,
  { itemId, itemName, itemType }
) => {
  const Inventory = req.getModel("Inventory", inventorySchema);
  const { validId, resolvedName, resolvedCode, masterFallbackStock } =
    await resolveMasterItemInfo(req, companyId, { itemId, itemName, itemType });

  const orConditions = [];
  if (validId) {
    orConditions.push({ materialId: validId }, { _id: validId });
  }
  if (resolvedCode) {
    orConditions.push({
      materialCode: new RegExp(`^${escapeRegex(resolvedCode)}$`, "i"),
    });
  }
  if (resolvedName) {
    orConditions.push({
      materialName: new RegExp(`^${escapeRegex(resolvedName)}$`, "i"),
    });
  }

  if (orConditions.length > 0) {
    const invDocs = await Inventory.find({
      company: companyId,
      $or: orConditions,
    })
      .select("materialId materialCode materialName currentStock quantity")
      .lean();

    if (invDocs && invDocs.length > 0) {
      // Prefer exact materialId/_id match first; if multiple exist (e.g. RawMaterial vs RmBoItem sync),
      // pick the highest non-negative live balance among matching records so stale 0 rows never block valid stock.
      const exactIdMatches = validId
        ? invDocs.filter(
            (d) =>
              String(d.materialId || "") === String(validId) ||
              String(d._id || "") === String(validId)
          )
        : [];

      const getInvQty = (d) =>
        Number(d.currentStock !== undefined ? d.currentStock : d.quantity) || 0;

      const bestExact = exactIdMatches.reduce((max, d) => Math.max(max, getInvQty(d)), 0);
      const bestAny = invDocs.reduce((max, d) => Math.max(max, getInvQty(d)), 0);

      // If exact ID record has > 0 use it; otherwise if another Inventory record for the same code/name has stock use it.
      return Math.max(bestExact, bestAny);
    }
  }

  return Math.max(0, masterFallbackStock);
};

/**
 * Computes live Shopfloor WIP available stock aligned 1:1 with getWipInventory.controller.js:
 *  + MaterialIssue (Issued / Completed / Approved)
 *  + JobWorkChallan accepted returns from BOTH store-to-wip AND wip-to-wip
 *  + StockTransaction WIP_COMPONENT_CONVERT_INWARD
 *  - JobWorkChallan outward dispatches (wip-to-wip for any type, or FG dispatched from WIP)
 *  - StockTransaction WIP outward adjustments (Return to Store, Scrap, Consumption, RM Convert, Transfer to FG Store)
 *  (Also checks direct Component/FGItem shopfloor quantity when no ledger inflows exist)
 */
export const getShopfloorWipAvailableStock = async (
  req,
  companyId,
  { itemId, itemName, itemType, excludeChallanId = null }
) => {
  const MaterialIssue = req.getModel("MaterialIssue", materialIssueSchema);
  const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
  const StockTransaction = req.getModel("StockTransaction", stockTransactionSchema);
  const Component = req.getModel("Component", componentSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);

  const { validId, normType, resolvedName, resolvedCode } =
    await resolveMasterItemInfo(req, companyId, { itemId, itemName, itemType });

  const nameLower = resolvedName.toLowerCase();
  const codeLower = resolvedCode.toLowerCase();
  const escapedNameRegex = resolvedName
    ? new RegExp(`^${escapeRegex(resolvedName)}$`, "i")
    : null;
  const escapedCodeRegex = resolvedCode
    ? new RegExp(`^${escapeRegex(resolvedCode)}$`, "i")
    : null;

  const matchesTarget = (candidateId, candidateName, candidateCode) => {
    const cid = cleanItemId(candidateId);
    if (validId && cid && cid === validId) return true;
    if (codeLower && candidateCode && String(candidateCode).trim().toLowerCase() === codeLower) {
      return true;
    }
    if (nameLower && candidateName && String(candidateName).trim().toLowerCase() === nameLower) {
      return true;
    }
    return false;
  };

  // Run all WIP source queries in parallel
  const issueElemMatchOr = [];
  if (validId) {
    issueElemMatchOr.push(
      { material: validId },
      { fgItem: validId },
      { component: validId },
      { item: validId }
    );
  }
  if (escapedNameRegex) {
    issueElemMatchOr.push({ materialName: escapedNameRegex }, { itemName: escapedNameRegex });
  }
  if (escapedCodeRegex) {
    issueElemMatchOr.push({ materialCode: escapedCodeRegex });
  }

  const txOr = [];
  if (validId) txOr.push({ item: validId });
  if (escapedNameRegex) txOr.push({ itemName: escapedNameRegex });

  const [issues, challans, wipTxList, compDoc, fgDoc] = await Promise.all([
    issueElemMatchOr.length > 0
      ? MaterialIssue.find({
          company: companyId,
          status: {
            $in: ["Issued", "issued", "Completed", "completed", "Approved", "approved"],
          },
          items: { $elemMatch: { $or: issueElemMatchOr } },
        })
          .select("items")
          .lean()
      : Promise.resolve([]),

    JobWorkChallan.find({
      company: companyId,
      status: { $ne: "Cancelled" },
    })
      .select("jobWorkType operationMode items assemblyOutputItem assemblyGroups receiveHistory")
      .lean(),

    txOr.length > 0
      ? StockTransaction.find({
          company: companyId,
          transactionCategory: {
            $in: [
              "WIP_COMPONENT_CONVERT_INWARD",
              "WIP_RETURN_TO_STORE",
              "WIP_SCRAP_WRITEOFF",
              "WIP_CONSUMPTION_OUTWARD",
              "WIP_RM_CONVERT_OUTWARD",
              "WIP_TO_FG_STORE_TRANSFER",
            ],
          },
          $or: txOr,
        })
          .select("transactionCategory item itemName quantity")
          .lean()
      : Promise.resolve([]),

    normType === "fg" && (validId || escapedNameRegex)
      ? Component.findOne({
          company: companyId,
          $or: [
            ...(validId ? [{ _id: validId }] : []),
            ...(escapedNameRegex
              ? [{ componentName: escapedNameRegex }, { name: escapedNameRegex }]
              : []),
          ],
        })
          .select("quantity currentStock")
          .lean()
      : Promise.resolve(null),

    normType === "fg" && (validId || escapedNameRegex)
      ? FGItem.findOne({
          company: companyId,
          $or: [
            ...(validId ? [{ _id: validId }] : []),
            ...(escapedNameRegex
              ? [{ componentName: escapedNameRegex }, { name: escapedNameRegex }]
              : []),
          ],
        })
          .select("quantity currentStock")
          .lean()
      : Promise.resolve(null),
  ]);

  let totalWipInflow = 0;
  let totalWipOutflow = 0;

  // 1. Material Issues to Shopfloor
  (issues || []).forEach((iss) => {
    (iss.items || []).forEach((it) => {
      if (
        matchesTarget(it.material || it.fgItem || it.component || it.item, it.materialName || it.itemName, it.materialCode)
      ) {
        totalWipInflow += Number(it.quantity || 0);
      }
    });
  });

  // 2. WIP StockTransaction adjustments
  (wipTxList || []).forEach((tx) => {
    if (!matchesTarget(tx.item, tx.itemName, null)) return;
    const qty = Math.abs(Number(tx.quantity || 0));
    if (tx.transactionCategory === "WIP_COMPONENT_CONVERT_INWARD") {
      totalWipInflow += qty;
    } else {
      totalWipOutflow += qty;
    }
  });

  // 3. JobWorkChallans:
  //    - Outward deductions: wip-to-wip (any item type) OR FG sent from WIP
  //    - Inward additions: store-to-wip AND wip-to-wip accepted returns
  (challans || []).forEach((ch) => {
    if (excludeChallanId && String(ch._id) === String(excludeChallanId)) {
      return;
    }
    const rawJwType = String(ch.jobWorkType || "store-conversion")
      .toLowerCase()
      .trim()
      .replace(/[\s_]/g, "-");
    const isWipToWip = rawJwType === "wip-to-wip";
    const isStoreToWip = rawJwType === "store-to-wip";

    // 3a. Outward dispatches from Shopfloor WIP
    (ch.items || []).forEach((it) => {
      const sentNormType = normalizeJobWorkItemType(it.itemType);
      if ((isWipToWip || sentNormType === "fg") && matchesTarget(it.item, it.itemName, null)) {
        totalWipOutflow += Number(it.quantitySent || 0);
      }
    });

    // 3b. Accepted returns INTO Shopfloor WIP (both store-to-wip & wip-to-wip)
    if (isStoreToWip || isWipToWip) {
      let histMatchedQty = 0;
      const hasHistory = Array.isArray(ch.receiveHistory) && ch.receiveHistory.length > 0;

      if (hasHistory) {
        ch.receiveHistory.forEach((rh) => {
          const isAccepted =
            rh.qcStatus === "Passed" ||
            rh.qcStatus === "Accepted" ||
            rh.qcStatus === "Skipped" ||
            !rh.qcRequired;
          if (!isAccepted) return;
          if (matchesTarget(rh.masterItemId || rh.itemId || rh.item, rh.itemName, null)) {
            histMatchedQty += Number(
              rh.acceptedQuantity !== undefined ? rh.acceptedQuantity : rh.quantity
            ) || 0;
          }
        });
      }

      // Also check item-level returningItems / assemblyOutputItem quantityReceived (fallback for legacy docs without receiveHistory)
      let retMatchedQty = 0;
      const hasAssemblyGroups =
        ch.operationMode === "assembly" &&
        Array.isArray(ch.assemblyGroups) &&
        ch.assemblyGroups.length > 0;

      if (hasAssemblyGroups) {
        ch.assemblyGroups.forEach((grp) => {
          const out = grp.assemblyOutputItem;
          if (out && matchesTarget(out.item, out.itemName, null)) {
            retMatchedQty += Number(out.quantityReceived || 0);
          }
        });
      } else if (ch.operationMode === "assembly" && ch.assemblyOutputItem) {
        const out = ch.assemblyOutputItem;
        if (matchesTarget(out.item, out.itemName, null)) {
          retMatchedQty += Number(out.quantityReceived || 0);
        }
      } else {
        (ch.items || []).forEach((it) => {
          if (Array.isArray(it.returningItems) && it.returningItems.length > 0) {
            it.returningItems.forEach((ret) => {
              if (matchesTarget(ret.receivedItem, ret.receivedItemName, null)) {
                retMatchedQty += Number(ret.quantityReceived || 0);
              }
            });
          } else if (
            matchesTarget(
              it.receivedItem || it.item,
              it.receivedItemName || it.itemToBeReceived || it.itemName,
              null
            )
          ) {
            retMatchedQty += Number(it.quantityReceived || 0);
          }
        });
      }

      totalWipInflow += hasHistory ? Math.max(histMatchedQty, retMatchedQty) : retMatchedQty;
    }
  });

  const ledgerNetWip = Math.max(0, totalWipInflow - totalWipOutflow);

  // Direct Component / FGItem stock fallback (only when FG/Component has direct shopfloor qty)
  let directFgFallback = 0;
  if (compDoc) {
    directFgFallback = Math.max(
      directFgFallback,
      Number(compDoc.quantity !== undefined ? compDoc.quantity : compDoc.currentStock) || 0
    );
  }
  if (fgDoc && ledgerNetWip === 0 && totalWipInflow === 0) {
    directFgFallback = Math.max(
      directFgFallback,
      Number(fgDoc.quantity !== undefined ? fgDoc.quantity : fgDoc.currentStock) || 0
    );
  }

  return parseFloat(Math.max(ledgerNetWip, directFgFallback).toFixed(4));
};

/**
 * Validates outward dispatch stock strictly per DC type (store-conversion / store-to-wip -> Main Store;
 * wip-to-wip -> Shopfloor WIP). If insufficient in the selected store, checks the other store and
 * returns an actionable cross-store guidance message.
 */
export const validateJobWorkDispatchStock = async (
  req,
  companyId,
  { jobWorkType, itemId, itemName, itemType, quantitySent, unit, excludeChallanId = null }
) => {
  const rawJwType = String(jobWorkType || "store-conversion")
    .toLowerCase()
    .trim()
    .replace(/[\s_]/g, "-");

  if (rawJwType === "route-card") {
    return { allowed: true };
  }

  const reqQty = Number(quantitySent) || 0;
  const unitLabel = unit || "PCS";
  const displayName = itemName || "Selected Item";

  if (rawJwType === "wip-to-wip") {
    const availWip = await getShopfloorWipAvailableStock(req, companyId, {
      itemId,
      itemName,
      itemType,
      excludeChallanId,
    });

    if (availWip <= 0 || reqQty > availWip) {
      const availMain = await getMainStoreAvailableStock(req, companyId, {
        itemId,
        itemName,
        itemType,
      });

      if (availMain > 0) {
        return {
          allowed: false,
          message: `Cannot dispatch "${displayName}": Shopfloor WIP has ${availWip} ${unitLabel} available (requested ${reqQty} ${unitLabel}), but Main Store has ${availMain} ${unitLabel} in stock. Please switch Returnable DC type to "Store-to-WIP" or "RM Conversion".`,
        };
      }

      if (availWip <= 0) {
        return {
          allowed: false,
          message: `Cannot dispatch "${displayName}": Item is OUT OF STOCK in Shopfloor WIP (Available: 0 ${unitLabel}). Returnable DC cannot be created.`,
        };
      }

      return {
        allowed: false,
        message: `Cannot dispatch "${displayName}": Requested quantity (${reqQty} ${unitLabel}) exceeds available Shopfloor WIP stock (${availWip} ${unitLabel}). Returnable DC cannot be created.`,
      };
    }

    return { allowed: true, availableStock: availWip };
  }

  // store-conversion or store-to-wip -> Main Store
  const availMain = await getMainStoreAvailableStock(req, companyId, {
    itemId,
    itemName,
    itemType,
  });

  if (availMain <= 0 || reqQty > availMain) {
    const availWip = await getShopfloorWipAvailableStock(req, companyId, {
      itemId,
      itemName,
      itemType,
      excludeChallanId,
    });

    if (availWip > 0) {
      return {
        allowed: false,
        message: `Cannot dispatch "${displayName}": Main Store has ${availMain} ${unitLabel} available (requested ${reqQty} ${unitLabel}), but Shopfloor WIP has ${availWip} ${unitLabel} in stock. Please switch Returnable DC type to "WIP-to-WIP".`,
      };
    }

    if (availMain <= 0) {
      return {
        allowed: false,
        message: `Cannot dispatch "${displayName}": Item is OUT OF STOCK in Main Store (Available: 0 ${unitLabel}). Returnable DC cannot be created.`,
      };
    }

    return {
      allowed: false,
      message: `Cannot dispatch "${displayName}": Requested quantity (${reqQty} ${unitLabel}) exceeds available Main Store stock (${availMain} ${unitLabel}). Returnable DC cannot be created.`,
    };
  }

  return { allowed: true, availableStock: availMain };
};
