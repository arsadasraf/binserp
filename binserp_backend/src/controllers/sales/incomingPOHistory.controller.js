import mongoose from "mongoose";
import { incomingPOSchema, deliveryChallanSchema, invoiceSchema } from "../../models/sales/index.js";
import { customerSchema } from "../../models/store/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { buildPoLinkedDocQuery, reconcileCustomerPOs } from "../../services/customerPoReconciler.service.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

export const getIncomingPODispatchHistory = asyncHandler(async (req, res) => {
  req.getModel("Customer", customerSchema);
  const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
  const DeliveryChallan = req.getModel("DeliveryChallan", deliveryChallanSchema);
  const Invoice = req.getModel("Invoice", invoiceSchema);
  const companyId = getCompanyId(req);
  const userId = req.user?.id || req.user?._id;
  const { id } = req.params;

  let poDoc = null;
  if (mongoose.Types.ObjectId.isValid(id)) {
    poDoc = await IncomingPO.findOne({
      company: companyId,
      $or: [{ _id: id }, { poNumber: id }],
    });
  } else {
    poDoc = await IncomingPO.findOne({ company: companyId, poNumber: id });
  }

  let refreshedPo = poDoc;
  if (poDoc) {
    const updated = await reconcileCustomerPOs(req, [poDoc._id], companyId, userId);
    if (updated && updated.length > 0) {
      refreshedPo = updated[0];
    }
  }

  const dcQuery = refreshedPo
    ? buildPoLinkedDocQuery(refreshedPo, companyId, { includeCancelled: true, includeLegacyDcField: true })
    : { company: companyId, customerPoReference: id };

  const invQuery = refreshedPo
    ? buildPoLinkedDocQuery(refreshedPo, companyId, { includeCancelled: true })
    : { company: companyId, customerPoReference: id };

  const [dcs, invoices] = await Promise.all([
    DeliveryChallan.find(dcQuery)
      .populate("customer", "name email phone")
      .sort({ createdAt: -1 }),
    Invoice.find(invQuery)
      .populate("customer", "name email phone")
      .sort({ createdAt: -1 }),
  ]);

  res.status(200).json({
    success: true,
    data: {
      deliveryChallans: dcs,
      invoices: invoices,
      po: refreshedPo
        ? {
            _id: refreshedPo._id,
            status: refreshedPo.status,
            items: (refreshedPo.items || []).map((it) => ({
              _id: it._id,
              productName: it.productName,
              quantity: it.quantity,
              billedQuantity: it.billedQuantity || 0,
              dispatchedQuantity: it.dispatchedQuantity || 0,
            })),
          }
        : null,
    },
  });
});
