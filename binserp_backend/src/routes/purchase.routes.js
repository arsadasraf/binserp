import { Router } from "express";
import { verifyJWT, requirePermission } from "../middlewares/auth.middleware.js";

import {
  createPurchaseRFQ,
  getPurchaseRFQs,
  updatePurchaseRFQ,
  deletePurchaseRFQ,
  createVendorQuotation,
  getVendorQuotations,
  updateVendorQuotation,
  deleteVendorQuotation,
  createPurchaseBill,
  getPurchaseBills,
  getPurchaseBillById,
  recordBillPayment,
  addBillComment,
  syncHistoricalBills,
  getUnbilledDocs,
  updatePurchaseBill,
  deletePurchaseBill,
  approvePurchaseBill,
  createPO,
  getAllPOs,
  updatePO,
  deletePO,
  addPOFollowUp,
  getVendorPOBucket,
  getVendorActivePOs,
  reconcileAllOutwardPOs,
  createVendorPriceList,
  getVendorPriceLists,
  updateVendorPriceList,
  deleteVendorPriceList,
  getAllSalesOrderMRPs,
  createMRPPlan,
  getAllMRPPlans,
  getMRPPlanById,
  deleteMRPPlan,
  updateMRPPlan,
  updateMRPPlanName,
  updateMRPPlanStatus,
  updateMRPTargetExpense,
  previewMRPBOMBudget,
  syncMRPPlanBOM,
  syncAllMRPPlansBOM,
  updateMRPRequirementItemStatus,
  getMRPProcurementWorkbench,
  bulkGeneratePOFromMRP,
  sendMRPItemsToPPC,
  getMRPPPCIntakeBucket,
  updateMRPItemStatus,
  moveMRPToProduction,
  getMRP360WipTracker,
  getAllMRPWipOverview,
  getPurchaseBucketMappings,
  getEligiblePurchaseItems,
  mapItemToPurchaseBucket,
  bulkMapItemsToPurchaseBucket,
  detachItemFromPurchaseBucket,
  unmapItemFromPurchaseBucket
} from "../controllers/purchase/index.js";

const router = Router();

// Apply auth and RBAC middleware to all purchase routes
router.use(verifyJWT);
router.use(requirePermission("Store", "purchase"));

// Vendor Bucket & Active PO Routes
router.route("/vendor-bucket")
  .get(getVendorPOBucket);

router.route("/po/active-by-vendor/:vendorId")
  .get(getVendorActivePOs);

router.route("/po/reconcile")
  .post(reconcileAllOutwardPOs);

// MRP Procurement & WIP Intelligence Routes
router.route("/mrp/procurement-workbench")
  .get(getMRPProcurementWorkbench);

// Purchase Bucket Mapping Routes
router.route("/mrp/purchase-bucket-mappings")
  .get(getPurchaseBucketMappings);

router.route("/mrp/eligible-purchase-items")
  .get(getEligiblePurchaseItems);

router.route("/mrp/map-to-purchase-bucket")
  .post(mapItemToPurchaseBucket);

router.route("/mrp/bulk-map-to-purchase-bucket")
  .post(bulkMapItemsToPurchaseBucket);

router.route("/mrp/detach-purchase-bucket")
  .post(detachItemFromPurchaseBucket);

router.route("/mrp/unmap-purchase-bucket/:id")
  .delete(unmapItemFromPurchaseBucket);

router.route("/mrp/bulk-generate-po")
  .post(bulkGeneratePOFromMRP);

router.route("/mrp/send-to-ppc")
  .post(sendMRPItemsToPPC);

router.route("/mrp/ppc-intake-bucket")
  .get(getMRPPPCIntakeBucket);

router.route("/mrp/plan/:id/item-status")
  .patch(updateMRPItemStatus)
  .put(updateMRPItemStatus);

router.route("/mrp/plan/:id/move-to-production")
  .post(moveMRPToProduction);

router.route("/mrp/wip-overview")
  .get(getAllMRPWipOverview);

router.route("/mrp/wip-360/:id")
  .get(getMRP360WipTracker);

// MRP Plan Routes (New MRP Engine)
router.route("/mrp/plan")
  .get(getAllMRPPlans)
  .post(createMRPPlan);

router.route("/mrp/preview-bom-budget")
  .post(previewMRPBOMBudget);

router.route("/mrp/plans")
  .get(getAllMRPPlans);

router.route("/mrp/update-item-status")
  .put(updateMRPRequirementItemStatus);

router.route("/mrp/plan/:id")
  .get(getMRPPlanById)
  .put(updateMRPPlan)
  .delete(deleteMRPPlan);

router.route("/mrp/plan/:id/sync-bom")
  .post(syncMRPPlanBOM)
  .put(syncMRPPlanBOM);

router.route("/mrp/sync-all-bom")
  .post(syncAllMRPPlansBOM);

router.route("/mrp/plan/:id/target-expense")
  .put(updateMRPTargetExpense);

router.route("/mrp/plan/:id/status")
  .put(updateMRPPlanStatus);

router.route("/mrp/plan/:id/name")
  .patch(updateMRPPlanName)
  .put(updateMRPPlanName);

// Legacy MRP Routes
router.route("/mrp")
  .get(getAllSalesOrderMRPs);

// RFQ Routes
router.route("/rfq")
  .post(createPurchaseRFQ)
  .get(getPurchaseRFQs);

router.route("/rfq/:id")
  .put(updatePurchaseRFQ)
  .delete(deletePurchaseRFQ);

// Quotation Routes
router.route("/quotation")
  .post(createVendorQuotation)
  .get(getVendorQuotations);

router.route("/quotation/:id")
  .put(updateVendorQuotation)
  .delete(deleteVendorQuotation);

// Purchase Bill Routes
router.route("/bill/unbilled-docs")
  .get(getUnbilledDocs);

router.route("/bill/sync-historical")
  .post(syncHistoricalBills);

router.route(["/bill", "/bills"])
  .post(createPurchaseBill)
  .get(getPurchaseBills);

router.route(["/bill/:id", "/bills/:id"])
  .get(getPurchaseBillById)
  .put(updatePurchaseBill)
  .delete(deletePurchaseBill);

router.route("/bill/:id/payment")
  .patch(recordBillPayment);

router.route("/bill/:id/approve")
  .patch(approvePurchaseBill);

router.route("/bill/:id/comment")
  .post(addBillComment);

// Purchase Order Routes (Migrated from Store)
router.route(["/po", "/pos"])
  .post(createPO)
  .get(getAllPOs);

router.route(["/po/:id", "/pos/:id"])
  .put(updatePO)
  .delete(deletePO);

router.route("/po/:id/follow-up")
  .post(addPOFollowUp);

// Vendor Price List Routes
router.route("/price-list")
  .post(createVendorPriceList)
  .get(getVendorPriceLists);

router.route("/price-list/:id")
  .put(updateVendorPriceList)
  .delete(deleteVendorPriceList);

export default router;
