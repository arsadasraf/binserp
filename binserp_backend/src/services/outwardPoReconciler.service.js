import mongoose from "mongoose";
import { purchaseOrderSchema } from "../models/purchase/index.js";
import { grnSchema } from "../models/store/index.js";

const isValidObjectId = (id) => id && mongoose.Types.ObjectId.isValid(String(id));

/**
 * Extracts all unique Outward PO tokens (ObjectIds and PO Numbers) from a GRN document or payload.
 * Avoids mistaking a vendor invoiceNumber stored in poReference for a PO number.
 */
export const collectOutwardPoTokensFromGrn = (grnDoc) => {
  if (!grnDoc) return [];
  const tokenSet = new Set();

  const addVal = (v) => {
    if (!v) return;
    if (typeof v === "object" && v._id) {
      tokenSet.add(String(v._id).trim());
      if (v.poNumber) tokenSet.add(String(v.poNumber).trim());
      return;
    }
    const s = String(v).trim();
    if (s) tokenSet.add(s);
  };

  if (grnDoc.purchaseOrder) addVal(grnDoc.purchaseOrder);
  if (grnDoc.poNumber && String(grnDoc.poNumber).trim()) {
    tokenSet.add(String(grnDoc.poNumber).trim());
  }

  // Only consider poReference if it's non-empty and not simply a copy of invoiceNumber
  const poRef = String(grnDoc.poReference || "").trim();
  const invNum = String(grnDoc.invoiceNumber || "").trim();
  if (poRef && (!invNum || poRef !== invNum)) {
    tokenSet.add(poRef);
  }

  return Array.from(tokenSet);
};

/**
 * Resolves PurchaseOrder documents matching any of the provided tokens (ObjectIds or poNumbers).
 */
export const resolveOutwardPOsFromTokens = async (req, tokens, companyId) => {
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  const cleanTokens = Array.from(
    new Set((tokens || []).map((t) => String(t || "").trim()).filter(Boolean))
  );
  if (cleanTokens.length === 0) {
    return { pos: [], poIds: [], poNumbers: [] };
  }

  const validIds = cleanTokens.filter((t) => isValidObjectId(t));
  const orClauses = [];
  if (validIds.length > 0) orClauses.push({ _id: { $in: validIds } });
  orClauses.push({ poNumber: { $in: cleanTokens } });

  const matched = await PurchaseOrder.find({ company: companyId, $or: orClauses });
  const seen = new Set();
  const pos = [];
  const poIds = [];
  const poNumbers = [];

  for (const po of matched) {
    const idStr = po._id.toString();
    if (seen.has(idStr)) continue;
    seen.add(idStr);
    pos.push(po);
    poIds.push(po._id);
    if (po.poNumber && String(po.poNumber).trim()) {
      poNumbers.push(String(po.poNumber).trim());
    }
  }

  return { pos, poIds, poNumbers };
};

/**
 * Extracts the effective received quantity for a GRN line item:
 * - If QC was completed and rejections occurred, counts acceptedQuantity (or received - rejected)
 *   so rejected units don't prematurely mark a PO line Completed.
 * - Otherwise counts receivedQuantity ?? quantity.
 */
const getEffectiveGrnItemQty = (grnDoc, gItem) => {
  const rawQty = Number(gItem?.receivedQuantity ?? gItem?.quantity ?? 0);
  if (rawQty <= 0) return 0;

  if (grnDoc?.qcRequired && grnDoc?.qcStatus === "Completed") {
    const rej = Number(gItem?.rejectedQuantity || 0);
    if (rej > 0) {
      if (gItem?.acceptedQuantity !== undefined && gItem?.acceptedQuantity !== null) {
        return Math.max(0, Number(gItem.acceptedQuantity) || 0);
      }
      return Math.max(0, rawQty - rej);
    }
  }
  return rawQty;
};

