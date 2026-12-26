import mongoose from "mongoose";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema } from "../../models/store/index.js";
import { userSchema } from "../../models/user/index.js";
import { deliveryChallanSchema, invoiceSchema, quotationSchema } from "../../models/sales/index.js";
import { storePrefixSchema } from "../../models/store/index.js";
import { componentSchema, jobSchema, processSchema } from "../../models/ppc/index.js";
import { uploadOnS3, deleteFromS3, signPhotos } from "../../utils/s3.js";
import { enrichDocsWithMrpPlanNames } from "../../utils/mrpPlanNameEnricher.js";
import fs from 'fs';
import path from 'path';

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const getCompanyLoginId = (req) => {
  return req.company?.companyId || req.user?.companyId || req.user?.company?.companyId || "";
};

// ========== Material Issues ==========

export const getAllMaterialIssues = async (req, res) => {
  try {
    const MaterialIssue = req.getModel('MaterialIssue', materialIssueSchema);
    req.getModel('User', userSchema);

    const companyId = getCompanyId(req);
    const materialIssues = await MaterialIssue.find({ company: companyId })
      .populate("issuedBy", "name userId email")
      .populate("issuedTo", "name userId email department")
      .populate("items.material", "name code itemType category descriptions description specification")
      .populate("items.consumable", "name code unit descriptions description specification")
      .populate("items.fgItem", "name code description descriptions specification")
      .populate("items.component", "name code description descriptions specification")
      .sort({ createdAt: -1 })
      .lean();

    const enrichedIssues = await enrichDocsWithMrpPlanNames(req, companyId, materialIssues);
    res.status(200).json({ materialIssues: enrichedIssues, count: enrichedIssues.length });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ========== BOM (Bill of Material) ==========

