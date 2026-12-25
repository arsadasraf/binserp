import { IncomingQCSchema } from "../../models/quality/index.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";

// --- Incoming QC Metadata Update (Quantities locked to protect stock integrity) ---

export const updateIncomingQC = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const companyId = req.company?._id || req.user?.company;
    const IncomingQC = req.getModel("IncomingQC", IncomingQCSchema);

    const existing = await IncomingQC.findOne({ _id: id, company: companyId });
    if (!existing) throw new ApiError(404, "Record not found");

    // Lock stock-impacting quantity & document linkage fields to prevent silent inventory drift
    const {
        receivedQuantity,
        inspectedQuantity,
        acceptedQuantity,
        rejectedQuantity,
        grnId,
        grnItemId,
        materialId,
        company,
        ...safeUpdates
    } = req.body || {};

    const qtyChanged =
        (acceptedQuantity !== undefined && Number(acceptedQuantity) !== Number(existing.acceptedQuantity)) ||
        (rejectedQuantity !== undefined && Number(rejectedQuantity) !== Number(existing.rejectedQuantity)) ||
        (receivedQuantity !== undefined && Number(receivedQuantity) !== Number(existing.receivedQuantity));

    if (qtyChanged) {
        throw new ApiError(
            400,
            "Accepted/Rejected quantities on a submitted QC report are locked to protect inventory accuracy. Use MRB Disposition to clear or return rejected stock."
        );
    }

    const record = await IncomingQC.findOneAndUpdate(
        { _id: id, company: companyId },
        { $set: safeUpdates },
        { new: true }
    );

    return res.status(200).json(new ApiResponse(200, record, "Updated Incoming QC Record"));
});
