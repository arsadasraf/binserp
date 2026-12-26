import { mrpPlanSchema } from "../models/purchase/index.js";

/**
 * Enriches an array of documents with live `mrpPlanName` from the MRPPlan collection
 * (matching by `mrpPlan`, `mrpPlanId`, or `mrpNumber`) in a single lightweight `.lean()` query.
 * Renaming any MRP Plan immediately reflects across Purchase, Sales, Job Work, WIP, and GRN APIs.
 */
export const enrichDocsWithMrpPlanNames = async (req, companyId, docs) => {
  if (!Array.isArray(docs) || docs.length === 0 || !companyId) return docs;
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const plans = await MRPPlan.find({ company: companyId, planName: { $exists: true, $ne: "" } })
      .select("_id mrpNumber planName")
      .lean();
    if (!plans.length) return docs;

    const byId = new Map();
    const byNum = new Map();
    for (const p of plans) {
      const name = String(p.planName || "").trim();
      if (!name) continue;
      byId.set(String(p._id), name);
      if (p.mrpNumber) byNum.set(String(p.mrpNumber).trim().toLowerCase(), name);
    }

    return docs.map((d) => {
      const obj = d?.toObject ? d.toObject() : d;
      if (!obj || typeof obj !== "object") return obj;
      const rawId = obj.mrpPlan?._id || obj.mrpPlan || obj.mrpPlanId?._id || obj.mrpPlanId;
      const rawNum = obj.mrpNumber || obj.mrpPlan?.mrpNumber || "";
      const resolved =
        (rawId && byId.get(String(rawId))) ||
        (rawNum && byNum.get(String(rawNum).trim().toLowerCase())) ||
        obj.mrpPlan?.planName ||
        "";
      if (!resolved) return obj;
      if (obj.mrpPlan && typeof obj.mrpPlan === "object" && !obj.mrpPlan.planName) {
        return { ...obj, mrpPlanName: resolved, mrpPlan: { ...obj.mrpPlan, planName: resolved } };
      }
      return { ...obj, mrpPlanName: resolved };
    });
  } catch (err) {
    console.warn("[enrichDocsWithMrpPlanNames] warning:", err.message);
    return docs;
  }
};
