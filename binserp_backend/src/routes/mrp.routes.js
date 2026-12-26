import { Router } from "express";
import { verifyJWT, requirePermission } from "../middlewares/auth.middleware.js";
import {
  createMRPPlan,
  getAllMRPPlans,
  getMRPPlanById,
  deleteMRPPlan,
  updateMRPPlan,
  updateMRPPlanName,
  updateMRPPlanStatus,
  updateMRPTargetExpense,
  updateMRPRequirementItemStatus,
  getMRPProcurementWorkbench,
  bulkGeneratePOFromMRP,
  sendMRPItemsToPPC,
  getMRPPPCIntakeBucket,
  updateMRPItemStatus,
  moveMRPToProduction,
  getMRP360WipTracker,
  getAllMRPWipOverview,
  getAllSalesOrderMRPs,
  createIndentFromMRP,
  createWorkOrderFromMRP,
  previewMRPBOMBudget,
  syncMRPPlanBOM,
  syncAllMRPPlansBOM
} from "../controllers/mrp/index.js";

const router = Router();

// Apply auth and RBAC middleware to all MRP routes
router.use(verifyJWT);
router.use(requirePermission("Store", "purchase"));

// MRP Procurement & WIP Intelligence Routes
router.route("/procurement-workbench")
  .get(getMRPProcurementWorkbench);

router.route("/bulk-generate-po")
  .post(bulkGeneratePOFromMRP);

router.route("/send-to-ppc")
  .post(sendMRPItemsToPPC);

router.route("/ppc-intake-bucket")
  .get(getMRPPPCIntakeBucket);

router.route("/plan/:id/item-status")
  .patch(updateMRPItemStatus)
  .put(updateMRPItemStatus);

router.route("/plan/:id/move-to-production")
  .post(moveMRPToProduction);

router.route("/wip-overview")
  .get(getAllMRPWipOverview);

router.route("/wip-360/:id")
  .get(getMRP360WipTracker);

// Indent & Work Order Routing from MRP
router.route("/indent")
  .post(createIndentFromMRP);

router.route("/work-order")
  .post(createWorkOrderFromMRP);

// MRP Plan Routes (Primary MRP Engine)
router.route("/plan")
  .get(getAllMRPPlans)
  .post(createMRPPlan);

router.route("/preview-bom-budget")
  .post(previewMRPBOMBudget);

router.route("/plans")
  .get(getAllMRPPlans);

router.route("/update-item-status")
  .put(updateMRPRequirementItemStatus);

router.route("/plan/:id")
  .get(getMRPPlanById)
  .put(updateMRPPlan)
  .delete(deleteMRPPlan);

router.route("/plan/:id/sync-bom")
  .post(syncMRPPlanBOM)
  .put(syncMRPPlanBOM);

router.route("/sync-all-bom")
  .post(syncAllMRPPlansBOM);

router.route("/plan/:id/target-expense")
  .put(updateMRPTargetExpense);

router.route("/plan/:id/status")
  .put(updateMRPPlanStatus);

router.route("/plan/:id/name")
  .patch(updateMRPPlanName)
  .put(updateMRPPlanName);

// Legacy MRP Routes
router.route("/")
  .get(getAllSalesOrderMRPs);

export default router;
