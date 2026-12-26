import { purchaseBillSchema, purchaseOrderSchema, mrpPlanSchema } from "../../models/purchase/index.js";
import { enrichDocsWithMrpPlanNames } from "../../utils/mrpPlanNameEnricher.js";
import { grnSchema, jobWorkSchema, vendorSchema, rmBoItemSchema, storePrefixSchema } from "../../models/store/index.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { backfillHistoricalGRNsToPurchaseBills } from "../../utils/purchaseBillSync.helper.js";
import { buildMultiFieldSearchFilter, buildSpaceFreeRegex } from "../../utils/searchHelper.js";
import { reconcileJobWorkBilling } from "../../services/jobWorkBillingReconciler.service.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
import mongoose from "mongoose";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const isValidObjectId = (id) => typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id);

export const createPurchaseBill = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  const GRN = req.getModel("GRN", grnSchema);
  const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
  const companyId = getCompanyId(req);

  const {
    billNumber: rawBillNumber,
    supplierInvoiceNumber,
    date,
    vendorName,
    vendor,
    poReference,
    poNumber,
    grnReference,
    grn,
    grnCategory = "rm",
    billType = "material",
    serviceCategory = "",
    sacCode = "",
    jobWorkChallan,
    jobWorkChallanNumber,
    jobWorkChallans = [],
    jobWorkChallanNumbers = [],
    poReferences = [],
    poNumbers = [],
    jobWorkGrnNumber = "",
    mrpPlanId,
    mrpNumber,
    items,
    subtotal,
    taxRate,
    taxAmount,
    totalTax,
    transportationCharges,
    packingCharges,
    grandTotal,
    tdsApplicable = false,
    tdsSection = "",
    tdsRate = 0,
    tdsAmount = 0,
    netPayableAmount,
    paymentTerms = "30 Days Net",
    creditDays = 30,
    dueDate,
    remarks
  } = req.body;

  let billNumber = (rawBillNumber || "").trim();
  if (!billNumber) {
    const todayStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    if (billType === "job-work-service") {
      billNumber = `JWBILL-${todayStr}-${randomSuffix}`;
    } else if (billType === "other-service") {
      billNumber = `SBILL-${todayStr}-${randomSuffix}`;
    } else {
      billNumber = `PBILL-${todayStr}-${randomSuffix}`;
    }
  }

  const existingBill = await PurchaseBill.findOne({ billNumber, company: companyId });
  if (existingBill) {
    throw new ApiError(400, `Purchase Bill with number '${billNumber}' already exists.`);
  }

  // 1. THREE-WAY MATCHING & GRN VALIDATION (For Material Bills)
  let matchedGrn = null;
  if (billType === "material" && (grnReference || grn)) {
    const grnQuery = grn && isValidObjectId(grn.toString())
      ? { _id: grn, company: companyId }
      : { grnNumber: grnReference, company: companyId };

    matchedGrn = await GRN.findOne(grnQuery);
    if (matchedGrn) {
      if (matchedGrn.billingStatus === "Fully Billed") {
        throw new ApiError(400, `GRN #${matchedGrn.grnNumber} has already been fully billed.`);
      }
    }
  }

  // 2. JOB WORK CHALLAN & JOB WORK PO VALIDATION (For Subcontractor Service Bills)
  let matchedJobWork = null;
  let matchedJobWorkPO = null;
  if (billType === "job-work-service" && (jobWorkChallan || jobWorkChallanNumber)) {
    const jwQuery = jobWorkChallan && isValidObjectId(jobWorkChallan.toString())
      ? { _id: jobWorkChallan, company: companyId }
      : { challanNumber: jobWorkChallanNumber, company: companyId };

    matchedJobWork = await JobWorkChallan.findOne(jwQuery);
    if (matchedJobWork && matchedJobWork.billingStatus === "Fully Billed") {
      throw new ApiError(400, `Job Work Challan #${matchedJobWork.challanNumber} has already been fully billed.`);
    }
  }

  if (billType === "job-work-service" && (poReference || poNumber || matchedJobWork?.poNumber)) {
    const effectivePoRef = poReference && isValidObjectId(String(poReference)) ? poReference : null;
    const effectivePoNum = poNumber || matchedJobWork?.poNumber || "";
    const poQuery = effectivePoRef
      ? { _id: effectivePoRef, company: companyId, poType: "jobwork" }
      : effectivePoNum
      ? { poNumber: effectivePoNum, company: companyId, poType: "jobwork" }
      : null;

    if (poQuery) {
      matchedJobWorkPO = await PurchaseOrder.findOne(poQuery);
      if (matchedJobWorkPO && matchedJobWorkPO.billingStatus === "Fully Billed") {
        throw new ApiError(400, `Job Work PO #${matchedJobWorkPO.poNumber} has already been fully billed.`);
      }
      // Cross-resolve Challan from PO if bill was linked directly to PO
      if (!matchedJobWork && matchedJobWorkPO && (matchedJobWorkPO.jobWorkChallan || matchedJobWorkPO.challanNumber)) {
        const crossJwQuery = matchedJobWorkPO.jobWorkChallan && isValidObjectId(String(matchedJobWorkPO.jobWorkChallan))
          ? { _id: matchedJobWorkPO.jobWorkChallan, company: companyId }
          : { challanNumber: matchedJobWorkPO.challanNumber, company: companyId };
        matchedJobWork = await JobWorkChallan.findOne(crossJwQuery);
      }
    }
  }

  const billDate = date ? new Date(date) : new Date();
  const parsedCreditDays = Number(creditDays) >= 0 ? Number(creditDays) : 30;
  const calculatedDueDate = dueDate
    ? new Date(dueDate)
    : new Date(billDate.getTime() + parsedCreditDays * 24 * 60 * 60 * 1000);

  const parsedSubtotal = Number(subtotal) || 0;
  const parsedTax = Number(taxAmount || totalTax) || 0;
  const parsedTransport = Number(transportationCharges) || 0;
  const parsedPacking = Number(packingCharges) || 0;
  const parsedGrandTotal = Number(grandTotal) || (parsedSubtotal + parsedTax + parsedTransport + parsedPacking);

  const isTds = Boolean(tdsApplicable === true || tdsApplicable === 'true');
  const parsedTdsRate = Number(tdsRate) || 0;
  const parsedTdsAmount = isTds
    ? (Number(tdsAmount) > 0 ? Number(tdsAmount) : Number(((parsedSubtotal * parsedTdsRate) / 100).toFixed(2)))
    : 0;
  const parsedNetPayable = netPayableAmount !== undefined && Number(netPayableAmount) >= 0
    ? Number(netPayableAmount)
    : Math.max(0, Number((parsedGrandTotal - parsedTdsAmount).toFixed(2)));

  // Collect multi-link arrays (preserving full backward compatibility with single fields)
  const incomingChallanIds = Array.from(
    new Set(
      [
        ...(Array.isArray(jobWorkChallans) ? jobWorkChallans : []),
        ...(jobWorkChallan ? [jobWorkChallan] : []),
      ]
        .filter((v) => v && isValidObjectId(String(v)))
        .map(String)
    )
  );
  const incomingChallanNums = Array.from(
    new Set(
      [
        ...(Array.isArray(jobWorkChallanNumbers) ? jobWorkChallanNumbers : []),
        ...(jobWorkChallanNumber ? String(jobWorkChallanNumber).split(",") : []),
      ]
        .map((s) => String(s || "").trim())
        .filter(Boolean)
    )
  );
  const incomingPoIds = Array.from(
    new Set(
      [
        ...(Array.isArray(poReferences) ? poReferences : []),
        ...(poReference && isValidObjectId(String(poReference)) ? [poReference] : []),
      ]
        .filter((v) => v && isValidObjectId(String(v)))
        .map(String)
    )
  );
  const incomingPoNums = Array.from(
    new Set(
      [
        ...(Array.isArray(poNumbers) ? poNumbers : []),
        ...(poNumber ? String(poNumber).split(",") : []),
      ]
        .map((s) => String(s || "").trim())
        .filter(Boolean)
    )
  );

  // Validate multi-linked Challans & POs aren't already Fully Billed
  if (billType === "job-work-service" && (incomingChallanIds.length > 0 || incomingChallanNums.length > 0)) {
    const chOr = [];
    if (incomingChallanIds.length > 0) chOr.push({ _id: { $in: incomingChallanIds } });
    if (incomingChallanNums.length > 0) chOr.push({ challanNumber: { $in: incomingChallanNums } });
    const foundChallans = await JobWorkChallan.find({ company: companyId, $or: chOr }).lean();
    const alreadyBilledCh = foundChallans.find((c) => c.billingStatus === "Fully Billed");
    if (alreadyBilledCh) {
      throw new ApiError(400, `Job Work Challan #${alreadyBilledCh.challanNumber} has already been fully billed.`);
    }
    foundChallans.forEach((c) => {
      if (!incomingChallanIds.includes(String(c._id))) incomingChallanIds.push(String(c._id));
      if (c.challanNumber && !incomingChallanNums.includes(c.challanNumber)) incomingChallanNums.push(c.challanNumber);
      if (c.poNumber && !incomingPoNums.includes(c.poNumber)) incomingPoNums.push(c.poNumber);
    });
  }

  if (billType === "job-work-service" && (incomingPoIds.length > 0 || incomingPoNums.length > 0)) {
    const poOr = [];
    if (incomingPoIds.length > 0) poOr.push({ _id: { $in: incomingPoIds } });
    if (incomingPoNums.length > 0) poOr.push({ poNumber: { $in: incomingPoNums } });
    const foundPOs = await PurchaseOrder.find({ company: companyId, poType: "jobwork", $or: poOr }).lean();
    const alreadyBilledPo = foundPOs.find((p) => p.billingStatus === "Fully Billed");
    if (alreadyBilledPo) {
      throw new ApiError(400, `Job Work PO #${alreadyBilledPo.poNumber} has already been fully billed.`);
    }
    foundPOs.forEach((p) => {
      if (!incomingPoIds.includes(String(p._id))) incomingPoIds.push(String(p._id));
      if (p.poNumber && !incomingPoNums.includes(p.poNumber)) incomingPoNums.push(p.poNumber);
      if (p.jobWorkChallan && isValidObjectId(String(p.jobWorkChallan)) && !incomingChallanIds.includes(String(p.jobWorkChallan))) {
        incomingChallanIds.push(String(p.jobWorkChallan));
      }
      if (p.challanNumber && !incomingChallanNums.includes(p.challanNumber)) incomingChallanNums.push(p.challanNumber);
    });
  }

  // 3. CREATE PURCHASE BILL
  const newBill = await PurchaseBill.create({
    company: companyId,
    billNumber,
    supplierInvoiceNumber: supplierInvoiceNumber || "",
    date: billDate,
    vendorName,
    vendor: vendor && isValidObjectId(vendor.toString()) ? vendor.toString() : undefined,
    poReference: incomingPoIds[0] || poReference || "",
    poNumber: incomingPoNums.join(", ") || poNumber || poReference || "",
    poReferences: incomingPoIds,
    poNumbers: incomingPoNums,
    grnReference: matchedGrn?.grnNumber || grnReference || "",
    grn: matchedGrn?._id || (grn && isValidObjectId(grn.toString()) ? grn.toString() : undefined),
    grnCategory: grnCategory || matchedGrn?.type || "rm",
    billType,
    serviceCategory: serviceCategory || "",
    sacCode: sacCode || "",
    jobWorkChallan: incomingChallanIds[0] || matchedJobWork?._id || (jobWorkChallan && isValidObjectId(jobWorkChallan.toString()) ? jobWorkChallan.toString() : undefined),
    jobWorkChallanNumber: incomingChallanNums.join(", ") || matchedJobWork?.challanNumber || jobWorkChallanNumber || "",
    jobWorkChallans: incomingChallanIds,
    jobWorkChallanNumbers: incomingChallanNums,
    jobWorkGrnNumber: jobWorkGrnNumber || "",
    mrpPlanId: mrpPlanId && isValidObjectId(String(mrpPlanId))
      ? String(mrpPlanId)
      : (matchedJobWorkPO?.mrpPlanId || matchedJobWork?.mrpPlan || null),
    mrpNumber: (mrpNumber ? String(mrpNumber).trim() : "") ||
      matchedJobWorkPO?.mrpNumber ||
      matchedJobWork?.mrpNumber ||
      "",
    items: items || [],
    subtotal: parsedSubtotal,
    taxRate: Number(taxRate) || 0,
    taxAmount: parsedTax,
    totalTax: parsedTax,
    transportationCharges: parsedTransport,
    packingCharges: parsedPacking,
    grandTotal: parsedGrandTotal,
    tdsApplicable: isTds,
    tdsSection: tdsSection || "",
    tdsRate: parsedTdsRate,
    tdsAmount: parsedTdsAmount,
    netPayableAmount: parsedNetPayable,
    paymentTerms: paymentTerms || `${parsedCreditDays} Days Net`,
    creditDays: parsedCreditDays,
    dueDate: calculatedDueDate,
    paymentStatus: calculatedDueDate < new Date() ? "Overdue" : "Unpaid",
    paidAmount: 0,
    balanceAmount: parsedNetPayable,
    paymentHistory: [],
    comments: [],
    remarks: remarks || "",
    createdBy: req.user?.id || req.user?._id,
    createdByName: req.user?.name || req.user?.username || "User",
  });

  // 4. UPDATE GRN BILLED STATUS
  if (matchedGrn) {
    try {
      matchedGrn.billingStatus = "Fully Billed";
      matchedGrn.isBilled = true;
      matchedGrn.purchaseBill = newBill._id;
      matchedGrn.purchaseBillNumber = billNumber;
      await matchedGrn.save();
    } catch (grnErr) {
      console.error("Error updating GRN billing status on Purchase Bill creation:", grnErr);
    }
  }

  // 5. BIDIRECTIONAL RECONCILIATION FOR JOB WORK CHALLAN & JOB WORK PO
  if (billType === "job-work-service" && (matchedJobWork || matchedJobWorkPO || jobWorkChallan || jobWorkChallanNumber || poReference || poNumber)) {
    try {
      // Backfill cross-linked references onto the newly created bill if discovered
      let billNeedsLinkPatch = false;
      if (!newBill.poNumber && matchedJobWorkPO?.poNumber) {
        newBill.poNumber = matchedJobWorkPO.poNumber;
        newBill.poReference = String(matchedJobWorkPO._id);
        billNeedsLinkPatch = true;
      }
      if (!newBill.jobWorkChallan && matchedJobWork?._id) {
        newBill.jobWorkChallan = matchedJobWork._id;
        newBill.jobWorkChallanNumber = matchedJobWork.challanNumber || newBill.jobWorkChallanNumber;
        billNeedsLinkPatch = true;
      }
      if (billNeedsLinkPatch) {
        await newBill.save();
      }

      await reconcileJobWorkBilling({
        PurchaseBill,
        JobWorkChallan,
        PurchaseOrder,
        companyId,
        challanIds: [...incomingChallanIds, newBill.jobWorkChallan, matchedJobWork?._id].filter(Boolean),
        challanNumbers: [...incomingChallanNums, newBill.jobWorkChallanNumber, matchedJobWork?.challanNumber].filter(Boolean),
        poIds: [...incomingPoIds, newBill.poReference, matchedJobWorkPO?._id].filter(Boolean),
        poNumbers: [...incomingPoNums, newBill.poNumber, matchedJobWorkPO?.poNumber, matchedJobWork?.poNumber].filter(Boolean),
        actorName: req.user?.name || req.user?.username || "User",
      });
    } catch (jwErr) {
      console.error("Error reconciling Job Work Challan / PO billing status on bill creation:", jwErr);
    }
  }

  return res.status(201).json(new ApiResponse(201, newBill, "Purchase Bill created successfully"));
});

