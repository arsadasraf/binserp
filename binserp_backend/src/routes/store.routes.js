import express from "express";
import {
  createGRN,
  getAllGRNs,
  updateGRN,
  getItemGRNHistory,
  deleteGRN,
  moveGRNToPurchaseBill,
  undoMoveGRNToPurchaseBill,
  createMaterialIssue,
  getAllMaterialIssues,
  updateMaterialIssue,
  deleteMaterialIssue,
  createBOM,
  getAllBOMs,
  updateBOM,
  createInventory,
  getInventory,
  updateInventory,
  getLowStockItems,
  createMaterialRequest,
  getAllMaterialRequests,
  updateMaterialRequest,
  deleteMaterialRequest,
  createVendor,
  getAllVendors,
  updateVendor,
  deleteVendor,
  createCustomer,
  getAllCustomers,
  updateCustomer,
  deleteCustomer,
  createLocation,
  getAllLocations,
  updateLocation,
  deleteLocation,
  createCategory,
  getAllCategories,
  updateCategory,
  deleteCategory,
  createRmBoItem,
  getAllRmBoItems,
  updateRmBoItem,
  deleteRmBoItem,
  createRawMaterial,
  getAllRawMaterials,
  getRawMaterialById,
  updateRawMaterial,
  deleteRawMaterial,
  createBoughtOut,
  getAllBoughtOuts,
  getBoughtOutById,
  updateBoughtOut,
  deleteBoughtOut,
  createConsumableItem,
  getAllConsumableItems,
  getConsumableItemById,
  updateConsumableItem,
  deleteConsumableItem,
  getCompanyInfo,
  updateCompanyInfo,
  createJobWorkChallan,
  receiveJobWorkItems,
  updateJobWorkReturnReceipt,
  deleteJobWorkReturnReceipt,
  getAllJobWorkChallans,
  updateJobWorkChallan,
  deleteJobWorkChallan,
  createJobWorkSupplier,
  getAllJobWorkSuppliers,
  updateJobWorkSupplier,
  deleteJobWorkSupplier,
  getJobWorkRateDirectory,
  createJobWorkRateDirectoryEntry,
  updateJobWorkRateDirectoryEntry,
  deleteJobWorkRateDirectoryEntry,
  getStorePrefixSettings,
  updateStorePrefixSettings,
  getWipInventory,
  getStockTransactions,
  getItemTransactionHistory,
  bulkImportMasters,
  checkMasterDuplicates,
  searchStoreItems,
  returnWipToStore,
  recordWipScrap,
  consumeWipStock,
  convertWipMaterialToComponent,
  convertMultipleWipToFg,
  moveWipToFgInventory
} from "../controllers/store/index.js";

import {
  getFulfillments,
  reserveQuantity,
  moveToMRP,
  getStoreMRPs,
  planRMRequirement,
  planSingleRMRequirement,
  planProductionRequirement,
  getRMPlans,
  updateRMPlanPO,
  sendMRPToPPC
} from "../controllers/store/storeFulfillment.controller.js";
import { verifyJWT, restrictExecutive, requirePermission } from "../middlewares/auth.middleware.js";
import { upload } from "../middlewares/multer.middleware.js";

const router = express.Router();

// All routes require authentication
router.use(verifyJWT);

// RBAC Guards for Store sub-modules
router.use(["/inventory", "/grn", "/fg-grn", "/monthly-inventory", "/mrb", "/fg/allocate", "/transactions", "/bom"], requirePermission("Store", "inventory"));
router.use(["/material-issue", "/material-request", "/job-work", "/jobwork", "/wip"], requirePermission("Store", "wip"));

// Master routes: GET is open to authenticated store users for lookups/dropdowns; mutations require Store:masters permission
const masterPaths = [
    "/vendor", "/job-work-supplier", "/customer", "/location", "/category",
    "/rm-bo-item", "/raw-material", "/bought-out", "/consumable-item", "/consumables",
    "/company-info", "/fg-item", "/masters/bulk-import", "/masters/check-duplicates",
    "/prefix", "/audit-master-uoms", "/sync-master-uoms", "/master/audit-uoms", "/master/sync-uoms"
];
router.use(masterPaths, restrictExecutive);
router.use(masterPaths, (req, res, next) => {
    if (req.method === 'GET') return next();
    return requirePermission("Store", "masters")(req, res, next);
});

router.post("/masters/bulk-import", bulkImportMasters);
router.post("/masters/check-duplicates", checkMasterDuplicates);


// GRN routes (with PDF and photos upload support)
router.post("/grn", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 10 }]), createGRN);
router.get("/grn", getAllGRNs);
router.put("/grn/:id", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 10 }]), updateGRN);
router.get("/grn/history/:type/:id", getItemGRNHistory); // New Route
router.post("/grn/:id/move-to-bill", moveGRNToPurchaseBill);
router.post("/grn/:id/undo-move-to-bill", undoMoveGRNToPurchaseBill);
router.delete("/grn/:id", deleteGRN);

