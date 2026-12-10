import mongoose from "mongoose";

const isValidObjectId = (val) => Boolean(val && mongoose.Types.ObjectId.isValid(String(val)));
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Computes total billable quantity and amount for a JobWorkChallan.
 */
const getChallanBillableTargets = (challan) => {
  if (!challan) return { totalQty: 0, totalAmount: 0 };

  let totalQty = 0;
  let totalAmount = 0;

  if (challan.operationMode === "assembly" && challan.assemblyOutputItem) {
    totalQty = Number(
      challan.assemblyOutputItem.quantityToBeReceived ||
      challan.assemblyOutputItem.quantityReceived ||
      0
    );
    totalAmount = Number(
      challan.assemblyOutputItem.processAmount ||
      totalQty * Number(challan.assemblyOutputItem.processRate || 0)
    );
  } else if (Array.isArray(challan.items) && challan.items.length > 0) {
    challan.items.forEach((it) => {
      const qty = Number(
        it.quantityToBeReceived ||
        it.quantitySent ||
        it.quantity ||
        0
      );
      totalQty += qty;
      totalAmount += Number(it.processAmount || qty * Number(it.processRate || 0));
    });
  }

  if (totalAmount <= 0 && Number(challan.totalJobWorkCharges || challan.estimatedPrice || 0) > 0) {
    totalAmount = Number(challan.totalJobWorkCharges || challan.estimatedPrice || 0);
  }

  return {
    totalQty: round2(totalQty),
    totalAmount: round2(totalAmount),
  };
};

/**
 * Computes total billable quantity and amount for a Job Work PurchaseOrder.
 */
const getJobWorkPoBillableTargets = (po) => {
  if (!po) return { totalQty: 0, totalAmount: 0 };

  let totalQty = 0;
  let totalAmount = 0;

  if (Array.isArray(po.items) && po.items.length > 0) {
    po.items.forEach((it) => {
      const qty = Number(it.quantity || 0);
      totalQty += qty;
      totalAmount += Number(it.amount || it.total || qty * Number(it.rate || 0));
    });
  } else {
    totalQty = Number(po.quantity || 0);
    totalAmount = Number(po.subtotal || po.subTotal || po.amount || po.grandTotal || 0);
  }

  if (totalAmount <= 0) {
    totalAmount = Number(po.subtotal || po.subTotal || po.grandTotal || po.totalAmount || 0);
  }

  return {
    totalQty: round2(totalQty),
    totalAmount: round2(totalAmount),
  };
};

/**
 * Sums billed quantity & amount for a specific target (Challan or PO).
 * For multi-Challan / multi-PO bills where line items carry sourceChallanId / sourcePoId provenance,
 * attributes ONLY the matching lines to that target; falls back to full bill totals for single-link bills.
 */
const sumBillsForTarget = (bills, { challanId, challanNumber, poId, poNumber }) => {
  let billedQty = 0;
  let billedAmount = 0;
  const billNumbers = [];

  const normChId = challanId ? String(challanId) : "";
  const normChNum = challanNumber ? String(challanNumber).trim() : "";
  const normPoId = poId ? String(poId) : "";
  const normPoNum = poNumber ? String(poNumber).trim() : "";

  (Array.isArray(bills) ? bills : []).forEach((bill) => {
    if (bill.billNumber) billNumbers.push(String(bill.billNumber).trim());
    const items = Array.isArray(bill.items) ? bill.items : [];
    const hasLineProvenance = items.some(
      (it) => it.sourceChallanId || it.sourceChallanNumber || it.sourcePoId || it.sourcePoNumber
    );

    if (hasLineProvenance) {
      const matchedLines = items.filter((it) => {
        if (normChId && it.sourceChallanId && String(it.sourceChallanId) === normChId) return true;
        if (normChNum && it.sourceChallanNumber && String(it.sourceChallanNumber).trim() === normChNum) return true;
        if (normPoId && it.sourcePoId && String(it.sourcePoId) === normPoId) return true;
        if (normPoNum && it.sourcePoNumber && String(it.sourcePoNumber).trim() === normPoNum) return true;
        return false;
      });
      if (matchedLines.length > 0) {
        matchedLines.forEach((it) => {
          billedQty += Number(it.quantity) || 0;
          billedAmount += Number(it.amount || (Number(it.quantity) || 0) * (Number(it.rate) || 0));
        });
        return;
      }
    }

    // Legacy / single-link fallback
    const itemsQty = items.reduce((s, it) => s + (Number(it.quantity) || 0), 0);
    billedQty += itemsQty;
    billedAmount += Number(bill.subtotal || bill.grandTotal || 0);
  });

  return {
    billedQty: round2(billedQty),
    billedAmount: round2(billedAmount),
    billReference: Array.from(new Set(billNumbers)).join(", "),
  };
};