export const getPurchaseBills = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  // Register referenced models on the tenant connection before .populate()
  req.getModel("Vendor", vendorSchema);
  req.getModel("GRN", grnSchema);
  req.getModel("JobWorkChallan", jobWorkSchema);
  const companyId = getCompanyId(req);

  const {
    startDate,
    endDate,
    vendorId,
    paymentStatus,
    grnCategory,
    billType,
    search,
    skipMetrics
  } = req.query;
  const shouldSkipMetrics = String(skipMetrics || "").toLowerCase() === "true";

  const filter = { company: companyId };
  const andConditions = [];

  const parseMultiParam = (val) => {
    if (!val) return [];
    const list = Array.isArray(val) ? val : String(val).split(",");
    return list
      .map((s) => String(s || "").trim())
      .filter((s) => s.length > 0 && s.toLowerCase() !== "all");
  };

  // Bill Type Filter (supports single or comma-separated multi-select)
  const billTypeList = parseMultiParam(billType);
  if (billTypeList.length > 0) {
    const typeOr = [];
    billTypeList.forEach((bt) => {
      if (bt === "job-work-service" || bt === "jobwork") {
        typeOr.push(
          { billType: { $in: ["job-work-service", "jobwork"] } },
          { jobWorkChallan: { $exists: true, $ne: null } },
          { jobWorkChallanNumber: { $exists: true, $ne: "" } }
        );
      } else {
        typeOr.push({ billType: bt });
      }
    });
    if (typeOr.length === 1) {
      Object.assign(filter, typeOr[0]);
    } else if (typeOr.length > 1) {
      andConditions.push({ $or: typeOr });
    }
  }

  // Date Range Filter
  if (startDate || endDate) {
    filter.date = {};
    if (startDate) {
      const sDate = new Date(startDate);
      sDate.setHours(0, 0, 0, 0);
      filter.date.$gte = sDate;
    }
    if (endDate) {
      const eDate = new Date(endDate);
      eDate.setHours(23, 59, 59, 999);
      filter.date.$lte = eDate;
    }
  }

  // Vendor Filter (supports single or comma-separated multi-select)
  const vendorList = parseMultiParam(vendorId);
  if (vendorList.length > 0) {
    const validIds = vendorList.filter((v) => isValidObjectId(v));
    const nameTokens = vendorList.filter((v) => !isValidObjectId(v));
    const vendorOr = [];
    if (validIds.length > 0) {
      vendorOr.push({ vendor: { $in: validIds } });
    }
    nameTokens.forEach((tok) => {
      const escaped = tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      vendorOr.push({ vendorName: { $regex: escaped, $options: "i" } });
    });
    if (vendorOr.length === 1) {
      Object.assign(filter, vendorOr[0]);
    } else if (vendorOr.length > 1) {
      andConditions.push({ $or: vendorOr });
    }
  }

  // GRN Category Filter (supports single or comma-separated multi-select)
  const categoryList = parseMultiParam(grnCategory);
  if (categoryList.length > 0) {
    const catMap = {
      rm: ["rm", "raw-material"],
      bo: ["bo", "bought-out"],
      consumable: ["consumable", "consumables"]
    };
    const expandedCats = [];
    categoryList.forEach((c) => {
      const mapped = catMap[c.toLowerCase()] || [c];
      expandedCats.push(...mapped);
    });
    filter.grnCategory = { $in: [...new Set(expandedCats)] };
  }

  // Search Filter (Space-free, separator-agnostic across bill number, invoice, vendor, and items)
  if (search && search.trim()) {
    const fields = [
      'billNumber',
      'supplierInvoiceNumber',
      'grnNumber',
      'poNumber',
      'mrpNumber',
      'vendorName',
      'items.itemName',
      'items.materialName',
      'items.serviceName',
      'items.description',
      'items.materialCode'
    ];
    const searchCondition = buildMultiFieldSearchFilter(search, fields);
    if (searchCondition) {
      andConditions.push(searchCondition);
    }
  }

  if (andConditions.length > 0) {
    filter.$and = andConditions;
  }

  const bills = await PurchaseBill.find(filter)
    .populate("vendor", "name vendorName email phone address gstNumber gstin")
    .populate("grn", "grnNumber date totalAmount billingStatus qcStatus")
    .populate("jobWorkChallan", "challanNumber date totalAmount totalJobWorkCharges billingStatus status items receiveHistory")
    .sort({ date: -1, createdAt: -1 })
    .lean();

  const now = new Date();

  // Evaluate dynamic overdue status (and optionally compute KPI metrics unless skipped for fast page loads)
  let totalBillAmount = 0;
  let totalPaidAmount = 0;
  let totalOutstandingAmount = 0;
  let overdueCount = 0;
  let unpaidCount = 0;
  let paidCount = 0;

  const processedBills = bills.map((billObj) => {
    // Check dynamic overdue
    const isOverdue =
      billObj.paymentStatus !== "Paid" &&
      billObj.dueDate &&
      new Date(billObj.dueDate) < now &&
      (billObj.balanceAmount || billObj.grandTotal) > 0;

    if (isOverdue && billObj.paymentStatus !== "Overdue") {
      billObj.paymentStatus = "Overdue";
    }

    if (!shouldSkipMetrics) {
      const bTotal = Number(billObj.grandTotal) || 0;
      const bPaid = Number(billObj.paidAmount) || 0;
      const bBalance = Number(billObj.balanceAmount !== undefined ? billObj.balanceAmount : bTotal - bPaid);

      totalBillAmount += bTotal;
      totalPaidAmount += bPaid;
      totalOutstandingAmount += bBalance;

      if (billObj.paymentStatus === "Overdue") overdueCount++;
      else if (billObj.paymentStatus === "Paid") paidCount++;
      else unpaidCount++;
    }

    return billObj;
  });

  // If specific paymentStatus filter(s) were requested, filter post-eval (supports comma-separated multi-select)
  let finalBills = processedBills;
  const statusList = parseMultiParam(paymentStatus).map((s) => s.toLowerCase());
  if (statusList.length > 0) {
    finalBills = processedBills.filter(
      (b) => statusList.includes((b.paymentStatus || "").toLowerCase())
    );
  }

  finalBills = await enrichDocsWithMrpPlanNames(req, companyId, finalBills);

  return res.status(200).json(
    new ApiResponse(
      200,
      {
        bills: finalBills,
        metrics: shouldSkipMetrics
          ? null
          : {
              totalBillsCount: processedBills.length,
              totalBillAmount: Number(totalBillAmount.toFixed(2)),
              totalPaidAmount: Number(totalPaidAmount.toFixed(2)),
              totalOutstandingAmount: Number(totalOutstandingAmount.toFixed(2)),
              overdueCount,
              unpaidCount,
              paidCount,
            },
      },
      "Purchase Bills fetched successfully"
    )
  );
});