/**
 * Allocates GRN line items deterministically onto an Outward PO's items array.
 * Priority:
 *   1. Exact poItemId match
 *   2. Exact ObjectId match across material / consumable / fgItem / component (preferring remaining capacity)
 *   3. Exact normalized materialName match (NO substring includes(), preferring remaining capacity)
 */
const allocateGrnsToPoItems = (poDoc, grns) => {
  const poItems = Array.isArray(poDoc.items) ? poDoc.items : [];
  const totalsByIdx = new Map();
  poItems.forEach((_, idx) => totalsByIdx.set(idx, 0));

  if (poItems.length === 0 || !Array.isArray(grns) || grns.length === 0) {
    return totalsByIdx;
  }

  const poItemIdToIdx = new Map();
  poItems.forEach((pi, idx) => {
    if (pi._id) poItemIdToIdx.set(pi._id.toString(), idx);
  });

  const pickBestIndex = (candidateIndices) => {
    if (candidateIndices.length === 0) return -1;
    if (candidateIndices.length === 1) return candidateIndices[0];
    const withRemaining = candidateIndices.find((idx) => {
      const ordered = Number(poItems[idx]?.quantity || 0);
      const allocated = totalsByIdx.get(idx) || 0;
      return allocated < ordered;
    });
    return withRemaining !== undefined ? withRemaining : candidateIndices[0];
  };

  const getItemIdSet = (it) => {
    const ids = new Set();
    ["material", "consumable", "fgItem", "component"].forEach((field) => {
      const val = it?.[field];
      if (!val) return;
      const idStr = typeof val === "object" && val._id ? String(val._id) : String(val);
      if (isValidObjectId(idStr)) ids.add(idStr);
    });
    return ids;
  };

  const poItemIdSets = poItems.map(getItemIdSet);

  for (const grn of grns) {
    if (!Array.isArray(grn.items) || grn.items.length === 0) continue;

    for (const gItem of grn.items) {
      const qty = getEffectiveGrnItemQty(grn, gItem);
      if (qty <= 0) continue;

      let matchedIdx = -1;

      // Priority 1: Exact poItemId match
      const itemPoItemId = gItem.poItemId ? String(gItem.poItemId).trim() : "";
      if (itemPoItemId && poItemIdToIdx.has(itemPoItemId)) {
        matchedIdx = poItemIdToIdx.get(itemPoItemId);
      }

      // Priority 2: Exact ObjectId match across material / consumable / fgItem / component
      if (matchedIdx === -1) {
        const gIds = getItemIdSet(gItem);
        if (gIds.size > 0) {
          const idCandidates = [];
          poItemIdSets.forEach((pSet, idx) => {
            for (const gid of gIds) {
              if (pSet.has(gid)) {
                idCandidates.push(idx);
                break;
              }
            }
          });
          matchedIdx = pickBestIndex(idCandidates);
        }
      }

      // Priority 3: Exact normalized materialName match (NEVER substring includes!)
      if (matchedIdx === -1 && gItem.materialName) {
        const gName = String(gItem.materialName).trim().toLowerCase();
        if (gName) {
          const nameCandidates = [];
          poItems.forEach((pi, idx) => {
            const pName = String(pi.materialName || "").trim().toLowerCase();
            if (pName && pName === gName) nameCandidates.push(idx);
          });
          matchedIdx = pickBestIndex(nameCandidates);
        }
      }

      if (matchedIdx !== -1) {
        totalsByIdx.set(matchedIdx, (totalsByIdx.get(matchedIdx) || 0) + qty);
      }
    }
  }

  return totalsByIdx;
};

/**
 * Derives the pre-receipt PO status when receivedQuantity is 0, preserving Approval governance.
 */
const derivePreReceiptStatus = (poDoc) => {
  if (poDoc.isApproved || poDoc.approvedAt || poDoc.approvedBy || poDoc.approvedByName) {
    return "Approved";
  }
  return "Released";
};

/**
 * Single Source-of-Truth, Idempotent Outward PO Reconciler.
 * Recomputes exact per-item receivedQuantity, pendingQuantity, itemStatus, and PO status
 * from all active (non-cancelled, non-rejected) GRNs in MongoDB.
 */
