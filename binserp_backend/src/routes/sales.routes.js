import express from "express";
import { verifyJWT, restrictExecutive, requirePermission } from "../middlewares/auth.middleware.js";
import { upload } from "../middlewares/multer.middleware.js";
import {
  createQuotation,
  getAllQuotations,
  updateQuotation,
  deleteQuotation,
  createDC,
  getAllDCs,
  updateDC,
  deleteDC,
  createInvoice,
  getAllInvoices,
  updateInvoice,
  deleteInvoice,
  createSalesOrder,
  getAllSalesOrders,
  getSalesOrderById,
  updateSalesOrder,
  deleteSalesOrder,
  planSalesOrder,
  moveSalesOrderToMRP,
  getSalesOrderStockStatus,
  createSalesDispatch,
  getDispatchHistory,
  createIncomingRFQ,
  getAllIncomingRFQs,
  updateIncomingRFQ,
  deleteIncomingRFQ,
  createIncomingPO,
  getAllIncomingPOs,
  updateIncomingPO,
  deleteIncomingPO,
  generateSalesOrderFromPO,
  acknowledgeIncomingPO,
  backfillOANumbers,
  reconcileAllIncomingPOs,
  getIncomingPODispatchHistory,
  updatePODeliverySchedule,
  createOrUpdatePriceList,
  getAllPriceLists,
  deletePriceList
} from "../controllers/sales/index.js";

const router = express.Router();

// All routes require authentication and Sales permissions
router.use(verifyJWT);
router.use(requirePermission("Store", "sales"));

// Incoming RFQ routes
router.post("/incoming-rfq", createIncomingRFQ);
router.get("/incoming-rfq", getAllIncomingRFQs);
router.put("/incoming-rfq/:id", updateIncomingRFQ);
router.delete("/incoming-rfq/:id", deleteIncomingRFQ);

// Price List routes
router.post("/price-list", createOrUpdatePriceList);
router.put("/price-list/:id", createOrUpdatePriceList);
router.get("/price-list", getAllPriceLists);
router.delete("/price-list/:id", deletePriceList);

// Quotation routes
router.post("/quotation", createQuotation);
router.get("/quotation", getAllQuotations);
router.put("/quotation/:id", updateQuotation);
router.delete("/quotation/:id", deleteQuotation);

// Incoming PO routes
router.post("/incoming-po", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 3 }, { name: 'document', maxCount: 1 }]), createIncomingPO);
router.get("/incoming-po", getAllIncomingPOs);
router.post("/incoming-po/backfill-oa", backfillOANumbers);
router.post("/incoming-po/reconcile", reconcileAllIncomingPOs);
router.put("/incoming-po/:id", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 3 }, { name: 'document', maxCount: 1 }]), updateIncomingPO);
router.delete("/incoming-po/:id", deleteIncomingPO);
router.get("/incoming-po/:id/dispatch-history", getIncomingPODispatchHistory);
router.post("/incoming-po/:id/generate-order", generateSalesOrderFromPO);
router.post("/incoming-po/:id/acknowledge", acknowledgeIncomingPO);
router.patch("/incoming-po/:id/delivery-schedule", updatePODeliverySchedule);
router.put("/incoming-po/:id/delivery-schedule", updatePODeliverySchedule);

// Sales Order routes (Internal Order)
router.post("/order", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 3 }]), createSalesOrder);
router.get("/order", getAllSalesOrders);
router.get("/order/:id", getSalesOrderById);
router.put("/order/:id", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 3 }]), updateSalesOrder);
router.post("/order/:id/plan", planSalesOrder);
router.get("/order/:id/stock-status", getSalesOrderStockStatus);
router.post("/order/:id/move-to-mrp", moveSalesOrderToMRP);
router.post("/orders/:id/move-to-mrp", moveSalesOrderToMRP);
router.delete("/order/:id", deleteSalesOrder);

// Sales Order Dispatch routes
router.post("/order/:salesOrderId/dispatch", upload.fields([{ name: 'pdf', maxCount: 1 }, { name: 'photos', maxCount: 3 }]), createSalesDispatch);
router.get("/order/:salesOrderId/dispatches", getDispatchHistory);

// Delivery Challan routes
router.post("/dc", createDC);
router.get("/dc", getAllDCs);
router.put("/dc/:id", updateDC);
router.delete("/dc/:id", deleteDC);

// Invoice routes
router.post("/invoice", createInvoice);
router.get("/invoice", getAllInvoices);
router.put("/invoice/:id", updateInvoice);
router.delete("/invoice/:id", deleteInvoice);

export default router;
