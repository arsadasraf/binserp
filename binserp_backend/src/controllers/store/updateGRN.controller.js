import { updateInventoryStock } from './updateInventoryStock.controller.js';
import mongoose from "mongoose";
import { IncomingQCSchema } from "../../models/quality/index.js";
import { grnSchema, materialIssueSchema, bomSchema, inventorySchema, materialRequestSchema, vendorSchema, customerSchema, locationSchema, categorySchema, rmBoItemSchema, companyInfoSchema, jobWorkSchema, jobWorkSupplierSchema } from "../../models/store/index.js";
import { deliveryChallanSchema, invoiceSchema, quotationSchema } from "../../models/sales/index.js";
import { storePrefixSchema } from "../../models/store/index.js";
import { componentSchema, jobSchema, processSchema } from "../../models/ppc/index.js";
import { uploadOnS3, deleteFromS3, signPhotos } from "../../utils/s3.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";
import fs from 'fs';
import path from 'path';

import { getUserAudit } from "../../utils/userAudit.helper.js";
import { syncGRNToPurchaseBill } from "../../utils/purchaseBillSync.helper.js";
import { collectOutwardPoTokensFromGrn, resolveOutwardPOsFromTokens, reconcileOutwardPOs } from "../../services/outwardPoReconciler.service.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const getCompanyLoginId = (req) => {
  return req.company?.companyId || req.user?.companyId || req.user?.company?.companyId || "";
};

// Helper function to update COMPONENT stock (InHouse)
const updateComponentStock = async (req, componentId, quantity) => {
  try {
    const companyId = getCompanyId(req); // Derive companyId from req
    const Component = req.getModel("Component", componentSchema);
    const component = await Component.findById(componentId);
    if (!component) {
      console.error(`Component not found: ${componentId}`);
      return null;
    }

    // Update quantity
    await Component.findByIdAndUpdate(componentId, {
      $inc: { quantity: quantity }
    });

    return true;
  } catch (error) {
    console.error("Error updating component stock:", error);
    throw error;
  }
};



// ========== GRN (Goods Receipt Note) ==========