const determineBillingStatus = ({ billedQty, billedAmount, targetQty, targetAmount, billCount }) => {
  if (billCount === 0 || (billedQty <= 0 && billedAmount <= 0)) {
    return "Unbilled";
  }

  if (targetQty > 0) {
    if (billedQty + 0.01 >= targetQty) return "Fully Billed";
    return "Partially Billed";
  }

  if (targetAmount > 0) {
    if (billedAmount + 0.5 >= targetAmount) return "Fully Billed";
    return "Partially Billed";
  }

  return "Fully Billed";
};

/**
 * Bidirectional Mistake-Proof Reconciler for Job Work Bills <-> Job Work Challans <-> Job Work Outward POs.
 * Supports single-link AND multi-Challan / multi-PO consolidated Job Work Bills.
 */
export async function reconcileJobWorkBilling({
  PurchaseBill,
  JobWorkChallan,
  PurchaseOrder,
  companyId,
  challanIds = [],
  challanNumbers = [],
  poIds = [],
  poNumbers = [],
  actorName = "System",
}) {
  if (!PurchaseBill || !companyId) return;

  const challanIdSet = new Set(challanIds.filter(isValidObjectId).map(String));
  const challanNumSet = new Set(
    challanNumbers
      .flatMap((s) => String(s || "").split(","))
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const poIdSet = new Set(poIds.filter(isValidObjectId).map(String));
  const poNumSet = new Set(
    poNumbers
      .flatMap((s) => String(s || "").split(","))
      .map((s) => s.trim())
      .filter(Boolean)
  );

  // 1. Discover initial Challans & cross-resolve their linked PO numbers
  const challanOrClauses = [];
  if (challanIdSet.size > 0) challanOrClauses.push({ _id: { $in: Array.from(challanIdSet) } });
  if (challanNumSet.size > 0) challanOrClauses.push({ challanNumber: { $in: Array.from(challanNumSet) } });

  let resolvedChallans = [];
  if (JobWorkChallan && challanOrClauses.length > 0) {
    resolvedChallans = await JobWorkChallan.find({ company: companyId, $or: challanOrClauses });
    resolvedChallans.forEach((ch) => {
      challanIdSet.add(String(ch._id));
      if (ch.challanNumber) challanNumSet.add(String(ch.challanNumber).trim());
      if (ch.poNumber) poNumSet.add(String(ch.poNumber).trim());
    });
  }

  // 2. Discover POs (including cross-linked ones from Challans) & cross-resolve their linked Challans
  const poOrClauses = [];
  if (poIdSet.size > 0) poOrClauses.push({ _id: { $in: Array.from(poIdSet) } });
  if (poNumSet.size > 0) poOrClauses.push({ poNumber: { $in: Array.from(poNumSet) } });
  if (challanIdSet.size > 0) poOrClauses.push({ jobWorkChallan: { $in: Array.from(challanIdSet) } });
  if (challanNumSet.size > 0) poOrClauses.push({ challanNumber: { $in: Array.from(challanNumSet) } });

  let resolvedPOs = [];
  if (PurchaseOrder && poOrClauses.length > 0) {
    resolvedPOs = await PurchaseOrder.find({
      company: companyId,
      poType: "jobwork",
      $or: poOrClauses,
    });

    const newlyDiscoveredChallanIds = [];
    const newlyDiscoveredChallanNums = [];

    resolvedPOs.forEach((po) => {
      poIdSet.add(String(po._id));
      if (po.poNumber) poNumSet.add(String(po.poNumber).trim());
      if (po.jobWorkChallan && isValidObjectId(po.jobWorkChallan) && !challanIdSet.has(String(po.jobWorkChallan))) {
        newlyDiscoveredChallanIds.push(String(po.jobWorkChallan));
      }
      if (po.challanNumber && !challanNumSet.has(String(po.challanNumber).trim())) {
        newlyDiscoveredChallanNums.push(String(po.challanNumber).trim());
      }
    });

    if (JobWorkChallan && (newlyDiscoveredChallanIds.length > 0 || newlyDiscoveredChallanNums.length > 0)) {
      const extraOr = [];
      if (newlyDiscoveredChallanIds.length > 0) extraOr.push({ _id: { $in: newlyDiscoveredChallanIds } });
      if (newlyDiscoveredChallanNums.length > 0) extraOr.push({ challanNumber: { $in: newlyDiscoveredChallanNums } });
      const extraChallans = await JobWorkChallan.find({ company: companyId, $or: extraOr });
      const existingChIds = new Set(resolvedChallans.map((c) => String(c._id)));
      extraChallans.forEach((ch) => {
        if (!existingChIds.has(String(ch._id))) {
          resolvedChallans.push(ch);
          existingChIds.add(String(ch._id));
        }
      });
    }
  }

  // 3. Reconcile every resolved JobWorkChallan (keep receipt status intact; update billingStatus & references)
  for (const challan of resolvedChallans) {
    const chOr = [
      { jobWorkChallan: challan._id },
      { jobWorkChallans: challan._id },
      ...(challan.challanNumber
        ? [{ jobWorkChallanNumber: challan.challanNumber }, { jobWorkChallanNumbers: challan.challanNumber }]
        : []),
      ...(challan.poNumber
        ? [{ poNumber: challan.poNumber }, { poNumbers: challan.poNumber }]
        : []),
    ];

    const linkedBills = await PurchaseBill.find({
      company: companyId,
      billType: "job-work-service",
      $or: chOr,
    })
      .select("billNumber items subtotal grandTotal")
      .lean();

    const { billedQty, billedAmount, billReference } = sumBillsForTarget(linkedBills, {
      challanId: challan._id,
      challanNumber: challan.challanNumber,
      poNumber: challan.poNumber,
    });
    const { totalQty, totalAmount } = getChallanBillableTargets(challan);
    const nextBillingStatus = determineBillingStatus({
      billedQty,
      billedAmount,
      targetQty: totalQty,
      targetAmount: totalAmount,
      billCount: linkedBills.length,
    });

    challan.billingStatus = nextBillingStatus;
    challan.billedQuantity = billedQty;
    challan.billedAmount = billedAmount;
    challan.serviceBillReference = billReference;
    await challan.save();
  }

  // 4. Reconcile every resolved Job Work Outward PO (update billingStatus + transition PO status cleanly)
  for (const po of resolvedPOs) {
    const poOr = [
      { poReference: String(po._id) },
      { poReferences: po._id },
      ...(po.poNumber ? [{ poNumber: po.poNumber }, { poNumbers: po.poNumber }] : []),
      ...(po.jobWorkChallan ? [{ jobWorkChallan: po.jobWorkChallan }, { jobWorkChallans: po.jobWorkChallan }] : []),
      ...(po.challanNumber
        ? [{ jobWorkChallanNumber: po.challanNumber }, { jobWorkChallanNumbers: po.challanNumber }]
        : []),
    ];

    const linkedBills = await PurchaseBill.find({
      company: companyId,
      billType: "job-work-service",
      $or: poOr,
    })
      .select("billNumber items subtotal grandTotal")
      .lean();

    const { billedQty, billedAmount, billReference } = sumBillsForTarget(linkedBills, {
      poId: po._id,
      poNumber: po.poNumber,
      challanId: po.jobWorkChallan,
      challanNumber: po.challanNumber,
    });
    const { totalQty, totalAmount } = getJobWorkPoBillableTargets(po);
    const nextBillingStatus = determineBillingStatus({
      billedQty,
      billedAmount,
      targetQty: totalQty,
      targetAmount: totalAmount,
      billCount: linkedBills.length,
    });

    po.billingStatus = nextBillingStatus;
    po.billedQuantity = billedQty;
    po.billedAmount = billedAmount;
    po.serviceBillReference = billReference;

    if (po.status !== "Cancelled") {
      let nextStatus = po.status;
      if (nextBillingStatus === "Fully Billed") {
        nextStatus = "Completed";
      } else if (nextBillingStatus === "Partially Billed") {
        nextStatus = "Partially Received";
      } else if (nextBillingStatus === "Unbilled") {
        if (po.status === "Completed" || po.status === "Partially Received") {
          nextStatus = po.isApproved ? "Approved" : "Released";
        }
      }

      if (nextStatus !== po.status) {
        po.status = nextStatus;
        if (Array.isArray(po.history)) {
          po.history.push({
            status: `${nextStatus} (${nextBillingStatus})`,
            updatedBy: actorName,
            updatedAt: new Date(),
          });
        }
      }
    }

    await po.save();
  }
}