// Material Issue routes
router.post("/material-issue", createMaterialIssue);
router.get("/material-issue", getAllMaterialIssues);
router.put("/material-issue/:id", updateMaterialIssue);
router.delete("/material-issue/:id", deleteMaterialIssue);

// BOM routes
router.post("/bom", createBOM);
router.get("/bom", getAllBOMs);
router.put("/bom/:id", updateBOM);

// Fast Keyword Search route
router.get("/items/search", searchStoreItems);

// Inventory routes
router.post("/inventory", createInventory);
router.get("/inventory", getInventory);
router.put("/inventory/:id", updateInventory);
router.get("/inventory/low-stock", getLowStockItems);
router.get("/transactions", getStockTransactions);
router.get("/transactions/item/:id", getItemTransactionHistory);


// Material Request routes
router.post("/material-request", createMaterialRequest);
router.get("/material-request", getAllMaterialRequests);
router.put("/material-request/:id", updateMaterialRequest);
router.delete("/material-request/:id", deleteMaterialRequest);

// Master routes
router.post("/vendor", createVendor);
router.get("/vendor", getAllVendors);
router.put("/vendor/:id", updateVendor);
router.delete("/vendor/:id", deleteVendor);

router.post("/job-work-supplier", createJobWorkSupplier);
router.get("/job-work-supplier", getAllJobWorkSuppliers);
router.put("/job-work-supplier/:id", updateJobWorkSupplier);
router.delete("/job-work-supplier/:id", deleteJobWorkSupplier);

router.post("/customer", createCustomer);
router.get("/customer", getAllCustomers);
router.put("/customer/:id", updateCustomer);
router.delete("/customer/:id", deleteCustomer);

router.post("/location", createLocation);
router.get("/location", getAllLocations);
router.put("/location/:id", updateLocation);
router.delete("/location/:id", deleteLocation);

router.post("/category", createCategory);
router.get("/category", getAllCategories);
router.put("/category/:id", updateCategory);
router.delete("/category/:id", deleteCategory);

// Raw Material (RM) routes
router.post("/raw-material", upload.array('photos', 2), createRawMaterial);
router.get("/raw-material", getAllRawMaterials);
router.get("/raw-material/:id", getRawMaterialById);
router.put("/raw-material/:id", upload.array('photos', 2), updateRawMaterial);
router.delete("/raw-material/:id", deleteRawMaterial);

// Bought Out (BO) routes
router.post("/bought-out", upload.array('photos', 2), createBoughtOut);
router.get("/bought-out", getAllBoughtOuts);
router.get("/bought-out/:id", getBoughtOutById);
router.put("/bought-out/:id", upload.array('photos', 2), updateBoughtOut);
router.delete("/bought-out/:id", deleteBoughtOut);

// Legacy RM/BO Item routes for backwards compatibility
router.post("/rm-bo-item", upload.array('photos', 2), createRmBoItem);
router.get("/rm-bo-item", getAllRmBoItems);
router.put("/rm-bo-item/:id", upload.array('photos', 2), updateRmBoItem);
router.delete("/rm-bo-item/:id", deleteRmBoItem);

// Consumable Item routes
router.post("/consumable-item", upload.array('photos', 2), createConsumableItem);
router.get("/consumable-item", getAllConsumableItems);
router.get("/consumable-item/:id", getConsumableItemById);
router.put("/consumable-item/:id", upload.array('photos', 2), updateConsumableItem);
router.delete("/consumable-item/:id", deleteConsumableItem);

// Consumables alias routes
router.post("/consumables", upload.array('photos', 2), createConsumableItem);
router.get("/consumables", getAllConsumableItems);
router.get("/consumables/:id", getConsumableItemById);
router.put("/consumables/:id", upload.array('photos', 2), updateConsumableItem);
router.delete("/consumables/:id", deleteConsumableItem);

// Company Info routes
router.get("/company-info", getCompanyInfo);
router.put("/company-info", upload.single("logo"), updateCompanyInfo);

// Job Work Store routes
router.post("/jobwork/create", createJobWorkChallan);
router.put("/jobwork/receive/:id", receiveJobWorkItems);
router.put("/jobwork/receive/:id/:receiptId", updateJobWorkReturnReceipt);
router.delete("/jobwork/receive/:id/:receiptId", deleteJobWorkReturnReceipt);
router.get("/jobwork/all", getAllJobWorkChallans);
router.put("/jobwork/update/:id", updateJobWorkChallan);
router.delete("/jobwork/delete/:id", deleteJobWorkChallan);

// Job Work Rate Directory routes (protected by requirePermission("Store", "wip") via /job-work prefix)
router.get("/job-work/rate-directory", getJobWorkRateDirectory);
router.post("/job-work/rate-directory", createJobWorkRateDirectoryEntry);
router.put("/job-work/rate-directory/:id", updateJobWorkRateDirectoryEntry);
router.delete("/job-work/rate-directory/:id", deleteJobWorkRateDirectoryEntry);
router.get("/wip/inventory", getWipInventory);
router.post("/wip/return-to-store", returnWipToStore);
router.post("/wip/scrap", recordWipScrap);
router.post("/wip/consume", requirePermission("Store", "wip"), consumeWipStock);
router.post("/wip/convert-to-component", convertWipMaterialToComponent);
router.post("/wip/convert-multiple-to-fg", convertMultipleWipToFg);
router.post("/wip/move-to-fg-inventory", moveWipToFgInventory);

