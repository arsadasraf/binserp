import mongoose from "mongoose";

export const purchaseBillSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },
    billNumber: {
      type: String,
      required: true,
      trim: true,
    },
    supplierInvoiceNumber: {
      type: String,
      trim: true,
      default: "",
    },
    date: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    vendorName: {
      type: String,
      required: true,
      trim: true,
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      index: true,
    },
    vendorAddress: {
      type: String,
      default: "",
    },
    vendorGst: {
      type: String,
      default: "",
    },

    // GRN & PO Linkage
    poReference: {
      type: String,
      default: "",
    },
    poNumber: {
      type: String,
      default: "",
    },
    grnReference: {
      type: String,
      default: "",
    },
    grnNumber: {
      type: String,
      index: true,
      default: "",
    },
    grn: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GRN",
      index: true,
    },
    grnCategory: {
      type: String,
      enum: ["rm", "raw-material", "bo", "bought-out", "consumable", "consumables", "other"],
      default: "rm",
      index: true,
    },
    billType: {
      type: String,
      enum: ["material", "job-work-service", "other-service"],
      default: "material",
      index: true,
    },
    serviceCategory: {
      type: String,
      default: "",
      trim: true,
    },
    sacCode: {
      type: String,
      default: "",
      trim: true,
    },
    jobWorkChallan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "JobWorkChallan",
    },
    jobWorkChallanNumber: String,
    jobWorkChallans: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "JobWorkChallan",
      },
    ],
    jobWorkChallanNumbers: [String],
    poReferences: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "PurchaseOrder",
      },
    ],
    poNumbers: [String],
    jobWorkGrnNumber: String,

    // MRP Plan Linkage (Optional — direct link or inherited from linked PO)
    mrpPlanId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MRPPlan",
      index: true,
      default: null,
    },
    mrpNumber: {
      type: String,
      trim: true,
      index: true,
      default: "",
    },

    // Line items with description per AGENTS.md standard
    items: [
      {
        material: { type: mongoose.Schema.Types.ObjectId, ref: "RawMaterial" },
        consumable: { type: mongoose.Schema.Types.ObjectId, ref: "Consumable" },
        materialName: { type: String, required: true },
        serviceName: { type: String, default: "" },
        processType: { type: String, default: "" },
        processNote: { type: String, default: "" },
        description: { type: String, default: "" }, // Technical description per AGENTS.md
        hsnCode: { type: String, default: "" },
        sacCode: { type: String, default: "" },
        quantity: { type: Number, required: true, default: 0, min: 0 },
        unit: { type: String, default: "PCS" },
        secondaryQuantity: { type: Number, default: 0 },
        secondaryUnit: { type: String, default: "" },
        selectedUnit: { type: String, default: "" },
        rate: { type: Number, required: true, default: 0, min: 0 },
        amount: { type: Number, required: true, default: 0, min: 0 },
        taxRate: { type: Number, default: 0 },
        taxAmount: { type: Number, default: 0 },
        sourceChallanId: { type: mongoose.Schema.Types.ObjectId, ref: "JobWorkChallan" },
        sourceChallanNumber: { type: String, default: "" },
        sourcePoId: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseOrder" },
        sourcePoNumber: { type: String, default: "" },
      },
    ],

    // Financial Breakdown
    subtotal: {
      type: Number,
      default: 0,
      min: 0,
    },
    taxRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    taxAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    totalTax: {
      type: Number,
      default: 0,
      min: 0,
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
      min: 0,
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
    grandTotal: {
      type: Number,
      default: 0,
      min: 0,
    },

    // TDS (Tax Deducted at Source) & Net Payable
    tdsApplicable: {
      type: Boolean,
      default: false,
    },
    tdsSection: {
      type: String,
      default: "",
      trim: true,
    },
    tdsRate: {
      type: Number,
      default: 0,
      min: 0,
    },
    tdsAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    netPayableAmount: {
      type: Number,
      default: 0,
      min: 0,
    },

    // Payment Terms & Credit Management
    paymentTerms: {
      type: String,
      default: "30 Days Net",
      trim: true,
    },
    creditDays: {
      type: Number,
      default: 30,
      min: 0,
    },
    dueDate: {
      type: Date,
      index: true,
    },

    // Immutable Approval Snapshot
    approvalStatus: {
      type: String,
      enum: ["Pending", "Approved", "Rejected"],
      default: "Pending",
    },
    isApproved: {
      type: Boolean,
      default: false,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    approvedByName: {
      type: String,
      default: "",
    },
    approvedByEmail: {
      type: String,
      default: "",
    },
    approvedAt: {
      type: Date,
    },

    // Payment Status & Tracking
    paymentStatus: {
      type: String,
      enum: ["Unpaid", "Partially Paid", "Paid", "Overdue"],
      default: "Unpaid",
      index: true,
    },
    paidAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    balanceAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    paymentHistory: [
      {
        paymentDate: { type: Date, default: Date.now },
        amountPaid: { type: Number, required: true, min: 0 },
        paymentMode: {
          type: String,
          enum: ["Bank Transfer", "NEFT", "RTGS", "UPI", "Cheque", "Cash", "Other"],
          default: "Bank Transfer",
        },
        transactionRef: { type: String, default: "" },
        notes: { type: String, default: "" },
        recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        recordedByName: { type: String, default: "User" },
        recordedAt: { type: Date, default: Date.now },
      },
    ],

    // Auditable Notes / Comments with User Name
    comments: [
      {
        comment: { type: String, required: true, trim: true },
        userName: { type: String, required: true, trim: true },
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        createdAt: { type: Date, default: Date.now },
      },
    ],

    status: {
      type: String,
      enum: ["Draft", "Pending", "Paid", "Cancelled", "Active"],
      default: "Active",
    },
    remarks: {
      type: String,
      default: "",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    createdByName: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

// Multi-tenant compound index for uniqueness per company
purchaseBillSchema.index({ company: 1, billNumber: 1 }, { unique: true });
