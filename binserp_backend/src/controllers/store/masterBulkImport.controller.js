import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiError } from "../../utils/ApiError.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import {
  rmBoItemSchema, rawMaterialSchema, boughtOutSchema, consumableItemSchema, vendorSchema, customerSchema, locationSchema,
  categorySchema, jobWorkSupplierSchema, fgItemSchema, inventorySchema, storePrefixSchema
} from "../../models/store/index.js";
import { componentSchema } from "../../models/ppc/index.js";
import { getUserAudit } from "../../utils/userAudit.helper.js";
import { isPlaceholderCode } from "../../utils/duplicateValidator.helper.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

/**
 * Escapes special regex characters and collapses internal whitespace into `\s+`
 * with optional leading/trailing whitespace so `"Motor  2HP "` matches `"Motor 2HP"` case-insensitively.
 */
const buildFlexibleNameRegex = (rawName) => {
  const cleaned = String(rawName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  const escaped = cleaned
    .split(' ')
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  return new RegExp(`^\\s*${escaped}\\s*$`, 'i');
};

const hasExplicitNumericValue = (val) => {
  return val !== undefined && val !== null && String(val).trim() !== '' && !Number.isNaN(Number(val));
};

/**
 * Pre-check for duplicate item names before importing via Excel.
 * Checks against existing records in the system for the current company.
 */
export const checkMasterDuplicates = asyncHandler(async (req, res) => {
  const { masterTab, itemNames } = req.body;
  const companyId = getCompanyId(req);

  if (!companyId) {
    throw new ApiError(400, "Company ID could not be determined from request context.");
  }

  if (!Array.isArray(itemNames) || itemNames.length === 0) {
    return res.status(200).json(new ApiResponse(200, { existingNames: [], hasDuplicates: false }, "No item names provided"));
  }

  const cleanNames = [...new Set(itemNames.map(n => String(n || '').trim()).filter(Boolean))];
  if (cleanNames.length === 0) {
    return res.status(200).json(new ApiResponse(200, { existingNames: [], hasDuplicates: false }, "No item names to check"));
  }

  let Model;
  let nameField = 'name';

  const tab = (masterTab || '').toLowerCase();
  if (tab === 'raw-material' || tab === 'raw-materials' || tab === 'rm-item' || tab === 'rm-items') {
    Model = req.getModel('RawMaterial', rawMaterialSchema);
  } else if (tab === 'bought-out' || tab === 'bought-outs' || tab === 'bo-item' || tab === 'bo-items') {
    Model = req.getModel('BoughtOut', boughtOutSchema);
  } else if (tab === 'consumable-item' || tab === 'consumables' || tab === 'consumable') {
    Model = req.getModel('ConsumableItem', consumableItemSchema);
  } else if (tab === 'fg-items' || tab === 'fg-item' || tab === 'finished-goods') {
    Model = req.getModel('FGItem', fgItemSchema);
  } else if (tab === 'category' || tab === 'categories') {
    Model = req.getModel('Category', categorySchema);
  } else if (tab === 'vendor' || tab === 'vendors') {
    Model = req.getModel('Vendor', vendorSchema);
  } else if (tab === 'customer' || tab === 'customers') {
    Model = req.getModel('Customer', customerSchema);
  } else if (tab === 'location' || tab === 'locations') {
    Model = req.getModel('Location', locationSchema);
  } else if (tab === 'inhouse-items') {
    Model = req.getModel('Component', componentSchema);
    nameField = 'componentName';
  } else {
    Model = req.getModel('RawMaterial', rawMaterialSchema);
  }

  // Case-insensitive & whitespace-tolerant match against cleanNames
  const regexQueries = cleanNames
    .map(name => buildFlexibleNameRegex(name))
    .filter(Boolean)
    .map(rx => ({ [nameField]: { $regex: rx } }));

  const existingDocs = await Model.find(
    { company: companyId, $or: regexQueries },
    { [nameField]: 1 }
  ).lean();

  const existingNames = existingDocs.map(d => d[nameField]);

  res.status(200).json(
    new ApiResponse(200, {
      existingNames,
      hasDuplicates: existingNames.length > 0
    }, existingNames.length > 0 ? `${existingNames.length} duplicate item(s) found in system.` : "No duplicates found.")
  );
});

export const bulkImportMasters = asyncHandler(async (req, res) => {
  const { masterTab, items, overwrite } = req.body;
  const tab = (masterTab || '').toString().trim().toLowerCase();
  const companyId = getCompanyId(req);
  const { userId, userName } = getUserAudit(req);

  if (!companyId) {
    throw new ApiError(400, "Company ID could not be determined from request context.");
  }

  if (!Array.isArray(items) || items.length === 0) {
    throw new ApiError(400, "Items array is required for bulk import");
  }

  let insertedCount = 0;
  let updatedCount = 0;

  // Pre-validate duplicate item names when overwrite is false
  if (!overwrite) {
    const rawNames = items.map(it => (it.name || it.materialName || it.componentName || '').toString().trim()).filter(Boolean);
    const cleanNames = [...new Set(rawNames)];

    if (cleanNames.length > 0) {
      let Model;
      let nameField = 'name';
      const tab = (masterTab || '').toLowerCase();
      if (tab === 'raw-material' || tab === 'raw-materials' || tab === 'rm-item' || tab === 'rm-items' || tab === 'rm-bo-item' || tab === 'materials') {
        Model = req.getModel('RawMaterial', rawMaterialSchema);
      } else if (tab === 'bought-out' || tab === 'bought-outs' || tab === 'bo-item' || tab === 'bo-items') {
        Model = req.getModel('BoughtOut', boughtOutSchema);
      } else if (tab === 'consumable-item' || tab === 'consumables' || tab === 'consumable') {
        Model = req.getModel('ConsumableItem', consumableItemSchema);
      } else if (tab === 'fg-items' || tab === 'fg-item' || tab === 'finished-goods') {
        Model = req.getModel('FGItem', fgItemSchema);
      } else if (tab === 'category' || tab === 'categories') {
        Model = req.getModel('Category', categorySchema);
      } else if (tab === 'vendor' || tab === 'vendors') {
        Model = req.getModel('Vendor', vendorSchema);
      } else if (tab === 'customer' || tab === 'customers') {
        Model = req.getModel('Customer', customerSchema);
      } else if (tab === 'location' || tab === 'locations') {
        Model = req.getModel('Location', locationSchema);
      } else if (tab === 'inhouse-items') {
        Model = req.getModel('Component', componentSchema);
        nameField = 'componentName';
      }

      if (Model) {
        const regexQueries = cleanNames
          .map(name => buildFlexibleNameRegex(name))
          .filter(Boolean)
          .map(rx => ({ [nameField]: { $regex: rx } }));
        const existingDocs = await Model.find(
          { company: companyId, $or: regexQueries },
          { [nameField]: 1 }
        ).lean();

        if (existingDocs.length > 0) {
          const dupNames = existingDocs.map(d => d[nameField]);
          throw new ApiError(
            400,
            `Cannot import: The following ${dupNames.length} item(s) already exist in your system: "${dupNames.slice(0, 5).join('", "')}"${dupNames.length > 5 ? ` and ${dupNames.length - 5} more` : ''}. Duplicate item names are not permitted. Please remove them or check "Update existing items" to overwrite.`
          );
        }
      }
    }
  }

  if (
    tab === 'rm-bo-item' || tab === 'materials' || tab === 'rm-item' || tab === 'raw-materials' || tab === 'raw-material' ||
    tab === 'bo-item' || tab === 'bought-out' || tab === 'bought-outs' || tab === 'bo-items' ||
    tab === 'inventory-bo' || tab === 'inventory-rm' ||
    tab === 'consumable-item' || tab === 'consumables' || tab === 'consumable' || tab === 'inventory-consumable'
  ) {
    const isConsumable = tab === 'consumable-item' || tab === 'consumables' || tab === 'consumable' || tab === 'inventory-consumable';
    const isBoughtOut = tab === 'bo-item' || tab === 'bought-out' || tab === 'bought-outs' || tab === 'bo-items' || tab === 'inventory-bo';
    
    const RawMaterial = req.getModel('RawMaterial', rawMaterialSchema);
    const BoughtOut = req.getModel('BoughtOut', boughtOutSchema);
    const RmBoItem = req.getModel('RmBoItem', rmBoItemSchema);
    req.getModel('Material', rmBoItemSchema);
    const ConsumableItem = req.getModel('ConsumableItem', consumableItemSchema);
    const Category = req.getModel('Category', categorySchema);
    const Location = req.getModel('Location', locationSchema);
    const Inventory = req.getModel('Inventory', inventorySchema);

    // Pre-fetch existing categories and locations for quick lookup and deduplication
    const existingCategories = await Category.find({ company: companyId });
    const categoryMap = new Map();
    existingCategories.forEach((c) => {
      if (c.name) categoryMap.set(c.name.trim().toLowerCase(), c);
      if (c.code) categoryMap.set(c.code.trim().toLowerCase(), c);
    });

    const existingLocations = await Location.find({ company: companyId });
    const locationMap = new Map();
    existingLocations.forEach((l) => {
      if (l.name) locationMap.set(l.name.trim().toLowerCase(), l);
      if (l.code) locationMap.set(l.code.trim().toLowerCase(), l);
    });

    for (const item of items) {
      const itemName = (item.name || item.materialName || '').toString().trim();
      if (!itemName) continue;

      const rawItemType = (item.itemType || item.type || '').toString().trim().toLowerCase();
      let determinedItemType = isBoughtOut ? 'Bought Out' : 'Raw Material';
      if (rawItemType.includes('bought') || rawItemType === 'bo') {
        determinedItemType = 'Bought Out';
      } else if (rawItemType.includes('raw') || rawItemType === 'rm') {
        determinedItemType = 'Raw Material';
      }

      // 1. Resolve or create Category
      const defaultCategoryName = isConsumable ? 'Consumables' : (determinedItemType === 'Bought Out' ? 'Bought Out' : 'Raw Material');
      const rawCategory = (item.category || item.categoryName || defaultCategoryName).toString().trim();
      let category = categoryMap.get(rawCategory.toLowerCase());

      if (!category) {
        category = await Category.findOne({
          company: companyId,
          $or: [
            { name: { $regex: new RegExp(`^${rawCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
            { code: rawCategory }
          ]
        });

        if (!category) {
          const generatedCatCode = `CAT-${Math.floor(1000 + Math.random() * 9000)}`;
          try {
            category = await Category.create({
              company: companyId,
              name: rawCategory,
              code: generatedCatCode,
              description: `${rawCategory} Category`
            });
          } catch (e) {
            category = await Category.findOne({
              company: companyId,
              name: { $regex: new RegExp(`^${rawCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
            });
            if (!category) {
              category = await Category.findOne({ company: companyId });
            }
          }
        }

        if (category) {
          categoryMap.set(rawCategory.toLowerCase(), category);
          if (category.name) categoryMap.set(category.name.trim().toLowerCase(), category);
        }
      }

      // 2. Resolve or create Location (optional)
      let locationId = undefined;
      const rawLocation = (item.storageLocation || item.location || item.locationName || '').toString().trim();
      if (rawLocation) {
        let location = locationMap.get(rawLocation.toLowerCase());
        if (!location) {
          location = await Location.findOne({
            company: companyId,
            $or: [
              { name: { $regex: new RegExp(`^${rawLocation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
              { code: rawLocation }
            ]
          });

          if (!location) {
            const generatedLocCode = `LOC-${Math.floor(1000 + Math.random() * 9000)}`;
            try {
              location = await Location.create({
                company: companyId,
                name: rawLocation,
                code: generatedLocCode,
                type: 'Rack',
                description: rawLocation
              });
            } catch (e) {
              location = await Location.findOne({
                company: companyId,
                name: { $regex: new RegExp(`^${rawLocation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
              });
            }
          }

          if (location) {
            locationMap.set(rawLocation.toLowerCase(), location);
            if (location.name) locationMap.set(location.name.trim().toLowerCase(), location);
          }
        }

        if (location) {
          locationId = location._id;
        }
      }

      // 3. Upsert or Create Record in Dedicated Collection and sync to RmBoItem
      // System Standard: Base UOM (RM: KG, BO: PCS, Consumable: NOS)
      const defaultBaseUnit = isConsumable ? 'NOS' : (determinedItemType === 'Bought Out' ? 'PCS' : 'KG');
      const inputUnit = (item.unit || '').toString().trim();
      const rawHsn = (item.hsnCode || item.hsn || '').toString().trim();
      const rawStatus = (item.status || 'Active').toString().trim();
      const finalStatus = (rawStatus.toLowerCase() === 'deactivated' || rawStatus.toLowerCase() === 'inactive' || item.isActive === false) ? 'Deactivated' : 'Active';
      const finalActive = finalStatus === 'Active';

      const rawHasSecUnit = (item.hasSecondaryUnit ?? item.secondaryUnitApplicable ?? '').toString().trim().toLowerCase();
      let isDualUnit = rawHasSecUnit === 'true' || rawHasSecUnit === 'yes' || rawHasSecUnit === 'y' || item.hasSecondaryUnit === true;
      let secUnit = (item.secondaryUnit || '').toString().trim();
      let convFactor = Number(item.conversionFactor) > 0 ? Number(item.conversionFactor) : 1;

      // Base unit: prioritize inputUnit if provided, fallback to defaultBaseUnit
      let baseUnit = inputUnit ? inputUnit.toUpperCase() : defaultBaseUnit;
      if (determinedItemType === 'Bought Out' && (!inputUnit || inputUnit.toUpperCase() === 'NOS')) {
        baseUnit = 'PCS';
      }

      if (secUnit) {
        isDualUnit = true;
      }

      const defaultPrefix = isConsumable ? 'CON' : (determinedItemType === 'Bought Out' ? 'BO' : 'RM');
      const rawCode = (item.code || item.materialCode || '').toString().trim();
      const isCodeInvalid = !rawCode || isPlaceholderCode(rawCode);

      const nameRegex = buildFlexibleNameRegex(itemName);
      const rmBoQuery = { company: companyId, name: { $regex: nameRegex } };
      const DedicatedModel = isConsumable ? ConsumableItem : (determinedItemType === 'Bought Out' ? BoughtOut : RawMaterial);

      // Look up existing dedicated record first so we preserve its code and createdBy audit on update
      let existingDedicated = await DedicatedModel.findOne(rmBoQuery);
      if (!existingDedicated && !isCodeInvalid) {
        existingDedicated = await DedicatedModel.findOne({ company: companyId, code: rawCode });
      }

      const materialCode = !isCodeInvalid
        ? rawCode
        : (existingDedicated?.code || `${defaultPrefix}-${Math.floor(10000 + Math.random() * 90000)}`);

      const rmBoDoc = {
        company: companyId,
        name: itemName,
        code: materialCode,
        status: finalStatus,
        isActive: finalActive,
        itemType: determinedItemType,
        descriptions: item.descriptions || item.description || '',
        minimumStock: Number(item.minStock ?? item.minimumStock ?? 0),
        unit: baseUnit,
        hasSecondaryUnit: isDualUnit,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        hsnCode: rawHsn,
        categoryId: category?._id,
        ...(locationId ? { locationId } : {}),
        updatedBy: userId,
        updatedByName: userName
      };

      let rmBoItem = null;

      if (overwrite) {
        if (existingDedicated) {
          rmBoItem = await DedicatedModel.findByIdAndUpdate(
            existingDedicated._id,
            { $set: rmBoDoc },
            { new: true }
          );
          updatedCount++;
        } else {
          rmBoItem = await DedicatedModel.create({
            ...rmBoDoc,
            createdBy: userId,
            createdByName: userName
          });
          insertedCount++;
        }

        if (!isConsumable && rmBoItem) {
          // Sync to legacy RmBoItem: update by _id OR existing legacy record with same name to avoid shadow duplicates
          const legacyById = await RmBoItem.findById(rmBoItem._id);
          if (legacyById) {
            await RmBoItem.findByIdAndUpdate(rmBoItem._id, { $set: { ...rmBoDoc, company: companyId } });
          } else {
            const legacyByName = await RmBoItem.findOne({ company: companyId, name: { $regex: nameRegex } });
            if (legacyByName) {
              await RmBoItem.findByIdAndUpdate(legacyByName._id, { $set: { ...rmBoDoc, company: companyId } });
            } else {
              await RmBoItem.findOneAndUpdate(
                { _id: rmBoItem._id },
                { $set: { ...rmBoDoc, company: companyId, createdBy: userId, createdByName: userName } },
                { upsert: true, new: true }
              );
            }
          }
        }
      } else {
        rmBoItem = existingDedicated;
        if (!rmBoItem) {
          rmBoItem = await DedicatedModel.create({
            ...rmBoDoc,
            createdBy: userId,
            createdByName: userName
          });
          if (!isConsumable) {
            const legacyByName = await RmBoItem.findOne({ company: companyId, name: { $regex: nameRegex } });
            if (legacyByName) {
              await RmBoItem.findByIdAndUpdate(legacyByName._id, { $set: { ...rmBoDoc, company: companyId } });
            } else {
              await RmBoItem.findOneAndUpdate(
                { _id: rmBoItem._id },
                { $set: { ...rmBoDoc, company: companyId, createdBy: userId, createdByName: userName } },
                { upsert: true, new: true }
              );
            }
          }
          insertedCount++;
        }
      }

      // 4. Upsert or Update Inventory Record (without creating duplicate Inventory rows or wiping live stock!)
      const invItemType = isConsumable ? 'Consumable' : determinedItemType;
      const hasExplicitStock = hasExplicitNumericValue(item.openingStock) || hasExplicitNumericValue(item.currentStock);
      const explicitStockVal = hasExplicitNumericValue(item.openingStock)
        ? Number(item.openingStock)
        : (hasExplicitNumericValue(item.currentStock) ? Number(item.currentStock) : 0);

      const invUpdateFields = {
        company: companyId,
        materialCode,
        materialName: itemName,
        itemType: invItemType,
        unit: baseUnit,
        hasSecondaryUnit: isDualUnit,
        secondaryUnit: secUnit,
        conversionFactor: convFactor,
        status: finalStatus,
        isActive: finalActive,
        reorderLevel: Number(item.minStock ?? item.minimumStock ?? 0),
        ...(hasExplicitNumericValue(item.maxStock) ? { reorderQuantity: Number(item.maxStock) } : {}),
        ...(hasExplicitNumericValue(item.rate) ? { unitPrice: Number(item.rate) } : {}),
        ...(rawLocation ? { location: rawLocation } : {}),
        ...(locationId ? { locationId } : {}),
        ...(category?._id ? { categoryId: category._id } : {}),
        ...(rmBoItem?._id ? { materialId: rmBoItem._id } : {}),
        ...(hasExplicitStock ? { currentStock: explicitStockVal } : {})
      };

      const existingInv = await Inventory.findOne({
        company: companyId,
        $or: [
          ...(rmBoItem?._id ? [{ materialId: rmBoItem._id }] : []),
          { materialCode },
          { materialName: { $regex: nameRegex }, itemType: invItemType }
        ]
      });

      if (existingInv) {
        await Inventory.findByIdAndUpdate(existingInv._id, { $set: invUpdateFields });
      } else {
        await Inventory.create({
          ...invUpdateFields,
          currentStock: hasExplicitStock ? explicitStockVal : 0,
          reorderQuantity: Number(item.maxStock ?? 0),
          unitPrice: Number(item.rate ?? 0),
          location: rawLocation || ''
        });
      }
    }
  } else if (tab === 'fg-items' || tab === 'fg-item' || tab === 'finished-goods') {
    const FGItem = req.getModel('FGItem', fgItemSchema);
    const Location = req.getModel('Location', locationSchema);
    const Category = req.getModel('Category', categorySchema);
    const RawMaterial = req.getModel('RawMaterial', rawMaterialSchema);
    const BoughtOut = req.getModel('BoughtOut', boughtOutSchema);
    const RmBoItem = req.getModel('RmBoItem', rmBoItemSchema);
    req.getModel('Material', rmBoItemSchema); // Register Material ref for Mongoose refPath
    const Inventory = req.getModel('Inventory', inventorySchema);
    const StorePrefix = req.getModel('StorePrefix', storePrefixSchema);

    const prefixSettings = await StorePrefix.findOne({ company: companyId });
    const fgPrefix = prefixSettings?.finishedGoodsPrefix || "FG";
    const rmPrefix = prefixSettings?.rawMaterialPrefix || "RM";
    const boPrefix = prefixSettings?.boughtOutPrefix || "BO";
    let currentCount = await FGItem.countDocuments({ company: companyId });

    // Pre-resolve or auto-create default categories for RM and BO items
    let defaultRMCat = await Category.findOne({ company: companyId, name: { $regex: /^raw material/i } });
    if (!defaultRMCat) {
      try {
        defaultRMCat = await Category.create({
          company: companyId,
          name: "Raw Material",
          code: `CAT-${Math.floor(1000 + Math.random() * 9000)}`,
          description: "Default Raw Material Category"
        });
      } catch (e) {
        defaultRMCat = await Category.findOne({ company: companyId });
      }
    }

    let defaultBOCat = await Category.findOne({ company: companyId, name: { $regex: /^bought out/i } });
    if (!defaultBOCat) {
      try {
        defaultBOCat = await Category.create({
          company: companyId,
          name: "Bought Out",
          code: `CAT-${Math.floor(1000 + Math.random() * 9000)}`,
          description: "Default Bought Out Category"
        });
      } catch (e) {
        defaultBOCat = defaultRMCat || await Category.findOne({ company: companyId });
      }
    }

    for (const item of items) {
      if (!item.name) continue;
      const itemName = item.name.toString().trim();

      // Resolve or autogenerate code
      let finalCode = (item.code || "").toString().trim();
      if (!finalCode || isPlaceholderCode(finalCode)) {
        finalCode = `${fgPrefix}-${String(++currentCount).padStart(4, '0')}`;
      }

      // Resolve location if provided
      let locationId = undefined;
      const rawLocation = (item.storageLocation || item.location || '').toString().trim();
      if (rawLocation) {
        let location = await Location.findOne({
          company: companyId,
          $or: [
            { name: { $regex: new RegExp(`^${rawLocation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
            { code: rawLocation }
          ]
        });
        if (!location) {
          try {
            location = await Location.create({
              company: companyId,
              name: rawLocation,
              code: `LOC-${Math.floor(1000 + Math.random() * 9000)}`,
              type: 'Rack',
              description: rawLocation
            });
          } catch (e) {
            location = await Location.findOne({ company: companyId, name: { $regex: new RegExp(`^${rawLocation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
          }
        }
        if (location) locationId = location._id;
      }

      // Valid enum: ["Component", "Sub Assembly", "Assembly"]
      let validType = "Assembly";
      const catType = (item.type || '').toString().trim().toLowerCase();
      if (catType.includes('sub')) validType = 'Sub Assembly';
      else if (catType.includes('comp')) validType = 'Component';
      else if (catType.includes('assembly')) validType = 'Assembly';

      // Resolve category if provided
      let categoryId = undefined;
      const rawCategory = (item.category || item.categoryName || '').toString().trim();
      if (rawCategory && !['component', 'sub assembly', 'sub-assembly', 'assembly'].includes(rawCategory.toLowerCase())) {
        let category = await Category.findOne({
          company: companyId,
          $or: [
            { name: { $regex: new RegExp(`^${rawCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
            { code: rawCategory }
          ]
        });
        if (!category) {
          try {
            category = await Category.create({
              company: companyId,
              name: rawCategory,
              code: `CAT-${Math.floor(1000 + Math.random() * 9000)}`,
              description: `${rawCategory} Category`
            });
          } catch (e) {
            category = await Category.findOne({ company: companyId, name: { $regex: new RegExp(`^${rawCategory.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
          }
        }
        if (category) categoryId = category._id;
      }

      // Resolve BOM components if provided
      const resolvedBOM = [];
      const rawBOM = Array.isArray(item.bom) ? item.bom : [];

      for (const bItem of rawBOM) {
        const bName = (bItem.itemName || bItem.name || '').toString().trim();
        if (!bName) continue;

        const bQty = Number(bItem.quantity || 1) || 1;
        const bUnit = (bItem.unit || 'Nos').toString().trim();
        const rawTypeStr = (bItem.itemType || '').toString().trim().toLowerCase();

        if (rawTypeStr.includes('fg') || rawTypeStr.includes('sub') || rawTypeStr.includes('assembly')) {
          // 1. Resolve or auto-create in FGItem
          let subFg = await FGItem.findOne({
            company: companyId,
            name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
          });
          if (!subFg) {
            try {
              subFg = await FGItem.create({
                company: companyId,
                name: bName,
                code: `${fgPrefix}-${String(++currentCount).padStart(4, '0')}`,
                type: 'Component',
                unit: bUnit,
                description: bItem.description || 'Auto-created component from FG BOM import'
              });
            } catch (e) {
              subFg = await FGItem.findOne({ company: companyId, name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
            }
          }

          if (subFg) {
            resolvedBOM.push({
              itemType: 'FGItem',
              item: subFg._id,
              itemName: subFg.name,
              quantity: bQty,
              unit: bUnit || subFg.unit || 'Nos'
            });
          }
        } else if (rawTypeStr.includes('bought') || rawTypeStr === 'bo' || rawTypeStr === 'boughtout') {
          // 2. Resolve or auto-create in BoughtOut & Inventory
          let boItem = await BoughtOut.findOne({
            company: companyId,
            name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
          });
          if (!boItem) {
            boItem = await RmBoItem.findOne({
              company: companyId,
              name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
            });
          }

          if (!boItem) {
            try {
              const boCode = `${boPrefix}-${Math.floor(10000 + Math.random() * 90000)}`;
              boItem = await BoughtOut.create({
                company: companyId,
                name: bName,
                code: boCode,
                unit: bUnit || 'PCS',
                categoryId: defaultBOCat?._id,
                descriptions: bItem.description || 'Auto-created bought out item from FG BOM import'
              });

              await Inventory.create({
                company: companyId,
                materialCode: boCode,
                materialName: bName,
                unit: boItem.unit || bUnit || 'PCS',
                currentStock: 0,
                reorderLevel: 0,
                reorderQuantity: 0,
                materialId: boItem._id
              });
            } catch (e) {
              console.error("Auto-create BoughtOut error:", e);
              boItem = await BoughtOut.findOne({ company: companyId, name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
            }
          }

          if (boItem) {
            resolvedBOM.push({
              itemType: 'BoughtOut',
              item: boItem._id,
              itemName: boItem.name,
              quantity: bQty,
              unit: boItem.unit || bUnit || 'PCS'
            });
          }
        } else {
          // 3. Resolve or auto-create in RawMaterial & Inventory
          let rmItem = await RawMaterial.findOne({
            company: companyId,
            name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
          });
          if (!rmItem) {
            rmItem = await RmBoItem.findOne({
              company: companyId,
              name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
            });
          }

          if (!rmItem) {
            try {
              const matCode = `${rmPrefix}-${Math.floor(10000 + Math.random() * 90000)}`;
              rmItem = await RawMaterial.create({
                company: companyId,
                name: bName,
                code: matCode,
                unit: bUnit || 'KG',
                categoryId: defaultRMCat?._id,
                descriptions: bItem.description || 'Auto-created raw material from FG BOM import'
              });

              await Inventory.create({
                company: companyId,
                materialCode: matCode,
                materialName: bName,
                unit: rmItem.unit || bUnit || 'KG',
                currentStock: 0,
                reorderLevel: 0,
                reorderQuantity: 0,
                materialId: rmItem._id
              });
            } catch (e) {
              console.error("Auto-create RawMaterial error:", e);
              rmItem = await RawMaterial.findOne({ company: companyId, name: { $regex: new RegExp(`^${bName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } });
            }
          }

          if (rmItem) {
            resolvedBOM.push({
              itemType: 'RawMaterial',
              item: rmItem._id,
              itemName: rmItem.name,
              quantity: bQty,
              unit: rmItem.unit || bUnit || 'KG'
            });
          }
        }
      }

      const cleanRev = (item.revisionNumber || '').toString().trim();
      const fgNameRegex = buildFlexibleNameRegex(itemName);
      const rawFgCode = (item.code || "").toString().trim();
      const hasExplicitFgCode = Boolean(rawFgCode && !isPlaceholderCode(rawFgCode));

      // Match existing FG by Name (case-insensitive & whitespace-tolerant) so Update mode never creates duplicates on revisionNumber mismatch
      const matchingFgs = await FGItem.find({
        company: companyId,
        name: { $regex: fgNameRegex }
      }).sort({ createdAt: 1 });

      let existingFg = null;
      if (matchingFgs.length > 0) {
        if (cleanRev) {
          existingFg = matchingFgs.find(
            (f) => String(f.revisionNumber || '').trim().toLowerCase() === cleanRev.toLowerCase()
          ) || matchingFgs[0];
        } else {
          existingFg = matchingFgs[0];
        }
      } else if (hasExplicitFgCode) {
        existingFg = await FGItem.findOne({ company: companyId, code: rawFgCode });
      }

      // Preserve existing code on update when Excel did not supply a custom code
      const resolvedFgCode = hasExplicitFgCode ? rawFgCode : (existingFg?.code || finalCode);

      const rawStatus = (item.status || 'Active').toString().trim();
      const finalStatus = (rawStatus.toLowerCase() === 'deactivated' || rawStatus.toLowerCase() === 'inactive' || item.isActive === false) ? 'Deactivated' : 'Active';
      const finalActive = finalStatus === 'Active';
      const rawHsn = (item.hsnCode || item.hsn || '').toString().trim();
      const rawHasSec = item.hasSecondaryUnit;
      const finalHasSec = rawHasSec === true || String(rawHasSec).toLowerCase() === 'yes' || String(rawHasSec).toLowerCase() === 'true';
      const finalSecUnit = (item.secondaryUnit || '').toString().trim();
      const finalConvFactor = Number(item.conversionFactor) > 0 ? Number(item.conversionFactor) : 1;

      const doc = {
        company: companyId,
        name: itemName,
        code: resolvedFgCode,
        type: validType,
        unit: item.unit || 'Nos',
        hasSecondaryUnit: finalHasSec,
        secondaryUnit: finalSecUnit,
        conversionFactor: finalConvFactor,
        hsnCode: rawHsn,
        status: finalStatus,
        isActive: finalActive,
        reorderLevel: Number(item.reorderLevel || 0),
        revisionNumber: cleanRev || existingFg?.revisionNumber || '',
        description: item.description || '',
        ...(locationId ? { location: locationId } : {}),
        ...(categoryId ? { category: categoryId, categoryId: categoryId } : {}),
        ...(resolvedBOM.length > 0 ? { bom: resolvedBOM } : {}),
        updatedBy: userId,
        updatedByName: userName
      };

      if (overwrite) {
        if (existingFg) {
          await FGItem.findByIdAndUpdate(existingFg._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await FGItem.create({
            ...doc,
            createdBy: userId,
            createdByName: userName
          });
          insertedCount++;
        }
      } else {
        if (!existingFg) {
          await FGItem.create({
            ...doc,
            createdBy: userId,
            createdByName: userName
          });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'vendor' || tab === 'vendors') {
    const Vendor = req.getModel('Vendor', vendorSchema);
    for (const item of items) {
      if (!item.name) continue;
      const vendName = item.name.toString().trim();
      const vendRegex = buildFlexibleNameRegex(vendName);
      const rawCode = item.code ? String(item.code).trim() : '';
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingVendor = await Vendor.findOne({
        company: companyId,
        $or: [
          { name: { $regex: vendRegex } },
          ...(hasExplicitCode ? [{ code: rawCode }] : [])
        ]
      });
      const code = hasExplicitCode ? rawCode : (existingVendor?.code || `VEND-${Math.floor(1000 + Math.random() * 9000)}`);
      const rawAddress = item.address || item.billingAddress || '';
      const rawCity = item.city || item.billingCity || '';
      const rawState = item.state || item.billingState || '';
      const rawPincode = (item.pincode || item.billingPincode) ? String(item.pincode || item.billingPincode).trim() : '';
      const rawCountry = item.country || item.billingCountry || 'India';

      const doc = {
        company: companyId,
        name: vendName,
        code,
        vendorType: item.vendorType || 'Rm Vendor',
        contactPerson: item.contactPerson || '',
        phone: item.phone ? String(item.phone).trim() : '',
        email: item.email ? String(item.email).trim() : '',
        gst: item.gst ? String(item.gst).trim() : '',
        pan: item.pan ? String(item.pan).trim() : '',
        address: rawAddress,
        billingAddress: rawAddress,
        shippingAddress: item.shippingAddress || rawAddress,
        city: rawCity,
        billingCity: rawCity,
        shippingCity: item.shippingCity || rawCity,
        state: rawState,
        billingState: rawState,
        shippingState: item.shippingState || rawState,
        pincode: rawPincode,
        billingPincode: rawPincode,
        shippingPincode: item.shippingPincode || rawPincode,
        country: rawCountry,
        billingCountry: rawCountry,
        shippingCountry: item.shippingCountry || rawCountry,
        district: item.district || item.billingDistrict || '',
        billingDistrict: item.billingDistrict || item.district || '',
        shippingDistrict: item.shippingDistrict || item.district || '',
        updatedBy: userId,
        updatedByName: userName
      };

      if (overwrite) {
        if (existingVendor) {
          await Vendor.findByIdAndUpdate(existingVendor._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await Vendor.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      } else {
        if (!existingVendor) {
          await Vendor.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'customer' || tab === 'customers') {
    const Customer = req.getModel('Customer', customerSchema);
    for (const item of items) {
      if (!item.name) continue;
      const custName = item.name.toString().trim();
      const custRegex = buildFlexibleNameRegex(custName);
      const rawCode = item.code ? String(item.code).trim() : '';
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingCustomer = await Customer.findOne({
        company: companyId,
        $or: [
          { name: { $regex: custRegex } },
          ...(hasExplicitCode ? [{ code: rawCode }] : [])
        ]
      });
      const code = hasExplicitCode ? rawCode : (existingCustomer?.code || `CUST-${Math.floor(1000 + Math.random() * 9000)}`);
      const rawAddress = item.address || item.billingAddress || '';
      const rawCity = item.city || item.billingCity || '';
      const rawState = item.state || item.billingState || '';
      const rawPincode = (item.pincode || item.billingPincode) ? String(item.pincode || item.billingPincode).trim() : '';
      const rawCountry = item.country || item.billingCountry || 'India';

      const doc = {
        company: companyId,
        name: custName,
        code,
        customerType: item.customerType || 'Manufacturing Sales',
        contactPerson: item.contactPerson || '',
        phone: item.phone ? String(item.phone).trim() : '',
        email: item.email ? String(item.email).trim() : '',
        gst: item.gst ? String(item.gst).trim() : '',
        pan: item.pan ? String(item.pan).trim() : '',
        address: rawAddress,
        billingAddress: rawAddress,
        shippingAddress: item.shippingAddress || rawAddress,
        city: rawCity,
        billingCity: rawCity,
        shippingCity: item.shippingCity || rawCity,
        state: rawState,
        billingState: rawState,
        shippingState: item.shippingState || rawState,
        pincode: rawPincode,
        billingPincode: rawPincode,
        shippingPincode: item.shippingPincode || rawPincode,
        country: rawCountry,
        billingCountry: rawCountry,
        shippingCountry: item.shippingCountry || rawCountry,
        district: item.district || item.billingDistrict || '',
        billingDistrict: item.billingDistrict || item.district || '',
        shippingDistrict: item.shippingDistrict || item.district || '',
        updatedBy: userId,
        updatedByName: userName
      };

      if (overwrite) {
        if (existingCustomer) {
          await Customer.findByIdAndUpdate(existingCustomer._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await Customer.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      } else {
        if (!existingCustomer) {
          await Customer.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'location' || tab === 'locations') {
    const Location = req.getModel('Location', locationSchema);
    for (const item of items) {
      if (!item.name) continue;
      const locName = item.name.toString().trim();
      const locRegex = buildFlexibleNameRegex(locName);
      const rawCode = item.code ? String(item.code).trim() : '';
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingLoc = await Location.findOne({ company: companyId, name: { $regex: locRegex } });
      const code = hasExplicitCode ? rawCode : (existingLoc?.code || `LOC-${Math.floor(100 + Math.random() * 900)}`);

      const validTypes = ['Rack', 'Bin', 'Bucket', 'Pallet', 'Table', 'Almirah', 'Shelf', 'Floor', 'Cabinet', 'Box', 'Container'];
      const rawType = (item.type || '').toString().trim();
      const matchedType = validTypes.find(t => t.toLowerCase() === rawType.toLowerCase()) || 'Rack';

      const doc = {
        company: companyId,
        name: locName,
        code,
        type: matchedType,
        description: item.description || (item.rackNumber ? `Rack: ${item.rackNumber}${item.binNumber ? `, Bin: ${item.binNumber}` : ''}` : ''),
        updatedBy: userId,
        updatedByName: userName
      };

      if (overwrite) {
        if (existingLoc) {
          await Location.findByIdAndUpdate(existingLoc._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await Location.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      } else {
        if (!existingLoc) {
          await Location.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'category' || tab === 'categories') {
    const Category = req.getModel('Category', categorySchema);
    for (const item of items) {
      if (!item.name) continue;
      const catName = item.name.toString().trim();
      const catRegex = buildFlexibleNameRegex(catName);
      const rawCode = item.code ? String(item.code).trim() : '';
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingCat = await Category.findOne({ company: companyId, name: { $regex: catRegex } });
      const code = hasExplicitCode ? rawCode : (existingCat?.code || `CAT-${Math.floor(100 + Math.random() * 900)}`);
      const doc = {
        company: companyId,
        name: catName,
        code,
        description: item.description || '',
        updatedBy: userId,
        updatedByName: userName
      };

      if (overwrite) {
        if (existingCat) {
          await Category.findByIdAndUpdate(existingCat._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await Category.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      } else {
        if (!existingCat) {
          await Category.create({ ...doc, createdBy: userId, createdByName: userName });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'inhouse-items') {
    const Component = req.getModel('Component', componentSchema);
    for (const item of items) {
      const compName = (item.name || item.componentName || '').toString().trim();
      if (!compName) continue;
      const compRegex = buildFlexibleNameRegex(compName);
      const rawCode = (item.code || item.componentCode || '').toString().trim();
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingComp = await Component.findOne({
        company: companyId,
        $or: [
          { componentName: { $regex: compRegex } },
          ...(hasExplicitCode ? [{ componentCode: rawCode }] : [])
        ]
      });
      const code = hasExplicitCode ? rawCode : (existingComp?.componentCode || `CMP-${Math.floor(1000 + Math.random() * 9000)}`);
      const hasExplicitQty = hasExplicitNumericValue(item.openingStock) || hasExplicitNumericValue(item.quantity);
      const doc = {
        company: companyId,
        componentName: compName,
        componentCode: code,
        unit: item.unit || 'PCS',
        ...(hasExplicitQty ? { quantity: Number(item.openingStock ?? item.quantity ?? 0) } : {}),
        ...(hasExplicitNumericValue(item.rate) || hasExplicitNumericValue(item.price) ? { price: Number(item.rate ?? item.price ?? 0) } : {}),
        description: item.description || '',
        type: 'Component',
        trackingType: 'Individual'
      };

      if (overwrite) {
        if (existingComp) {
          await Component.findByIdAndUpdate(existingComp._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await Component.create({ ...doc, quantity: hasExplicitQty ? Number(item.openingStock ?? item.quantity ?? 0) : 0, price: Number(item.rate ?? item.price ?? 0) });
          insertedCount++;
        }
      } else {
        if (!existingComp) {
          await Component.create({ ...doc, quantity: hasExplicitQty ? Number(item.openingStock ?? item.quantity ?? 0) : 0, price: Number(item.rate ?? item.price ?? 0) });
          insertedCount++;
        }
      }
    }
  } else if (tab === 'job-work-supplier' || tab === 'job-work-suppliers') {
    const JobWorkSupplier = req.getModel('JobWorkSupplier', jobWorkSupplierSchema);
    for (const item of items) {
      if (!item.name) continue;
      const supName = item.name.toString().trim();
      const supRegex = buildFlexibleNameRegex(supName);
      const rawCode = item.code ? String(item.code).trim() : '';
      const hasExplicitCode = Boolean(rawCode && !isPlaceholderCode(rawCode));
      const existingSup = await JobWorkSupplier.findOne({
        company: companyId,
        $or: [
          { name: { $regex: supRegex } },
          ...(hasExplicitCode ? [{ code: rawCode }] : [])
        ]
      });
      const code = hasExplicitCode ? rawCode : (existingSup?.code || `JW-${Math.floor(1000 + Math.random() * 9000)}`);
      const doc = {
        company: companyId,
        name: supName,
        code,
        contactPerson: item.contactPerson || '',
        phone: item.phone ? String(item.phone).trim() : '',
        email: item.email ? String(item.email).trim() : '',
        gst: item.gst ? String(item.gst).trim() : '',
        address: item.address || '',
        city: item.city || '',
        state: item.state || '',
      };

      if (overwrite) {
        if (existingSup) {
          await JobWorkSupplier.findByIdAndUpdate(existingSup._id, { $set: doc }, { new: true });
          updatedCount++;
        } else {
          await JobWorkSupplier.create(doc);
          insertedCount++;
        }
      } else {
        if (!existingSup) {
          await JobWorkSupplier.create(doc);
          insertedCount++;
        }
      }
    }
  }

  res.status(200).json(
    new ApiResponse(200, { insertedCount, updatedCount }, `Bulk import completed successfully for ${masterTab}`)
  );
});