// Store Fulfillment & MRP routes
router.get("/fulfillment", getFulfillments);
router.post("/fulfillment/:id/reserve", reserveQuantity);
router.post("/fulfillment/:id/move-to-mrp", moveToMRP);
router.get("/mrp", getStoreMRPs);
router.post("/mrp/:id/plan-rm", planRMRequirement);
router.post("/mrp/:id/plan-single-rm", planSingleRMRequirement);
router.post("/mrp/:id/plan-production", planProductionRequirement);
router.post("/mrp/:id/send-to-ppc", sendMRPToPPC);

// RM Planning routes
router.get("/rm-plan", getRMPlans);
router.put("/rm-plan/:id/po", updateRMPlanPO);

// FG Item routes
import { createFGItem, getAllFGItems, updateFGItem, deleteFGItem, resolveBomExcelItems, createFGGRN, getAllFGGRNs, updateFGGRN, deleteFGGRN } from "../controllers/store/index.js";
router.post("/fg-item", upload.array('photos', 5), createFGItem);
router.post("/fg-item/bom-excel-resolve", resolveBomExcelItems);
router.get("/fg-item", getAllFGItems);
router.put("/fg-item/:id", upload.array('photos', 5), updateFGItem);
router.delete("/fg-item/:id", deleteFGItem);

// FG GRN routes
router.post("/fg-grn", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 10 }]), createFGGRN);
router.get("/fg-grn", getAllFGGRNs);
router.put("/fg-grn/:id", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 10 }]), updateFGGRN);
router.delete("/fg-grn/:id", deleteFGGRN);

// Monthly Inventory Routes
import { 
  getRMMonthlyInventory, 
  getFGMonthlyInventory, 
  updateRMMonthlyInventory, 
  updateFGMonthlyInventory 
} from "../controllers/store/index.js";

router.get("/monthly-inventory/rm", getRMMonthlyInventory);
router.post("/monthly-inventory/rm", updateRMMonthlyInventory);
router.get("/monthly-inventory/fg", getFGMonthlyInventory);
router.post("/monthly-inventory/fg", updateFGMonthlyInventory);

// Store Prefix Routes
router.get("/prefix", getStorePrefixSettings);
router.put("/prefix", updateStorePrefixSettings);

// Purchase RFQ Alias Routes
import { createPurchaseRFQ, getPurchaseRFQs, updatePurchaseRFQ, deletePurchaseRFQ } from "../controllers/purchase/purchaseRFQ.controller.js";
router.route("/purchase-rfq").post(createPurchaseRFQ).get(getPurchaseRFQs);
router.route("/purchase-rfq/:id").put(updatePurchaseRFQ).delete(deletePurchaseRFQ);

// FG Allocation, Nested MRP Explosion & Action Routing Routes
import { allocateFGStock } from "../controllers/store/allocateFGStock.controller.js";
import { explodeSalesOrderMRP } from "../controllers/store/nestedMRP.controller.js";
import { createIndentFromMRP, createWorkOrderFromMRP } from "../controllers/purchase/mrpRouting.controller.js";

router.post("/fg/allocate", allocateFGStock);
router.post("/mrp/explode-so", explodeSalesOrderMRP);
router.post("/purchase/indent-from-mrp", createIndentFromMRP);
router.post("/ppc/workorder-from-mrp", createWorkOrderFromMRP);

// Rejection & Rework Hub (MRB) Routes
import { 
  getMRBPendingQueue, 
  executeMRBDisposition, 
  updateMRBDisposition,
  completeReworkInspection,
  receiveReplacementGoods, 
  getMRBHistory, 
  getScrapLedger 
} from "../controllers/store/index.js";

router.get("/mrb/pending", getMRBPendingQueue);
router.post("/mrb/disposition", executeMRBDisposition);
router.put("/mrb/disposition/:id", updateMRBDisposition);
router.post("/mrb/rework-complete", completeReworkInspection);
router.post("/mrb/complete-rework", completeReworkInspection);
router.post("/mrb/receive-replacement", receiveReplacementGoods);
router.get("/mrb/history", getMRBHistory);
router.get("/mrb/scrap-ledger", getScrapLedger);

// Master UOM Synchronization & Health Check Routes
import { auditMasterUoms, syncMasterUoms } from "../controllers/store/index.js";
router.get("/audit-master-uoms", auditMasterUoms);
router.post("/sync-master-uoms", syncMasterUoms);
router.get("/master/audit-uoms", auditMasterUoms);
router.post("/master/sync-uoms", syncMasterUoms);

export default router;