export const reconcileOutwardPOs = async (
  req,
  poTokensOrIds,
  companyId,
  userId = null,
  userName = "System"
) => {
  const GRN = req.getModel("GRN", grnSchema);
  const { pos } = await resolveOutwardPOsFromTokens(req, poTokensOrIds, companyId);
  if (pos.length === 0) return [];

  const updatedPOs = [];

  for (const po of pos) {
    const grnOr = [{ purchaseOrder: po._id }];
    if (po.poNumber && String(po.poNumber).trim()) {
      grnOr.push({ poNumber: String(po.poNumber).trim() });
    }

    const activeGrns = await GRN.find({
      company: companyId,
      status: { $nin: ["Cancelled", "Rejected"] },
      $or: grnOr,
    }).lean();

    let mutated = false;
    let allItemsCompleted = false;
    let anyItemReceived = false;

    if (Array.isArray(po.items) && po.items.length > 0) {
      const receivedByIdx = allocateGrnsToPoItems(po, activeGrns);

      po.items.forEach((item, idx) => {
        const ordered = Number(item.quantity || 0);
        const nextReceived = Number((receivedByIdx.get(idx) || 0).toFixed(4));
        const nextPending = Math.max(0, Number((ordered - nextReceived).toFixed(4)));
        const nextItemStatus =
          ordered > 0 && nextReceived >= ordered
            ? "Completed"
            : nextReceived > 0
            ? "Partially Received"
            : "Pending";

        if (Number(item.receivedQuantity || 0) !== nextReceived) {
          item.receivedQuantity = nextReceived;
          mutated = true;
        }
        if (Number(item.pendingQuantity ?? -1) !== nextPending) {
          item.pendingQuantity = nextPending;
          mutated = true;
        }
        if (item.itemStatus !== nextItemStatus) {
          item.itemStatus = nextItemStatus;
          mutated = true;
        }
      });

      const validItems = po.items.filter((i) => Number(i.quantity || 0) > 0);
      allItemsCompleted =
        validItems.length > 0 &&
        validItems.every((i) => Number(i.receivedQuantity || 0) >= Number(i.quantity || 0));
      anyItemReceived = validItems.some((i) => Number(i.receivedQuantity || 0) > 0);
    } else {
      // Legacy single-material PO fallback
      const totalRec = activeGrns.reduce(
        (sum, g) =>
          sum +
          (Array.isArray(g.items)
            ? g.items.reduce((s, gi) => s + getEffectiveGrnItemQty(g, gi), 0)
            : 0),
        0
      );
      const ordered = Number(po.quantity || 0);
      const nextReceived = Number(totalRec.toFixed(4));
      const nextPending = Math.max(0, Number((ordered - nextReceived).toFixed(4)));

      if (Number(po.receivedQuantity || 0) !== nextReceived) {
        po.receivedQuantity = nextReceived;
        mutated = true;
      }
      if (Number(po.pendingQuantity ?? -1) !== nextPending) {
        po.pendingQuantity = nextPending;
        mutated = true;
      }

      allItemsCompleted = ordered > 0 && nextReceived >= ordered;
      anyItemReceived = nextReceived > 0;
    }

    let nextStatus = po.status;
    if (po.status !== "Cancelled") {
      if (allItemsCompleted) {
        nextStatus = "Completed";
      } else if (anyItemReceived) {
        nextStatus = "Partially Received";
      } else {
        nextStatus = derivePreReceiptStatus(po);
      }
    }

    const statusChanged = po.status !== nextStatus;
    if (statusChanged) {
      po.status = nextStatus;
      po.history = po.history || [];
      po.history.push({
        status: nextStatus,
        updatedBy: userName || "System",
        updatedById: userId || undefined,
        updatedAt: new Date(),
        remarks: "Auto-reconciled from GRN transactions",
      });
      mutated = true;
    }

    if (mutated) {
      await po.save();
    }

    updatedPOs.push(po);
  }

  return updatedPOs;
};