export const getPurchaseBillById = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  // Register referenced models on the tenant connection before .populate()
  req.getModel("Vendor", vendorSchema);
  req.getModel("GRN", grnSchema);
  req.getModel("JobWorkChallan", jobWorkSchema);
  req.getModel("RmBoItem", rmBoItemSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;

  const bill = await PurchaseBill.findOne({ _id: id, company: companyId })
    .populate("vendor", "name email phone address gstNumber gstin")
    .populate("grn", "grnNumber date totalAmount billingStatus qcStatus photos pdf")
    .populate("items.material", "name code unit category descriptions description specification");

  if (!bill) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  return res.status(200).json(new ApiResponse(200, bill, "Purchase Bill fetched successfully"));
});

export const recordBillPayment = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;

  const {
    amountPaid,
    paymentMode = "Bank Transfer",
    transactionRef = "",
    notes = "",
    paymentDate,
    paymentTerms,
    creditDays,
    dueDate
  } = req.body;

  const bill = await PurchaseBill.findOne({ _id: id, company: companyId });
  if (!bill) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  // Approval governance check: block recording payment on unapproved bills when Master Approval Policy is active
  if (Number(amountPaid) > 0) {
    const alreadyApproved = Boolean(
      bill.isApproved ||
      bill.approvalStatus === "Approved" ||
      bill.approvedBy ||
      bill.approvedByName ||
      bill.approvedAt
    );
    if (!alreadyApproved) {
      try {
        const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);
        const prefixDoc = await StorePrefix.findOne({ company: companyId }).lean();
        const billApproval =
          bill.billType === "job-work-service"
            ? (prefixDoc?.approvalSettings?.jobWorkBill?.enabled
                ? prefixDoc.approvalSettings.jobWorkBill
                : prefixDoc?.approvalSettings?.purchaseBill)
            : prefixDoc?.approvalSettings?.purchaseBill;
        if (billApproval?.enabled) {
          const approverNames = Array.isArray(billApproval.approverNames) ? billApproval.approverNames : [];
          const approverLabel = approverNames.length > 0 ? approverNames.join(", ") : "the designated approver";
          throw new ApiError(
            403,
            `Bill ${bill.billNumber} must be approved before recording payment. Please ask ${approverLabel} to approve it first.`
          );
        }
      } catch (err) {
        if (err instanceof ApiError) throw err;
        console.warn("Approval governance check error in recordBillPayment:", err);
      }
    }
  }

  const addedPayment = Number(amountPaid) || 0;

  // ACID Transaction + Atomic Conditional Guard: prevents concurrent double-payments exceeding remaining balance
  const updatedBill = await withAcidTransaction(req, async (session) => {
    const sOpts = (extra = {}) => sessionOpts(session, extra);
    const setFields = {};
    if (paymentTerms) setFields.paymentTerms = paymentTerms;
    if (creditDays !== undefined) setFields.creditDays = Number(creditDays);

    let nextDueDate = bill.dueDate;
    if (dueDate) {
      nextDueDate = new Date(dueDate);
      setFields.dueDate = nextDueDate;
    } else if (creditDays !== undefined) {
      const bDate = bill.date ? new Date(bill.date) : new Date();
      nextDueDate = new Date(bDate.getTime() + Number(creditDays) * 24 * 60 * 60 * 1000);
      setFields.dueDate = nextDueDate;
    }

    const updateOps = {};
    if (Object.keys(setFields).length > 0) updateOps.$set = setFields;

    const queryFilter = { _id: id, company: companyId };
    if (addedPayment > 0) {
      // Guard against concurrent double-payment exceeding bill balance (with 0.01 rounding tolerance)
      queryFilter.$expr = {
        $gte: [
          { $subtract: [{ $ifNull: ["$grandTotal", 0] }, { $ifNull: ["$paidAmount", 0] }] },
          addedPayment - 0.01,
        ],
      };
      const userName = req.user?.name || req.user?.username || req.user?.email || "User";
      updateOps.$inc = { paidAmount: addedPayment };
      updateOps.$push = {
        paymentHistory: {
          paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
          amountPaid: addedPayment,
          paymentMode,
          transactionRef,
          notes,
          recordedBy: req.user?._id || req.user?.id,
          recordedByName: userName,
          recordedAt: new Date(),
        },
      };
    }

    const atomicDoc = await PurchaseBill.findOneAndUpdate(
      queryFilter,
      updateOps,
      sOpts({ new: true })
    );

    if (!atomicDoc) {
      throw new ApiError(
        409,
        `Payment of ₹${addedPayment.toFixed(2)} exceeds remaining balance on Bill ${bill.billNumber} (possible concurrent payment). Please refresh and verify.`
      );
    }

    const paid = Number(atomicDoc.paidAmount) || 0;
    const balance = Math.max(0, Number(((atomicDoc.grandTotal || 0) - paid).toFixed(2)));
    let nextStatus = "Unpaid";
    if (balance <= 0 && paid > 0) {
      nextStatus = "Paid";
    } else if (paid > 0) {
      nextStatus = "Partially Paid";
    } else if (nextDueDate && new Date(nextDueDate) < new Date()) {
      nextStatus = "Overdue";
    }

    atomicDoc.balanceAmount = balance;
    atomicDoc.paymentStatus = nextStatus;
    await atomicDoc.save(sOpts());
    return atomicDoc;
  });

  return res.status(200).json(new ApiResponse(200, updatedBill, "Payment and credit terms updated successfully"));
});

