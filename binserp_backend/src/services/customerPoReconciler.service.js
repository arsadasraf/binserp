import mongoose from "mongoose";
import { incomingPOSchema, invoiceSchema, deliveryChallanSchema } from "../models/sales/index.js";

const escapeRegex = (str) => String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Extracts all unique Customer PO tokens (ObjectIds and PO Numbers) from an Invoice or DeliveryChallan document/payload.
 */
export const collectPoTokensFromDoc = (doc) => {
  if (!doc) return [];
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

  if (Array.isArray(doc.incomingPOs)) doc.incomingPOs.forEach(addVal);
  if (doc.incomingPO) addVal(doc.incomingPO);
  if (Array.isArray(doc.customerPoReferences)) doc.customerPoReferences.forEach(addVal);
  if (doc.customerPoReference && String(doc.customerPoReference).trim()) {
    String(doc.customerPoReference)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => tokenSet.add(s));
  }
  if (doc.customerPoNumber && String(doc.customerPoNumber).trim()) {
    String(doc.customerPoNumber)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => tokenSet.add(s));
  }
  if (Array.isArray(doc.items)) {
    doc.items.forEach((it) => {
      if (it?.poId) addVal(it.poId);
      if (it?.poNumber) addVal(it.poNumber);
    });
  }

  return Array.from(tokenSet);
};

/**
 * Resolves Customer PO documents matching any of the provided tokens (ObjectIds or poNumbers),
 * returning deduplicated PO docs, ObjectIds, and PO numbers.
 */
