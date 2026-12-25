import mongoose from "mongoose";

export const invoiceSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
    },
    invoiceType: {
      type: String,
      enum: ["sales", "jobwork", "service"],
      default: "sales",
    },
    date: {
      type: Date,
      required: true,
      default: Date.now,
    },
    customerName: {
      type: String,
      required: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
    },
    partyType: {
      type: String,
      enum: ["customer", "vendor"],
      default: "customer",
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
    },
    customerPoReference: {
      type: String,
    },
    customerPoReferences: [
      {
        type: String,
      },
    ],
    incomingPO: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "IncomingPO",
    },
    incomingPOs: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "IncomingPO",
      },
    ],
    customerAddress: String,
    customerGST: String,
    currency: {
      type: String,
      default: "INR",
    },
    exchangeRateToINR: {
      type: Number,
      default: 1,
    },
    items: [
      {
        fgItem: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "FGItem",
        },
        rawMaterial: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "RawMaterial",
        },
        boughtOut: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "BoughtOut",
        },
        consumableItem: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "ConsumableItem",
        },
        material: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "RmBoItem",
        },
        component: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Component",
        },
        itemType: {
          type: String,
          enum: ["fg", "rm", "bo", "consumable", "jobwork", "service"],
          default: "fg",
        },
        itemCode: String,
        materialName: { type: String, required: true },
        hsnCode: String,
        sacCode: String,
        processType: String,
        quantity: { type: Number, required: true },
        unit: { type: String, default: "PCS" },
        rate: { type: Number, required: true },
        amount: { type: Number, required: true },
        taxRate: { type: Number, default: 0 },
        taxAmount: { type: Number, default: 0 },
        description: String,
        poItemId: {
          type: mongoose.Schema.Types.ObjectId,
        },
        poId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "IncomingPO",
        },
        poNumber: String,
      },
    ],
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    gstSupplyType: { type: String, enum: ["intra", "inter"], default: "intra" },
    cgstAmount: { type: Number, default: 0 },
    sgstAmount: { type: Number, default: 0 },
    igstAmount: { type: Number, default: 0 },
    isTransportTaxable: { type: Boolean, default: false },
    transportTaxRate: { type: Number, default: 18 },
    transportTaxAmount: { type: Number, default: 0 },
    isPackagingTaxable: { type: Boolean, default: false },
    packagingTaxRate: { type: Number, default: 18 },
    packagingTaxAmount: { type: Number, default: 0 },
    preRoundTotal: { type: Number, default: 0 },
    isRoundOff: { type: Boolean, default: true },
    roundOff: { type: Number, default: 0 },
    roundingMode: { type: String, enum: ["nearest", "floor", "ceil", "none"], default: "nearest" },
    totalAmount: { type: Number, required: true },
    transportationType: String,
    transportationCharges: { type: Number, default: 0 },
    vehicleNumber: String,
    packagingType: String,
    packagingCharges: { type: Number, default: 0 },
    otherDetails: String,
    bankDetails: {
      accountName: String,
      bankName: String,
      accountNumber: String,
      ifscCode: String,
      branch: String,
    },
    termsAndConditions: String,
    preparedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    status: {
      type: String,
      enum: ["Draft", "Sent", "Paid"],
      default: "Draft",
    },
  },
  { timestamps: true }
);

// Goods Receipt Note (GRN) Schema