export const addBillComment = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;
  const { comment } = req.body;

  if (!comment || !comment.trim()) {
    throw new ApiError(400, "Comment cannot be empty");
  }

  const bill = await PurchaseBill.findOne({ _id: id, company: companyId });
  if (!bill) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  const userName = req.user?.name || req.user?.username || req.user?.email || "User";

  bill.comments.push({
    comment: comment.trim(),
    userName,
    userId: req.user?._id || req.user?.id,
    createdAt: new Date(),
  });

  await bill.save();

  return res.status(200).json(new ApiResponse(200, bill, "Note/Comment added successfully"));
});

export const syncHistoricalBills = asyncHandler(async (req, res) => {
  const syncResult = await backfillHistoricalGRNsToPurchaseBills(req);
  return res.status(200).json(
    new ApiResponse(200, syncResult, `Synced ${syncResult.count} of ${syncResult.totalFound} historical GRNs into Purchase Bills.`)
  );
});

export const updatePurchaseBill = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const { id } = req.params;
  const companyId = getCompanyId(req);

  const existingBill = await PurchaseBill.findOne({ _id: id, company: companyId });
  if (!existingBill) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  // Check dynamic timeLock governance from Prefix Settings
  // Bypass time-lock for MRP-only linking/unlinking updates (matches PO quick-link governance)
  const bodyKeys = Object.keys(req.body || {}).filter((k) => req.body[k] !== undefined);
  const isOnlyMrpLinkUpdate =
    bodyKeys.length > 0 && bodyKeys.every((k) => ["mrpPlanId", "mrpNumber"].includes(k));

  if (!isOnlyMrpLinkUpdate) {
    const entityKey = existingBill.billType === 'job-work-service' ? 'jobWorkBill' : 'purchaseBill';
    const governance = await checkTimeLockGovernance(req, entityKey, existingBill.createdAt || existingBill.date, 'edit');
    if (!governance.allowed) {
      throw new ApiError(403, governance.message || "Purchase Bill cannot be edited due to prefix policy time lock.");
    }
  }

  const updatePayload = { ...req.body };

  // Normalize MRP Plan linkage if provided
  if (req.body.mrpNumber !== undefined || req.body.mrpPlanId !== undefined) {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const rawNum = req.body.mrpNumber ? String(req.body.mrpNumber).trim() : "";
    const rawId = req.body.mrpPlanId && isValidObjectId(String(req.body.mrpPlanId)) ? String(req.body.mrpPlanId) : null;
    if (rawNum || rawId) {
      if (rawId && !rawNum) {
        const planDoc = await MRPPlan.findOne({ _id: rawId, company: companyId }).select("_id mrpNumber").lean();
        updatePayload.mrpPlanId = planDoc?._id || rawId;
        updatePayload.mrpNumber = planDoc?.mrpNumber || "";
      } else if (rawNum && !rawId) {
        const planDoc = await MRPPlan.findOne({ company: companyId, mrpNumber: rawNum }).select("_id mrpNumber").lean();
        updatePayload.mrpPlanId = planDoc?._id || null;
        updatePayload.mrpNumber = rawNum;
      } else {
        updatePayload.mrpPlanId = rawId;
        updatePayload.mrpNumber = rawNum;
      }
    } else {
      updatePayload.mrpPlanId = null;
      updatePayload.mrpNumber = "";
    }
  }
  delete updatePayload._id;
  delete updatePayload.company;
  // Never allow client edit payloads to overwrite an immutable approval snapshot
  delete updatePayload.isApproved;
  delete updatePayload.approvalStatus;
  delete updatePayload.approvedBy;
  delete updatePayload.approvedByName;
  delete updatePayload.approvedByEmail;
  delete updatePayload.approvedAt;

  // Safely recalculate totals, net payable, balance, and paymentStatus if financial fields or items were edited
  const hasFinancialEdit =
    Array.isArray(updatePayload.items) ||
    updatePayload.subtotal !== undefined ||
    updatePayload.taxAmount !== undefined ||
    updatePayload.totalTax !== undefined ||
    updatePayload.transportationCharges !== undefined ||
    updatePayload.packingCharges !== undefined ||
    updatePayload.grandTotal !== undefined ||
    updatePayload.tdsApplicable !== undefined ||
    updatePayload.tdsRate !== undefined ||
    updatePayload.tdsAmount !== undefined;

  if (hasFinancialEdit) {
    let nextSubtotal = Number(updatePayload.subtotal ?? existingBill.subtotal ?? 0);
    let nextTax = Number(updatePayload.taxAmount ?? updatePayload.totalTax ?? existingBill.taxAmount ?? 0);

    if (Array.isArray(updatePayload.items) && updatePayload.items.length > 0) {
      let itemsSub = 0;
      let itemsTax = 0;
      updatePayload.items = updatePayload.items.map((it) => {
        const qty = Number(it.quantity) || 0;
        const rate = Number(it.rate) || 0;
        const amt = it.amount !== undefined ? Number(it.amount) : Number((qty * rate).toFixed(2));
        const tRate = Number(it.taxRate ?? updatePayload.taxRate ?? existingBill.taxRate ?? 0);
        const tAmt = it.taxAmount !== undefined ? Number(it.taxAmount) : Number(((amt * tRate) / 100).toFixed(2));
        itemsSub += amt;
        itemsTax += tAmt;
        return {
          ...it,
          quantity: qty,
          rate,
          amount: Number(amt.toFixed(2)),
          taxRate: tRate,
          taxAmount: Number(tAmt.toFixed(2)),
        };
      });
      if (updatePayload.subtotal === undefined) nextSubtotal = Number(itemsSub.toFixed(2));
      if (updatePayload.taxAmount === undefined && updatePayload.totalTax === undefined) {
        nextTax = Number(itemsTax.toFixed(2));
      }
    }

    const nextTransport = Number(updatePayload.transportationCharges ?? existingBill.transportationCharges ?? 0);
    const nextPacking = Number(updatePayload.packingCharges ?? existingBill.packingCharges ?? 0);
    const nextGrandTotal =
      updatePayload.grandTotal !== undefined
        ? Number(updatePayload.grandTotal)
        : Number((nextSubtotal + nextTax + nextTransport + nextPacking).toFixed(2));

    const isTds =
      updatePayload.tdsApplicable !== undefined
        ? Boolean(updatePayload.tdsApplicable === true || updatePayload.tdsApplicable === "true")
        : Boolean(existingBill.tdsApplicable);
    const nextTdsRate = Number(updatePayload.tdsRate ?? existingBill.tdsRate ?? 0);
    const nextTdsAmount = isTds
      ? (updatePayload.tdsAmount !== undefined
          ? Number(updatePayload.tdsAmount)
          : Number(((nextSubtotal * nextTdsRate) / 100).toFixed(2)))
      : 0;
    const nextNetPayable = Math.max(0, Number((nextGrandTotal - nextTdsAmount).toFixed(2)));
    const existingPaid = Number(existingBill.paidAmount || 0);
    const nextBalance = Math.max(0, Number((nextNetPayable - existingPaid).toFixed(2)));

    updatePayload.subtotal = nextSubtotal;
    updatePayload.taxAmount = nextTax;
    updatePayload.totalTax = nextTax;
    updatePayload.transportationCharges = nextTransport;
    updatePayload.packingCharges = nextPacking;
    updatePayload.grandTotal = nextGrandTotal;
    updatePayload.tdsApplicable = isTds;
    updatePayload.tdsRate = isTds ? nextTdsRate : 0;
    updatePayload.tdsAmount = nextTdsAmount;
    updatePayload.netPayableAmount = nextNetPayable;
    updatePayload.balanceAmount = nextBalance;

    if (nextBalance <= 0 && nextNetPayable > 0) {
      updatePayload.paymentStatus = "Paid";
    } else if (existingPaid > 0 && nextBalance > 0) {
      updatePayload.paymentStatus = "Partially Paid";
    } else if (updatePayload.dueDate || existingBill.dueDate) {
      const due = new Date(updatePayload.dueDate || existingBill.dueDate);
      updatePayload.paymentStatus = due < new Date() ? "Overdue" : "Unpaid";
    } else {
      updatePayload.paymentStatus = "Unpaid";
    }
  }

  const updatedBill = await PurchaseBill.findOneAndUpdate(
    { _id: id, company: companyId },
    updatePayload,
    { new: true, runValidators: true }
  );

  // Reconcile linked Job Work Challan & Job Work PO after bill edit
  if (
    existingBill.billType === "job-work-service" ||
    updatedBill?.billType === "job-work-service"
  ) {
    try {
      const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
      const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
      await reconcileJobWorkBilling({
        PurchaseBill,
        JobWorkChallan,
        PurchaseOrder,
        companyId,
        challanIds: [
          ...(existingBill.jobWorkChallans || []),
          ...(updatedBill?.jobWorkChallans || []),
          existingBill.jobWorkChallan,
          updatedBill?.jobWorkChallan,
        ].filter(Boolean),
        challanNumbers: [
          ...(existingBill.jobWorkChallanNumbers || []),
          ...(updatedBill?.jobWorkChallanNumbers || []),
          existingBill.jobWorkChallanNumber,
          updatedBill?.jobWorkChallanNumber,
        ].filter(Boolean),
        poIds: [
          ...(existingBill.poReferences || []),
          ...(updatedBill?.poReferences || []),
          existingBill.poReference,
          updatedBill?.poReference,
        ].filter(Boolean),
        poNumbers: [
          ...(existingBill.poNumbers || []),
          ...(updatedBill?.poNumbers || []),
          existingBill.poNumber,
          updatedBill?.poNumber,
        ].filter(Boolean),
        actorName: req.user?.name || req.user?.username || "User",
      });
    } catch (recErr) {
      console.error("Error reconciling Job Work billing after bill update:", recErr);
    }
  }

  return res.status(200).json(new ApiResponse(200, updatedBill, "Purchase Bill updated successfully"));
});