export const resolveLinkedPOsFromTokens = async (req, tokens, companyId) => {
  const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
  const cleanTokens = Array.from(new Set((tokens || []).map((t) => String(t || "").trim()).filter(Boolean)));
  if (cleanTokens.length === 0) {
    return { pos: [], poIds: [], poNumbers: [] };
  }

  const validIds = cleanTokens.filter((t) => mongoose.Types.ObjectId.isValid(t));
  const orClauses = [];
  if (validIds.length > 0) orClauses.push({ _id: { $in: validIds } });
  orClauses.push({ poNumber: { $in: cleanTokens } });

  const matched = await IncomingPO.find({ company: companyId, $or: orClauses });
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
 * Builds the MongoDB filter to find all Invoices or DeliveryChallans linked to a given Customer PO
 * (supports legacy single-PO, comma-separated customerPoReference, Multi-PO arrays, and item-level poId/poNumber).
 */
export const buildPoLinkedDocQuery = (poDoc, companyId, options = {}) => {
  const { includeCancelled = false, includeLegacyDcField = false } = options;
  const poId = poDoc._id;
  const poIdStr = poId.toString();
  const poNum = String(poDoc.poNumber || "").trim();

  const orConditions = [
    { incomingPO: poId },
    { incomingPOs: poId },
    { customerPoReference: poIdStr },
    { "items.poId": poId },
  ];

  if (poNum) {
    const escapedPoNum = escapeRegex(poNum);
    orConditions.push(
      { customerPoReference: poNum },
      { customerPoReference: { $regex: new RegExp(`(^|,)\\s*${escapedPoNum}\\s*(,|$)`, "i") } },
      { customerPoReferences: poNum },
      { "items.poNumber": poNum }
    );
    if (includeLegacyDcField) {
      orConditions.push({ customerPoNumber: poNum });
    }
  }

  const query = {
    company: companyId,
    $or: orConditions,
  };

  if (!includeCancelled) {
    query.status = { $ne: "Cancelled" };
  }

  return query;
};

/**
 * Determines whether a document links to multiple distinct Customer POs.
 */
const isMultiPoDocument = (doc, currentPoIdStr, currentPoNumLower) => {
  const distinctIds = new Set();
  const distinctNums = new Set();

  if (Array.isArray(doc.incomingPOs)) {
    doc.incomingPOs.forEach((id) => { if (id) distinctIds.add(String(id)); });
  }
  if (doc.incomingPO) distinctIds.add(String(doc.incomingPO));

  if (Array.isArray(doc.customerPoReferences)) {
    doc.customerPoReferences.forEach((r) => {
      const s = String(r || "").trim().toLowerCase();
      if (s && !mongoose.Types.ObjectId.isValid(s)) distinctNums.add(s);
    });
  }
  if (doc.customerPoReference) {
    String(doc.customerPoReference)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .forEach((s) => {
        if (mongoose.Types.ObjectId.isValid(s)) distinctIds.add(s);
        else distinctNums.add(s);
      });
  }

  if (distinctIds.size > 1 || distinctNums.size > 1) return true;
  if (distinctIds.size === 1 && !distinctIds.has(currentPoIdStr)) return true;
  if (distinctNums.size === 1 && currentPoNumLower && !distinctNums.has(currentPoNumLower)) return true;
  return false;
};

/**
 * Allocates line items from a list of Invoices or DCs onto a PO's items array deterministically,
 * returning a Map<poItemIndex, totalAllocatedQuantity>.
 */
const allocateDocsToPoItems = (poDoc, docs) => {
  const poItems = Array.isArray(poDoc.items) ? poDoc.items : [];
  const totalsByIdx = new Map();
  poItems.forEach((_, idx) => totalsByIdx.set(idx, 0));

  if (poItems.length === 0 || !Array.isArray(docs) || docs.length === 0) {
    return totalsByIdx;
  }

  const poIdStr = poDoc._id.toString();
  const poNumLower = String(poDoc.poNumber || "").trim().toLowerCase();
  const poItemIdToIdx = new Map();
  poItems.forEach((item, idx) => {
    if (item._id) poItemIdToIdx.set(item._id.toString(), idx);
  });

  const pickBestIndex = (candidateIndices) => {
    if (candidateIndices.length === 0) return -1;
    if (candidateIndices.length === 1) return candidateIndices[0];
    // Prefer the first matching PO line that still has remaining capacity
    const withRemaining = candidateIndices.find((idx) => {
      const ordered = Number(poItems[idx]?.quantity || 0);
      const allocated = totalsByIdx.get(idx) || 0;
      return allocated < ordered;
    });
    return withRemaining !== undefined ? withRemaining : candidateIndices[0];
  };

  for (const doc of docs) {
    if (!Array.isArray(doc.items) || doc.items.length === 0) continue;
    const multiPo = isMultiPoDocument(doc, poIdStr, poNumLower);

    for (const docItem of doc.items) {
      const qty = Number(docItem?.quantity || 0);
      if (qty <= 0) continue;

      const itemPoId = docItem.poId ? String(docItem.poId).trim() : "";
      const itemPoNum = docItem.poNumber ? String(docItem.poNumber).trim().toLowerCase() : "";
      const itemPoItemId = docItem.poItemId ? String(docItem.poItemId).trim() : "";

      // Strict scoping: if item explicitly points to a different PO, skip it
      if (itemPoId && itemPoId !== poIdStr) continue;
      if (!itemPoId && itemPoNum && poNumLower && itemPoNum !== poNumLower) continue;

      // On Multi-PO docs, an item with no poId/poNumber is ONLY attributed to this PO if poItemId belongs to this PO
      if (multiPo && !itemPoId && !itemPoNum) {
        if (!itemPoItemId || !poItemIdToIdx.has(itemPoItemId)) continue;
      }

      // Priority 1: Exact poItemId match
      let matchedIdx = -1;
      if (itemPoItemId && poItemIdToIdx.has(itemPoItemId)) {
        matchedIdx = poItemIdToIdx.get(itemPoItemId);
      }

      // Priority 2: Exact fgItem ObjectId match (prefer line with remaining capacity)
      if (matchedIdx === -1 && docItem.fgItem) {
        const docFgId = String(docItem.fgItem._id || docItem.fgItem);
        const fgCandidates = [];
        poItems.forEach((pi, idx) => {
          const piFgId = pi.fgItem ? String(pi.fgItem._id || pi.fgItem) : "";
          if (piFgId && piFgId === docFgId) fgCandidates.push(idx);
        });
        matchedIdx = pickBestIndex(fgCandidates);
      }

      // Priority 3: Normalized productName / materialName match (prefer line with remaining capacity)
      if (matchedIdx === -1 && docItem.materialName) {
        const docName = String(docItem.materialName).trim().toLowerCase();
        if (docName) {
          const nameCandidates = [];
          poItems.forEach((pi, idx) => {
            const piName = String(pi.productName || "").trim().toLowerCase();
            if (piName && piName === docName) nameCandidates.push(idx);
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
 * Derives the accurate pre-dispatch status when a PO has 0 billed and 0 dispatched quantity,
 * without clobbering MRP Done / Partially Planned / Accepted.
 */
const derivePreDispatchStatus = (poDoc) => {
  const poItems = Array.isArray(poDoc.items) ? poDoc.items : [];
  const allPlanned =
    poItems.length > 0 &&
    poItems.every((i) => Number(i.quantity || 0) > 0 && Number(i.plannedQuantity || 0) >= Number(i.quantity || 0));
  const anyPlanned = poItems.some((i) => Number(i.plannedQuantity || 0) > 0);

  if (allPlanned) return "MRP Done";
  if (anyPlanned) return "Partially Planned";
  if (poDoc.mrpPlan || poDoc.mrpNumber) {
    return poDoc.status === "Partially Planned" ? "Partially Planned" : "MRP Done";
  }
  if (poDoc.acknowledgementDate || poDoc.acknowledgedBy) return "Accepted";
  return "Received";
};

/**
 * Single Source-of-Truth, Idempotent Customer PO Reconciler.
 * Recomputes exact per-item billedQuantity (from non-cancelled Invoices) and
 * dispatchedQuantity (from non-cancelled DeliveryChallans), and updates PO status
 * strictly per-item (Completed only when EVERY item is fulfilled).
 */
export const reconcileCustomerPOs = async (req, poTokensOrIds, companyId, userId = null) => {
  const Invoice = req.getModel("Invoice", invoiceSchema);
  const DeliveryChallan = req.getModel("DeliveryChallan", deliveryChallanSchema);

  const { pos } = await resolveLinkedPOsFromTokens(req, poTokensOrIds, companyId);
  if (pos.length === 0) return [];

  const updatedPOs = [];

  for (const po of pos) {
    if (!Array.isArray(po.items)) continue;

    const [activeInvoices, activeDCs] = await Promise.all([
      Invoice.find(buildPoLinkedDocQuery(po, companyId, { includeCancelled: false })).lean(),
      DeliveryChallan.find(
        buildPoLinkedDocQuery(po, companyId, { includeCancelled: false, includeLegacyDcField: true })
      ).lean(),
    ]);

    const billedByIdx = allocateDocsToPoItems(po, activeInvoices);
    const dispatchedByIdx = allocateDocsToPoItems(po, activeDCs);

    let itemChanged = false;
    po.items.forEach((item, idx) => {
      const nextBilled = Number(billedByIdx.get(idx) || 0);
      const nextDispatched = Number(dispatchedByIdx.get(idx) || 0);
      if (Number(item.billedQuantity || 0) !== nextBilled) {
        item.billedQuantity = nextBilled;
        itemChanged = true;
      }
      if (Number(item.dispatchedQuantity || 0) !== nextDispatched) {
        item.dispatchedQuantity = nextDispatched;
        itemChanged = true;
      }
    });

    let nextStatus = po.status;
    if (po.status !== "Cancelled") {
      const validItems = po.items.filter((i) => Number(i.quantity || 0) > 0);
      const allItemsFulfilled =
        validItems.length > 0 &&
        validItems.every(
          (i) =>
            Math.max(Number(i.billedQuantity || 0), Number(i.dispatchedQuantity || 0)) >= Number(i.quantity || 0)
        );
      const anyItemFulfilled = validItems.some(
        (i) => Math.max(Number(i.billedQuantity || 0), Number(i.dispatchedQuantity || 0)) > 0
      );

      if (allItemsFulfilled) {
        nextStatus = "Completed";
      } else if (anyItemFulfilled) {
        nextStatus = "Partially Dispatched";
      } else {
        nextStatus = derivePreDispatchStatus(po);
      }
    }

    const statusChanged = po.status !== nextStatus;
    if (statusChanged) {
      po.status = nextStatus;
      po.statusHistory = po.statusHistory || [];
      po.statusHistory.push({
        status: nextStatus,
        updatedBy: userId || undefined,
        updatedAt: new Date(),
      });
    }

    if (itemChanged || statusChanged) {
      await po.save();
    }

    updatedPOs.push(po);
  }

  return updatedPOs;
};
