import mongoose from "mongoose";

export const deliveryChallanSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    dcNumber: {
      type: String,
      required: true,
    },
    dcType: {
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
        poId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "IncomingPO",
        },
        poNumber: {
          type: String,
        },
        poItemId: {
          type: mongoose.Schema.Types.ObjectId,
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
        quantity: { type: Number, required: true },
        unit: { type: String, default: "PCS" },
        rate: Number, // Optional for DC
        amount: Number, // Optional for DC
        description: String,
      },
    ],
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
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    transportationType: String,
    transportationCharges: { type: Number, default: 0 },
    vehicleNumber: String,
    packagingType: String,
    packagingCharges: { type: Number, default: 0 },
    preRoundTotal: { type: Number, default: 0 },
    isRoundOff: { type: Boolean, default: true },
    roundOff: { type: Number, default: 0 },
    roundingMode: { type: String, enum: ["nearest", "floor", "ceil", "none"], default: "nearest" },
    totalAmount: { type: Number, default: 0 },
    bankDetails: {
      accountName: String,
      bankName: String,
      accountNumber: String,
      ifscCode: String,
      branch: String,
    },
    termsAndConditions: String,
    otherDetails: String,
    reduceStock: {
      type: Boolean,
      default: true,
    },
    stockDeducted: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ["Draft", "Issued", "Delivered"],
      default: "Draft",
    },
  },
  { timestamps: true }
);