export const deletePurchaseBill = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  const GRN = req.getModel("GRN", grnSchema);
  const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
  const { id } = req.params;
  const companyId = getCompanyId(req);

  const billToDelete = await PurchaseBill.findOne({ _id: id, company: companyId });
  if (!billToDelete) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  // Check dynamic timeLock governance from Prefix Settings
  const entityKey = billToDelete.billType === 'job-work-service' ? 'jobWorkBill' : 'purchaseBill';
  const governance = await checkTimeLockGovernance(req, entityKey, billToDelete.createdAt || billToDelete.date, 'delete');
  if (!governance.allowed) {
    throw new ApiError(403, governance.message || "Purchase Bill cannot be deleted due to prefix policy time lock.");
  }

  // Rollback GRN Billed status if linked
  if (billToDelete.grn || billToDelete.grnReference) {
    try {
      const grnQuery = billToDelete.grn
        ? { _id: billToDelete.grn, company: companyId }
        : { grnNumber: billToDelete.grnReference, company: companyId };
      const linkedGrn = await GRN.findOne(grnQuery);
      if (linkedGrn) {
        linkedGrn.billingStatus = "Unbilled";
        linkedGrn.isBilled = false;
        linkedGrn.purchaseBill = undefined;
        linkedGrn.purchaseBillNumber = "";
        await linkedGrn.save();
      }
    } catch (rbErr) {
      console.error("Error rolling back GRN billing status on bill deletion:", rbErr);
    }
  }

  await PurchaseBill.findOneAndDelete({ _id: id, company: companyId });

  // Bidirectional rollback / recompute of Job Work Challan & Job Work PO after bill deletion
  if (
    billToDelete.billType === "job-work-service" ||
    billToDelete.jobWorkChallan ||
    billToDelete.jobWorkChallanNumber ||
    billToDelete.poReference ||
    billToDelete.poNumber
  ) {
    try {
      await reconcileJobWorkBilling({
        PurchaseBill,
        JobWorkChallan,
        PurchaseOrder,
        companyId,
        challanIds: [...(billToDelete.jobWorkChallans || []), billToDelete.jobWorkChallan].filter(Boolean),
        challanNumbers: [...(billToDelete.jobWorkChallanNumbers || []), billToDelete.jobWorkChallanNumber].filter(Boolean),
        poIds: [...(billToDelete.poReferences || []), billToDelete.poReference].filter(Boolean),
        poNumbers: [...(billToDelete.poNumbers || []), billToDelete.poNumber].filter(Boolean),
        actorName: req.user?.name || req.user?.username || "User",
      });
    } catch (rbJwErr) {
      console.error("Error rolling back Job Work Challan / PO billing status on bill deletion:", rbJwErr);
    }
  }

  return res.status(200).json(new ApiResponse(200, {}, "Purchase Bill deleted successfully"));
});

