import mongoose from "mongoose";

export const jobWorkSchema = new mongoose.Schema(
  {
    company: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
    },
    challanNumber: {
      type: String,
      required: true,
      unique: true,
    },
    vendor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vendor",
      required: true,
    },
    date: {
      type: Date,
      required: true,
      default: Date.now,
    },
    expectedReturnDate: {
      type: Date,
    },
    poNumber: {
      type: String,
    },
    vehicleNo: {
      type: String,
    },
    estimatedWeight: {
      type: Number,
    },
    estimatedPrice: {
      type: Number,
    },
    freightType: {
      type: String,
      enum: ["To pay", "Paid", "LR/NR"],
    },
    ewayBillNo: {
      type: String,
    },
    lrNr: {
      type: String,
    },
    eSugamNo: {
      type: String,
    },
    eSugamDate: {
      type: Date,
    },
    jobWorkType: {
      type: String,
      enum: ["store-conversion", "store-to-wip", "wip-to-wip", "route-card", "inventory-conversion"],
      default: "store-conversion",
    },
    purpose: {
      type: String,
      default: "Machining",
    },
    otherPurpose: {
      type: String,
      default: "",
    },
    mrpPlan: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MRPPlan",
    },
    mrpNumber: {
      type: String,
    },
    routeCardRef: {
      job: { type: mongoose.Schema.Types.ObjectId, ref: "Job" },
      routeCard: { type: mongoose.Schema.Types.ObjectId, ref: "RouteCard" },
      operationSequence: Number,
      operationName: String,
    },
    status: {
      type: String,
      enum: ["Open", "Partial", "Closed", "Overdue"],
      default: "Open",
    },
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
    approvedByName: String,
    approvedByEmail: String,
    approvedAt: Date,
    billingStatus: {
      type: String,
      enum: ["Unbilled", "Partially Billed", "Fully Billed"],
      default: "Unbilled",
    },
    billedQuantity: {
      type: Number,
      default: 0,
    },
    billedAmount: {
      type: Number,
      default: 0,
    },
    serviceBillReference: {
      type: String,
    },
    operationMode: {
      type: String,
      enum: ["discrete", "assembly"],
      default: "discrete",
    },
    assemblyOutputItem: {
      item: {
        type: mongoose.Schema.Types.ObjectId,
      },
      itemName: String,
      itemType: {
        type: String,
        enum: ["rm", "bo", "consumable", "Consumable", "fg", "inhouse", "Component", "SubAssembly", "Assembly", "custom"],
        default: "fg",
      },
      quantityToBeReceived: {
        type: Number,
        default: 0,
      },
      quantityReceived: {
        type: Number,
        default: 0,
      },
      receivingUnit: {
        type: String,
        default: "PCS",
      },
      hasSecondaryUnit: { type: Boolean, default: false },
      secondaryUnit: { type: String, default: "" },
      conversionFactor: { type: Number, default: 1 },
      secondaryQuantityToBeReceived: { type: Number, default: 0 },
      secondaryQuantityReceived: { type: Number, default: 0 },
      selectedUnit: { type: String, default: "" },
      processType: {
        type: String,
        default: "Assembly",
      },
      processRate: {
        type: Number,
        default: 0,
      },
      processAmount: {
        type: Number,
        default: 0,
      },
      description: String,
      status: {
        type: String,
        enum: ["Sent", "Partial", "Completed"],
        default: "Sent",
      },
    },

    assemblyGroups: [
      {
        groupName: String,
        items: [
          {
            item: { type: mongoose.Schema.Types.ObjectId },
            itemName: String,
            itemType: {
              type: String,
              enum: ["rm", "bo", "consumable", "Consumable", "fg", "inhouse", "Component", "SubAssembly", "Assembly", "custom"],
              default: "rm",
            },
            quantitySent: { type: Number, required: true },
            quantityReceived: { type: Number, default: 0 },
            unit: { type: String, default: "PCS" },
            hasSecondaryUnit: { type: Boolean, default: false },
            secondaryUnit: { type: String, default: "" },
            conversionFactor: { type: Number, default: 1 },
            secondaryQuantitySent: { type: Number, default: 0 },
            secondaryQuantityReceived: { type: Number, default: 0 },
            selectedUnit: { type: String, default: "" },
            unitPrice: { type: Number, default: 0 },
            processRate: { type: Number, default: 0 },
            processAmount: { type: Number, default: 0 },
            processType: { type: String, default: "Welding & Assembly" },
            description: String,
            status: {
              type: String,
              enum: ["Sent", "Partial", "Completed"],
              default: "Sent",
            },
          },
        ],
        assemblyOutputItem: {
          item: { type: mongoose.Schema.Types.ObjectId },
          itemName: String,
          itemType: {
            type: String,
            enum: ["rm", "bo", "consumable", "Consumable", "fg", "inhouse", "Component", "SubAssembly", "Assembly", "custom"],
            default: "fg",
          },
          quantityToBeReceived: { type: Number, default: 0 },
          quantityReceived: { type: Number, default: 0 },
          receivingUnit: { type: String, default: "PCS" },
          hasSecondaryUnit: { type: Boolean, default: false },
          secondaryUnit: { type: String, default: "" },
          conversionFactor: { type: Number, default: 1 },
          secondaryQuantityToBeReceived: { type: Number, default: 0 },
          secondaryQuantityReceived: { type: Number, default: 0 },
          selectedUnit: { type: String, default: "" },
          processType: { type: String, default: "Assembly" },
          processRate: { type: Number, default: 0 },
          processAmount: { type: Number, default: 0 },
          description: String,
          status: {
            type: String,
            enum: ["Sent", "Partial", "Completed"],
            default: "Sent",
          },
        },
      },
    ],

    items: [
      {
        item: {
          type: mongoose.Schema.Types.ObjectId,
        },
        itemName: String,
        itemType: {
          type: String,
          enum: ["rm", "bo", "consumable", "Consumable", "fg", "inhouse", "Component", "SubAssembly", "Assembly", "custom"],
          default: "rm",
        },
        quantitySent: {
          type: Number,
          required: true,
        },
        quantityReceived: {
          type: Number,
          default: 0,
        },
        unit: {
          type: String,
          default: "PCS",
        },
        hasSecondaryUnit: { type: Boolean, default: false },
        secondaryUnit: { type: String, default: "" },
        conversionFactor: { type: Number, default: 1 },
        secondaryQuantitySent: { type: Number, default: 0 },
        secondaryQuantityReceived: { type: Number, default: 0 },
        selectedUnit: { type: String, default: "" },
        unitPrice: {
          type: Number,
          default: 0,
        },
        processRate: {
          type: Number,
          default: 0,
        },
        processAmount: {
          type: Number,
          default: 0,
        },
        processType: {
          type: String,
          required: true,
        },
        purpose: {
          type: String,
          default: "",
        },
        description: String,
        status: {
          type: String,
          enum: ["Sent", "Partial", "Completed"],
          default: "Sent"
        },
        // Multiple returning items generated from this single sent item
        returningItems: [
          {
            receivedItem: {
              type: mongoose.Schema.Types.ObjectId,
            },
            receivedItemName: String,
            receivedItemType: {
              type: String,
              enum: ["rm", "bo", "consumable", "Consumable", "fg", "inhouse", "Component", "SubAssembly", "Assembly", "custom"],
              default: "fg",
            },
            quantityToBeReceived: {
              type: Number,
              required: true,
            },
            quantityReceived: {
              type: Number,
              default: 0,
            },
            receivingUnit: {
              type: String,
              default: "PCS",
            },
            hasSecondaryUnit: { type: Boolean, default: false },
            secondaryUnit: { type: String, default: "" },
            conversionFactor: { type: Number, default: 1 },
            secondaryQuantityToBeReceived: { type: Number, default: 0 },
            secondaryQuantityReceived: { type: Number, default: 0 },
            selectedUnit: { type: String, default: "" },
            processRate: { type: Number, default: 0 },
            processAmount: { type: Number, default: 0 },
            description: String,
            status: {
              type: String,
              enum: ["Sent", "Partial", "Completed"],
              default: "Sent"
            }
          }
        ],
        // Legacy single item fields for backward compatibility
        itemToBeReceived: String,
        receivedItem: {
          type: mongoose.Schema.Types.ObjectId,
        },
        receivedItemName: String,
        receivedItemType: String,
        quantityToBeReceived: Number,
        receivingUnit: String,
      },
    ],
    totalJobWorkCharges: {
      type: Number,
      default: 0,
    },
    notes: {
      type: [String],
      default: [],
    },
    terms: {
      type: [String],
      default: [],
    },
    remarks: {
      type: String,
      default: "",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    receiveHistory: [
      {
        date: { type: Date, default: Date.now },
        grnNumber: String,
        returnDocType: {
          type: String,
          enum: ["dc", "invoice", "both"],
          default: "dc"
        },
        customerDcNumber: { type: String, default: "" },
        vendorDcNumber: String,
        vendorInvoiceDate: Date,
        invoiceNumber: { type: String, default: "" },
        invoiceDate: Date,
        pdfDocument: {
          url: String,
          filename: String,
          fileType: String,
          sizeKb: Number
        },
        vehicleNo: String,
        itemId: mongoose.Schema.Types.ObjectId,
        returningItemId: mongoose.Schema.Types.ObjectId,
        masterItemId: mongoose.Schema.Types.ObjectId,
        itemName: String,
        quantity: Number,
        rate: { type: Number, default: 0 },
        amount: { type: Number, default: 0 },
        qcRequired: { type: Boolean, default: true },
        qcStatus: {
          type: String,
          enum: ["Pending", "Passed", "Rejected", "Partial", "Skipped"],
          default: "Pending"
        },
        acceptedQuantity: Number,
        rejectedQuantity: Number,
        reworkQuantity: Number,
        rejectionReason: String,
        batchNumber: String,
        documents: [
          {
            url: String,
            filename: String,
            fileType: String
          }
        ],
        photos: {
          type: [String],
          default: []
        },
        remarks: String,
        billId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "PurchaseBill"
        },
        billNumber: String,
        receivedBy: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User"
        }
      }
    ],
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    }
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true }
  }
);

// Quotation Schema