export const updateGRN = async (req, res) => {
  try {
    const GRN = req.getModel('GRN', grnSchema);
    const Component = req.getModel('Component', componentSchema);
    const Material = req.getModel('RmBoItem', rmBoItemSchema);

    const companyId = getCompanyId(req);
    const { userId, userName } = getUserAudit(req);
    const { id } = req.params;
    const { status, items } = req.body;

    const grn = await GRN.findOne({ _id: id, company: companyId });
    if (!grn) {
      return res.status(404).json({ message: "GRN not found" });
    }

    // Dynamic time lock governance
    const lockCheck = await checkTimeLockGovernance(req, 'grn', grn.createdAt || grn.date, 'edit');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    req.body.updatedBy = userId;
    req.body.updatedByName = userName;

    const oldStatus = grn.status;
    const newStatus = status || grn.status;
    const oldPoTokens = collectOutwardPoTokensFromGrn(grn);

    // Handle PDF upload if provided
    if (req.files && req.files['pdf'] && req.files['pdf'][0]) {
      try {
        const uploadResult = await uploadOnS3(req.files['pdf'][0].path, "grn/pdf", getCompanyLoginId(req));
        if (uploadResult) {
          req.body.pdf = uploadResult.secure_url;
        }
      } catch (uploadError) {
        console.error("PDF upload error:", uploadError);
      }
    }

    // Handle photo uploads (and removal of old ones)
    // existingPhotos should be coming from frontend as a JSON string of URLs to KEEP
    let photoUrls = [];
    if (req.body.existingPhotos) {
      try {
        photoUrls = JSON.parse(req.body.existingPhotos);
      } catch (e) {
        photoUrls = [...(grn.photos || [])]; // Fallback
      }
    } else {
      // If not sent, assume we keep all (backwards compat) OR if strictly managing, might imply delete all?
      // But for safety, if field is missing, we keep existing. 
      // If user wants to delete all, they should send empty array "[]".
      photoUrls = [...(grn.photos || [])];
    }

    if (req.files && req.files['photos'] && req.files['photos'].length > 0) {
      try {
        for (const file of req.files['photos']) {
          const uploadResult = await uploadOnS3(file.path, "grn/photos", companyId);
          if (uploadResult) {
            photoUrls.push(uploadResult.secure_url);
          }
        }
      } catch (uploadError) {
        console.error("Photo upload error:", uploadError);
      }
    }

    // Always update photos field if we have touched it (via existingPhotos or new files)
    // If existingPhotos was passed, we definitely want to update.
    if (req.body.existingPhotos || (req.files && req.files['photos'])) {
      req.body.photos = photoUrls;
    }

    // Helper function to check if status affects inventory
    const isInventoryStatus = (status) => ["Accepted", "Received"].includes(status);

    // Handle inventory updates
    if (isInventoryStatus(oldStatus) && isInventoryStatus(newStatus) && items) {
      // GRN was already accepted/received and is being edited
      // Reverse old inventory quantities
      for (const oldItem of grn.items) {
        const oldQuantity = oldItem.acceptedQuantity || oldItem.receivedQuantity || oldItem.quantity;
        const materialId = oldItem.consumable?._id || oldItem.consumable || oldItem.material?._id || oldItem.material; // Safe access
        if (materialId) {
          if (grn.type === 'inhouse') {
            await updateComponentStock(req, materialId, -oldQuantity);
          } else {
            await updateInventoryStock(
              req,
              materialId,
              -oldQuantity, // Negative to reverse
              oldItem.unit || "PCS",
              oldItem.locationId,
              { itemType: grn.type === 'consumable' ? 'Consumable' : (grn.type === 'bo' ? 'BoughtOut' : 'RawMaterial') }
            );
          }
        } else if (oldItem.component && grn.type === 'inhouse') {
          const compId = oldItem.component._id || oldItem.component;
          await updateComponentStock(req, compId, -oldQuantity);
        }
      }

      // Apply new inventory quantities
      // Note: Items might come as strings from FormData, need safe parsing if strictly needed,
      // but usually body parser handles JSON content if sent as such. 
      // Since frontend sends items as JSON string in FormData, logic elsewhere handles parsing?
      // Wait, updateGRN doesn't parse items if string!
      let itemsToUpdate = items;
      if (typeof items === 'string') {
        try { itemsToUpdate = JSON.parse(items); } catch (e) { }
      }

      if (Array.isArray(itemsToUpdate)) {
        for (const newItem of itemsToUpdate) {
          const newQuantity = newItem.acceptedQuantity || newItem.receivedQuantity || newItem.quantity;
          const materialId = newItem.consumable?._id || newItem.consumable || newItem.material?._id || newItem.material;
          if (materialId || newItem.component) {
            if (grn.type === 'inhouse') {
              const compId = newItem.component || materialId; // generic fallback
              await updateComponentStock(req, compId, newQuantity);
            } else {
              await updateInventoryStock(
                req,
                materialId,
                newQuantity,
                newItem.unit || "PCS",
                newItem.locationId,
                { itemType: grn.type === 'consumable' ? 'Consumable' : (grn.type === 'bo' ? 'BoughtOut' : 'RawMaterial') }
              );
            }
          }
        }
      }
    } else if (!isInventoryStatus(oldStatus) && isInventoryStatus(newStatus) && (items || grn.items)) {
      // GRN is being accepted/received for the first time
      let itemsToProcess = items || grn.items;
      if (typeof itemsToProcess === 'string') {
        try { itemsToProcess = JSON.parse(itemsToProcess); } catch (e) { }
      }

      if (Array.isArray(itemsToProcess)) {
        for (const item of itemsToProcess) {
          const quantity = item.acceptedQuantity || item.receivedQuantity || item.quantity;
          const materialId = item.consumable?._id || item.consumable || item.material?._id || item.material;
          if (materialId || item.component) {
            if (grn.type === 'inhouse') {
              const compId = item.component?._id || item.component || materialId;
              await updateComponentStock(req, compId, quantity);
            } else {
              await updateInventoryStock(
                req,
                materialId,
                quantity,
                item.unit || "PCS",
                item.locationId,
                { itemType: grn.type === 'consumable' ? 'Consumable' : (grn.type === 'bo' ? 'BoughtOut' : 'RawMaterial') }
              );
            }
          }
        }
      }
    } else if (isInventoryStatus(oldStatus) && !isInventoryStatus(newStatus)) {
      // GRN is being changed from Accepted/Received to another status - reverse inventory
      for (const oldItem of grn.items) {
        const oldQuantity = oldItem.acceptedQuantity || oldItem.receivedQuantity || oldItem.quantity;
        const materialId = oldItem.consumable?._id || oldItem.consumable || oldItem.material?._id || oldItem.material;
        if (materialId || oldItem.component) {
          if (grn.type === 'inhouse') {
            const compId = oldItem.component?._id || oldItem.component || materialId;
            await updateComponentStock(req, compId, -oldQuantity);
          } else {
            await updateInventoryStock(
              req,
              materialId,
              -oldQuantity, // Negative to reverse
              oldItem.unit || "PCS",
              oldItem.locationId,
              { itemType: grn.type === 'consumable' ? 'Consumable' : (grn.type === 'bo' ? 'BoughtOut' : 'RawMaterial') }
            );
          }
        }
      }
    }

    // Ensure items is parsed in req.body for findOneAndUpdate if it came as string (FormData)
    if (req.body.items && typeof req.body.items === 'string') {
      try {
        req.body.items = JSON.parse(req.body.items);
      } catch (e) {
        console.error("Failed to parse items for update:", e);
      }
    }

    if (Array.isArray(req.body.items)) {
      const headerTaxRate = req.body.taxRate !== undefined ? (parseFloat(req.body.taxRate) || 0) : (grn.taxRate || 0);
      req.body.items = req.body.items.map(it => {
        const hasSec = Boolean(it.hasSecondaryUnit);
        const secUnit = it.secondaryUnit || '';
        const isSecUnit = hasSec && it.selectedUnit === secUnit;
        const billingQty = isSecUnit ? (Number(it.secondaryQuantity) || 0) : (Number(it.quantity) || 0);
        const itemRate = parseFloat(it.rate) || 0;
        const itemAmount = it.amount !== undefined && it.amount !== null && !isNaN(parseFloat(it.amount))
          ? parseFloat(it.amount)
          : Number((billingQty * itemRate).toFixed(2));
        const convFactor = Number(it.conversionFactor) || 1;
        const rateUnit = it.rateUnit || (isSecUnit ? 'secondary' : 'primary');
        const primaryRate = it.primaryRate !== undefined ? Number(it.primaryRate) : (isSecUnit && convFactor > 0 ? Number((itemRate * convFactor).toFixed(3)) : itemRate);
        const secondaryRate = it.secondaryRate !== undefined ? Number(it.secondaryRate) : (hasSec && convFactor > 0 ? (isSecUnit ? itemRate : Number((itemRate / convFactor).toFixed(3))) : itemRate);
        const itemTaxRate = it.taxRate !== undefined && it.taxRate !== null && !isNaN(parseFloat(it.taxRate))
          ? parseFloat(it.taxRate)
          : headerTaxRate;
        const itemTaxAmount = it.taxAmount !== undefined && it.taxAmount !== null && !isNaN(parseFloat(it.taxAmount))
          ? parseFloat(it.taxAmount)
          : Number(((itemAmount * itemTaxRate) / 100).toFixed(2));

        return {
          ...it,
          rateUnit,
          primaryRate,
          secondaryRate,
          rate: itemRate,
          amount: itemAmount,
          taxRate: itemTaxRate,
          taxAmount: itemTaxAmount
        };
      });
    }

    if (req.body.invoiceNumber && !req.body.poReference) {
      req.body.poReference = req.body.invoiceNumber;
    } else if (req.body.poNumber && !req.body.poReference) {
      req.body.poReference = req.body.poNumber;
    }

    if (req.body.taxRate !== undefined) {
      req.body.taxRate = parseFloat(req.body.taxRate) || 0;
    }
    if (req.body.subtotal !== undefined) {
      req.body.subtotal = parseFloat(req.body.subtotal) || 0;
    }
    if (req.body.taxAmount !== undefined) {
      req.body.taxAmount = parseFloat(req.body.taxAmount) || 0;
    }
    if (req.body.transportationCharges !== undefined) {
      req.body.transportationCharges = Math.max(0, parseFloat(req.body.transportationCharges) || 0);
    }
    if (req.body.isTransportationTaxable !== undefined) {
      req.body.isTransportationTaxable = req.body.isTransportationTaxable === true || req.body.isTransportationTaxable === 'true';
    }
    if (req.body.transportationTaxRate !== undefined) {
      req.body.transportationTaxRate = parseFloat(req.body.transportationTaxRate) || 0;
    }
    if (req.body.transportationTaxAmount !== undefined) {
      req.body.transportationTaxAmount = parseFloat(req.body.transportationTaxAmount) || 0;
    }
    if (req.body.packingCharges !== undefined) {
      req.body.packingCharges = Math.max(0, parseFloat(req.body.packingCharges) || 0);
    }
    if (req.body.isPackingTaxable !== undefined) {
      req.body.isPackingTaxable = req.body.isPackingTaxable === true || req.body.isPackingTaxable === 'true';
    }
    if (req.body.packingTaxRate !== undefined) {
      req.body.packingTaxRate = parseFloat(req.body.packingTaxRate) || 0;
    }
    if (req.body.packingTaxAmount !== undefined) {
      req.body.packingTaxAmount = parseFloat(req.body.packingTaxAmount) || 0;
    }
    if (req.body.preRoundTotal !== undefined) {
      req.body.preRoundTotal = parseFloat(req.body.preRoundTotal) || 0;
    }
    if (req.body.roundOff !== undefined) {
      req.body.roundOff = parseFloat(req.body.roundOff) || 0;
    }
    if (req.body.isRoundOff !== undefined) {
      req.body.isRoundOff = req.body.isRoundOff === true || req.body.isRoundOff === 'true';
    }
    if (req.body.totalAmount !== undefined) {
      req.body.totalAmount = parseFloat(req.body.totalAmount) || 0;
    }

    // Normalize purchaseOrder / poNumber if supplied in update payload
    if (req.body.purchaseOrder || req.body.poNumber) {
      const candidateTokens = collectOutwardPoTokensFromGrn(req.body);
      const { poIds: resolvedIds, poNumbers: resolvedNums } = await resolveOutwardPOsFromTokens(req, candidateTokens, companyId);
      if (resolvedIds[0]) req.body.purchaseOrder = resolvedIds[0];
      if (resolvedNums[0]) req.body.poNumber = resolvedNums[0];
    }

    const updatedGRN = await GRN.findOneAndUpdate(
      { _id: id, company: companyId },
      req.body,
      { new: true }
    );

    // Synchronize Quality Status and IncomingQC Records
    if (updatedGRN && updatedGRN.qcRequired) {
      try {
        const IncomingQC = req.getModel('IncomingQC', IncomingQCSchema);
        const existingQc = await IncomingQC.find({ company: companyId, grnId: id });

        let totalItems = updatedGRN.items.length;
        let itemsFullyInspected = 0;
        let anyItemInspected = false;

        const updatedPartyName = updatedGRN.supplierName || (updatedGRN.supplier && typeof updatedGRN.supplier === 'object' ? updatedGRN.supplier.name : "");

        for (const item of updatedGRN.items) {
          const matchingQc = existingQc.filter(q => 
            (item._id && q.grnItemId && q.grnItemId.toString() === item._id.toString()) ||
            (item.material && q.materialId && q.materialId.toString() === (item.material._id || item.material).toString()) ||
            (item.component && q.componentId && q.componentId.toString() === (item.component._id || item.component).toString())
          );

          const totalAccepted = matchingQc.reduce((sum, q) => sum + (Number(q.acceptedQuantity) || 0), 0);
          const totalRejected = matchingQc.reduce((sum, q) => sum + (Number(q.rejectedQuantity) || 0), 0);
          const totalProcessed = totalAccepted + totalRejected;

          item.acceptedQuantity = totalAccepted;
          item.rejectedQuantity = totalRejected;

          const targetQty = Number(item.quantity || item.receivedQuantity || 0);
          if (totalProcessed >= targetQty && targetQty > 0) {
            itemsFullyInspected++;
          }
          if (totalProcessed > 0) {
            anyItemInspected = true;
          }

          // Sync metadata to matching QC records
          for (const qcRec of matchingQc) {
            let qcModified = false;
            if (updatedPartyName && qcRec.supplierName !== updatedPartyName) {
              qcRec.supplierName = updatedPartyName;
              qcModified = true;
            }
            const matName = item.materialName || item.name;
            if (matName && qcRec.materialName !== matName) {
              qcRec.materialName = matName;
              qcModified = true;
            }
            if (targetQty > 0 && qcRec.receivedQuantity !== targetQty) {
              qcRec.receivedQuantity = targetQty;
              qcModified = true;
            }
            if (qcModified) {
              await qcRec.save();
            }
          }
        }

        // Determine new qcStatus
        if (itemsFullyInspected === totalItems && totalItems > 0) {
          updatedGRN.qcStatus = "Completed";
        } else if (anyItemInspected) {
          updatedGRN.qcStatus = "Partial";
        } else {
          updatedGRN.qcStatus = "Pending";
        }

        await updatedGRN.save();
      } catch (qcSyncErr) {
        console.warn("Could not sync IncomingQC records on GRN update:", qcSyncErr);
      }
    }

    const grnObj = updatedGRN?.toObject ? updatedGRN.toObject() : { ...updatedGRN };
    if (grnObj.photos && grnObj.photos.length > 0) grnObj.photos = await signPhotos(grnObj.photos);
    if (grnObj.pdf) grnObj.pdf = (await signPhotos([grnObj.pdf]))[0];

    // Sync to Purchase Bill ONLY if this GRN was already moved to Purchase Bills
    try {
      await syncGRNToPurchaseBill(req, updatedGRN, 'update', { updateOnlyIfExists: true });
    } catch (syncErr) {
      console.error("[updateGRN] Failed to sync to Purchase Bill:", syncErr);
    }

    // Deterministically reconcile all previously and newly linked Outward POs
    const allPoTokens = [...oldPoTokens, ...collectOutwardPoTokensFromGrn(updatedGRN)];
    if (allPoTokens.length > 0) {
      try {
        await reconcileOutwardPOs(req, allPoTokens, companyId, userId, userName);
      } catch (poErr) {
        console.error("[updateGRN] Failed to reconcile linked Purchase Order:", poErr);
      }
    }

    res.status(200).json({ message: "GRN updated successfully", grn: grnObj });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

