import mongoose from "mongoose";

export const grnSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    type: {
      type: String,
      enum: ['rm', 'bo', 'consumable', 'fg', 'inhouse', 'raw-material', 'bought-out'],
      default: 'rm'
    },
    grnNumber: {
      type: String,
      required: true,
      unique: true,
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
    date: {
      type: Date,
      required: true,
      default: Date.now,
    },
    supplierName: {
      type: String,
    },
    supplier: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
    },
    supplierAddress: String,
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer"
    },
    purchaseOrder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PurchaseOrder",
    },
    poNumber: String,
    poReference: String,
    invoiceNumber: {
      type: String,
      trim: true,
      default: "",
    },
    items: [
      {
        material: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "RmBoItem",
        },
        consumable: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "ConsumableItem",
        },
        fgItem: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "FGItem",
        },
        component: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Component"
        },
        poItemId: {
          type: mongoose.Schema.Types.ObjectId,
        },
        materialName: { type: String, required: true },
        hsnCode: { type: String, trim: true, default: "" },
        quantity: { type: Number, required: true },
        unit: { type: String, default: "PCS" },
        rate: { type: Number, default: 0 },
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
        billedQuantity: { type: Number, default: 0 },
        selectedUnit: { type: String, default: "" },
        rateUnit: { type: String, enum: ["primary", "secondary"], default: "primary" },
        primaryRate: { type: Number, default: 0 },
        secondaryRate: { type: Number, default: 0 },
        amount: { type: Number, default: 0 },
        taxRate: { type: Number, default: 0 },
        taxAmount: { type: Number, default: 0 },
        locationId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Location",
        },
        description: String,
      },
    ],
    isBilled: {
      type: Boolean,
      default: false,
    },
    movedToBill: {
      type: Boolean,
      default: false,
    },
    movedToBillAt: {
      type: Date,
    },
    billingStatus: {
      type: String,
      enum: ["Unbilled", "Partially Billed", "Fully Billed"],
      default: "Unbilled",
    },
    purchaseBill: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PurchaseBill",
    },
    purchaseBillNumber: {
      type: String,
    },
    taxRate: {
      type: Number,
      default: 0,
    },
    subtotal: {
      type: Number,
      default: 0,
    },
    taxAmount: {
      type: Number,
      default: 0,
    },
    transportationCharges: {
      type: Number,
      default: 0,
      min: 0,
    },
    isTransportationTaxable: {
      type: Boolean,
      default: true,
    },
    transportationTaxRate: {
      type: Number,
      default: 0,
    },
    transportationTaxAmount: {
      type: Number,
      default: 0,
    },
    packingCharges: {
      type: Number,
      default: 0,
      min: 0,
    },
    isPackingTaxable: {
      type: Boolean,
      default: true,
    },
    packingTaxRate: {
      type: Number,
      default: 0,
    },
    packingTaxAmount: {
      type: Number,
      default: 0,
    },
    preRoundTotal: {
      type: Number,
      default: 0,
    },
    isRoundOff: {
      type: Boolean,
      default: true,
    },
    roundOff: {
      type: Number,
      default: 0,
    },
    roundingMode: {
      type: String,
      enum: ["nearest", "floor", "ceil", "none"],
      default: "nearest",
    },
    totalAmount: {
      type: Number,
      default: 0,
    },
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
      default: "Received",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    createdByName: {
      type: String,
      default: "System",
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    updatedByName: {
      type: String,
      default: "System",
    }
  },
  { timestamps: true }
);

grnSchema.index({ company: 1, grnNumber: 1 });