/**
 * Approve a Purchase Bill (Purchase, Job Work, or Service Bill)
 * Enforces Master Approval Policy & locks an immutable write-once approval snapshot.
 */
export const approvePurchaseBill = asyncHandler(async (req, res) => {
  const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
  const companyId = getCompanyId(req);
  const { id } = req.params;

  const bill = await PurchaseBill.findOne({ _id: id, company: companyId });
  if (!bill) {
    throw new ApiError(404, "Purchase Bill not found");
  }

  const alreadyApproved = Boolean(
    bill.isApproved ||
    bill.approvalStatus === "Approved" ||
    bill.approvedBy ||
    bill.approvedByName ||
    bill.approvedAt
  );

  if (alreadyApproved) {
    return res.status(200).json(
      new ApiResponse(200, bill, `Bill ${bill.billNumber} is already approved by ${bill.approvedByName || "Authorized Approver"}`)
    );
  }

  // Check Master Approval Governance from Store Settings
  try {
    const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);
    const prefixDoc = await StorePrefix.findOne({ company: companyId }).lean();
    const billApproval =
      bill.billType === "job-work-service"
        ? (prefixDoc?.approvalSettings?.jobWorkBill?.enabled
            ? prefixDoc.approvalSettings.jobWorkBill
            : prefixDoc?.approvalSettings?.purchaseBill)
        : prefixDoc?.approvalSettings?.purchaseBill;

    if (billApproval?.enabled && !billApproval.allowAllUsers) {
      const approvers = Array.isArray(billApproval.approvers) ? billApproval.approvers.map(String) : [];
      const approverNames = Array.isArray(billApproval.approverNames) ? billApproval.approverNames : [];
      const currentUserId = String(req.user?.id || req.user?._id || "");
      const currentUserName = (req.user?.name || req.user?.username || "").trim().toLowerCase();
      const currentUserEmail = (req.user?.email || "").trim().toLowerCase();

      const isIdMatch = approvers.includes(currentUserId);
      const isNameMatch = approverNames.some((n) => {
        const low = String(n || "").trim().toLowerCase();
        return low && (low === currentUserName || low === currentUserEmail);
      });

      if (!isIdMatch && !isNameMatch) {
        const approverLabel = approverNames.length > 0 ? approverNames.join(", ") : "the designated approver";
        throw new ApiError(
          403,
          `Only ${approverLabel} can approve this Purchase Bill. Please ask ${approverLabel} to approve it.`
        );
      }
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.warn("Approval governance check error in approvePurchaseBill:", err);
  }

  const approverName = req.user?.name || req.user?.username || req.user?.email || "Authorized Approver";
  bill.approvalStatus = "Approved";
  bill.isApproved = true;
  bill.approvedBy = req.user?.id || req.user?._id;
  bill.approvedByName = approverName;
  bill.approvedByEmail = req.user?.email || "";
  bill.approvedAt = new Date();
  await bill.save();

  return res.status(200).json(new ApiResponse(200, bill, `Purchase Bill ${bill.billNumber} approved successfully`));
});

