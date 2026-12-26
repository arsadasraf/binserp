/**
 * Shared MRP Plan Name + MRP Number display helper.
 * Standard format across Purchase, Sales, Job Work, Material Requests, WIP, and GRN:
 *   - When `planName` exists: "<Plan Name> — <MRP Number>"
 *   - When `planName` is empty (legacy MRP): "<MRP Number>"
 */

export function getMrpPlanName(docOrPlan: any, mrpPlansList?: any[]): string {
  if (!docOrPlan) return "";
  const direct =
    docOrPlan.planName ||
    docOrPlan.mrpPlanName ||
    (typeof docOrPlan.mrpPlan === "object" && docOrPlan.mrpPlan?.planName) ||
    (typeof docOrPlan.mrpPlanId === "object" && docOrPlan.mrpPlanId?.planName) ||
    "";
  if (direct && String(direct).trim()) return String(direct).trim();

  if (Array.isArray(mrpPlansList) && mrpPlansList.length > 0) {
    const rawId =
      (typeof docOrPlan.mrpPlan === "object" ? docOrPlan.mrpPlan?._id : docOrPlan.mrpPlan) ||
      (typeof docOrPlan.mrpPlanId === "object" ? docOrPlan.mrpPlanId?._id : docOrPlan.mrpPlanId) ||
      docOrPlan._id;
    const rawNum =
      docOrPlan.mrpNumber ||
      (typeof docOrPlan.mrpPlan === "object" ? docOrPlan.mrpPlan?.mrpNumber : "") ||
      "";
    const matched = mrpPlansList.find(
      (p) =>
        (rawId && p?._id && String(p._id) === String(rawId)) ||
        (rawNum && p?.mrpNumber && String(p.mrpNumber).trim().toLowerCase() === String(rawNum).trim().toLowerCase())
    );
    if (matched?.planName && String(matched.planName).trim()) {
      return String(matched.planName).trim();
    }
  }
  return "";
}

export function getMrpNumber(docOrPlan: any): string {
  if (!docOrPlan) return "";
  return String(
    docOrPlan.mrpNumber ||
      (typeof docOrPlan.mrpPlan === "object" ? docOrPlan.mrpPlan?.mrpNumber : "") ||
      (typeof docOrPlan.mrpPlanId === "object" ? docOrPlan.mrpPlanId?.mrpNumber : "") ||
      ""
  ).trim();
}

/**
 * Formats an MRP Plan or linked document as "<Plan Name> — <MRP Number>"
 * (or "<MRP Number>" if no Plan Name is set).
 */
export function formatMrpDisplay(docOrPlan: any, mrpPlansList?: any[]): string {
  const num = getMrpNumber(docOrPlan);
  const name = getMrpPlanName(docOrPlan, mrpPlansList);
  if (name && num) return `${name} — ${num}`;
  return name || num || "";
}
