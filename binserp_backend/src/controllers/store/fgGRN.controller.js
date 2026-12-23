import { fgGRNSchema, fgItemSchema, fgInventoryMonthlySchema, rmBoItemSchema, bomSchema } from "../../models/store/index.js";
import { mrpPlanSchema } from "../../models/purchase/index.js";
import { uploadOnS3, signPhotos } from "../../utils/s3.js";
import { recordStockTransaction } from "../../services/stockTransaction.service.js";
import { syncMRPPlanFGReceiptStatus } from "../../utils/mrpFgGrnSync.helper.js";
import { withAcidTransaction, sessionOpts } from "../../utils/acidTransaction.helper.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const getCompanyLoginId = (req) => {
  return req.company?.companyId || req.user?.companyId || req.user?.company?.companyId || "";
};

export const createFGGRN = async (req, res) => {
  try {
    const FGGRN = req.getModel('FGGRN', fgGRNSchema);
    const FGItem = req.getModel('FGItem', fgItemSchema);
    const MRPPlan = req.getModel('MRPPlan', mrpPlanSchema);
    const companyId = getCompanyId(req);
    
    let { grnNumber, date, items, qcRequired, consumeWipMaterials, status, remarks, mrpPlan, mrpNumber } = req.body;
    
    if (qcRequired === 'true') qcRequired = true;
    else if (qcRequired === 'false') qcRequired = false;
    else qcRequired = !!qcRequired;

    if (consumeWipMaterials === 'true' || consumeWipMaterials === true) consumeWipMaterials = true;
    else consumeWipMaterials = false;

    if (!grnNumber || !items) {
      return res.status(400).json({ message: "GRN number and items are required" });
    }

    if (typeof items === 'string') {
      try { items = JSON.parse(items); } catch (e) { }
    }

    let pdfUrl = null;
    if (req.files && req.files['pdf'] && req.files['pdf'][0]) {
      try {
        const uploadResult = await uploadOnS3(req.files['pdf'][0].path, "grn/pdf", getCompanyLoginId(req));
        if (uploadResult) pdfUrl = uploadResult.secure_url;
      } catch (error) { }
    }

    const photoUrls = [];
    if (req.files && req.files['photos'] && req.files['photos'].length > 0) {
      try {
        for (const file of req.files['photos']) {
          const uploadResult = await uploadOnS3(file.path, "grn/photos", companyId);
          if (uploadResult) photoUrls.push(uploadResult.secure_url);
        }
      } catch (error) { }
    }

    let itemsArray = [];
    for (const item of items) {
      const fgDoc = await FGItem.findById(item.fgItem);
      if (!fgDoc) return res.status(400).json({ message: `FG Item not found: ${item.fgItem}` });
      
      const qty = parseFloat(item.quantity);
      const hasSec = item.hasSecondaryUnit !== undefined ? Boolean(item.hasSecondaryUnit) : Boolean(fgDoc.hasSecondaryUnit);
      const secUnit = item.secondaryUnit !== undefined ? item.secondaryUnit : (fgDoc.secondaryUnit || "");
      const convFactor = item.conversionFactor !== undefined ? Number(item.conversionFactor) : (Number(fgDoc.conversionFactor) || 1);
      const secQty = item.secondaryQuantity !== undefined 
        ? parseFloat(item.secondaryQuantity) 
        : (hasSec && convFactor ? parseFloat((qty * convFactor).toFixed(4)) : 0);

      itemsArray.push({
        fgItem: fgDoc._id,
        itemName: fgDoc.name,
        quantity: qty,
        unit: item.unit || fgDoc.unit || 'Nos',
        receivedQuantity: qty,
        acceptedQuantity: qcRequired ? 0 : qty,
        rate: item.rate || 0,
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        secondaryQuantity: secQty,
        secondaryReceivedQuantity: secQty,
        secondaryAcceptedQuantity: qcRequired ? 0 : secQty,
        secondaryRejectedQuantity: 0,
        selectedUnit: item.selectedUnit || item.unit || fgDoc.unit || 'Nos',
        description: item.description || fgDoc.description || ''
      });
    }

    // ACID Transaction: FGGRN creation + atomic FGItem $inc + FGInventoryMonthly + StockTransaction
    const newGRN = await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      const createdArr = await FGGRN.create([{
        company: companyId,
        grnNumber,
        date: date || new Date(),
        mrpPlan: mrpPlan || undefined,
        mrpNumber: mrpNumber || undefined,
        items: itemsArray,
        pdf: pdfUrl,
        photos: photoUrls,
        receivedBy: req.user?.id || req.user?._id,
        status: status || "Received",
        qcRequired,
        consumeWipMaterials,
        qcStatus: qcRequired ? "Pending" : "Skipped",
        remarks
      }], sOpts());

      const createdGRN = Array.isArray(createdArr) ? createdArr[0] : createdArr;

      // Auto-update FG Item stock if Accepted/Received
      if (!qcRequired && (createdGRN.status === "Received" || createdGRN.status === "Accepted")) {
        const currentDate = new Date();
        const currentMonthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;
        const FGInventoryMonthly = req.getModel('FGInventoryMonthly', fgInventoryMonthlySchema);
        
        for (const item of itemsArray) {
          const updatedFG = await FGItem.findByIdAndUpdate(
            item.fgItem,
            { $inc: { quantity: item.quantity } },
            sOpts({ new: true })
          );
          const newStock = updatedFG ? (updatedFG.quantity || 0) : item.quantity;
          const previousStock = Math.max(0, newStock - item.quantity);

          await FGInventoryMonthly.findOneAndUpdate(
            { company: companyId, fgItem: item.fgItem, month: currentMonthStr },
            { $inc: { totalInwardQuantity: item.quantity } },
            sOpts({ new: true, upsert: true })
          );

          await recordStockTransaction(req, {
            itemType: "FGItem",
            item: item.fgItem,
            itemName: item.itemName,
            unit: item.unit || "Nos",
            hasSecondaryUnit: item.hasSecondaryUnit,
            secondaryUnit: item.secondaryUnit,
            secondaryQuantity: item.secondaryQuantity,
            conversionFactor: item.conversionFactor || 1,
            movementType: "INWARD",
            transactionCategory: "FG_GRN_INWARD",
            quantity: item.quantity,
            previousStock,
            newStock,
            referenceDocType: "FGGRN",
            referenceDocId: createdGRN._id,
            referenceDocNumber: grnNumber,
            recipientOrSource: "In-House Production",
            purpose: remarks || "Finished Goods Production GRN Inward",
            performedBy: req.user?.id || req.user?._id,
            session,
          });
        }
      }

      return createdGRN;
    });

    // Post-commit: If linked to an MRP Plan, recalculate MRP FG receipts and dynamic status
    if (!qcRequired && (newGRN.status === "Received" || newGRN.status === "Accepted")) {
      if (mrpPlan || mrpNumber) {
        try {
          await syncMRPPlanFGReceiptStatus({
            mrpPlanId: newGRN.mrpPlan,
            mrpNumber: newGRN.mrpNumber,
            companyId,
            req
          });
        } catch (mrpErr) {
          console.error("Error updating MRP Plan from FG GRN:", mrpErr);
        }
      }
    }

    res.status(201).json({ message: "FG GRN created successfully", grn: newGRN });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getAllFGGRNs = async (req, res) => {
  try {
    const FGGRN = req.getModel('FGGRN', fgGRNSchema);
    const companyId = getCompanyId(req);

    const grns = await FGGRN.find({ company: companyId })
      .populate('receivedBy', 'name userId')
      .populate('items.fgItem', 'name code type description descriptions unit hasSecondaryUnit secondaryUnit conversionFactor')
      .sort({ createdAt: -1 })
      .lean();

    const signedGrns = await Promise.all(grns.map(async (grnObj) => {
      if (grnObj.photos && grnObj.photos.length > 0) grnObj.photos = await signPhotos(grnObj.photos);
      if (grnObj.pdf) grnObj.pdf = (await signPhotos([grnObj.pdf]))[0];
      return grnObj;
    }));

    res.status(200).json({ grns: signedGrns, count: signedGrns.length });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateFGGRN = async (req, res) => {
  try {
    const FGGRN = req.getModel('FGGRN', fgGRNSchema);
    const FGItem = req.getModel('FGItem', fgItemSchema);
    const FGInventoryMonthly = req.getModel('FGInventoryMonthly', fgInventoryMonthlySchema);
    const { id } = req.params;
    const companyId = getCompanyId(req);

    const oldGRN = await FGGRN.findOne({ _id: id, company: companyId }).lean();
    if (!oldGRN) return res.status(404).json({ message: "FG GRN not found" });

    // Strip immutable fields to prevent mass-assignment
    const { _id, company, createdAt, createdBy, ...safeUpdateBody } = req.body || {};

    const oldAffectsStock = !oldGRN.qcRequired && ["Received", "Accepted"].includes(oldGRN.status);
    const newQcRequired = safeUpdateBody.qcRequired !== undefined
      ? (safeUpdateBody.qcRequired === true || safeUpdateBody.qcRequired === 'true')
      : Boolean(oldGRN.qcRequired);
    const newStatus = safeUpdateBody.status || oldGRN.status;
    const newAffectsStock = !newQcRequired && ["Received", "Accepted"].includes(newStatus);
    const newItems = Array.isArray(safeUpdateBody.items) ? safeUpdateBody.items : oldGRN.items;

    const currentDate = new Date(oldGRN.date || oldGRN.createdAt || Date.now());
    const monthStr = `${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}`;

    const updated = await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      // Reverse old FG stock if old GRN had credited stock
      if (oldAffectsStock && Array.isArray(oldGRN.items)) {
        for (const oldItem of oldGRN.items) {
          const fgId = oldItem.fgItem?._id || oldItem.fgItem;
          const oldQty = Number(oldItem.quantity || oldItem.receivedQuantity || 0);
          if (fgId && oldQty > 0) {
            const decDoc = await FGItem.findByIdAndUpdate(fgId, { $inc: { quantity: -oldQty } }, sOpts({ new: true }));
            if (decDoc && (decDoc.quantity || 0) < 0) {
              await FGItem.updateOne({ _id: fgId }, { $set: { quantity: 0 } }, sOpts());
            }
            await FGInventoryMonthly.findOneAndUpdate(
              { company: companyId, fgItem: fgId, month: monthStr },
              { $inc: { totalInwardQuantity: -oldQty } },
              sOpts({ upsert: true })
            );
          }
        }
      }

      // Apply new FG stock if updated GRN credits stock
      if (newAffectsStock && Array.isArray(newItems)) {
        for (const newItem of newItems) {
          const fgId = newItem.fgItem?._id || newItem.fgItem;
          const newQty = Number(newItem.quantity || newItem.receivedQuantity || 0);
          if (fgId && newQty > 0) {
            await FGItem.findByIdAndUpdate(fgId, { $inc: { quantity: newQty } }, sOpts());
            await FGInventoryMonthly.findOneAndUpdate(
              { company: companyId, fgItem: fgId, month: monthStr },
              { $inc: { totalInwardQuantity: newQty } },
              sOpts({ upsert: true })
            );
          }
        }
      }

      return await FGGRN.findOneAndUpdate(
        { _id: id, company: companyId },
        safeUpdateBody,
        sOpts({ new: true })
      );
    });

    if (!updated) return res.status(404).json({ message: "FG GRN not found" });

    // Sync current linked MRP plan
    if (updated.mrpPlan || updated.mrpNumber) {
      await syncMRPPlanFGReceiptStatus({
        mrpPlanId: updated.mrpPlan,
        mrpNumber: updated.mrpNumber,
        companyId,
        req
      });
    }

    // If MRP plan reference was changed, also re-sync the old plan
    if (oldGRN.mrpPlan && String(oldGRN.mrpPlan) !== String(updated.mrpPlan)) {
      await syncMRPPlanFGReceiptStatus({
        mrpPlanId: oldGRN.mrpPlan,
        mrpNumber: oldGRN.mrpNumber,
        companyId,
        req
      });
    }

    res.status(200).json({ message: "FG GRN updated successfully", grn: updated });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteFGGRN = async (req, res) => {
  try {
    const FGGRN = req.getModel('FGGRN', fgGRNSchema);
    const FGItem = req.getModel('FGItem', fgItemSchema);
    const FGInventoryMonthly = req.getModel('FGInventoryMonthly', fgInventoryMonthlySchema);
    const { id } = req.params;
    const companyId = getCompanyId(req);

    const existingGRN = await FGGRN.findOne({ _id: id, company: companyId }).lean();
    if (!existingGRN) return res.status(404).json({ message: "FG GRN not found" });

    // Dynamic time lock governance (matches deleteGRN)
    const lockCheck = await checkTimeLockGovernance(req, 'grn', existingGRN.createdAt || existingGRN.date, 'delete');
    if (!lockCheck.allowed) {
      return res.status(403).json({ message: lockCheck.message });
    }

    const hadAppliedStock = !existingGRN.qcRequired && ["Received", "Accepted"].includes(existingGRN.status);
    const grnDate = new Date(existingGRN.date || existingGRN.createdAt || Date.now());
    const monthStr = `${grnDate.getFullYear()}-${String(grnDate.getMonth() + 1).padStart(2, '0')}`;

    const deleted = await withAcidTransaction(req, async (session) => {
      const sOpts = (extra = {}) => sessionOpts(session, extra);

      if (hadAppliedStock && Array.isArray(existingGRN.items)) {
        for (const item of existingGRN.items) {
          const fgId = item.fgItem?._id || item.fgItem;
          const qty = Number(item.quantity || item.receivedQuantity || 0);
          if (fgId && qty > 0) {
            const decDoc = await FGItem.findByIdAndUpdate(fgId, { $inc: { quantity: -qty } }, sOpts({ new: true }));
            let newStock = decDoc ? (decDoc.quantity || 0) : 0;
            const previousStock = newStock + qty;
            if (decDoc && newStock < 0) {
              await FGItem.updateOne({ _id: fgId }, { $set: { quantity: 0 } }, sOpts());
              newStock = 0;
            }

            await FGInventoryMonthly.findOneAndUpdate(
              { company: companyId, fgItem: fgId, month: monthStr },
              { $inc: { totalInwardQuantity: -qty } },
              sOpts({ upsert: true })
            );

            await recordStockTransaction(req, {
              itemType: "FGItem",
              item: fgId,
              itemName: item.itemName || "FG Item",
              unit: item.unit || "Nos",
              hasSecondaryUnit: Boolean(item.hasSecondaryUnit),
              secondaryUnit: item.secondaryUnit || "",
              secondaryQuantity: Number(item.secondaryQuantity) || 0,
              conversionFactor: Number(item.conversionFactor) || 1,
              movementType: "OUTWARD",
              transactionCategory: "FG_GRN_DELETE_REVERSAL",
              quantity: qty,
              previousStock,
              newStock,
              referenceDocType: "FGGRN",
              referenceDocId: existingGRN._id,
              referenceDocNumber: existingGRN.grnNumber,
              recipientOrSource: "In-House Production",
              purpose: `FG GRN Deleted (${existingGRN.grnNumber})`,
              performedBy: req.user?.id || req.user?._id,
              session,
            });
          }
        }
      }

      return await FGGRN.findOneAndDelete({ _id: id, company: companyId }, sOpts());
    });

    if (!deleted) return res.status(404).json({ message: "FG GRN not found" });

    // Re-sync linked MRP plan if deleted GRN belonged to an MRP
    if (deleted.mrpPlan || deleted.mrpNumber) {
      await syncMRPPlanFGReceiptStatus({
        mrpPlanId: deleted.mrpPlan,
        mrpNumber: deleted.mrpNumber,
        companyId,
        req
      });
    }

    res.status(200).json({ message: "FG GRN deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