export const getUnbilledDocs = asyncHandler(async (req, res) => {
  const GRN = req.getModel("GRN", grnSchema);
  const JobWorkChallan = req.getModel("JobWorkChallan", jobWorkSchema);
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  const companyId = getCompanyId(req);
  const { vendorId } = req.query;

  const grnFilter = { company: companyId, billingStatus: { $ne: "Fully Billed" } };
  const jwFilter = { company: companyId, billingStatus: { $ne: "Fully Billed" } };
  const jwPoFilter = {
    company: companyId,
    poType: "jobwork",
    status: { $ne: "Cancelled" },
    billingStatus: { $ne: "Fully Billed" },
  };

  if (vendorId && isValidObjectId(vendorId.toString())) {
    grnFilter.supplier = vendorId;
    jwFilter.vendor = vendorId;
    jwPoFilter.vendor = vendorId;
  }

  const [unbilledGrns, unbilledJobWorks, unbilledJobWorkPOs] = await Promise.all([
    GRN.find(grnFilter)
      .select('grnNumber date supplier supplierName items totalAmount billingStatus qcStatus')
      .populate('supplier', 'name vendorName code gstin gstNumber address')
      .lean(),
    JobWorkChallan.find(jwFilter)
      .select('challanNumber poNumber date vendor vendorName items assemblyOutputItem operationMode totalJobWorkCharges receiveHistory status billingStatus billedQuantity billedAmount serviceBillReference jobWorkType purpose')
      .populate('vendor', 'name vendorName code gstin gstNumber address')
      .lean(),
    PurchaseOrder.find(jwPoFilter)
      .select('poNumber date vendor items subtotal grandTotal totalAmount status billingStatus billedQuantity billedAmount serviceBillReference jobWorkChallan challanNumber processType sacCode')
      .populate('vendor', 'name vendorName code gstin gstNumber address')
      .lean(),
  ]);

  return res.status(200).json(new ApiResponse(200, { unbilledGrns, unbilledJobWorks, unbilledJobWorkPOs }, "Unbilled documents fetched successfully"));
});
