import mongoose from "mongoose";

export const fgGRNSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    grnNumber: {
      type: String,
      required: true,
      unique: true,
    },
    date: {
      type: Date,
      required: true,
      default: Date.now,
    },
    qcRequired: {
      type: Boolean,
      default: false
    },
    consumeWipMaterials: {
      type: Boolean,
      default: false
    },
    qcStatus: {
      type: String,
      enum: ["Pending", "Partial", "Completed", "Skipped"],
      default: "Skipped"
    },
    mrpPlan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MRPPlan",
    },
    mrpNumber: {
      type: String,
    },
    items: [
      {
        fgItem: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "FGItem",
          required: true,
        },
        itemName: { type: String, required: true },
        quantity: { type: Number, required: true },
        unit: { type: String, default: "Nos" },
        receivedQuantity: { type: Number }, 
        acceptedQuantity: { type: Number },
        rejectedQuantity: { type: Number, default: 0 },
        hasSecondaryUnit: { type: Boolean, default: false },
        secondaryUnit: { type: String, trim: true, default: "" },
        conversionFactor: { type: Number, default: 1, min: 0 },
        secondaryQuantity: { type: Number, default: 0 },
        secondaryReceivedQuantity: { type: Number, default: 0 },
        secondaryAcceptedQuantity: { type: Number, default: 0 },
        secondaryRejectedQuantity: { type: Number, default: 0 },
        selectedUnit: { type: String, default: "" },
        description: String,
      },
    ],
    receivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    pdf: String,
    photos: {
      type: [String],
      default: []
    },
    status: {
      type: String,
      enum: ["Draft", "Received", "Accepted", "Rejected"],
      default: "Draft",
    },
    remarks: String,
  },
  { timestamps: true }
);

// Indexes
fgGRNSchema.index({ company: 1, grnNumber: 1 }, { unique: true });
