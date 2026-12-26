import mongoose from "mongoose";
import { mrpPlanSchema, purchaseOrderSchema, purchaseBillSchema, vendorPriceListSchema } from "../../models/purchase/index.js";
import { bomSchema, inventorySchema, rmBoItemSchema, categorySchema, fgItemSchema, rawMaterialSchema, boughtOutSchema, storePrefixSchema, vendorSchema, materialRequestSchema, materialIssueSchema, jobWorkSchema, fgGRNSchema } from "../../models/store/index.js";
import { incomingPOSchema, priceListSchema } from "../../models/sales/index.js";
import { componentSchema } from "../../models/ppc/index.js";
import { userSchema } from "../../models/user/index.js";
import { checkTimeLockGovernance } from "../../utils/timeLockGovernance.js";

const getCompanyId = (req) => {
  return req.company?._id || (req.userType === "company" ? req.user.id : req.user.company?._id);
};

const cleanStr = (s) => (s || "").trim().toLowerCase();
const cleanKey = (s) => (s || "").toLowerCase().replace(/[^a-z0-9]/g, "");

export const toValidObjectId = (val) => {
  if (!val) return undefined;
  const str = typeof val === "object" && val._id ? String(val._id) : String(val).trim();
  if (/^[0-9a-fA-F]{24}$/.test(str)) {
    return new mongoose.Types.ObjectId(str);
  }
  return undefined;
};

export const isGenericPlaceholder = (name) => {
  const s = (name || "").toLowerCase().trim();
  return !s || s === "finished good" || s === "finish goods" || s === "finished goods" || s === "unspecified fg item";
};

export const defaultExchangeRates = {
  USD: 86.80,
  EUR: 92.50,
  GBP: 108.20,
  AED: 23.63,
  CAD: 61.50,
  AUD: 55.40,
  SGD: 64.20,
  JPY: 0.56,
  CNY: 11.95,
  INR: 1.0,
};

export const resolveExchangeRateToINR = (currency, prefixSettings) => {
  const code = (currency || 'INR').trim().toUpperCase();
  if (code === 'INR') return 1.0;
  if (code === 'POUND') return prefixSettings?.exchangeRates?.GBP || defaultExchangeRates.GBP;
  if (code === 'EURO') return prefixSettings?.exchangeRates?.EUR || defaultExchangeRates.EUR;
  if (code === 'YEN') return prefixSettings?.exchangeRates?.JPY || defaultExchangeRates.JPY;
  if (code === 'YUAN' || code === 'RMB') return prefixSettings?.exchangeRates?.CNY || defaultExchangeRates.CNY;

  const rate = Number(prefixSettings?.exchangeRates?.[code]);
  if (!isNaN(rate) && rate > 0) return rate;
  return defaultExchangeRates[code] || 1.0;
};

export const createMRPPlan = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const BOM = req.getModel("BOM", bomSchema);
    const Inventory = req.getModel("Inventory", inventorySchema);
    const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
    const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
    const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
    const Category = req.getModel("Category", categorySchema);
    const FGItem = req.getModel("FGItem", fgItemSchema);
    const Component = req.getModel("Component", componentSchema);
    const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
    req.getModel("User", userSchema);

    const companyId = getCompanyId(req);
    const {
      mrpNumber: customMrpNumber,
      planName = "",
      customerPoNumber = "",
      customerPo,
      customerName = "",
      customerPOs = [],
      customerPoIds = [],
      isConsolidated: isConsolidatedFlag,
      poDate,
      targetDate,
      remarks = "",
      planningMonth = "",
      fgItems = [],
    } = req.body;

    if (!Array.isArray(fgItems) || fgItems.length === 0) {
      return res.status(400).json({ message: "At least one Finished Goods (FG) item is required for MRP calculation." });
    }

    // Resolve Store Prefix & Currency Settings from Master (company-scoped with global fallback)
    const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);
    const prefixSettings =
      (await StorePrefix.findOne({ company: companyId }).lean().catch(() => null)) ||
      (await StorePrefix.findOne().lean().catch(() => null));

    // Resolve Customer POs list (for single or multi-PO consolidation)
    let resolvedCustomerPOs = [];
    if (Array.isArray(customerPOs) && customerPOs.length > 0) {
      resolvedCustomerPOs = customerPOs.map((p) => {
        const cCode = (p.currency || "INR").trim().toUpperCase();
        const exRate = cCode !== "INR" && Number(p.exchangeRate) > 0
          ? Number(p.exchangeRate)
          : resolveExchangeRateToINR(cCode, prefixSettings);
        const totAmt = Number(p.totalAmount || 0);
        return {
          customerPo: toValidObjectId(p.customerPo || p._id || p.id),
          customerPoNumber: p.customerPoNumber || p.poNumber || "",
          customer: toValidObjectId(p.customer?._id || p.customer),
          customerName: p.customerName || p.customer?.name || "",
          poDate: p.poDate ? new Date(p.poDate) : undefined,
          targetDate: p.targetDate ? new Date(p.targetDate) : undefined,
          currency: cCode,
          exchangeRate: exRate,
          totalAmount: totAmt,
          totalAmountInINR: Math.round(totAmt * exRate * 100) / 100,
        };
      });
    } else if (Array.isArray(customerPoIds) && customerPoIds.length > 0) {
      const validPoIds = customerPoIds.map(toValidObjectId).filter(Boolean);
      const fetchedPOs = validPoIds.length > 0 ? await IncomingPO.find({
        company: companyId,
        _id: { $in: validPoIds },
      }).populate("customer", "name code") : [];

      resolvedCustomerPOs = fetchedPOs.map((p) => {
        const cCode = (p.currency || "INR").trim().toUpperCase();
        const exRate = cCode !== "INR" && Number(p.exchangeRate) > 0
          ? Number(p.exchangeRate)
          : resolveExchangeRateToINR(cCode, prefixSettings);
        const totAmt = Number(p.totalAmount || 0);
        return {
          customerPo: toValidObjectId(p._id),
          customerPoNumber: p.poNumber || "",
          customer: toValidObjectId(p.customer?._id || p.customer),
          customerName: p.customer?.name || p.customerName || "",
          poDate: p.date ? new Date(p.date) : undefined,
          targetDate: p.committedDispatchDate || p.deliveryDate || p.date,
          currency: cCode,
          exchangeRate: exRate,
          totalAmount: totAmt,
          totalAmountInINR: Math.round(totAmt * exRate * 100) / 100,
        };
      });
    } else if (customerPo || customerPoNumber) {
      const validPoId = toValidObjectId(customerPo);
      const fetchedPO = validPoId
        ? await IncomingPO.findOne({ company: companyId, _id: validPoId }).lean().catch(() => null)
        : await IncomingPO.findOne({ company: companyId, poNumber: customerPoNumber }).lean().catch(() => null);

      const cCode = (fetchedPO?.currency || req.body.currency || "INR").trim().toUpperCase();
      const exRate = cCode !== "INR" && Number(fetchedPO?.exchangeRate) > 0
        ? Number(fetchedPO.exchangeRate)
        : resolveExchangeRateToINR(cCode, prefixSettings);
      const totAmt = Number(fetchedPO?.totalAmount || 0);

      resolvedCustomerPOs = [
        {
          customerPo: toValidObjectId(customerPo || fetchedPO?._id),
          customerPoNumber: customerPoNumber || fetchedPO?.poNumber || "",
          customerName: customerName || fetchedPO?.customerName || "",
          poDate: poDate ? new Date(poDate) : (fetchedPO?.date ? new Date(fetchedPO.date) : undefined),
          targetDate: targetDate ? new Date(targetDate) : (fetchedPO?.committedDispatchDate ? new Date(fetchedPO.committedDispatchDate) : undefined),
          currency: cCode,
          exchangeRate: exRate,
          totalAmount: totAmt,
          totalAmountInINR: Math.round(totAmt * exRate * 100) / 100,
        },
      ];
    }

    const isConsolidated = Boolean(isConsolidatedFlag || resolvedCustomerPOs.length > 1);

    // Derived display fields for backward compatibility
    const displayPoNumber = resolvedCustomerPOs.length > 0
      ? resolvedCustomerPOs.map((p) => p.customerPoNumber).filter(Boolean).join(", ")
      : customerPoNumber;

    const displayCustomerName = resolvedCustomerPOs.length > 0
      ? [...new Set(resolvedCustomerPOs.map((p) => p.customerName).filter(Boolean))].join(", ")
      : customerName;

    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    
    let mrpNumber = customMrpNumber;
    if (!mrpNumber) {
      if (isConsolidated) {
        mrpNumber = `MRP-BATCH-${dateStr}-${randomSuffix}`;
      } else if (customerPoNumber) {
        mrpNumber = customerPoNumber;
      } else if (resolvedCustomerPOs.length === 1 && resolvedCustomerPOs[0].customerPoNumber) {
        mrpNumber = resolvedCustomerPOs[0].customerPoNumber;
      } else {
        mrpNumber = `MRP-${dateStr}-${randomSuffix}`;
      }
    }

    // Maps to aggregate RM, BO, Components, SubAssemblies and Consumables across all FG items
    const rmMap = new Map();
    const boMap = new Map();
    const componentMap = new Map();
    const subAssemblyMap = new Map();
    const consumableMap = new Map();

    // Parallel fetch cached collections for company with lean() for maximum speed & minimal memory footprint
    const VendorPriceList = req.getModel("VendorPriceList", vendorPriceListSchema);
    req.getModel("Vendor", vendorSchema);
    const PriceList = req.getModel("PriceList", priceListSchema);

    const [
      allInventories,
      allRmBoItems,
      allRawMaterials,
      allBoughtOuts,
      allComponents,
      allBOMs,
      allFGItems,
      allPriceLists,
      allSalesPriceLists
    ] = await Promise.all([
      Inventory.find({ company: companyId }).lean(),
      RmBoItem.find({ company: companyId }).populate("categoryId").lean(),
      RawMaterial.find({ company: companyId }).populate("categoryId").lean(),
      BoughtOut.find({ company: companyId }).populate("categoryId").lean(),
      Component.find({ company: companyId }).populate("categoryId").lean().catch(() => []),
      BOM.find({ company: companyId }).lean(),
      FGItem.find({ company: companyId }).lean(),
      VendorPriceList.find({ company: companyId }).populate("vendor", "name code").lean().catch(() => []),
      PriceList.find({ company: companyId }).populate("fgItem", "name code").lean().catch(() => [])
    ]);

    // O(1) Fast lookup indices
    const invByCode = new Map();
    const invByName = new Map();
    (allInventories || []).forEach(i => {
      if (i.materialCode) invByCode.set(i.materialCode.toLowerCase().trim(), i);
      if (i.materialName) invByName.set(i.materialName.toLowerCase().trim(), i);
    });

    const bomById = new Map();
    const bomByName = new Map();
    const bomByCode = new Map();
    (allBOMs || []).forEach(b => {
      if (b._id) bomById.set(b._id.toString(), b);
      if (b.bomNumber) bomById.set(b.bomNumber.toString().toLowerCase().trim(), b);
      if (b.productName) bomByName.set(b.productName.toLowerCase().trim(), b);
      if (b.productCode) bomByCode.set(b.productCode.toLowerCase().trim(), b);
    });

    const fgById = new Map();
    const fgByName = new Map();
    const fgByCode = new Map();
    (allFGItems || []).forEach(f => {
      if (f._id) fgById.set(f._id.toString(), f);
      if (f.name) fgByName.set(f.name.toLowerCase().trim(), f);
      if (f.code) fgByCode.set(f.code.toLowerCase().trim(), f);
    });

    const compById = new Map();
    const compByName = new Map();
    const compByCode = new Map();
    (allComponents || []).forEach(c => {
      if (c._id) compById.set(String(c._id), c);
      if (c.code) compByCode.set(c.code.toLowerCase().trim(), c);
      if (c.componentCode) compByCode.set(c.componentCode.toLowerCase().trim(), c);
      if (c.name) compByName.set(c.name.toLowerCase().trim(), c);
      if (c.componentName) compByName.set(c.componentName.toLowerCase().trim(), c);
    });

    const rmById = new Map();
    const rmByCode = new Map();
    const rmByName = new Map();
    (allRawMaterials || []).forEach(r => {
      if (r._id) rmById.set(String(r._id), r);
      if (r.code) rmByCode.set(r.code.toLowerCase().trim(), r);
      if (r.name) rmByName.set(r.name.toLowerCase().trim(), r);
    });

    const boById = new Map();
    const boByCode = new Map();
    const boByName = new Map();
    (allBoughtOuts || []).forEach(b => {
      if (b._id) boById.set(String(b._id), b);
      if (b.code) boByCode.set(b.code.toLowerCase().trim(), b);
      if (b.name) boByName.set(b.name.toLowerCase().trim(), b);
    });

    const rmBoById = new Map();
    const rmBoByCode = new Map();
    const rmBoByName = new Map();
    (allRmBoItems || []).forEach(r => {
      if (r._id) rmBoById.set(String(r._id), r);
      if (r.code) rmBoByCode.set(r.code.toLowerCase().trim(), r);
      if (r.name) rmBoByName.set(r.name.toLowerCase().trim(), r);
    });

    // Build Fast Sales Price List Map (Sales Price List is authoritative for internal FG pricing)
    const salesPriceMap = new Map();
    allSalesPriceLists.forEach((spl) => {
      const fgId = (spl.fgItem?._id || spl.fgItem)?.toString();
      const fgName = spl.fgItem?.name || "";
      const fgCode = spl.fgItem?.code || "";
      const rawPrice = Number(spl.price || 0);
      const curr = (spl.currency || "INR").trim().toUpperCase();
      const exRate = resolveExchangeRateToINR(curr, prefixSettings);
      const priceInINR = Math.round(rawPrice * exRate * 100) / 100;

      const entry = {
        price: rawPrice,
        currency: curr,
        exchangeRate: exRate,
        rateInINR: priceInINR,
        taxRate: Number(spl.taxRate || 0),
        priceSource: curr !== "INR" ? `Sales Price List (${curr} @ ₹${exRate})` : "Sales Price List"
      };

      [fgId, cleanStr(fgName), cleanStr(fgCode), cleanKey(fgName), cleanKey(fgCode)].filter(Boolean).forEach(k => {
        if (!salesPriceMap.has(k)) salesPriceMap.set(k, entry);
      });
    });

    const allContributingPoIds = resolvedCustomerPOs
      .map((p) => p.customerPo)
      .filter((id) => id && mongoose.Types.ObjectId.isValid(id));
    const allContributingPoNumbers = resolvedCustomerPOs
      .map((p) => p.customerPoNumber)
      .filter(Boolean);
    if (customerPoNumber) {
      customerPoNumber.split(",").map(s => s.trim()).filter(Boolean).forEach(p => allContributingPoNumbers.push(p));
    }

    let contributingPODocs = [];
    if (allContributingPoIds.length > 0 || allContributingPoNumbers.length > 0) {
      contributingPODocs = await IncomingPO.find({
        company: companyId,
        $or: [
          allContributingPoIds.length > 0 ? { _id: { $in: allContributingPoIds } } : null,
          allContributingPoNumbers.length > 0 ? { poNumber: { $in: allContributingPoNumbers } } : null
        ].filter(Boolean)
      }).lean().catch(() => []);
    }

    // Build Fast Vendor Price List Map (supporting Dual-UOM secondary unit pricing)
    const vendorPriceMap = new Map();
    (allPriceLists || []).forEach((vpl) => {
      const vendorId = vpl.vendor?._id || vpl.vendor;
      const vendorName = vpl.vendor?.name || vpl.vendorName || "Vendor";
      const rawMatId = (vpl.material?._id || vpl.material)?.toString();
      const updatedAt = new Date(vpl.updatedAt || vpl.createdAt || 0).getTime();

      const addPriceEntry = (keys, rate, isPref, isSec = false, pUnit = "") => {
        const entry = {
          priceListId: vpl._id ? String(vpl._id) : undefined,
          vendorId,
          vendorName,
          rate: Number(rate) || 0,
          taxRate: vpl.taxRate !== undefined ? Number(vpl.taxRate) : 18,
          isPreferred: Boolean(isPref),
          isSecondaryUnit: Boolean(isSec),
          pricingUnit: String(pUnit || "").trim().toUpperCase(),
          remarks: vpl.remarks || "",
          updatedAt
        };
        keys.filter(Boolean).forEach((k) => {
          if (!vendorPriceMap.has(k)) vendorPriceMap.set(k, []);
          vendorPriceMap.get(k).push(entry);
        });
      };

      if (vpl.material || rawMatId) {
        const mat = vpl.material;
        const resolvedMasterMat = rawMatId ? (rmById.get(rawMatId) || boById.get(rawMatId) || rmBoById.get(rawMatId)) : null;
        const matName = (typeof mat === 'object' ? (mat.name || mat.materialName || "") : "") || resolvedMasterMat?.name || "";
        const matCode = (typeof mat === 'object' ? (mat.code || mat.materialCode || "") : "") || resolvedMasterMat?.code || "";
        const keys = [
          rawMatId,
          cleanStr(matName),
          cleanStr(matCode),
          cleanKey(matName),
          cleanKey(matCode),
        ];
        addPriceEntry(keys, vpl.price, vpl.isPreferred, vpl.isSecondaryUnit, vpl.pricingUnit);
      }

      if (Array.isArray(vpl.items)) {
        vpl.items.forEach((vItem) => {
          const vName = cleanStr(vItem.materialName || vItem.itemName);
          const vCode = cleanStr(vItem.materialCode || vItem.itemCode);
          const keys = [vName, vCode, cleanKey(vName), cleanKey(vCode)];
          addPriceEntry(
            keys,
            vItem.rate || vItem.unitPrice || 0,
            vItem.isPreferred || vpl.isPreferred,
            vItem.isSecondaryUnit || vpl.isSecondaryUnit,
            vItem.pricingUnit || vpl.pricingUnit
          );
        });
      }
    });

    // Build Custom Material Price Override Map from user edits in MRP Modal
    const customPriceMap = new Map();
    const rawCustomPrices = req.body.customMaterialPrices;
    if (rawCustomPrices && typeof rawCustomPrices === "object") {
      Object.entries(rawCustomPrices).forEach(([k, v]) => {
        const num = Number(v);
        if (k && !isNaN(num) && num >= 0) {
          customPriceMap.set(String(k).trim(), num);
          customPriceMap.set(cleanStr(k), num);
          customPriceMap.set(cleanKey(k), num);
        }
      });
    }

    // Material Cost Resolver: checks Custom Override > VendorPriceList preferred rate > lowest rate > inventory unitPrice > BOM unitPrice > Master (RM/BO/RmBo/Comp) rate
    const resolveMaterialPrice = (name, code, matId, rmBoObj, bomUnitPrice = 0, itemTypeHint = "") => {
      const tLowerHint = String(itemTypeHint || "").toLowerCase().includes("bo") ? "bo" : "rm";
      const keys = [
        matId ? `${tLowerHint}_${String(matId)}` : null,
        code ? `${tLowerHint}_${cleanStr(code)}` : null,
        name ? `${tLowerHint}_${cleanStr(name)}` : null,
        matId ? String(matId) : null,
        cleanStr(code),
        cleanStr(name),
        cleanKey(code),
        cleanKey(name)
      ].filter(Boolean);

      for (const k of keys) {
        if (customPriceMap.has(k)) {
          return {
            unitCost: customPriceMap.get(k),
            costSource: "Manual Override",
            preferredVendor: undefined,
            preferredVendorName: ""
          };
        }
      }

      const cLower = code ? code.toLowerCase().trim() : "";
      const nLower = name ? name.toLowerCase().trim() : "";
      const mIdStr = matId ? String(matId) : "";
      const tLower = String(itemTypeHint || "").toLowerCase();

      const matchedRM = (mIdStr && rmById.get(mIdStr)) || (cLower && rmByCode.get(cLower)) || (nLower && rmByName.get(nLower));
      const matchedBO = (mIdStr && boById.get(mIdStr)) || (cLower && boByCode.get(cLower)) || (nLower && boByName.get(nLower));
      const matchedRmBo = rmBoObj || (mIdStr && rmBoById.get(mIdStr)) || (cLower && rmBoByCode.get(cLower)) || (nLower && rmBoByName.get(nLower));
      const matchedComp = (mIdStr && compById.get(mIdStr)) || (cLower && compByCode.get(cLower)) || (nLower && compByName.get(nLower));
      const inv = (cLower && invByCode.get(cLower)) || (nLower && invByName.get(nLower)) || null;

      let masterDoc = matchedRmBo || matchedRM || matchedBO || matchedComp;
      if (tLower.includes("bo") || tLower.includes("bought")) {
        masterDoc = matchedBO || matchedRmBo || matchedRM;
      } else if (tLower.includes("rm") || tLower.includes("raw")) {
        masterDoc = matchedRM || matchedRmBo || matchedBO;
      }

      let quotes = [];
      for (const k of keys) {
        if (vendorPriceMap.has(k)) {
          quotes = vendorPriceMap.get(k);
          break;
        }
      }

      if (quotes.length > 0) {
        const preferred = quotes.find((q) => q.isPreferred);
        const chosen = preferred || quotes.slice().sort((a, b) => ((b.updatedAt || 0) - (a.updatedAt || 0)) || (a.rate - b.rate))[0];
        if (chosen && chosen.rate > 0) {
          const hasSec = Boolean(masterDoc?.hasSecondaryUnit || inv?.hasSecondaryUnit || (masterDoc?.secondaryUnit && Number(masterDoc?.conversionFactor) > 0));
          const secUnit = String(masterDoc?.secondaryUnit || inv?.secondaryUnit || "").trim().toUpperCase();
          const convFactor = Number(masterDoc?.conversionFactor || inv?.conversionFactor || 1);
          const isSecPrice = hasSec && convFactor > 0 && (
            chosen.isSecondaryUnit ||
            (chosen.pricingUnit && secUnit && chosen.pricingUnit === secUnit)
          );
          const effectiveUnitCost = isSecPrice
            ? Math.round(chosen.rate * convFactor * 100) / 100
            : chosen.rate;
          return {
            unitCost: effectiveUnitCost,
            costSource: "Vendor Price List",
            preferredVendor: chosen.vendorId,
            preferredVendorName: chosen.vendorName
          };
        }
      }

      const invRate = Number(inv?.unitPrice || 0);
      if (invRate > 0) {
        return {
          unitCost: invRate,
          costSource: "Inventory Valuation",
          preferredVendor: undefined,
          preferredVendorName: ""
        };
      }

      const bomRate = Number(bomUnitPrice || 0);
      if (bomRate > 0) {
        return {
          unitCost: bomRate,
          costSource: "BOM Catalog Rate",
          preferredVendor: undefined,
          preferredVendorName: ""
        };
      }

      const masterRate = Number(
        masterDoc?.baseRate ||
        masterDoc?.price ||
        masterDoc?.rate ||
        masterDoc?.unitPrice ||
        masterDoc?.standardCost ||
        masterDoc?.costPrice ||
        0
      );

      return {
        unitCost: masterRate,
        costSource: masterRate > 0 ? "Master Catalog Rate" : "Estimated Rate",
        preferredVendor: undefined,
        preferredVendorName: ""
      };
    };

    // Build Customer PO item price and multi-currency conversion lookup map
    const poItemPriceMap = new Map();
    contributingPODocs.forEach(cpo => {
      const cpoCurrency = (cpo.currency || 'INR').trim().toUpperCase();
      const cpoExRate = cpoCurrency !== 'INR' && Number(cpo.exchangeRate) > 0
        ? Number(cpo.exchangeRate)
        : resolveExchangeRateToINR(cpoCurrency, prefixSettings);

      (cpo.items || []).forEach(item => {
        const rawRate = Number(item.rate || (item.quantity > 0 ? item.amount / item.quantity : 0) || 0);
        const inrRate = Math.round(rawRate * cpoExRate * 100) / 100;
        const entry = {
          customerPo: cpo._id,
          customerPoNumber: cpo.poNumber || "",
          customerName: cpo.customerName || (typeof cpo.customer === 'object' ? cpo.customer?.name : "") || "",
          currency: cpoCurrency,
          originalRate: rawRate,
          exchangeRate: cpoExRate,
          rateInINR: inrRate,
        };

        const fgIdK = item.fgItem ? String(item.fgItem) : null;
        const nameK = cleanStr(item.productName || item.name || item.itemName);
        const codeK = cleanStr(item.productCode || item.code || item.itemCode);
        const poNumK = cleanStr(cpo.poNumber);
        const poIdK = String(cpo._id);

        [fgIdK, nameK, codeK, cleanKey(nameK), cleanKey(codeK)].filter(Boolean).forEach(k => {
          poItemPriceMap.set(`${poIdK}_${k}`, entry);
          if (poNumK) poItemPriceMap.set(`${poNumK}_${k}`, entry);
          if (!poItemPriceMap.has(`general_${k}`)) poItemPriceMap.set(`general_${k}`, entry);
        });
      });
    });

    // Finished Goods Selling Price Resolver: Customer PO rate (with currency conversion) > FGItem master > Manual
    const resolveFGSellingPrice = (fgId, fgName, fgCode, manualPrice, targetPoId, targetPoNumber) => {
      if (manualPrice !== undefined && manualPrice !== null && Number(manualPrice) > 0) {
        return { sellingPrice: Number(manualPrice), priceSource: "Manual Override" };
      }

      const pId = targetPoId ? String(targetPoId) : "";
      const pNo = cleanStr(targetPoNumber);
      const keys = [
        pId ? `${pId}_${fgId}` : null,
        pNo ? `${pNo}_${fgId}` : null,
        pId ? `${pId}_${cleanStr(fgName)}` : null,
        pNo ? `${pNo}_${cleanStr(fgName)}` : null,
        pId ? `${pId}_${cleanStr(fgCode)}` : null,
        pNo ? `${pNo}_${cleanStr(fgCode)}` : null,
        `general_${fgId}`,
        `general_${cleanStr(fgName)}`,
        `general_${cleanStr(fgCode)}`,
        `general_${cleanKey(fgName)}`,
        `general_${cleanKey(fgCode)}`,
      ].filter(Boolean);

      for (const k of keys) {
        if (poItemPriceMap.has(k)) {
          const matched = poItemPriceMap.get(k);
          if (matched.rateInINR > 0) {
            const isForeign = matched.currency !== "INR";
            return {
              sellingPrice: matched.rateInINR,
              currency: matched.currency,
              originalSellingPrice: matched.originalRate,
              exchangeRate: matched.exchangeRate,
              priceSource: isForeign ? `Customer PO (${matched.currency} @ ₹${matched.exchangeRate})` : "Customer PO"
            };
          }
        }
      }

      // For Internal MRP (no Customer PO) or when PO price is unset: query Sales Price List first
      const salesKeys = [
        fgId ? String(fgId) : null,
        cleanStr(fgName),
        cleanStr(fgCode),
        cleanKey(fgName),
        cleanKey(fgCode),
      ].filter(Boolean);

      for (const k of salesKeys) {
        if (salesPriceMap.has(k)) {
          const matchedSales = salesPriceMap.get(k);
          if (matchedSales.rateInINR > 0) {
            return {
              sellingPrice: matchedSales.rateInINR,
              currency: matchedSales.currency,
              originalSellingPrice: matchedSales.price,
              exchangeRate: matchedSales.exchangeRate,
              priceSource: matchedSales.priceSource || "Sales Price List"
            };
          }
        }
      }

      const matchedMaster = (fgId && fgById.get(String(fgId))) ||
                            (fgName && fgByName.get(cleanStr(fgName))) ||
                            (fgCode && fgByCode.get(cleanStr(fgCode))) ||
                            null;

      if (matchedMaster && Number(matchedMaster.sellingPrice) > 0) {
        const mCurr = (matchedMaster.currency || "INR").trim().toUpperCase();
        const mExRate = resolveExchangeRateToINR(mCurr, prefixSettings);
        const mRateInINR = Math.round(Number(matchedMaster.sellingPrice) * mExRate * 100) / 100;
        return {
          sellingPrice: mRateInINR,
          currency: mCurr,
          originalSellingPrice: Number(matchedMaster.sellingPrice),
          exchangeRate: mExRate,
          priceSource: mCurr !== "INR" ? `Master Catalog (${mCurr} @ ₹${mExRate})` : "Master Catalog"
        };
      }

      return { sellingPrice: 0, priceSource: "Unset" };
    };

    const enrichedFgItems = [];

    // Helper to find BOM for a product (from BOM collection OR FGItem embedded BOM) using O(1) Map lookups
    const findBOM = (pName, pCode, bId, fgId) => {
      const mapBOMItems = (bomItems) => (bomItems || []).map((b) => {
        const rawItemId = b.item ? String(typeof b.item === 'object' ? (b.item._id || b.item) : b.item) : null;
        const rawType = String(b.itemType || "").trim();
        const masterComp = (rawItemId && compById.get(rawItemId)) || (b.itemName && compByName.get(cleanStr(b.itemName)));
        const masterRM = (rawItemId && rmById.get(rawItemId)) || (b.itemName && rmByName.get(cleanStr(b.itemName)));
        const masterBO = (rawItemId && boById.get(rawItemId)) || (b.itemName && boByName.get(cleanStr(b.itemName)));
        const masterFG = (rawItemId && fgById.get(rawItemId)) || (b.itemName && fgByName.get(cleanStr(b.itemName)));
        const masterRmBo = (rawItemId && rmBoById.get(rawItemId)) || (b.itemName && rmBoByName.get(cleanStr(b.itemName)));

        let resolvedMaster = masterComp || masterRM || masterBO || masterFG || masterRmBo;
        let masterType = masterComp ? "Component" : masterRM ? "RawMaterial" : masterBO ? "BoughtOut" : masterFG ? "FGItem" : b.itemType;

        if (rawType === "RawMaterial" || rawType === "RM") {
          resolvedMaster = masterRM || masterRmBo || resolvedMaster;
          masterType = "RawMaterial";
        } else if (rawType === "BoughtOut" || rawType === "BO") {
          resolvedMaster = masterBO || masterRmBo || resolvedMaster;
          masterType = "BoughtOut";
        } else if (rawType === "FGItem" || rawType === "SubAssembly" || rawType === "Assembly") {
          resolvedMaster = masterFG || resolvedMaster;
          masterType = rawType;
        } else if (rawType === "Component") {
          resolvedMaster = masterComp || masterFG || resolvedMaster;
          masterType = "Component";
        }

        const itemCode = b.itemCode || b.code || resolvedMaster?.code || resolvedMaster?.componentCode || "";
        const itemDesc = b.description || b.descriptions || resolvedMaster?.descriptions || resolvedMaster?.description || "";

        return {
          item: rawItemId || resolvedMaster?._id,
          materialName: b.itemName || b.name || resolvedMaster?.name || resolvedMaster?.componentName || "Material",
          materialCode: itemCode,
          description: itemDesc,
          quantity: Number(b.quantity) || 1,
          unit: (b.itemType === 'RawMaterial' || b.itemType === 'Material' || masterType === 'RawMaterial') ? (b.unit || resolvedMaster?.unit || 'KG') : (b.unit || resolvedMaster?.unit || "NOS"),
          unitPrice: Number(b.unitPrice || b.rate || b.price || 0),
          itemType: masterType || b.itemType || "Material",
          fgType: (masterType === 'FGItem' || masterType === 'SubAssembly' || masterType === 'Assembly') ? (masterFG?.type || b.fgType) : b.fgType,
          itemClassification: b.itemClassification,
          hasSecondaryUnit: Boolean(b.hasSecondaryUnit || resolvedMaster?.hasSecondaryUnit),
          secondaryUnit: b.secondaryUnit || resolvedMaster?.secondaryUnit || "",
          conversionFactor: Number(b.conversionFactor || resolvedMaster?.conversionFactor) || 1,
        };
      });

      // 1. Direct BOM ID match
      if (bId) {
        const found = bomById.get(bId.toString()) || bomById.get(bId.toString().toLowerCase().trim());
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;
      }

      // 2. Direct FG Item ID match with embedded BOM
      if (fgId) {
        const strId = String(typeof fgId === 'object' && fgId !== null ? fgId._id || fgId : fgId);
        const foundFG = fgById.get(strId);
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: mapBOMItems(foundFG.bom),
          };
        }
      }

      // 3. Match by Product Name (ignore generic placeholders)
      if (pName) {
        const cleanPName = pName.trim().toLowerCase();
        if (cleanPName !== 'finished good' && cleanPName !== 'finish goods' && cleanPName !== 'finished goods') {
          const foundFG = fgByName.get(cleanPName);
          if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
            return {
              _id: foundFG._id,
              bomNumber: `BOM-${foundFG.code || foundFG.name}`,
              productName: foundFG.name,
              productCode: foundFG.code,
              items: mapBOMItems(foundFG.bom),
            };
          }

          const found = bomByName.get(cleanPName);
          if (found && Array.isArray(found.items) && found.items.length > 0) return found;
        }
      }

      // 4. Match by Product Code
      if (pCode) {
        const cleanPCode = pCode.trim().toLowerCase();
        const foundFG = fgByCode.get(cleanPCode);
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: mapBOMItems(foundFG.bom),
          };
        }

        const found = bomByCode.get(cleanPCode);
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;
      }

      return null;
    };

    // Recursive BOM explosion function with Customer PO tracking
    const explodeItemTree = (itemName, itemCode, multiplierQty, parentName, level, nestedList, fgId, bId, sourcePoNumber) => {
      const subBOM = findBOM(itemName, itemCode, bId, fgId);
      if (subBOM && Array.isArray(subBOM.items) && subBOM.items.length > 0 && level <= 5) {
        for (const subItem of subBOM.items) {
          const sName = (subItem.materialName || subItem.itemName || "").trim();
          const sCode = (subItem.materialCode || subItem.itemCode || "").trim();
          const perQty = Number(subItem.quantity) || 1;
          const grossQty = parseFloat((perQty * multiplierQty).toFixed(4));
          const unit = subItem.unit || "PCS";

          // Fast O(1) Stock lookup
          const inv = (sCode && invByCode.get(sCode.toLowerCase())) ||
                      (sName && invByName.get(sName.toLowerCase())) ||
                      null;
          const currentStock = inv ? Number(inv.currentStock || 0) : 0;
          const shortage = parseFloat(Math.max(0, grossQty - currentStock).toFixed(4));

          // Fast O(1) RM/BO lookup
          const rmBo = (sCode && rmBoByCode.get(sCode.toLowerCase())) ||
                       (sName && rmBoByName.get(sName.toLowerCase())) ||
                       null;
          const rawMat = (sCode && rmByCode.get(sCode.toLowerCase())) ||
                         (sName && rmByName.get(sName.toLowerCase())) ||
                         null;
          const boughtOut = (sCode && boByCode.get(sCode.toLowerCase())) ||
                            (sName && boByName.get(sName.toLowerCase())) ||
                            null;

          // Check if this subItem itself is a PPC Component or FGItem / Sub-Assembly
          const subItemId = subItem.item || subItem._id;
          const explicitType = String(subItem.itemType || "").trim();
          const explicitIsRM = explicitType === "RawMaterial" || explicitType === "RM";
          const explicitIsBO = explicitType === "BoughtOut" || explicitType === "BO";
          const explicitIsFG = explicitType === "FGItem" || explicitType === "SubAssembly" || explicitType === "Assembly";

          const matchedComp = (!explicitIsRM && !explicitIsBO && !explicitIsFG)
            ? ((subItemId && compById.get(String(subItemId))) ||
               (sCode && compByCode.get(sCode.toLowerCase())) ||
               (sName && compByName.get(sName.toLowerCase())) ||
               null)
            : null;
          const matchedFG = (!explicitIsRM && !explicitIsBO)
            ? ((subItemId && fgById.get(String(subItemId))) ||
               (sCode && fgByCode.get(sCode.toLowerCase())) ||
               (sName && fgByName.get(sName.toLowerCase())) ||
               null)
            : null;
          const nestedSubBOM = (!explicitIsRM && !explicitIsBO)
            ? findBOM(sName, sCode, undefined, matchedFG?._id)
            : null;
          const fgType = (!explicitIsRM && !explicitIsBO)
            ? (matchedFG?.type || subItem.fgType || subItem.itemClassification)
            : undefined;

          const isAssembly = !explicitIsRM && !explicitIsBO && (fgType === "Assembly" || matchedFG?.type === "Assembly" || subItem.itemType === "Assembly");
          const isSubAssembly = !explicitIsRM && !explicitIsBO && (fgType === "Sub Assembly" || matchedFG?.type === "Sub Assembly" || subItem.itemType === "SubAssembly" || (!isAssembly && Boolean(nestedSubBOM) && !matchedComp));
          const isComponent = !explicitIsRM && !explicitIsBO && !isSubAssembly && !isAssembly && (Boolean(matchedComp) || fgType === "Component" || subItem.itemType === "Component" || matchedFG?.type === "Component");

          const assignedMasterCat = explicitIsBO
            ? (boughtOut?.categoryId?.name || boughtOut?.category || rmBo?.categoryId?.name || rmBo?.category || "")
            : explicitIsRM
            ? (rawMat?.categoryId?.name || rawMat?.category || rmBo?.categoryId?.name || rmBo?.category || "")
            : (matchedComp?.category?.name || matchedComp?.categoryId?.name || rawMat?.categoryId?.name || boughtOut?.categoryId?.name || rmBo?.categoryId?.name || rawMat?.category || boughtOut?.category || rmBo?.category || "");
          const catName = (assignedMasterCat || rmBo?.categoryId?.name || rmBo?.category || "").toLowerCase();
          const rawItemType = (rawMat?.itemType || boughtOut?.itemType || rmBo?.itemType || "").toLowerCase();
          const isBO = explicitIsBO || (!explicitIsRM && !isComponent && !isSubAssembly && !isAssembly && (Boolean(boughtOut) || rawItemType === 'bought out' || rawItemType === 'bo' || catName.includes('bought') || catName.includes('hardware') || catName.includes('fastener') || sCode.toLowerCase().startsWith("bo-")));
          const isConsumable = !explicitIsRM && !isComponent && !isSubAssembly && !isAssembly && !isBO && (rawItemType === 'consumable' || catName.includes('consumable'));

          let resolvedItemType = "RM";
          let categoryLabel = assignedMasterCat || "Raw Material";

          if (isAssembly) {
            resolvedItemType = "Assembly";
            categoryLabel = "Finished Good / Assembly";
          } else if (isSubAssembly) {
            resolvedItemType = "SubAssembly";
            categoryLabel = "Sub Assembly";
          } else if (isComponent) {
            resolvedItemType = "Component";
            categoryLabel = "In-House Component";
          } else if (isBO) {
            resolvedItemType = "BO";
            categoryLabel = assignedMasterCat || "Bought Out";
          } else if (isConsumable) {
            resolvedItemType = "Consumable";
            categoryLabel = assignedMasterCat || "Consumable";
          }

          const sDesc = subItem.description || (explicitIsBO ? (boughtOut?.descriptions || boughtOut?.description) : explicitIsRM ? (rawMat?.descriptions || rawMat?.description) : "") || matchedComp?.description || matchedComp?.descriptions || matchedFG?.description || matchedFG?.descriptions || rmBo?.description || rmBo?.descriptions || rawMat?.descriptions || rawMat?.description || boughtOut?.descriptions || boughtOut?.description || "";

          const resolvedMat = explicitIsBO
            ? (boughtOut || rmBo)
            : explicitIsRM
            ? (rawMat || rmBo)
            : (matchedComp || (isBO ? (boughtOut || rmBo) : (rawMat || rmBo)) || matchedFG);
          const resolvedMatId = resolvedMat?._id || inv?.materialId || inv?._id;
          const canonicalUnit = (isBO || resolvedItemType === 'BO')
            ? (subItem.unit || boughtOut?.unit || 'NOS')
            : (isComponent || resolvedItemType === 'Component')
              ? (subItem.unit || matchedComp?.unit || matchedFG?.unit || 'NOS')
              : (resolvedItemType === 'RM' ? (subItem.unit || rawMat?.unit || 'KG') : (subItem.unit || matchedFG?.unit || 'NOS'));

          const hasSec = Boolean(
            subItem.hasSecondaryUnit ||
            resolvedMat?.hasSecondaryUnit ||
            inv?.hasSecondaryUnit ||
            (resolvedMat?.secondaryUnit && Number(resolvedMat?.conversionFactor) > 0)
          );
          const secUnit = subItem.secondaryUnit || resolvedMat?.secondaryUnit || inv?.secondaryUnit || "";
          const rawConv = Number(subItem.conversionFactor || resolvedMat?.conversionFactor || inv?.conversionFactor || 1);
          const convFactor = (!isNaN(rawConv) && rawConv > 0) ? rawConv : 1;

          const secTotalRequired = hasSec ? parseFloat((grossQty * convFactor).toFixed(4)) : 0;
          const secCurrentStock = hasSec ? parseFloat((currentStock * convFactor).toFixed(4)) : 0;
          const secShortage = hasSec ? parseFloat((shortage * convFactor).toFixed(4)) : 0;
          const bomLineUnitPrice = Number(subItem.unitPrice || 0);

          nestedList.push({
            material: resolvedMatId,
            materialName: sName,
            materialCode: sCode,
            description: sDesc,
            itemType: resolvedItemType,
            category: categoryLabel,
            fgType: fgType || undefined,
            quantityPerFG: perQty,
            totalRequired: grossQty,
            currentStock: currentStock,
            shortage: shortage,
            unit: canonicalUnit,
            bomUnitPrice: bomLineUnitPrice,
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor,
            secondaryRequiredQuantity: secTotalRequired,
            secondaryCurrentStock: secCurrentStock,
            secondaryShortage: secShortage,
            parentItemName: parentName,
            level: level,
          });

          // Consolidate into specific maps using canonical material key
          const itemKey = `${resolvedItemType}_${resolvedMatId ? String(resolvedMatId) : (cleanStr(sCode) ? `code_${cleanStr(sCode)}` : `name_${cleanKey(sName)}`)}`;

          let targetMap = rmMap;
          if (isAssembly || isSubAssembly) targetMap = subAssemblyMap;
          else if (isComponent) targetMap = componentMap;
          else if (isBO) targetMap = boMap;
          else if (isConsumable) targetMap = consumableMap;

          if (!targetMap.has(itemKey)) {
            targetMap.set(itemKey, {
              material: resolvedMatId || rmBo?._id || rawMat?._id || boughtOut?._id || matchedComp?._id,
              materialName: sName,
              materialCode: sCode,
              description: sDesc,
              category: categoryLabel,
              itemType: resolvedItemType,
              requiredQuantity: 0,
              currentStock: currentStock,
              shortage: 0,
              unit: canonicalUnit,
              bomUnitPrice: bomLineUnitPrice,
              hasSecondaryUnit: hasSec,
              secondaryUnit: secUnit,
              conversionFactor: convFactor,
              secondaryRequiredQuantity: 0,
              secondaryCurrentStock: secCurrentStock,
              secondaryShortage: 0,
              sourceFGName: parentName,
              sourceFGNames: [],
              sourceCustomerPOs: [],
              status: "Pending",
            });
          }
          const existing = targetMap.get(itemKey);
          if (!existing.material && resolvedMatId) {
            existing.material = resolvedMatId;
          }
          if (!existing.bomUnitPrice && bomLineUnitPrice > 0) {
            existing.bomUnitPrice = bomLineUnitPrice;
          }
          if (!existing.materialCode && sCode) {
            existing.materialCode = sCode;
          }
          if (!existing.description && sDesc) {
            existing.description = sDesc;
          }
          existing.requiredQuantity = parseFloat((existing.requiredQuantity + grossQty).toFixed(4));
          existing.shortage = parseFloat(Math.max(0, existing.requiredQuantity - existing.currentStock).toFixed(4));
          if (existing.hasSecondaryUnit && existing.conversionFactor > 0) {
            existing.secondaryRequiredQuantity = parseFloat((existing.requiredQuantity * existing.conversionFactor).toFixed(4));
            existing.secondaryCurrentStock = parseFloat((existing.currentStock * existing.conversionFactor).toFixed(4));
            existing.secondaryShortage = parseFloat((existing.shortage * existing.conversionFactor).toFixed(4));
          }

          if (!existing.sourceCustomerPOs) existing.sourceCustomerPOs = [];
          if (sourcePoNumber && !existing.sourceCustomerPOs.includes(sourcePoNumber)) {
            existing.sourceCustomerPOs.push(sourcePoNumber);
          }

          const poTag = sourcePoNumber ? ` [PO: ${sourcePoNumber}]` : "";
          const fgLabel = `${parentName}${poTag} (${grossQty} ${unit})`;
          if (!existing.sourceFGNames.includes(fgLabel)) {
            existing.sourceFGNames.push(fgLabel);
          }

          // If it has sub-components, recurse into next level with resolved sub-assembly IDs
          if (isSubAssembly || isAssembly || (nestedSubBOM && !isBO && !isConsumable)) {
            explodeItemTree(sName, sCode, grossQty, sName, level + 1, nestedList, matchedFG?._id, nestedSubBOM?._id, sourcePoNumber);
          }
        }
      }
    };

    // Deduplicate and aggregate Finished Goods line items with full multi-currency and breakdown tracking
    const mergedFgMap = new Map();

    for (const fg of fgItems) {
      const rawQty = Number(fg.quantity) || 1;
      const rawName = (
        (!isGenericPlaceholder(fg.fgItemName) ? fg.fgItemName : "") ||
        (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.name : '') ||
        fg.name ||
        fg.productName ||
        fg.itemName ||
        ""
      ).trim();
      const fgCode = (
        fg.fgItemCode ||
        (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.code : '') ||
        fg.code ||
        fg.productCode ||
        ""
      ).trim();
      const rawFgRef = typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem._id : fg.fgItem;
    const fgId = rawFgRef || (fg._id && fgById.has(String(fg._id)) ? fg._id : null);

      const freshFG = (fgId && toValidObjectId(fgId) && fgById.get(String(toValidObjectId(fgId)))) ||
                      (rawName && fgByName.get(cleanStr(rawName))) ||
                      (fgCode && fgByCode.get(cleanStr(fgCode))) ||
                      (rawName && allFGItems.find(f => cleanStr(f.name) === cleanStr(rawName))) ||
                      (fgCode && allFGItems.find(f => cleanStr(f.code) === cleanStr(fgCode)));

      const fgName = (freshFG?.name || (!isGenericPlaceholder(rawName) ? rawName : "") || (fgCode ? `Item ${fgCode}` : "") || (freshFG?.code ? `Item ${freshFG.code}` : "") || "FG Item").trim();
      const rawFGId = freshFG?._id || fgId;
      const resolvedFGId = toValidObjectId(rawFGId);
      const itemKey = resolvedFGId ? String(resolvedFGId) : (rawFGId ? String(rawFGId) : (fgCode || fgName).toLowerCase());
      if (!itemKey) continue;

      const fgPoNumber = fg.customerPoNumber || (resolvedCustomerPOs.length === 1 ? resolvedCustomerPOs[0].customerPoNumber : "");
      const fgPoId = toValidObjectId(fg.customerPo || (resolvedCustomerPOs.length === 1 ? resolvedCustomerPOs[0].customerPo : undefined));
      const fgCustName = fg.customerName || (resolvedCustomerPOs.length === 1 ? resolvedCustomerPOs[0].customerName : "");
      const fgTargetDate = fg.targetDate ? new Date(fg.targetDate) : undefined;
      const fgPoDate = fg.poDeliveryDate ? new Date(fg.poDeliveryDate) : undefined;

      // Resolve breakdown entries with currency & INR conversion
      let incomingBreakdown = [];
      if (Array.isArray(fg.sourceBreakdown) && fg.sourceBreakdown.length > 0) {
        incomingBreakdown = fg.sourceBreakdown.map(b => {
          const poId = b.customerPo ? String(b.customerPo) : "";
          const poNo = cleanStr(b.customerPoNumber);
          const priceMatch = (poId && poItemPriceMap.get(`${poId}_${fgId}`)) ||
                             (poNo && poItemPriceMap.get(`${poNo}_${fgId}`)) ||
                             (poId && poItemPriceMap.get(`${poId}_${cleanStr(fgName)}`)) ||
                             (poNo && poItemPriceMap.get(`${poNo}_${cleanStr(fgName)}`)) ||
                             (poId && poItemPriceMap.get(`${poId}_${cleanStr(fgCode)}`)) ||
                             (poNo && poItemPriceMap.get(`${poNo}_${cleanStr(fgCode)}`)) ||
                             poItemPriceMap.get(`general_${fgId}`) ||
                             poItemPriceMap.get(`general_${cleanStr(fgName)}`);

          const curr = b.currency || priceMatch?.currency || "INR";
          const exRate = b.exchangeRate || priceMatch?.exchangeRate || resolveExchangeRateToINR(curr, prefixSettings);
          const origRate = Number(b.originalRate || priceMatch?.originalRate || b.rateInINR || b.rate || 0);
          const inrRate = Number(b.rateInINR || (origRate * exRate) || 0);
          const bQty = Number(b.quantity || 0);
          const amtInINR = Math.round(bQty * inrRate * 100) / 100;

          return {
            customerPo: toValidObjectId(b.customerPo || priceMatch?.customerPo),
            customerPoNumber: b.customerPoNumber || priceMatch?.customerPoNumber || "",
            customerName: b.customerName || priceMatch?.customerName || "",
            quantity: bQty,
            monthKey: b.monthKey || undefined,
            currency: curr,
            originalRate: origRate,
            exchangeRate: exRate,
            rateInINR: inrRate,
            amountInINR: amtInINR
          };
        });
      } else {
        const poId = fgPoId ? String(fgPoId) : "";
        const poNo = cleanStr(fgPoNumber);
        const priceMatch = (poId && poItemPriceMap.get(`${poId}_${fgId}`)) ||
                           (poNo && poItemPriceMap.get(`${poNo}_${fgId}`)) ||
                           (poId && poItemPriceMap.get(`${poId}_${cleanStr(fgName)}`)) ||
                           (poNo && poItemPriceMap.get(`${poNo}_${cleanStr(fgName)}`)) ||
                           (poId && poItemPriceMap.get(`${poId}_${cleanStr(fgCode)}`)) ||
                           (poNo && poItemPriceMap.get(`${poNo}_${cleanStr(fgCode)}`)) ||
                           poItemPriceMap.get(`general_${fgId}`) ||
                           poItemPriceMap.get(`general_${cleanStr(fgName)}`);

        const curr = fg.currency || priceMatch?.currency || "INR";
        const exRate = fg.exchangeRate || priceMatch?.exchangeRate || resolveExchangeRateToINR(curr, prefixSettings);
        const origRate = Number(fg.originalSellingPrice || priceMatch?.originalRate || fg.sellingPrice || 0);
        const inrRate = Number(fg.sellingPrice || (origRate * exRate) || priceMatch?.rateInINR || 0);
        const amtInINR = Math.round(rawQty * inrRate * 100) / 100;

        incomingBreakdown = [{
          customerPo: toValidObjectId(fgPoId || priceMatch?.customerPo),
          customerPoNumber: fgPoNumber || priceMatch?.customerPoNumber || "",
          customerName: fgCustName || priceMatch?.customerName || "",
          quantity: rawQty,
          currency: curr,
          originalRate: origRate,
          exchangeRate: exRate,
          rateInINR: inrRate,
          amountInINR: amtInINR
        }];
      }

      if (!mergedFgMap.has(itemKey)) {
        mergedFgMap.set(itemKey, {
          fgItem: resolvedFGId,
          fgItemName: fgName,
          fgItemCode: freshFG?.code || fgCode,
          description: fg.description || freshFG?.description || freshFG?.descriptions || freshFG?.specification || "",
          quantity: 0,
          unit: fg.unit || freshFG?.unit || "PCS",
          sellingPrice: Number(fg.sellingPrice) || 0,
          priceSource: fg.priceSource || "",
          poDeliveryDate: fgPoDate,
          targetDate: fgTargetDate,
          customerPo: fgPoId,
          customerPoNumber: fgPoNumber,
          customerName: fgCustName,
          bomId: toValidObjectId(fg.bomId || freshFG?.bomId),
          bomNumber: fg.bomNumber || (freshFG?.bom?.length > 0 ? `BOM-${freshFG.code || freshFG.name}` : undefined),
          sourceBreakdown: [],
          sourceCustomerPOs: [],
        });
      }

      const existing = mergedFgMap.get(itemKey);
      existing.quantity = parseFloat((existing.quantity + rawQty).toFixed(4));
      if (fg.priceSource === "Manual Override" && Number(fg.sellingPrice) >= 0) {
        existing.sellingPrice = Number(fg.sellingPrice);
        existing.priceSource = "Manual Override";
      }
      if (!existing.description && (fg.description || freshFG?.description)) {
        existing.description = fg.description || freshFG?.description || freshFG?.descriptions || freshFG?.specification || "";
      }
      if (!existing.bomId && (fg.bomId || freshFG?.bomId)) {
        existing.bomId = fg.bomId || freshFG?.bomId;
      }

      // Keep earliest targetDate & poDeliveryDate
      if (fgTargetDate) {
        if (!existing.targetDate || fgTargetDate < existing.targetDate) {
          existing.targetDate = fgTargetDate;
        }
      }
      if (fgPoDate) {
        if (!existing.poDeliveryDate || fgPoDate < existing.poDeliveryDate) {
          existing.poDeliveryDate = fgPoDate;
        }
      }

      // Append incoming breakdowns
      incomingBreakdown.forEach(b => {
        existing.sourceBreakdown.push(b);
        if (b.customerPoNumber && !existing.sourceCustomerPOs.includes(b.customerPoNumber)) {
          existing.sourceCustomerPOs.push(b.customerPoNumber);
        }
      });
      if (fgPoNumber && !existing.sourceCustomerPOs.includes(fgPoNumber)) {
        existing.sourceCustomerPOs.push(fgPoNumber);
      }
    }

    // Process merged FG items and explode BOM with merged gross quantities
    for (const fg of mergedFgMap.values()) {
      const fgQty = fg.quantity;
      const fgName = fg.fgItemName;
      const fgCode = fg.fgItemCode;
      const fgDesc = fg.description;
      const fgTargetDate = fg.targetDate;
      const fgId = fg.fgItem;
      const combinedPoNumbers = fg.sourceCustomerPOs.length > 0 ? fg.sourceCustomerPOs.join(", ") : fg.customerPoNumber;

      const bomDoc = findBOM(fgName, fgCode, fg.bomId, fgId);
      const nestedMaterials = [];

      // Explode nested tree passing combined Customer PO numbers for child traceability
      explodeItemTree(fgName, fgCode, fgQty, fgName, 1, nestedMaterials, fgId, fg.bomId, combinedPoNumbers);

      // Financial resolution for FG selling rate with multi-currency conversion to INR
      const totalAmountINR = fg.sourceBreakdown.reduce((s, b) => s + (Number(b.amountInINR) || 0), 0);
      const totalBreakdownQty = fg.sourceBreakdown.reduce((s, b) => s + (Number(b.quantity) || 0), 0);
      let unitSellingPrice = 0;
      let calculatedTotalPrice = 0;
      let resolvedPriceSource = fg.priceSource || "";
      let resolvedCurrency = "INR";
      let resolvedOriginalPrice = 0;
      let resolvedExchangeRate = 1;

      if (fg.priceSource === "Manual Override" && Number(fg.sellingPrice) > 0) {
        unitSellingPrice = Math.round(Number(fg.sellingPrice) * 100) / 100;
        calculatedTotalPrice = Math.round(fgQty * unitSellingPrice * 100) / 100;
        resolvedPriceSource = "Manual Override";
        resolvedCurrency = "INR";
        resolvedOriginalPrice = unitSellingPrice;
        resolvedExchangeRate = 1;
      } else if (totalAmountINR > 0 && fgQty > 0) {
        const effectiveDivisor = totalBreakdownQty > 0 ? totalBreakdownQty : fgQty;
        unitSellingPrice = Math.round((totalAmountINR / effectiveDivisor) * 100) / 100;
        calculatedTotalPrice = Math.abs(totalBreakdownQty - fgQty) < 0.001
          ? Math.round(totalAmountINR * 100) / 100
          : Math.round(fgQty * unitSellingPrice * 100) / 100;
        const uniqueCurrs = [...new Set(fg.sourceBreakdown.map(b => b.currency).filter(Boolean))];
        if (uniqueCurrs.length === 1 && uniqueCurrs[0] !== 'INR') {
          resolvedCurrency = uniqueCurrs[0];
          resolvedOriginalPrice = fg.sourceBreakdown[0].originalRate;
          resolvedExchangeRate = fg.sourceBreakdown[0].exchangeRate;
          resolvedPriceSource = `Customer PO (${uniqueCurrs[0]} @ ₹${resolvedExchangeRate})`;
        } else if (uniqueCurrs.length > 1) {
          resolvedCurrency = "MIXED";
          resolvedPriceSource = `Customer PO (Consolidated Multi-Currency: ${uniqueCurrs.join(', ')})`;
        } else {
          resolvedCurrency = "INR";
          resolvedOriginalPrice = unitSellingPrice;
          resolvedExchangeRate = 1;
          resolvedPriceSource = "Customer PO";
        }
      } else {
        const fallbackPrice = resolveFGSellingPrice(fgId, fgName, fgCode, fg.sellingPrice, fg.customerPo, fg.customerPoNumber);
        unitSellingPrice = fallbackPrice.sellingPrice;
        calculatedTotalPrice = Math.round(fgQty * unitSellingPrice * 100) / 100;
        resolvedPriceSource = fallbackPrice.priceSource;
        resolvedCurrency = fallbackPrice.currency || "INR";
        resolvedOriginalPrice = fallbackPrice.originalSellingPrice || unitSellingPrice;
        resolvedExchangeRate = fallbackPrice.exchangeRate || 1;
      }

      enrichedFgItems.push({
        fgItem: toValidObjectId(fgId),
        fgItemName: fgName,
        fgItemCode: fgCode,
        description: fgDesc,
        quantity: fgQty,
        unit: fg.unit || "PCS",
        sellingPrice: unitSellingPrice,
        totalPrice: calculatedTotalPrice,
        currency: resolvedCurrency,
        originalSellingPrice: resolvedOriginalPrice,
        exchangeRate: resolvedExchangeRate,
        priceSource: resolvedPriceSource,
        poDeliveryDate: fg.poDeliveryDate,
        targetDate: fgTargetDate,
        customerPo: toValidObjectId(fg.customerPo),
        customerPoNumber: combinedPoNumbers,
        customerName: fg.customerName,
        bomId: toValidObjectId(bomDoc?._id || fg.bomId),
        bomNumber: bomDoc?.bomNumber || fg.bomNumber || (nestedMaterials.length > 0 ? "BOM-Active" : "BOM-Auto"),
        sourceBreakdown: (fg.sourceBreakdown || []).map((b) => ({
          ...b,
          customerPo: toValidObjectId(b.customerPo),
        })),
        sourceCustomerPOs: fg.sourceCustomerPOs,
        nestedMaterials: nestedMaterials,
      });
    }

    const rmRequirements = Array.from(rmMap.values());
    const boRequirements = Array.from(boMap.values());
    const componentRequirements = Array.from(componentMap.values());
    const subAssemblyRequirements = Array.from(subAssemblyMap.values());
    const consumableRequirements = Array.from(consumableMap.values());

    // Financial Metrics Calculation
    let totalIncome = 0;
    enrichedFgItems.forEach((f) => {
      totalIncome += Number(f.totalPrice || 0);
    });

    let totalGrossMaterialCost = 0;
    let totalEstimatedExpense = 0;

    const populateReqPricing = (reqList) => {
      reqList.forEach((r) => {
        const rmBoObj = allRmBoItems.find(
          (item) =>
            (item._id && r.material && String(item._id) === String(r.material)) ||
            (r.materialCode && item.code && item.code.toLowerCase() === r.materialCode.toLowerCase()) ||
            (r.materialName && item.name && item.name.toLowerCase() === r.materialName.toLowerCase())
        );
        const pricing = resolveMaterialPrice(r.materialName, r.materialCode, r.material, rmBoObj, r.bomUnitPrice, r.itemType);
        r.unitCost = pricing.unitCost;
        r.costSource = pricing.costSource;
        if (pricing.preferredVendor) r.preferredVendor = pricing.preferredVendor;
        if (pricing.preferredVendorName) r.preferredVendorName = pricing.preferredVendorName;

        r.grossCost = Math.round(Number(r.requiredQuantity || 0) * r.unitCost * 100) / 100;
        r.shortageCost = Math.round(Number(r.shortage || 0) * r.unitCost * 100) / 100;

        totalGrossMaterialCost += r.grossCost;
        totalEstimatedExpense += r.shortageCost;
      });
    };

    populateReqPricing(rmRequirements);
    populateReqPricing(boRequirements);
    populateReqPricing(componentRequirements);
    populateReqPricing(consumableRequirements);

    // Also populate pricing on nestedMaterials inside enrichedFgItems and roll up per-FG RM/BOM cost
    enrichedFgItems.forEach((fg) => {
      let fgRmOnlyCost = 0;
      let fgBoOnlyCost = 0;
      const nList = Array.isArray(fg.nestedMaterials) ? fg.nestedMaterials : [];
      nList.forEach((nMat, idx) => {
        const pricing = resolveMaterialPrice(nMat.materialName, nMat.materialCode, nMat.material, undefined, nMat.bomUnitPrice, nMat.itemType);
        nMat.unitCost = pricing.unitCost;
        nMat.costSource = pricing.costSource;
        nMat.grossCost = Math.round(Number(nMat.totalRequired || 0) * pricing.unitCost * 100) / 100;
        nMat.shortageCost = Math.round(Number(nMat.shortage || 0) * pricing.unitCost * 100) / 100;

        const nextMat = nList[idx + 1];
        const isParentExploded = Boolean(nextMat && (Number(nextMat.level) || 1) > (Number(nMat.level) || 1));
        if (!isParentExploded) {
          const isBoLine = nMat.itemType === "BO" || String(nMat.itemType || "").toLowerCase().includes("bought");
          if (isBoLine) {
            fgBoOnlyCost += nMat.grossCost;
          } else {
            fgRmOnlyCost += nMat.grossCost;
          }
        }
      });

      const fgQty = Math.max(1, Number(fg.quantity) || 1);
      fg.rmOnlyCost = Math.round(fgRmOnlyCost * 100) / 100;
      fg.boOnlyCost = Math.round(fgBoOnlyCost * 100) / 100;
      fg.rmTotalCost = Math.round((fgRmOnlyCost + fgBoOnlyCost) * 100) / 100;
      fg.rmUnitCost = Math.round((fg.rmTotalCost / fgQty) * 100) / 100;
    });

    totalIncome = Math.round(totalIncome * 100) / 100;
    totalGrossMaterialCost = Math.round(totalGrossMaterialCost * 100) / 100;
    totalEstimatedExpense = Math.round(totalEstimatedExpense * 100) / 100;

    const projectedGrossProfit = Math.round((totalIncome - totalGrossMaterialCost) * 100) / 100;
    const projectedMarginPercentage = totalIncome > 0
      ? Math.round(((totalIncome - totalGrossMaterialCost) / totalIncome) * 10000) / 100
      : 0;

    const targetExpense = Math.max(0, Number(req.body.targetExpense || 0));
    let budgetStatus = "Unset";
    if (targetExpense > 0) {
      if (totalEstimatedExpense > targetExpense) {
        budgetStatus = "Over Budget";
      } else if (totalEstimatedExpense >= targetExpense * 0.85) {
        budgetStatus = "Near Limit";
      } else {
        budgetStatus = "Within Budget";
      }
    }

    const newPlan = await MRPPlan.create({
      company: companyId,
      mrpNumber,
      planName: String(planName || "").trim(),
      customerPoNumber: displayPoNumber,
      customerPo: resolvedCustomerPOs.length === 1 ? toValidObjectId(resolvedCustomerPOs[0].customerPo) : undefined,
      customerName: displayCustomerName,
      isConsolidated,
      customerPOs: resolvedCustomerPOs,
      poDate: poDate ? new Date(poDate) : (resolvedCustomerPOs[0]?.poDate || undefined),
      targetDate: targetDate ? new Date(targetDate) : (resolvedCustomerPOs[0]?.targetDate || undefined),
      remarks,
      planningMonth: planningMonth || "",
      status: "Planned",
      fgItems: enrichedFgItems,
      rmRequirements,
      boRequirements,
      componentRequirements,
      subAssemblyRequirements,
      consumableRequirements,
      totalIncome,
      totalGrossMaterialCost,
      totalEstimatedExpense,
      targetExpense,
      committedExpense: 0,
      actualReceivedExpense: 0,
      projectedGrossProfit,
      projectedMarginPercentage,
      budgetStatus,
      createdBy: req.user?.id || req.user?._id,
      createdByName: req.user?.name || req.user?.username || "Planner",
    });

    // Auto-update linked Customer POs and Delivery Schedules
    const updatePoDocPlanning = async (poDoc) => {
      if (!poDoc || !Array.isArray(poDoc.items)) return;

      let totalPoDemanded = 0;
      let totalPoPlanned = 0;

      poDoc.items.forEach((it) => {
        const itTotalDemanded = Number(it.quantity || 0);
        totalPoDemanded += itTotalDemanded;

        // Find matching FG rows in this MRP plan for this item
        const matchingFgRows = (enrichedFgItems || []).filter((fg) => {
          const matchesPo =
            (fg.customerPo && String(fg.customerPo) === String(poDoc._id)) ||
            (fg.customerPoNumber && fg.customerPoNumber === poDoc.poNumber) ||
            (Array.isArray(fg.sourceCustomerPOs) && fg.sourceCustomerPOs.includes(poDoc.poNumber));

          const fgMatches =
            (it.fgItem && fg.fgItem && String(it.fgItem) === String(fg.fgItem)) ||
            (it.productName && fg.fgItemName && it.productName.toLowerCase().trim() === fg.fgItemName.toLowerCase().trim()) ||
            (it.productCode && fg.fgItemCode && it.productCode.toLowerCase().trim() === fg.fgItemCode.toLowerCase().trim());

          return matchesPo && fgMatches;
        });

        const plannedByMonth = new Map();
        const qtyPlannedInThisRun = matchingFgRows.reduce((sum, fg) => {
          if (Array.isArray(fg.sourceBreakdown) && fg.sourceBreakdown.length > 0) {
            const poBreakdown = fg.sourceBreakdown.filter(
              (b) => String(b.customerPo) === String(poDoc._id) || b.customerPoNumber === poDoc.poNumber
            );
            if (poBreakdown.length > 0) {
              poBreakdown.forEach((b) => {
                if (b.monthKey && Number(b.quantity) > 0) {
                  plannedByMonth.set(b.monthKey, (plannedByMonth.get(b.monthKey) || 0) + Number(b.quantity));
                }
              });
              return sum + poBreakdown.reduce((bSum, b) => bSum + Number(b.quantity || 0), 0);
            }
          }
          return sum + Number(fg.quantity || 0);
        }, 0);

        if (Array.isArray(it.deliverySchedule) && it.deliverySchedule.length > 0) {
          if (matchingFgRows.length > 0 && qtyPlannedInThisRun > 0) {
            if (plannedByMonth.size > 0) {
              // Exact month-wise breakdown available (e.g. from Month-Wise Matrix)
              it.deliverySchedule.forEach((sched) => {
                const monthAddQty = Number(plannedByMonth.get(sched.monthKey) || 0);
                if (monthAddQty > 0) {
                  const schedDemanded = Number(sched.quantity || 0);
                  const prevPlanned = sched.plannedQuantity != null
                    ? Number(sched.plannedQuantity)
                    : (sched.isPlanned ? schedDemanded : 0);
                  const newPlanned = parseFloat((prevPlanned + monthAddQty).toFixed(4));
                  sched.plannedQuantity = newPlanned;

                  if (!Array.isArray(sched.linkedMrps)) sched.linkedMrps = [];
                  sched.linkedMrps.push({
                    mrpPlan: newPlan._id,
                    mrpNumber: newPlan.mrpNumber,
                    quantity: monthAddQty,
                    plannedAt: new Date()
                  });

                  sched.mrpPlan = newPlan._id;
                  sched.mrpNumber = newPlan.mrpNumber;
                  sched.isPlanned = sched.plannedQuantity >= schedDemanded && schedDemanded > 0;
                }
              });
            } else if (planningMonth && planningMonth !== "all") {
              // Single target planningMonth specified
              it.deliverySchedule.forEach((sched) => {
                if (sched.monthKey === planningMonth) {
                  const schedDemanded = Number(sched.quantity || 0);
                  const prevPlanned = sched.plannedQuantity != null
                    ? Number(sched.plannedQuantity)
                    : (sched.isPlanned ? schedDemanded : 0);
                  const addQty = qtyPlannedInThisRun > 0 ? qtyPlannedInThisRun : schedDemanded;
                  const newPlanned = parseFloat((prevPlanned + addQty).toFixed(4));
                  sched.plannedQuantity = newPlanned;

                  if (!Array.isArray(sched.linkedMrps)) sched.linkedMrps = [];
                  sched.linkedMrps.push({
                    mrpPlan: newPlan._id,
                    mrpNumber: newPlan.mrpNumber,
                    quantity: addQty,
                    plannedAt: new Date()
                  });

                  sched.mrpPlan = newPlan._id;
                  sched.mrpNumber = newPlan.mrpNumber;
                  sched.isPlanned = sched.plannedQuantity >= schedDemanded && schedDemanded > 0;
                }
              });
            } else {
              // Allocate qtyPlannedInThisRun sequentially across unfulfilled schedule rows instead of duplicating across all rows
              let remainingToAllocate = qtyPlannedInThisRun;
              it.deliverySchedule.forEach((sched) => {
                if (remainingToAllocate <= 0) return;
                const schedDemanded = Number(sched.quantity || 0);
                const prevPlanned = sched.plannedQuantity != null
                  ? Number(sched.plannedQuantity)
                  : (sched.isPlanned ? schedDemanded : 0);
                const unfulfilled = Math.max(0, schedDemanded - prevPlanned);
                const addQty = unfulfilled > 0 ? Math.min(remainingToAllocate, unfulfilled) : 0;
                if (addQty > 0) {
                  remainingToAllocate = parseFloat((remainingToAllocate - addQty).toFixed(4));
                  sched.plannedQuantity = parseFloat((prevPlanned + addQty).toFixed(4));

                  if (!Array.isArray(sched.linkedMrps)) sched.linkedMrps = [];
                  sched.linkedMrps.push({
                    mrpPlan: newPlan._id,
                    mrpNumber: newPlan.mrpNumber,
                    quantity: addQty,
                    plannedAt: new Date()
                  });

                  sched.mrpPlan = newPlan._id;
                  sched.mrpNumber = newPlan.mrpNumber;
                  sched.isPlanned = sched.plannedQuantity >= schedDemanded && schedDemanded > 0;
                }
              });
            }
          }

          it.deliverySchedule.forEach((sched) => {
            totalPoPlanned += Number(sched.plannedQuantity != null ? sched.plannedQuantity : (sched.isPlanned ? sched.quantity : 0)) || 0;
          });
        } else {
          // Line item without deliverySchedule
          const prevPlanned = it.plannedQuantity != null 
            ? Number(it.plannedQuantity) 
            : (poDoc.status === "MRP Done" ? itTotalDemanded : 0);
          if (matchingFgRows.length > 0 && qtyPlannedInThisRun > 0) {
            it.plannedQuantity = parseFloat((prevPlanned + qtyPlannedInThisRun).toFixed(4));

            if (!Array.isArray(it.linkedMrps)) it.linkedMrps = [];
            it.linkedMrps.push({
              mrpPlan: newPlan._id,
              mrpNumber: newPlan.mrpNumber,
              quantity: qtyPlannedInThisRun,
              plannedAt: new Date()
            });
          } else {
            it.plannedQuantity = prevPlanned;
          }

          totalPoPlanned += Number(it.plannedQuantity || 0);
        }
      });

      if (totalPoPlanned >= totalPoDemanded && totalPoDemanded > 0) {
        poDoc.status = "MRP Done";
      } else if (totalPoPlanned > 0) {
        poDoc.status = "Partially Planned";
      } else {
        poDoc.status = "Received";
      }

      poDoc.mrpPlan = newPlan._id;
      poDoc.mrpNumber = newPlan.mrpNumber;
      await poDoc.save();
    };

    const poIdsToUpdate = resolvedCustomerPOs
      .map((p) => p.customerPo)
      .filter((id) => id && mongoose.Types.ObjectId.isValid(id));

    if (poIdsToUpdate.length > 0) {
      try {
        const poDocs = await IncomingPO.find({
          company: companyId,
          _id: { $in: poIdsToUpdate },
        });

        for (const poDoc of poDocs) {
          await updatePoDocPlanning(poDoc);
        }
      } catch (poErr) {
        console.warn("Could not update IncomingPOs for MRP plan:", poErr);
      }
    } else if (customerPoNumber) {
      try {
        const poDoc = await IncomingPO.findOne({ company: companyId, poNumber: customerPoNumber });
        if (poDoc) {
          await updatePoDocPlanning(poDoc);
        }
      } catch (poErr) {
        console.warn("Could not update IncomingPO by poNumber:", poErr);
      }
    }

    res.status(201).json({
      success: true,
      message: "MRP Plan created successfully with RM & BO calculation",
      mrpPlan: newPlan,
    });
  } catch (error) {
    console.error("Error creating MRP plan:", error);
    res.status(500).json({ message: error.message || "Failed to create MRP plan" });
  }
};

export const getAllMRPPlans = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
    req.getModel("User", userSchema);
    req.getModel("BOM", bomSchema);
    req.getModel("FGItem", fgItemSchema);

    const companyId = getCompanyId(req);
    const { status, search } = req.query;

    const query = { company: companyId };
    if (status && status !== "All") {
      query.status = status;
    }
    if (search) {
      const s = search.trim();
      const escapedS = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      query.$or = [
        { mrpNumber: { $regex: escapedS, $options: "i" } },
        { customerPoNumber: { $regex: escapedS, $options: "i" } },
        { customerName: { $regex: escapedS, $options: "i" } },
        { "customerPOs.customerPoNumber": { $regex: escapedS, $options: "i" } },
        { "customerPOs.customerName": { $regex: escapedS, $options: "i" } },
        { "fgItems.fgItemName": { $regex: escapedS, $options: "i" } },
      ];
    }

    const mrpPlans = await MRPPlan.find(query)
      .populate("createdBy", "name username email")
      .populate("updatedBy", "name username email")
      .populate("fgItems.fgItem", "name code description descriptions specification unit sellingPrice category type bom")
      .populate("fgItems.bomId", "bomNumber productName productCode")
      .sort({ createdAt: -1 })
      .lean();

    const planIds = mrpPlans.map(p => p._id);
    const planNumbers = mrpPlans.map(p => p.mrpNumber).filter(Boolean);

    const extractPlanPoNumbers = (plan) => {
      const poNums = new Set();
      const addFromList = (list) => {
        (list || []).forEach(r => {
          if (r?.poNumber) {
            String(r.poNumber).split(',').map(s => s.trim()).filter(Boolean).forEach(n => poNums.add(n));
          }
        });
      };
      addFromList(plan.rmRequirements);
      addFromList(plan.boRequirements);
      addFromList(plan.componentRequirements);
      addFromList(plan.subAssemblyRequirements);
      addFromList(plan.consumableRequirements);
      (plan.fgItems || []).forEach(fg => addFromList(fg?.nestedMaterials));
      return Array.from(poNums);
    };

    const poNumToPlanIds = new Map();
    const allReqPoNumbers = new Set();
    mrpPlans.forEach(p => {
      const pIdStr = String(p._id);
      extractPlanPoNumbers(p).forEach(poNum => {
        allReqPoNumbers.add(poNum);
        if (!poNumToPlanIds.has(poNum)) poNumToPlanIds.set(poNum, new Set());
        poNumToPlanIds.get(poNum).add(pIdStr);
      });
    });

    const poOrClauses = [
      { mrpPlanId: { $in: planIds } },
      { mrpNumber: { $in: planNumbers } }
    ];
    if (allReqPoNumbers.size > 0) {
      poOrClauses.push({ poNumber: { $in: Array.from(allReqPoNumbers) } });
    }

    // Batch query linked POs for all plans (include subtotal/taxAmount/totalTax for Actual vs Tax vs With-Tax KPIs)
    const linkedPOs = await PurchaseOrder.find({
      company: companyId,
      $or: poOrClauses,
      status: { $nin: ["Cancelled"] }
    }).select("mrpPlanId mrpNumber poNumber status grandTotal totalAmount subtotal taxAmount totalTax").lean().catch(() => []);

    // Map from plan ID string -> Map<poId, { total, tax, actual }> to strictly deduplicate POs per plan
    const planUniquePOsMap = new Map();
    const planNumToId = new Map(mrpPlans.map(p => [p.mrpNumber, String(p._id)]));

    (linkedPOs || []).forEach(po => {
      const poIdStr = String(po._id);
      const total = Number(po.grandTotal != null ? po.grandTotal : (po.totalAmount != null ? po.totalAmount : 0)) || 0;
      const tax = Number(po.taxAmount != null ? po.taxAmount : (po.totalTax != null ? po.totalTax : 0)) || 0;
      const actual = po.subtotal != null && Number(po.subtotal) > 0 ? Number(po.subtotal) : Math.max(0, total - tax);
      
      const targetPlanIds = new Set();
      if (po.mrpPlanId) targetPlanIds.add(String(po.mrpPlanId));
      if (po.mrpNumber) {
        String(po.mrpNumber).split(',').map(s => s.trim()).filter(Boolean).forEach(mNum => {
          if (planNumToId.has(mNum)) targetPlanIds.add(planNumToId.get(mNum));
        });
      }
      if (po.poNumber && poNumToPlanIds.has(po.poNumber)) {
        poNumToPlanIds.get(po.poNumber).forEach(pId => targetPlanIds.add(pId));
      }

      targetPlanIds.forEach(pId => {
        if (!planUniquePOsMap.has(pId)) planUniquePOsMap.set(pId, new Map());
        planUniquePOsMap.get(pId).set(poIdStr, { total, tax, actual });
      });
    });

    // Batch query linked Purchase Bills for all plans (direct mrpPlanId/mrpNumber OR via linked PO)
    const planUniqueBillsMap = new Map(); // planId -> Map<billId, billSummary>
    try {
      const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
      const poIdToPlanIds = new Map();
      const poNumFromLinkedPOsToPlanIds = new Map();

      (linkedPOs || []).forEach(po => {
        const poIdStr = String(po._id);
        const targetPlanIds = new Set();
        if (po.mrpPlanId) targetPlanIds.add(String(po.mrpPlanId));
        if (po.mrpNumber) {
          String(po.mrpNumber).split(',').map(s => s.trim()).filter(Boolean).forEach(mNum => {
            if (planNumToId.has(mNum)) targetPlanIds.add(planNumToId.get(mNum));
          });
        }
        if (po.poNumber && poNumToPlanIds.has(po.poNumber)) {
          poNumToPlanIds.get(po.poNumber).forEach(pId => targetPlanIds.add(pId));
        }
        if (targetPlanIds.size > 0) {
          poIdToPlanIds.set(poIdStr, targetPlanIds);
          if (po.poNumber) {
            const k = String(po.poNumber).trim();
            if (!poNumFromLinkedPOsToPlanIds.has(k)) poNumFromLinkedPOsToPlanIds.set(k, new Set());
            targetPlanIds.forEach(pId => poNumFromLinkedPOsToPlanIds.get(k).add(pId));
          }
        }
      });

      const billOrClauses = [
        { mrpPlanId: { $in: planIds } },
        { mrpNumber: { $in: planNumbers } }
      ];
      const allLinkedPoIds = Array.from(poIdToPlanIds.keys());
      const allLinkedPoNums = Array.from(new Set([...allReqPoNumbers, ...poNumFromLinkedPOsToPlanIds.keys()]));
      if (allLinkedPoIds.length > 0) {
        billOrClauses.push({ poReference: { $in: allLinkedPoIds } });
        billOrClauses.push({ poReferences: { $in: allLinkedPoIds } });
      }
      if (allLinkedPoNums.length > 0) {
        billOrClauses.push({ poNumber: { $in: allLinkedPoNums } });
        billOrClauses.push({ poNumbers: { $in: allLinkedPoNums } });
      }

      const linkedBills = await PurchaseBill.find({
        company: companyId,
        $or: billOrClauses,
        status: { $ne: "Cancelled" }
      })
        .select("_id billNumber supplierInvoiceNumber date vendorName poReference poNumber poReferences poNumbers grnNumber subtotal taxAmount totalTax grandTotal paidAmount balanceAmount paymentStatus billType mrpPlanId mrpNumber")
        .sort({ date: -1 })
        .lean()
        .catch(() => []);

      (linkedBills || []).forEach(bill => {
        const billIdStr = String(bill._id);
        const targetPlanIds = new Set();
        if (bill.mrpPlanId) targetPlanIds.add(String(bill.mrpPlanId));
        if (bill.mrpNumber) {
          String(bill.mrpNumber).split(',').map(s => s.trim()).filter(Boolean).forEach(mNum => {
            if (planNumToId.has(mNum)) targetPlanIds.add(planNumToId.get(mNum));
          });
        }
        if (bill.poReference && poIdToPlanIds.has(String(bill.poReference))) {
          poIdToPlanIds.get(String(bill.poReference)).forEach(pId => targetPlanIds.add(pId));
        }
        (bill.poReferences || []).forEach(pr => {
          if (poIdToPlanIds.has(String(pr))) {
            poIdToPlanIds.get(String(pr)).forEach(pId => targetPlanIds.add(pId));
          }
        });
        const billPoNums = [
          ...(bill.poNumber ? String(bill.poNumber).split(',').map(s => s.trim()).filter(Boolean) : []),
          ...(Array.isArray(bill.poNumbers) ? bill.poNumbers.map(s => String(s || '').trim()).filter(Boolean) : []),
        ];
        billPoNums.forEach(pNum => {
          if (poNumToPlanIds.has(pNum)) poNumToPlanIds.get(pNum).forEach(pId => targetPlanIds.add(pId));
          if (poNumFromLinkedPOsToPlanIds.has(pNum)) poNumFromLinkedPOsToPlanIds.get(pNum).forEach(pId => targetPlanIds.add(pId));
        });

        targetPlanIds.forEach(pId => {
          if (!planUniqueBillsMap.has(pId)) planUniqueBillsMap.set(pId, new Map());
          planUniqueBillsMap.get(pId).set(billIdStr, bill);
        });
      });
    } catch (billErr) {
      console.warn("[getMRPPlans] Linked Purchase Bills lookup warning:", billErr.message);
    }

    // Resolve company time-lock policy for mrpPlan
    const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);
    const prefixDoc = await StorePrefix.findOne({ company: companyId }).lean() || await StorePrefix.findOne().lean();
    const policyHours = prefixDoc?.timeLockPolicies?.mrpPlan !== undefined && prefixDoc?.timeLockPolicies?.mrpPlan !== null
      ? Number(prefixDoc.timeLockPolicies.mrpPlan)
      : 24;

    const isPlaceholder = (n) => !n || n.toLowerCase().trim() === 'finished good' || n.toLowerCase().trim() === 'finish goods' || n.toLowerCase().trim() === 'finished goods' || n.toLowerCase().trim() === 'unspecified fg item';

    const computeFgLineBomCostsForPlan = (plan, fgItemsList) => {
      const reqCostMap = new Map();
      const registerReqCosts = (list, defaultType) => {
        (list || []).forEach(r => {
          const uCost = Number(r.unitCost || 0);
          if (uCost > 0) {
            const k1 = cleanStr(r.materialCode);
            const k2 = cleanStr(r.materialName);
            const k3 = r.material ? String(r.material?._id || r.material) : '';
            const typeKey = (r.itemType || defaultType || '').toLowerCase();
            [k1, k2, k3, k1 && typeKey ? `${typeKey}_${k1}` : '', k2 && typeKey ? `${typeKey}_${k2}` : ''].filter(Boolean).forEach(k => {
              if (!reqCostMap.has(k)) reqCostMap.set(k, uCost);
            });
          }
        });
      };
      registerReqCosts(plan.rmRequirements, 'rm');
      registerReqCosts(plan.boRequirements, 'bo');
      registerReqCosts(plan.componentRequirements, 'component');
      registerReqCosts(plan.consumableRequirements, 'consumable');

      return (fgItemsList || []).map(f => {
        let rmOnlyCost = Number(f.rmOnlyCost || 0);
        let boOnlyCost = Number(f.boOnlyCost || 0);
        let rmTotalCost = Number(f.rmTotalCost || 0);
        let rmUnitCost = Number(f.rmUnitCost || 0);
        const fgQty = Math.max(1, Number(f.quantity) || 1);

        const nList = Array.isArray(f.nestedMaterials) ? f.nestedMaterials.map(nm => ({ ...nm })) : [];
        if (nList.length > 0) {
          let calcRm = 0;
          let calcBo = 0;
          for (let idx = 0; idx < nList.length; idx++) {
            const nMat = nList[idx];
            let uCost = Number(nMat.unitCost || 0);
            if (uCost <= 0) {
              const tKey = (nMat.itemType || '').toLowerCase();
              const cKey = cleanStr(nMat.materialCode);
              const nKey = cleanStr(nMat.materialName);
              uCost = (tKey && cKey && reqCostMap.get(`${tKey}_${cKey}`)) ||
                      (tKey && nKey && reqCostMap.get(`${tKey}_${nKey}`)) ||
                      (cKey && reqCostMap.get(cKey)) ||
                      (nKey && reqCostMap.get(nKey)) || 0;
              if (uCost > 0) {
                nMat.unitCost = uCost;
                nMat.grossCost = Math.round(Number(nMat.totalRequired || 0) * uCost * 100) / 100;
              }
            }
            const gCost = Number(nMat.grossCost || 0) || Math.round(Number(nMat.totalRequired || 0) * uCost * 100) / 100;
            const nextMat = nList[idx + 1];
            const isParentExploded = Boolean(nextMat && Number(nextMat.level || 1) > Number(nMat.level || 1));
            if (!isParentExploded) {
              if (nMat.itemType === 'BO') {
                calcBo += gCost;
              } else {
                calcRm += gCost;
              }
            }
          }
          if (rmTotalCost <= 0 && (calcRm + calcBo) > 0) {
            rmOnlyCost = Math.round(calcRm * 100) / 100;
            boOnlyCost = Math.round(calcBo * 100) / 100;
            rmTotalCost = Math.round((calcRm + calcBo) * 100) / 100;
            rmUnitCost = Math.round((rmTotalCost / fgQty) * 100) / 100;
          }
        } else if (rmTotalCost <= 0 && (fgItemsList || []).length === 1) {
          // Single-FG plan fallback if nestedMaterials was not populated
          const sumRm = (plan.rmRequirements || []).reduce((s, r) => s + Number(r.grossCost || (Number(r.requiredQuantity || 0) * Number(r.unitCost || 0)) || 0), 0);
          const sumBo = (plan.boRequirements || []).reduce((s, b) => s + Number(b.grossCost || (Number(b.requiredQuantity || 0) * Number(b.unitCost || 0)) || 0), 0);
          if ((sumRm + sumBo) > 0) {
            rmOnlyCost = Math.round(sumRm * 100) / 100;
            boOnlyCost = Math.round(sumBo * 100) / 100;
            rmTotalCost = Math.round((sumRm + sumBo) * 100) / 100;
            rmUnitCost = Math.round((rmTotalCost / fgQty) * 100) / 100;
          }
        }

        return {
          ...f,
          nestedMaterials: nList,
          rmOnlyCost,
          boOnlyCost,
          rmTotalCost,
          rmUnitCost
        };
      });
    };

    const enrichedPlans = mrpPlans.map(p => {
      const cleanFgItems = computeFgLineBomCostsForPlan(p, (p.fgItems || []).map(f => {
        const masterFG = f.fgItem && typeof f.fgItem === 'object' ? f.fgItem : null;
        const resolvedName = masterFG?.name || (!isPlaceholder(f.fgItemName) ? f.fgItemName : '') || masterFG?.code || (f.fgItemCode ? `Item ${f.fgItemCode}` : '') || 'FG Item';
        const resolvedDesc = f.description || masterFG?.description || masterFG?.descriptions || masterFG?.specification || '';
        return {
          ...f,
          fgItemName: resolvedName,
          description: resolvedDesc
        };
      }));

      const planObj = {
        ...p,
        fgItems: cleanFgItems
      };

      const planLinkedMap = planUniquePOsMap.get(String(p._id));
      const poCount = planLinkedMap ? planLinkedMap.size : 0;
      let sumAmt = 0;
      let sumPoActual = 0;
      let sumPoTax = 0;
      const planPoIdSet = new Set();
      if (planLinkedMap) {
        for (const [poIdKey, poFin] of planLinkedMap.entries()) {
          planPoIdSet.add(String(poIdKey));
          sumAmt += Number(poFin?.total || 0);
          sumPoActual += Number(poFin?.actual || 0);
          sumPoTax += Number(poFin?.tax || 0);
        }
      }
      const poCommittedExpense = Math.round(sumAmt * 100) / 100;
      const poActualExpense = Math.round(sumPoActual * 100) / 100;
      const poTaxAmount = Math.round(sumPoTax * 100) / 100;

      // Build set of PO numbers belonging to this plan so bills already covered by a linked PO are not double-counted
      const planPoNumSet = new Set(extractPlanPoNumbers(p).map(s => String(s).trim().toLowerCase()));
      (linkedPOs || []).forEach(po => {
        if (planPoIdSet.has(String(po._id)) && po.poNumber) {
          planPoNumSet.add(String(po.poNumber).trim().toLowerCase());
        }
      });

      const billsMapForPlan = planUniqueBillsMap.get(String(p._id));
      const planLinkedBills = billsMapForPlan ? Array.from(billsMapForPlan.values()) : [];
      const linkedBillCount = planLinkedBills.length;
      const totalBilledAmount = Math.round(
        planLinkedBills.reduce((s, b) => s + (Number(b.grandTotal) || 0), 0) * 100
      ) / 100;
      const billedTaxAmount = Math.round(
        planLinkedBills.reduce((s, b) => s + (Number(b.taxAmount ?? b.totalTax ?? 0) || 0), 0) * 100
      ) / 100;
      const billedActualAmount = Math.round(
        planLinkedBills.reduce((s, b) => {
          const gt = Number(b.grandTotal) || 0;
          const tx = Number(b.taxAmount ?? b.totalTax ?? 0) || 0;
          const sub = b.subtotal != null && Number(b.subtotal) > 0 ? Number(b.subtotal) : Math.max(0, gt - tx);
          return s + sub;
        }, 0) * 100
      ) / 100;
      const totalBillPaidAmount = Math.round(
        planLinkedBills.reduce((s, b) => s + (Number(b.paidAmount) || 0), 0) * 100
      ) / 100;

      // Direct bills not already tied to a counted PO in this MRP (prevents double-counting PO + its Bill)
      let directBillsAmtRaw = 0;
      let directBillsActualRaw = 0;
      let directBillsTaxRaw = 0;
      planLinkedBills.forEach(b => {
        const refs = [
          ...(b.poReference ? [String(b.poReference)] : []),
          ...(Array.isArray(b.poReferences) ? b.poReferences.map(String) : []),
        ];
        const nums = [
          ...(b.poNumber ? String(b.poNumber).split(',').map(x => x.trim().toLowerCase()).filter(Boolean) : []),
          ...(Array.isArray(b.poNumbers) ? b.poNumbers.map(x => String(x || '').trim().toLowerCase()).filter(Boolean) : []),
        ];
        const coveredByPlanPo =
          refs.some(r => planPoIdSet.has(r)) ||
          nums.some(n => planPoNumSet.has(n));
        if (!coveredByPlanPo) {
          const gt = Number(b.grandTotal) || 0;
          const tx = Number(b.taxAmount ?? b.totalTax ?? 0) || 0;
          const sub = b.subtotal != null && Number(b.subtotal) > 0 ? Number(b.subtotal) : Math.max(0, gt - tx);
          directBillsAmtRaw += gt;
          directBillsActualRaw += sub;
          directBillsTaxRaw += tx;
        }
      });
      const directBillsAmount = Math.round(directBillsAmtRaw * 100) / 100;

      const liveCommitted = Math.round((poCommittedExpense + directBillsAmount) * 100) / 100;
      const committedActualExpense = Math.round((poActualExpense + directBillsActualRaw) * 100) / 100;
      const committedTaxAmount = Math.round((poTaxAmount + directBillsTaxRaw) * 100) / 100;
      const targetExpense = Number(p.targetExpense || 0);
      const estimatedExp = Number(p.totalEstimatedExpense || 0);

      let dynamicBudgetStatus = p.budgetStatus || "Unset";
      if (targetExpense > 0) {
        const effectiveExpense = liveCommitted > 0 ? liveCommitted : estimatedExp;
        if (effectiveExpense > targetExpense) {
          dynamicBudgetStatus = "Over Budget";
        } else if (effectiveExpense >= targetExpense * 0.85) {
          dynamicBudgetStatus = "Near Limit";
        } else {
          dynamicBudgetStatus = "Within Budget";
        }
      }

      const hasActiveReqs = (p.rmRequirements || []).some(r => r.status === 'PO Raised' || (r.orderedQuantity && r.orderedQuantity > 0) || (r.receivedQuantity && r.receivedQuantity > 0)) ||
        (p.boRequirements || []).some(b => b.status === 'PO Raised' || (b.orderedQuantity && b.orderedQuantity > 0) || (b.receivedQuantity && b.receivedQuantity > 0)) ||
        (p.fgItems || []).some(f => (f.receivedQuantity && f.receivedQuantity > 0));
      const isProductionActive = p.status !== 'Planned' || p.ppcStatus === 'Sent';
      
      const hasTransactions = poCount > 0 || linkedBillCount > 0 || hasActiveReqs || isProductionActive;
      const createdAtMs = new Date(p.createdAt || Date.now()).getTime();

      let isExpired = false;
      if (policyHours === -1) {
        isExpired = false;
      } else if (policyHours <= 0) {
        isExpired = true;
      } else {
        isExpired = (Date.now() - createdAtMs) > (policyHours * 60 * 60 * 1000);
      }

      return {
        ...planObj,
        poCommittedExpense,
        poActualExpense,
        poTaxAmount,
        directBillsAmount,
        committedExpense: liveCommitted,
        committedActualExpense,
        committedTaxAmount,
        budgetStatus: dynamicBudgetStatus,
        linkedPOCount: poCount,
        linkedBillCount,
        totalBilledAmount,
        billedActualAmount,
        billedTaxAmount,
        totalBillPaidAmount,
        hasTransactions,
        policyHours,
        is24hExpired: isExpired,
        isTimeLockExpired: isExpired,
        isClosed: p.status === 'Completed' || p.status === 'Cancelled',
        canEdit: !isExpired && p.status !== 'Completed' && p.status !== 'Cancelled',
        canDelete: !isExpired && !hasTransactions,
        createdByName: p.createdByName || p.createdBy?.name || p.createdBy?.username || p.createdBy?.email || "Planner",
        updatedByName: p.updatedByName || p.updatedBy?.name || p.updatedBy?.username || p.updatedBy?.email || ""
      };
    });

    res.status(200).json({
      success: true,
      count: enrichedPlans.length,
      mrpPlans: enrichedPlans,
    });
  } catch (error) {
    console.error("Error fetching MRP plans:", error);
    res.status(500).json({ message: error.message || "Failed to fetch MRP plans" });
  }
};

export const getMRPPlanById = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
    req.getModel("User", userSchema);
    req.getModel("BOM", bomSchema);
    req.getModel("FGItem", fgItemSchema);
    req.getModel("RawMaterial", rawMaterialSchema);
    req.getModel("BoughtOut", boughtOutSchema);
    req.getModel("RmBoItem", rmBoItemSchema);
    req.getModel("Vendor", vendorSchema);

    const companyId = getCompanyId(req);
    const { id } = req.params;

    const mrpPlan = await MRPPlan.findOne({ _id: id, company: companyId })
      .populate("createdBy", "name username email")
      .populate("updatedBy", "name username email")
      .populate("editHistory.updatedBy", "name username email")
      .populate("fgItems.fgItem", "name code description descriptions specification unit sellingPrice category type bom")
      .populate("fgItems.bomId")
      .populate("rmRequirements.material", "name code unit category descriptions description specification")
      .populate("boRequirements.material", "name code unit category descriptions description specification");

    if (!mrpPlan) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    const reqPoNums = new Set();
    const collectPoNums = (list) => {
      (list || []).forEach(r => {
        if (r?.poNumber) {
          String(r.poNumber).split(',').map(s => s.trim()).filter(Boolean).forEach(n => reqPoNums.add(n));
        }
      });
    };
    collectPoNums(mrpPlan.rmRequirements);
    collectPoNums(mrpPlan.boRequirements);
    collectPoNums(mrpPlan.componentRequirements);
    collectPoNums(mrpPlan.subAssemblyRequirements);
    collectPoNums(mrpPlan.consumableRequirements);
    (mrpPlan.fgItems || []).forEach(fg => collectPoNums(fg?.nestedMaterials));

    const escapedMrpNum = String(mrpPlan.mrpNumber || "").replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const singlePlanOrClauses = [
      { mrpPlanId: id },
      { mrpNumber: mrpPlan.mrpNumber }
    ];
    if (escapedMrpNum) {
      singlePlanOrClauses.push({ mrpNumber: { $regex: `(^|,\\s*)${escapedMrpNum}(\\s*,|$)`, $options: "i" } });
    }
    if (reqPoNums.size > 0) {
      singlePlanOrClauses.push({ poNumber: { $in: Array.from(reqPoNums) } });
    }

    const linkedPOs = await PurchaseOrder.find({
      company: companyId,
      $or: singlePlanOrClauses,
      status: { $nin: ["Cancelled"] }
    })
      .populate("vendor", "name code gst phone email")
      .populate("items.material", "name code unit category descriptions description specification")
      .sort({ createdAt: -1 })
      .lean()
      .catch(() => []);

    const linkedPOCount = linkedPOs.length;
    const committedExpense = Math.round(
      linkedPOs.reduce((sum, po) => {
        const amt = Number(po.grandTotal != null ? po.grandTotal : (po.totalAmount != null ? po.totalAmount : 0)) || 0;
        return sum + amt;
      }, 0) * 100
    ) / 100;

    // Fetch linked Purchase Bills (direct mrpPlanId/mrpNumber OR via any linked PO)
    let linkedBills = [];
    try {
      const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
      const billOr = [
        { mrpPlanId: mrpPlan._id },
        { mrpNumber: mrpPlan.mrpNumber }
      ];
      if (escapedMrpNum) {
        billOr.push({ mrpNumber: { $regex: `(^|,\\s*)${escapedMrpNum}(\\s*,|$)`, $options: "i" } });
      }
      const linkedPoIds = linkedPOs.map(po => String(po._id)).filter(Boolean);
      const linkedPoNums = Array.from(new Set([
        ...reqPoNums,
        ...linkedPOs.map(po => String(po.poNumber || "").trim()).filter(Boolean)
      ]));
      if (linkedPoIds.length > 0) {
        billOr.push({ poReference: { $in: linkedPoIds } });
        billOr.push({ poReferences: { $in: linkedPoIds } });
      }
      if (linkedPoNums.length > 0) {
        billOr.push({ poNumber: { $in: linkedPoNums } });
        billOr.push({ poNumbers: { $in: linkedPoNums } });
      }

      linkedBills = await PurchaseBill.find({
        company: companyId,
        $or: billOr,
        status: { $ne: "Cancelled" }
      })
        .populate("vendor", "name code gst phone email")
        .sort({ date: -1, createdAt: -1 })
        .lean()
        .catch(() => []);
    } catch (billErr) {
      console.warn("[getMRPPlanById] Linked Purchase Bills lookup warning:", billErr.message);
    }

    const linkedBillCount = linkedBills.length;
    const totalBilledAmount = Math.round(
      linkedBills.reduce((sum, b) => sum + (Number(b.grandTotal) || 0), 0) * 100
    ) / 100;
    const totalBillPaidAmount = Math.round(
      linkedBills.reduce((sum, b) => sum + (Number(b.paidAmount) || 0), 0) * 100
    ) / 100;

    const poCommittedExpense = committedExpense;
    const singlePlanPoIdSet = new Set(linkedPOs.map(po => String(po._id)).filter(Boolean));
    const singlePlanPoNumSet = new Set([
      ...Array.from(reqPoNums).map(x => String(x).trim().toLowerCase()),
      ...linkedPOs.map(po => String(po.poNumber || "").trim().toLowerCase()).filter(Boolean)
    ]);
    const directBillsAmount = Math.round(
      linkedBills.reduce((sum, b) => {
        const refs = [
          ...(b.poReference ? [String(b.poReference)] : []),
          ...(Array.isArray(b.poReferences) ? b.poReferences.map(String) : []),
        ];
        const nums = [
          ...(b.poNumber ? String(b.poNumber).split(',').map(x => x.trim().toLowerCase()).filter(Boolean) : []),
          ...(Array.isArray(b.poNumbers) ? b.poNumbers.map(x => String(x || '').trim().toLowerCase()).filter(Boolean) : []),
        ];
        const coveredByPlanPo =
          refs.some(r => singlePlanPoIdSet.has(r)) ||
          nums.some(n => singlePlanPoNumSet.has(n));
        return coveredByPlanPo ? sum : sum + (Number(b.grandTotal) || 0);
      }, 0) * 100
    ) / 100;
    const combinedCommittedExpense = Math.round((poCommittedExpense + directBillsAmount) * 100) / 100;

    const targetExpense = Number(mrpPlan.targetExpense || 0);
    const estimatedExp = Number(mrpPlan.totalEstimatedExpense || 0);

    let dynamicBudgetStatus = mrpPlan.budgetStatus || "Unset";
    if (targetExpense > 0) {
      const effectiveExpense = combinedCommittedExpense > 0 ? combinedCommittedExpense : estimatedExp;
      if (effectiveExpense > targetExpense) {
        dynamicBudgetStatus = "Over Budget";
      } else if (effectiveExpense >= targetExpense * 0.85) {
        dynamicBudgetStatus = "Near Limit";
      } else {
        dynamicBudgetStatus = "Within Budget";
      }
    }

    const hasActiveReqs = (mrpPlan.rmRequirements || []).some(r => r.status === 'PO Raised' || (r.orderedQuantity && r.orderedQuantity > 0) || (r.receivedQuantity && r.receivedQuantity > 0)) ||
      (mrpPlan.boRequirements || []).some(b => b.status === 'PO Raised' || (b.orderedQuantity && b.orderedQuantity > 0) || (b.receivedQuantity && b.receivedQuantity > 0)) ||
      (mrpPlan.fgItems || []).some(f => (f.receivedQuantity && f.receivedQuantity > 0));
    const isProductionActive = mrpPlan.status !== 'Planned' || mrpPlan.ppcStatus === 'Sent';

    const hasTransactions = linkedPOCount > 0 || hasActiveReqs || isProductionActive;
    const createdAtMs = new Date(mrpPlan.createdAt || Date.now()).getTime();

    // Resolve company time-lock policy for mrpPlan
    const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);
    const prefixDoc = await StorePrefix.findOne();
    const policyHours = prefixDoc?.timeLockPolicies?.mrpPlan !== undefined && prefixDoc?.timeLockPolicies?.mrpPlan !== null
      ? Number(prefixDoc.timeLockPolicies.mrpPlan)
      : 24;

    let isExpired = false;
    if (policyHours === -1) {
      isExpired = false;
    } else if (policyHours <= 0) {
      isExpired = true;
    } else {
      isExpired = (Date.now() - createdAtMs) > (policyHours * 60 * 60 * 1000);
    }

    // Check if any FGItem or BOM was modified after this plan's last creation or BOM sync
    let isBOMOutdated = Boolean(mrpPlan.isBOMOutdated);
    if (!isBOMOutdated) {
      const planBOMTimestamp = mrpPlan.bomSyncedAt
        ? new Date(mrpPlan.bomSyncedAt).getTime()
        : new Date(mrpPlan.updatedAt || mrpPlan.createdAt).getTime();

      const FGItem = req.getModel("FGItem", fgItemSchema);
      const fgItemIds = (mrpPlan.fgItems || []).map(f => f.fgItem?._id || f.fgItem).filter(Boolean);
      if (fgItemIds.length > 0) {
        const freshFGs = await FGItem.find({ company: companyId, _id: { $in: fgItemIds } }).select("updatedAt").lean();
        for (const fg of freshFGs) {
          if (fg.updatedAt && new Date(fg.updatedAt).getTime() > planBOMTimestamp + 1000) {
            isBOMOutdated = true;
            break;
          }
        }
      }
    }

    const planObj = mrpPlan.toObject ? mrpPlan.toObject() : mrpPlan;

    // Sanitize FG items to ensure master catalog name, technical descriptions, and per-line BOM costs are populated
    const isPlaceholderFG = (n) => !n || n.toLowerCase().trim() === 'finished good' || n.toLowerCase().trim() === 'finish goods' || n.toLowerCase().trim() === 'finished goods' || n.toLowerCase().trim() === 'unspecified fg item';
    const reqCostMap = new Map();
    const registerReqCosts = (list, defaultType) => {
      (list || []).forEach(r => {
        const uCost = Number(r.unitCost || 0);
        if (uCost > 0) {
          const k1 = cleanStr(r.materialCode);
          const k2 = cleanStr(r.materialName);
          const k3 = r.material ? String(r.material?._id || r.material) : '';
          const typeKey = (r.itemType || defaultType || '').toLowerCase();
          [k1, k2, k3, k1 && typeKey ? `${typeKey}_${k1}` : '', k2 && typeKey ? `${typeKey}_${k2}` : ''].filter(Boolean).forEach(k => {
            if (!reqCostMap.has(k)) reqCostMap.set(k, uCost);
          });
        }
      });
    };
    registerReqCosts(planObj.rmRequirements, 'rm');
    registerReqCosts(planObj.boRequirements, 'bo');
    registerReqCosts(planObj.componentRequirements, 'component');
    registerReqCosts(planObj.consumableRequirements, 'consumable');

    planObj.fgItems = (planObj.fgItems || []).map(f => {
      const masterFG = f.fgItem && typeof f.fgItem === 'object' ? f.fgItem : null;
      const resolvedName = masterFG?.name || (!isPlaceholderFG(f.fgItemName) ? f.fgItemName : '') || masterFG?.code || (f.fgItemCode ? `Item ${f.fgItemCode}` : '') || 'FG Item';
      const resolvedDesc = f.description || masterFG?.description || masterFG?.descriptions || masterFG?.specification || '';

      let rmOnlyCost = Number(f.rmOnlyCost || 0);
      let boOnlyCost = Number(f.boOnlyCost || 0);
      let rmTotalCost = Number(f.rmTotalCost || 0);
      let rmUnitCost = Number(f.rmUnitCost || 0);
      const fgQty = Math.max(1, Number(f.quantity) || 1);

      const nList = Array.isArray(f.nestedMaterials) ? f.nestedMaterials.map(nm => ({ ...nm })) : [];
      if (nList.length > 0) {
        let calcRm = 0;
        let calcBo = 0;
        for (let idx = 0; idx < nList.length; idx++) {
          const nMat = nList[idx];
          let uCost = Number(nMat.unitCost || 0);
          if (uCost <= 0) {
            const tKey = (nMat.itemType || '').toLowerCase();
            const cKey = cleanStr(nMat.materialCode);
            const nKey = cleanStr(nMat.materialName);
            uCost = (tKey && cKey && reqCostMap.get(`${tKey}_${cKey}`)) ||
                    (tKey && nKey && reqCostMap.get(`${tKey}_${nKey}`)) ||
                    (cKey && reqCostMap.get(cKey)) ||
                    (nKey && reqCostMap.get(nKey)) || 0;
            if (uCost > 0) {
              nMat.unitCost = uCost;
              nMat.grossCost = Math.round(Number(nMat.totalRequired || 0) * uCost * 100) / 100;
            }
          }
          const gCost = Number(nMat.grossCost || 0) || Math.round(Number(nMat.totalRequired || 0) * uCost * 100) / 100;
          const nextMat = nList[idx + 1];
          const isParentExploded = Boolean(nextMat && Number(nextMat.level || 1) > Number(nMat.level || 1));
          if (!isParentExploded) {
            if (nMat.itemType === 'BO') {
              calcBo += gCost;
            } else {
              calcRm += gCost;
            }
          }
        }
        if (rmTotalCost <= 0 && (calcRm + calcBo) > 0) {
          rmOnlyCost = Math.round(calcRm * 100) / 100;
          boOnlyCost = Math.round(calcBo * 100) / 100;
          rmTotalCost = Math.round((calcRm + calcBo) * 100) / 100;
          rmUnitCost = Math.round((rmTotalCost / fgQty) * 100) / 100;
        }
      } else if (rmTotalCost <= 0 && (planObj.fgItems || []).length === 1) {
        const sumRm = (planObj.rmRequirements || []).reduce((s, r) => s + Number(r.grossCost || (Number(r.requiredQuantity || 0) * Number(r.unitCost || 0)) || 0), 0);
        const sumBo = (planObj.boRequirements || []).reduce((s, b) => s + Number(b.grossCost || (Number(b.requiredQuantity || 0) * Number(b.unitCost || 0)) || 0), 0);
        if ((sumRm + sumBo) > 0) {
          rmOnlyCost = Math.round(sumRm * 100) / 100;
          boOnlyCost = Math.round(sumBo * 100) / 100;
          rmTotalCost = Math.round((sumRm + sumBo) * 100) / 100;
          rmUnitCost = Math.round((rmTotalCost / fgQty) * 100) / 100;
        }
      }

      return {
        ...f,
        fgItemName: resolvedName,
        description: resolvedDesc,
        nestedMaterials: nList,
        rmOnlyCost,
        boOnlyCost,
        rmTotalCost,
        rmUnitCost
      };
    });

    res.status(200).json({
      success: true,
      mrpPlan: {
        ...planObj,
        poCommittedExpense,
        directBillsAmount,
        committedExpense: combinedCommittedExpense,
        budgetStatus: dynamicBudgetStatus,
        linkedPOCount,
        linkedPOs,
        linkedBillCount,
        linkedBills,
        totalBilledAmount,
        totalBillPaidAmount,
        hasTransactions,
        policyHours,
        is24hExpired: isExpired,
        isTimeLockExpired: isExpired,
        isClosed: p.status === 'Completed' || p.status === 'Cancelled',
        canEdit: !isExpired && p.status !== 'Completed' && p.status !== 'Cancelled',
        canDelete: !isExpired && !hasTransactions,
        isBOMOutdated,
        createdByName: mrpPlan.createdByName || mrpPlan.createdBy?.name || mrpPlan.createdBy?.username || mrpPlan.createdBy?.email || "Planner",
        updatedByName: mrpPlan.updatedByName || mrpPlan.updatedBy?.name || mrpPlan.updatedBy?.username || mrpPlan.updatedBy?.email || ""
      },
    });
  } catch (error) {
    console.error("Error fetching MRP plan:", error);
    res.status(500).json({ message: error.message || "Failed to fetch MRP plan" });
  }
};

export const deleteMRPPlan = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;

    const plan = await MRPPlan.findOne({ _id: id, company: companyId });
    if (!plan) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    // 1. Check Dynamic Time Lock Policy (Master > Store Settings)
    const lockCheck = await checkTimeLockGovernance(req, 'mrpPlan', plan.createdAt, 'delete');
    if (!lockCheck.allowed) {
      return res.status(403).json({
        success: false,
        message: lockCheck.message
      });
    }

    // 2. Check for ANY linked downstream transactions (strictly block deletion once any transaction exists)
    const PurchaseBill = req.getModel("PurchaseBill", purchaseBillSchema);
    const MaterialRequest = req.getModel("MaterialRequest", materialRequestSchema);
    const MaterialIssue = req.getModel("MaterialIssue", materialIssueSchema);
    const JobWork = req.getModel("JobWork", jobWorkSchema);
    const FGGRN = req.getModel("FGGRN", fgGRNSchema);

    const mrpLinkQuery = { company: companyId, $or: [{ mrpPlanId: id }, { mrpPlan: id }, { mrpNumber: plan.mrpNumber }] };
    const [linkedPOCount, linkedBillCount, linkedReqCount, linkedIssueCount, linkedJwCount, linkedFgGrnCount] = await Promise.all([
      PurchaseOrder.countDocuments({ company: companyId, $or: [{ mrpPlanId: id }, { mrpNumber: plan.mrpNumber }] }).catch(() => 0),
      PurchaseBill.countDocuments({ company: companyId, $or: [{ mrpPlanId: id }, { mrpNumber: plan.mrpNumber }] }).catch(() => 0),
      MaterialRequest.countDocuments(mrpLinkQuery).catch(() => 0),
      MaterialIssue.countDocuments(mrpLinkQuery).catch(() => 0),
      JobWork.countDocuments(mrpLinkQuery).catch(() => 0),
      FGGRN.countDocuments({ company: companyId, $or: [{ mrpPlanId: id }, { mrpPlan: id }, { mrpNumber: plan.mrpNumber }] }).catch(() => 0),
    ]);

    const hasActiveRequirements = 
      (plan.rmRequirements || []).some(r => r.status === 'PO Raised' || (r.orderedQuantity && r.orderedQuantity > 0) || (r.receivedQuantity && r.receivedQuantity > 0)) ||
      (plan.boRequirements || []).some(b => b.status === 'PO Raised' || (b.orderedQuantity && b.orderedQuantity > 0) || (b.receivedQuantity && b.receivedQuantity > 0)) ||
      (plan.fgItems || []).some(f => (f.receivedQuantity && f.receivedQuantity > 0));

    const isProductionStarted = plan.status !== 'Planned' || plan.ppcStatus === 'Sent';
    const totalDownstreamCount = linkedPOCount + linkedBillCount + linkedReqCount + linkedIssueCount + linkedJwCount + linkedFgGrnCount;

    if (totalDownstreamCount > 0 || hasActiveRequirements || isProductionStarted) {
      const reasons = [];
      if (linkedPOCount > 0) reasons.push(`${linkedPOCount} Purchase Order(s)`);
      if (linkedBillCount > 0) reasons.push(`${linkedBillCount} Purchase Bill(s)`);
      if (linkedReqCount > 0) reasons.push(`${linkedReqCount} Material Request(s)`);
      if (linkedIssueCount > 0) reasons.push(`${linkedIssueCount} Material Issue(s)`);
      if (linkedJwCount > 0) reasons.push(`${linkedJwCount} Job Work Challan(s)`);
      if (linkedFgGrnCount > 0) reasons.push(`${linkedFgGrnCount} FG GRN(s)`);
      const detail = reasons.length > 0 ? reasons.join(", ") : "downstream procurement or production operations";
      return res.status(400).json({
        success: false,
        message: `Cannot delete MRP Plan ${plan.mrpNumber}: Active transactions (${detail}) are linked to this plan.`
      });
    }

    // 3. Unlock and rollback planned quantities on all linked IncomingPOs if any
    const poIdsToUnlock = [];
    if (plan.customerPo) {
      poIdsToUnlock.push(plan.customerPo);
    }
    if (Array.isArray(plan.customerPOs)) {
      plan.customerPOs.forEach((p) => {
        if (p.customerPo) poIdsToUnlock.push(p.customerPo);
      });
    }
    (plan.fgItems || []).forEach((f) => {
      if (f.customerPo) poIdsToUnlock.push(f.customerPo);
      if (Array.isArray(f.sourceBreakdown)) {
        f.sourceBreakdown.forEach((b) => {
          if (b.customerPo) poIdsToUnlock.push(b.customerPo);
        });
      }
    });

    if (poIdsToUnlock.length > 0 || plan.customerPoNumber) {
      try {
        const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
        const validUnlockIds = poIdsToUnlock.filter((pid) => pid && mongoose.Types.ObjectId.isValid(pid));
        const poNums = plan.customerPoNumber
          ? String(plan.customerPoNumber).split(",").map((s) => s.trim()).filter(Boolean)
          : [];
        const poDocs = await IncomingPO.find({
          company: companyId,
          $or: [
            validUnlockIds.length > 0 ? { _id: { $in: validUnlockIds } } : null,
            poNums.length > 0 ? { poNumber: { $in: poNums } } : null
          ].filter(Boolean)
        });

        for (const poDoc of poDocs) {
          let totalPoDemanded = 0;
          let totalPoPlanned = 0;

          (poDoc.items || []).forEach((it) => {
            const itDemanded = Number(it.quantity || 0);
            totalPoDemanded += itDemanded;

            if (Array.isArray(it.deliverySchedule) && it.deliverySchedule.length > 0) {
              it.deliverySchedule.forEach((sched) => {
                const schedDemanded = Number(sched.quantity || 0);
                if (Array.isArray(sched.linkedMrps) && sched.linkedMrps.length > 0) {
                  let removedQty = 0;
                  sched.linkedMrps = sched.linkedMrps.filter((lm) => {
                    const isDeletedPlan =
                      (lm.mrpPlan && String(lm.mrpPlan) === String(plan._id)) ||
                      (lm.mrpNumber && lm.mrpNumber === plan.mrpNumber);
                    if (isDeletedPlan) {
                      removedQty += Number(lm.quantity || 0);
                    }
                    return !isDeletedPlan;
                  });
                  if (removedQty > 0) {
                    sched.plannedQuantity = Math.max(0, parseFloat(((Number(sched.plannedQuantity) || 0) - removedQty).toFixed(4)));
                  } else if (
                    (sched.mrpPlan && String(sched.mrpPlan) === String(plan._id)) ||
                    (sched.mrpNumber && sched.mrpNumber === plan.mrpNumber)
                  ) {
                    const remainingSum = sched.linkedMrps.reduce((s, lm) => s + Number(lm.quantity || 0), 0);
                    sched.plannedQuantity = parseFloat(remainingSum.toFixed(4));
                  }
                  const lastRemaining = sched.linkedMrps[sched.linkedMrps.length - 1];
                  sched.mrpPlan = lastRemaining?.mrpPlan || null;
                  sched.mrpNumber = lastRemaining?.mrpNumber || null;
                } else if (
                  (sched.mrpPlan && String(sched.mrpPlan) === String(plan._id)) ||
                  (sched.mrpNumber && sched.mrpNumber === plan.mrpNumber)
                ) {
                  sched.plannedQuantity = 0;
                  sched.mrpPlan = null;
                  sched.mrpNumber = null;
                }
                sched.isPlanned = Number(sched.plannedQuantity || 0) >= schedDemanded && schedDemanded > 0;
                totalPoPlanned += Number(sched.plannedQuantity || 0);
              });
            } else {
              if (Array.isArray(it.linkedMrps) && it.linkedMrps.length > 0) {
                let removedQty = 0;
                it.linkedMrps = it.linkedMrps.filter((lm) => {
                  const isDeletedPlan =
                    (lm.mrpPlan && String(lm.mrpPlan) === String(plan._id)) ||
                    (lm.mrpNumber && lm.mrpNumber === plan.mrpNumber);
                  if (isDeletedPlan) {
                    removedQty += Number(lm.quantity || 0);
                  }
                  return !isDeletedPlan;
                });
                if (removedQty > 0) {
                  it.plannedQuantity = Math.max(0, parseFloat(((Number(it.plannedQuantity) || 0) - removedQty).toFixed(4)));
                } else {
                  const remainingSum = it.linkedMrps.reduce((s, lm) => s + Number(lm.quantity || 0), 0);
                  it.plannedQuantity = parseFloat(remainingSum.toFixed(4));
                }
              } else if (
                (poDoc.mrpPlan && String(poDoc.mrpPlan) === String(plan._id)) ||
                (poDoc.mrpNumber && poDoc.mrpNumber === plan.mrpNumber)
              ) {
                it.plannedQuantity = 0;
              }
              totalPoPlanned += Number(it.plannedQuantity || 0);
            }
          });

          if (
            (poDoc.mrpPlan && String(poDoc.mrpPlan) === String(plan._id)) ||
            (poDoc.mrpNumber && poDoc.mrpNumber === plan.mrpNumber)
          ) {
            poDoc.mrpPlan = null;
            poDoc.mrpNumber = null;
          }

          if (totalPoPlanned >= totalPoDemanded && totalPoDemanded > 0) {
            poDoc.status = "MRP Done";
          } else if (totalPoPlanned > 0) {
            poDoc.status = "Partially Planned";
          } else {
            poDoc.status = "Accepted";
          }

          await poDoc.save();
        }
      } catch (poErr) {
        console.warn("Could not unlock linked IncomingPOs:", poErr);
      }
    }

    await MRPPlan.deleteOne({ _id: id });

    res.status(200).json({
      success: true,
      message: `MRP Plan ${plan.mrpNumber} deleted successfully`,
    });
  } catch (error) {
    console.error("Error deleting MRP plan:", error);
    res.status(500).json({ message: error.message || "Failed to delete MRP plan" });
  }
};

export const updateMRPPlan = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;
    const userName = req.user?.name || req.user?.username || req.user?.email || 'Planner';

    const plan = await MRPPlan.findOne({ _id: id, company: companyId });
    if (!plan) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    // 1. Check Dynamic Time Lock Policy (Master > Store Settings — applies to Edit as well, e.g. Unlimited or 24h)
    const lockCheck = await checkTimeLockGovernance(req, 'mrpPlan', plan.createdAt, 'edit');
    if (!lockCheck.allowed) {
      return res.status(403).json({
        success: false,
        message: lockCheck.message
      });
    }

    // 2. Keep Completed / Cancelled plans read-only so closed historical records cannot drift
    if (plan.status === 'Completed' || plan.status === 'Cancelled') {
      return res.status(400).json({
        success: false,
        message: `Cannot edit MRP Plan ${plan.mrpNumber}: Plan is already ${plan.status}.`
      });
    }

    // Check linked PO count strictly for audit logging (editing is allowed after PO as long as time policy permits)
    const linkedPOCount = await PurchaseOrder.countDocuments({
      company: companyId,
      $or: [{ mrpPlanId: id }, { mrpNumber: plan.mrpNumber }]
    }).catch(() => 0);

    const { planName, customerName, customerPoNumber, poDate, targetDate, remarks, fgItems } = req.body;

    // 3. FG GRN Receipt Protection:
    //    - Never allow removing an FG item that already has receivedQuantity > 0
    //    - Never allow reducing an FG item's quantity below its receivedQuantity
    //    - Preserve existing receivedQuantity on edited fgItems so recalculateMRPWithLatestBOM never resets it to 0
    let safeFgItems = Array.isArray(fgItems) && fgItems.length > 0 ? fgItems.map((f) => ({ ...f })) : null;
    if (safeFgItems && Array.isArray(plan.fgItems) && plan.fgItems.length > 0) {
      const matchExistingFg = (incoming, existing) => {
        const incId = incoming.fgItem?._id ? String(incoming.fgItem._id) : String(incoming.fgItem || "").trim();
        const extId = existing.fgItem?._id ? String(existing.fgItem._id) : String(existing.fgItem || "").trim();
        if (incId && extId && incId === extId) return true;
        const incName = cleanStr(incoming.fgItemName || incoming.fgItem?.name);
        const extName = cleanStr(existing.fgItemName || existing.fgItem?.name);
        return Boolean(incName && extName && incName === extName);
      };

      const usedIncomingIdx = new Set();
      for (const existingFg of plan.fgItems) {
        const rcvd = Number(existingFg.receivedQuantity || 0);
        const matchedIdx = safeFgItems.findIndex((inc, i) => !usedIncomingIdx.has(i) && matchExistingFg(inc, existingFg));

        if (rcvd > 0) {
          const fgLabel = existingFg.fgItemName || existingFg.fgItem?.name || "Finished Good";
          if (matchedIdx === -1) {
            return res.status(400).json({
              success: false,
              message: `Cannot remove "${fgLabel}" from MRP Plan ${plan.mrpNumber} because ${rcvd} ${existingFg.unit || 'PCS'} has already been received via FG GRN.`
            });
          }
          const newQty = Number(safeFgItems[matchedIdx].quantity || 0);
          if (newQty < rcvd) {
            return res.status(400).json({
              success: false,
              message: `Cannot reduce "${fgLabel}" quantity to ${newQty} because ${rcvd} ${existingFg.unit || 'PCS'} has already been received via FG GRN.`
            });
          }
        }

        if (matchedIdx !== -1) {
          usedIncomingIdx.add(matchedIdx);
          safeFgItems[matchedIdx].receivedQuantity = rcvd;
        }
      }
    }

    if (planName !== undefined) plan.planName = String(planName || "").trim();
    if (customerName !== undefined) plan.customerName = customerName;
    if (customerPoNumber !== undefined) plan.customerPoNumber = customerPoNumber;
    if (poDate !== undefined) plan.poDate = poDate ? new Date(poDate) : plan.poDate;
    if (targetDate !== undefined) plan.targetDate = targetDate ? new Date(targetDate) : plan.targetDate;
    if (remarks !== undefined) plan.remarks = remarks;

    // Recalculate BOM requirements & re-link active PO commitments with the shared multi-level explosion engine
    const recalcOptions = {};
    if (safeFgItems && safeFgItems.length > 0) {
      recalcOptions.fgItems = safeFgItems;
    }
    if (req.body.customMaterialPrices && typeof req.body.customMaterialPrices === "object") {
      recalcOptions.customMaterialPrices = req.body.customMaterialPrices;
    }
    await recalculateMRPWithLatestBOM(plan, req, recalcOptions);

    if (req.body.targetExpense !== undefined) {
      plan.targetExpense = Math.max(0, Number(req.body.targetExpense));
    }

    if (plan.targetExpense > 0) {
      const effectiveSpent = (plan.committedExpense || 0) > 0 ? plan.committedExpense : (plan.totalEstimatedExpense || 0);
      if (effectiveSpent > plan.targetExpense) {
        plan.budgetStatus = "Over Budget";
      } else if (effectiveSpent >= plan.targetExpense * 0.85) {
        plan.budgetStatus = "Near Limit";
      } else {
        plan.budgetStatus = "Within Budget";
      }
    } else {
      plan.budgetStatus = "Unset";
    }

    plan.updatedBy = req.user?.id || req.user?._id;
    plan.updatedByName = userName;
    plan.updatedAt = new Date();
    if (!Array.isArray(plan.editHistory)) plan.editHistory = [];
    plan.editHistory.push({
      updatedBy: req.user?.id || req.user?._id,
      updatedByName: userName,
      updatedAt: new Date(),
      action: linkedPOCount > 0 ? `Edited MRP Demand Plan (Post-PO: ${linkedPOCount} linked POs)` : "Edited MRP Demand Plan",
      remarks: remarks || "Updated Finished Goods / Plan Parameters"
    });

    await plan.save();

    // 4. Safely reconcile linked Customer PO (IncomingPO) plannedQuantity when FG quantities changed
    if (safeFgItems && (plan.customerPo || (Array.isArray(plan.customerPOs) && plan.customerPOs.length > 0))) {
      try {
        const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
        const poIds = new Set();
        if (plan.customerPo && mongoose.Types.ObjectId.isValid(plan.customerPo)) poIds.add(String(plan.customerPo));
        (plan.customerPOs || []).forEach((p) => {
          if (p.customerPo && mongoose.Types.ObjectId.isValid(p.customerPo)) poIds.add(String(p.customerPo));
        });
        if (poIds.size > 0) {
          const poDocs = await IncomingPO.find({ company: companyId, _id: { $in: Array.from(poIds) } });
          for (const poDoc of poDocs) {
            let totalDemanded = 0;
            let totalPlanned = 0;
            (poDoc.items || []).forEach((it) => {
              const demanded = Number(it.quantity || 0);
              totalDemanded += demanded;
              const matchedFg = (plan.fgItems || []).find((f) => {
                const fId = f.fgItem?._id ? String(f.fgItem._id) : String(f.fgItem || "");
                const itId = it.fgItem?._id ? String(it.fgItem._id) : String(it.fgItem || "");
                if (fId && itId && fId === itId) return true;
                return cleanStr(f.fgItemName) && cleanStr(f.fgItemName) === cleanStr(it.fgItemName || it.itemName);
              });
              if (matchedFg && Array.isArray(it.linkedMrps) && it.linkedMrps.length > 0) {
                const entry = it.linkedMrps.find(
                  (lm) => (lm.mrpPlan && String(lm.mrpPlan) === String(plan._id)) || lm.mrpNumber === plan.mrpNumber
                );
                if (entry) {
                  entry.quantity = Number(matchedFg.quantity || 0);
                  it.plannedQuantity = it.linkedMrps.reduce((s, lm) => s + Number(lm.quantity || 0), 0);
                }
              }
              totalPlanned += Number(it.plannedQuantity || 0);
            });
            if (totalDemanded > 0 && poDoc.status !== "Completed" && poDoc.status !== "Cancelled") {
              if (totalPlanned >= totalDemanded) poDoc.status = "MRP Done";
              else if (totalPlanned > 0) poDoc.status = "Partially Planned";
            }
            await poDoc.save();
          }
        }
      } catch (reconcileErr) {
        console.warn("Non-blocking IncomingPO plannedQuantity reconcile warning:", reconcileErr.message);
      }
    }

    res.status(200).json({
      success: true,
      message: `MRP Plan ${plan.mrpNumber} updated successfully`,
      mrpPlan: plan
    });
  } catch (error) {
    console.error("Error updating MRP plan:", error);
    res.status(500).json({ message: error.message || "Failed to update MRP plan" });
  }
};

/**
 * Always-editable MRP Plan Name endpoint.
 * Intentionally bypasses 24h time-lock and linked-transaction locks so planners can
 * name or rename any MRP Demand Plan at any time without affecting procurement or WIP.
 */
export const updateMRPPlanName = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;
    const userName = req.user?.name || req.user?.username || req.user?.email || "Planner";
    const nextName = String(req.body?.planName ?? "").trim();

    const plan = await MRPPlan.findOne({ _id: id, company: companyId });
    if (!plan) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    const prevName = plan.planName || "";
    plan.planName = nextName;
    plan.updatedBy = req.user?.id || req.user?._id;
    plan.updatedByName = userName;
    plan.updatedAt = new Date();

    if (!Array.isArray(plan.editHistory)) plan.editHistory = [];
    plan.editHistory.push({
      updatedBy: req.user?.id || req.user?._id,
      updatedByName: userName,
      updatedAt: new Date(),
      action: "Renamed MRP Plan",
      remarks: prevName ? `Renamed from "${prevName}" to "${nextName || "(Cleared)"}"` : `Named MRP Plan "${nextName || "(Cleared)"}"`
    });

    await plan.save();

    res.status(200).json({
      success: true,
      message: nextName ? `MRP Plan renamed to "${nextName}"` : `MRP Plan name cleared`,
      mrpPlan: plan
    });
  } catch (error) {
    console.error("Error renaming MRP plan:", error);
    res.status(500).json({ message: error.message || "Failed to rename MRP plan" });
  }
};

export const updateMRPTargetExpense = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;
    const { targetExpense, remarks } = req.body;

    const plan = await MRPPlan.findOne({ _id: id, company: companyId });
    if (!plan) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    const newTarget = Math.max(0, Number(targetExpense) || 0);
    plan.targetExpense = newTarget;

    // Calculate live committed expense from linked POs
    const linkedPOs = await PurchaseOrder.find({
      company: companyId,
      $or: [{ mrpPlanId: id }, { mrpNumber: plan.mrpNumber }]
    }).select("grandTotal totalAmount").lean().catch(() => []);

    const committedExpense = Math.round(
      linkedPOs.reduce((sum, po) => {
        const amt = Number(po.grandTotal != null ? po.grandTotal : (po.totalAmount != null ? po.totalAmount : 0)) || 0;
        return sum + amt;
      }, 0) * 100
    ) / 100;

    plan.committedExpense = committedExpense;

    if (newTarget > 0) {
      const effectiveExpense = committedExpense > 0 ? committedExpense : Number(plan.totalEstimatedExpense || 0);
      if (effectiveExpense > newTarget) {
        plan.budgetStatus = "Over Budget";
      } else if (effectiveExpense >= newTarget * 0.85) {
        plan.budgetStatus = "Near Limit";
      } else {
        plan.budgetStatus = "Within Budget";
      }
    } else {
      plan.budgetStatus = "Unset";
    }

    plan.updatedBy = req.user?.id || req.user?._id;
    plan.updatedByName = req.user?.name || req.user?.username || "Planner";
    if (!Array.isArray(plan.editHistory)) plan.editHistory = [];
    plan.editHistory.push({
      updatedBy: req.user?.id || req.user?._id,
      updatedByName: plan.updatedByName,
      updatedAt: new Date(),
      action: "Updated Target Budget",
      remarks: remarks || `Target expense set to ₹${newTarget.toLocaleString('en-IN')}`
    });

    await plan.save();

    res.status(200).json({
      success: true,
      message: `Target expense updated to ₹${newTarget.toLocaleString('en-IN')}`,
      mrpPlan: plan
    });
  } catch (error) {
    console.error("Error updating MRP target expense:", error);
    res.status(500).json({ message: error.message || "Failed to update target expense" });
  }
};

export const updateMRPPlanStatus = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const companyId = getCompanyId(req);
    const { id } = req.params;
    const { status } = req.body;

    const updateFields = { status };
    if (status === "Completed") {
      updateFields.completedAt = new Date();
    } else {
      updateFields.completedAt = null;
    }

    const editHistoryEntry = {
      updatedBy: req.user?.id || req.user?._id,
      updatedByName: req.user?.name || req.user?.username || "User",
      updatedAt: new Date(),
      action: "Status Updated",
      remarks: req.body.remarks || `MRP plan status changed to '${status}'`
    };

    const updated = await MRPPlan.findOneAndUpdate(
      { _id: id, company: companyId },
      { 
        $set: updateFields,
        $push: { editHistory: editHistoryEntry }
      },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({ message: "MRP Plan not found" });
    }

    res.status(200).json({
      success: true,
      message: `MRP Plan status updated to ${status}`,
      mrpPlan: updated,
    });
  } catch (error) {
    console.error("Error updating MRP plan status:", error);
    res.status(500).json({ message: error.message || "Failed to update MRP plan status" });
  }
};

export const updateMRPRequirementItemStatus = async (req, res) => {
  try {
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const companyId = getCompanyId(req);
    const { items = [], status = "RFQ Raised", planId, poNumber, rfqNumber } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "Items list is required" });
    }

    const clean = (s) => (s || "").toString().trim().toLowerCase();
    const updatedPlanIds = new Set();

    // Expand items: unpack sourceCutSizes from bucket items so underlying cut sizes get updated
    const expandedItems = [];
    for (const it of items) {
      expandedItems.push(it);
      if (Array.isArray(it.sourceCutSizes) && it.sourceCutSizes.length > 0) {
        const csStatus = it.status || status;
        it.sourceCutSizes.forEach(cs => {
          const csMrp = (Array.isArray(cs.mrpSources) && cs.mrpSources[0]) || {};
          expandedItems.push({
            planId: cs.planId || csMrp.mrpId || csMrp.mrpPlanId || it.planId,
            mrpNumber: cs.mrpNumber || csMrp.mrpNumber || it.mrpNumber || it.sourceMRP,
            materialId: cs.sourceItemId || cs.materialId,
            materialName: cs.sourceItemName || cs.materialName,
            materialCode: cs.sourceItemCode || cs.materialCode,
            status: csStatus,
            poNumber: cs.poNumber || it.poNumber || poNumber,
            rfqNumber: cs.rfqNumber || it.rfqNumber || rfqNumber
          });
        });
      }
    }

    for (const it of expandedItems) {
      const targetPlanId = it.planId || planId;
      const targetMrpNo = it.mrpNumber || it.sourceMRP;
      const targetMatId = it.materialId || it.material;
      const targetMatName = clean(it.materialName);
      const targetMatCode = clean(it.materialCode);
      const newStatus = it.status || status;
      const curPoNumber = it.poNumber || poNumber || "";
      const curRfqNumber = it.rfqNumber || rfqNumber || "";

      if (!targetPlanId && !targetMrpNo) {
        // Strict MRP isolation: never update all company plans without an explicit MRP plan identifier.
        // Unscoped updates contaminate other MRP plans with foreign PO/RFQ numbers.
        continue;
      }

      const planQuery = { company: companyId };
      if (targetPlanId) {
        planQuery._id = targetPlanId;
      } else if (targetMrpNo) {
        planQuery.mrpNumber = targetMrpNo;
      }

      const matchingPlans = await MRPPlan.find(planQuery);

      for (const plan of matchingPlans) {
        let changed = false;

        // Check rmRequirements
        if (Array.isArray(plan.rmRequirements)) {
          plan.rmRequirements.forEach((r) => {
            const mId = r.material?._id || r.material;
            const matches =
              (targetMatId && mId && mId.toString() === targetMatId.toString()) ||
              (targetMatCode && r.materialCode && clean(r.materialCode) === targetMatCode) ||
              (targetMatName && r.materialName && clean(r.materialName) === targetMatName);
            if (matches) {
              r.status = newStatus;
              if (curPoNumber) r.poNumber = curPoNumber;
              if (curRfqNumber) r.rfqNumber = curRfqNumber;
              changed = true;
            }
          });
        }

        // Check boRequirements
        if (Array.isArray(plan.boRequirements)) {
          plan.boRequirements.forEach((b) => {
            const mId = b.material?._id || b.material;
            const matches =
              (targetMatId && mId && mId.toString() === targetMatId.toString()) ||
              (targetMatCode && b.materialCode && clean(b.materialCode) === targetMatCode) ||
              (targetMatName && b.materialName && clean(b.materialName) === targetMatName);
            if (matches) {
              b.status = newStatus;
              if (curPoNumber) b.poNumber = curPoNumber;
              if (curRfqNumber) b.rfqNumber = curRfqNumber;
              changed = true;
            }
          });
        }

        // Check consumableRequirements
        if (Array.isArray(plan.consumableRequirements)) {
          plan.consumableRequirements.forEach((c) => {
            const matches =
              (targetMatCode && c.materialCode && clean(c.materialCode) === targetMatCode) ||
              (targetMatName && c.materialName && clean(c.materialName) === targetMatName);
            if (matches) {
              c.status = newStatus;
              if (curPoNumber) c.poNumber = curPoNumber;
              if (curRfqNumber) c.rfqNumber = curRfqNumber;
              changed = true;
            }
          });
        }

        // Check nestedMaterials in fgItems
        if (Array.isArray(plan.fgItems)) {
          plan.fgItems.forEach((fg) => {
            if (Array.isArray(fg.nestedMaterials)) {
              fg.nestedMaterials.forEach((n) => {
                const matches =
                  (targetMatCode && n.materialCode && clean(n.materialCode) === targetMatCode) ||
                  (targetMatName && n.materialName && clean(n.materialName) === targetMatName);
                if (matches) {
                  n.status = newStatus;
                  if (curPoNumber) n.poNumber = curPoNumber;
                  if (curRfqNumber) n.rfqNumber = curRfqNumber;
                  changed = true;
                }
              });
            }
          });
        }

        if (changed) {
          if (plan.status === "Planned" || plan.status === "Draft") {
            plan.status = "In Procurement";
          }
          await plan.save();
          updatedPlanIds.add(plan._id.toString());
        }
      }
    }

    res.status(200).json({
      success: true,
      message: `Updated procurement status to '${status}' across ${updatedPlanIds.size} MRP plan(s)`,
      updatedPlansCount: updatedPlanIds.size,
    });
  } catch (error) {
    console.error("Error updating MRP requirement item status:", error);
    res.status(500).json({ message: error.message || "Failed to update item status" });
  }
};

/**
 * Preview MRP BOM Budget:
 * Calculates total RM and BO costs for given Finished Goods items based on Vendor Price List & valuations
 */
export const previewMRPBOMBudget = async (req, res) => {
  try {
    const companyId = getCompanyId(req);
    const { fgItems, customMaterialPrices } = req.body;

    const customPriceMap = new Map();
    if (customMaterialPrices && typeof customMaterialPrices === "object") {
      Object.entries(customMaterialPrices).forEach(([k, v]) => {
        const num = Number(v);
        if (k && !isNaN(num) && num >= 0) {
          customPriceMap.set(String(k).trim(), num);
          customPriceMap.set(cleanStr(k), num);
          customPriceMap.set(cleanKey(k), num);
        }
      });
    }

    if (!Array.isArray(fgItems) || fgItems.length === 0) {
      return res.status(200).json({
        success: true,
        data: {
          totalRmCost: 0,
          totalBoCost: 0,
          totalBOMCost: 0,
          rmCount: 0,
          boCount: 0,
          rmItems: [],
          boItems: []
        }
      });
    }

    // Load models
    const Inventory = req.getModel("Inventory", inventorySchema);
    const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
    const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
    const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
    const BOM = req.getModel("BOM", bomSchema);
    const FGItem = req.getModel("FGItem", fgItemSchema);
    const VendorPriceList = req.getModel("VendorPriceList", vendorPriceListSchema);

    // Parallel fetch cached collections for company
    const [
      allInventories,
      allRmBoItems,
      allRawMaterials,
      allBoughtOuts,
      allBOMs,
      allFGItems,
      allPriceLists
    ] = await Promise.all([
      Inventory.find({ company: companyId }),
      RmBoItem.find({ company: companyId }).populate("categoryId"),
      RawMaterial.find({ company: companyId }).populate("categoryId"),
      BoughtOut.find({ company: companyId }).populate("categoryId"),
      BOM.find({ company: companyId }),
      FGItem.find({ company: companyId }),
      VendorPriceList.find({ company: companyId })
        .populate("vendor", "name code")
        .populate("createdBy", "name firstName lastName username email")
        .populate("updatedBy", "name firstName lastName username email")
        .lean()
        .catch(() => [])
    ]);

    // Fast Vendor Price List lookup map (supporting Dual-UOM secondary unit pricing & full Price List metadata)
    const vendorPriceMap = new Map();
    (allPriceLists || []).forEach((vpl) => {
      const vendorId = vpl.vendor?._id || vpl.vendor;
      const vendorName = vpl.vendor?.name || vpl.vendorName || "Vendor";
      const rawMatId = (vpl.material?._id || vpl.material)?.toString();
      const updatedAt = new Date(vpl.updatedAt || vpl.createdAt || 0).getTime();
      const resolveUName = (u) => {
        if (!u || typeof u !== "object") return "";
        const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
        return full || u.name || u.username || u.email || "";
      };
      const updatedByName = vpl.updatedByName || resolveUName(vpl.updatedBy) || vpl.createdByName || resolveUName(vpl.createdBy) || "";
      const updatedAtDate = vpl.updatedAt || vpl.createdAt || null;

      const addPriceEntry = (keys, rate, isPref, isSec = false, pUnit = "") => {
        const entry = {
          priceListId: vpl._id ? String(vpl._id) : undefined,
          vendorId: vendorId ? String(vendorId) : undefined,
          vendorName,
          rate: Number(rate) || 0,
          taxRate: vpl.taxRate !== undefined ? Number(vpl.taxRate) : 18,
          isPreferred: Boolean(isPref),
          isSecondaryUnit: Boolean(isSec),
          pricingUnit: String(pUnit || "").trim().toUpperCase(),
          remarks: vpl.remarks || "",
          updatedByName,
          updatedAtDate,
          updatedAt
        };
        keys.filter(Boolean).forEach((k) => {
          if (!vendorPriceMap.has(k)) vendorPriceMap.set(k, []);
          vendorPriceMap.get(k).push(entry);
        });
      };

      if (vpl.material || rawMatId) {
        const mat = vpl.material;
        const resolvedMasterMat = rawMatId
          ? (allRawMaterials.find(r => String(r._id) === rawMatId) ||
             allBoughtOuts.find(r => String(r._id) === rawMatId) ||
             allRmBoItems.find(r => String(r._id) === rawMatId))
          : null;
        const matName = (typeof mat === 'object' ? (mat.name || mat.materialName || "") : "") || resolvedMasterMat?.name || "";
        const matCode = (typeof mat === 'object' ? (mat.code || mat.materialCode || "") : "") || resolvedMasterMat?.code || "";
        const keys = [
          rawMatId,
          cleanStr(matName),
          cleanStr(matCode),
          cleanKey(matName),
          cleanKey(matCode),
        ];
        addPriceEntry(keys, vpl.price, vpl.isPreferred, vpl.isSecondaryUnit, vpl.pricingUnit);
      }

      if (Array.isArray(vpl.items)) {
        vpl.items.forEach((vItem) => {
          const vName = cleanStr(vItem.materialName || vItem.itemName);
          const vCode = cleanStr(vItem.materialCode || vItem.itemCode);
          const keys = [vName, vCode, cleanKey(vName), cleanKey(vCode)];
          addPriceEntry(
            keys,
            vItem.rate || vItem.unitPrice || 0,
            vItem.isPreferred || vpl.isPreferred,
            vItem.isSecondaryUnit || vpl.isSecondaryUnit,
            vItem.pricingUnit || vpl.pricingUnit
          );
        });
      }
    });

    // Material Cost Resolver: checks Custom Override > VendorPriceList preferred rate > latest/lowest rate > inventory unitPrice > BOM unitPrice > Master (RM / BO / RmBoItem) rate
    const resolveMaterialPrice = (name, code, matId, rmBoObj, bomUnitPrice = 0, itemType = '') => {
      const tLowerHint = String(itemType || '').toLowerCase().includes('bo') ? 'bo' : 'rm';
      const typeHint = String(itemType || '').toLowerCase();
      const rawMatObj = typeHint !== 'bo' && typeHint !== 'boughtout'
        ? allRawMaterials.find(r => (matId && String(r._id) === String(matId)) || (code && r.code && r.code.toLowerCase() === code.toLowerCase()) || (name && r.name && r.name.toLowerCase() === name.toLowerCase()))
        : null;
      const boObj = typeHint !== 'rm' && typeHint !== 'rawmaterial'
        ? allBoughtOuts.find(r => (matId && String(r._id) === String(matId)) || (code && r.code && r.code.toLowerCase() === code.toLowerCase()) || (name && r.name && r.name.toLowerCase() === name.toLowerCase()))
        : null;
      const inv = allInventories.find(
        (i) =>
          (code && i.materialCode && i.materialCode.toLowerCase() === code.toLowerCase()) ||
          (name && i.materialName && i.materialName.toLowerCase() === name.toLowerCase())
      );
      const masterDoc = (typeHint.includes('bo') ? (boObj || rmBoObj || rawMatObj) : (rawMatObj || rmBoObj || boObj));
      const hasSec = Boolean(masterDoc?.hasSecondaryUnit || inv?.hasSecondaryUnit || (masterDoc?.secondaryUnit && Number(masterDoc?.conversionFactor) > 0));
      const secUnit = String(masterDoc?.secondaryUnit || inv?.secondaryUnit || "").trim().toUpperCase();
      const convFactor = Number(masterDoc?.conversionFactor || inv?.conversionFactor || 1);
      const baseUnit = masterDoc?.unit || inv?.unit || "";

      const candidateIds = [matId, rawMatObj?._id, boObj?._id, rmBoObj?._id].filter(Boolean).map(String);
      const keys = [
        ...candidateIds.map(id => `${tLowerHint}_${id}`),
        code ? `${tLowerHint}_${cleanStr(code)}` : null,
        name ? `${tLowerHint}_${cleanStr(name)}` : null,
        ...candidateIds,
        cleanStr(code),
        cleanStr(name),
        cleanKey(code),
        cleanKey(name)
      ].filter(Boolean);

      let quotes = [];
      for (const k of keys) {
        if (vendorPriceMap.has(k)) {
          quotes = vendorPriceMap.get(k);
          break;
        }
      }
      const preferredQuote = quotes.find((q) => q.isPreferred);
      const chosenQuote = preferredQuote || (quotes.length > 0 ? quotes.slice().sort((a, b) => ((b.updatedAt || 0) - (a.updatedAt || 0)) || (a.rate - b.rate))[0] : null);

      for (const k of keys) {
        if (customPriceMap.has(k)) {
          const overrideVal = customPriceMap.get(k);
          return {
            unitCost: overrideVal,
            rawPrice: overrideVal,
            costSource: "Manual Override",
            preferredVendorName: chosenQuote?.vendorName || "",
            priceListId: chosenQuote?.priceListId,
            vendorId: chosenQuote?.vendorId,
            isPreferred: Boolean(chosenQuote?.isPreferred),
            isSecondaryUnit: false,
            pricingUnit: baseUnit,
            taxRate: chosenQuote?.taxRate !== undefined ? chosenQuote.taxRate : 18,
            remarks: chosenQuote?.remarks || "",
            updatedByName: chosenQuote?.updatedByName || "",
            updatedAt: chosenQuote?.updatedAtDate || null,
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor
          };
        }
      }

      if (chosenQuote && chosenQuote.rate > 0) {
        const isSecPrice = hasSec && convFactor > 0 && (
          chosenQuote.isSecondaryUnit ||
          (chosenQuote.pricingUnit && secUnit && chosenQuote.pricingUnit === secUnit)
        );
        const effectiveUnitCost = isSecPrice
          ? Math.round(chosenQuote.rate * convFactor * 100) / 100
          : chosenQuote.rate;
        return {
          unitCost: effectiveUnitCost,
          rawPrice: chosenQuote.rate,
          costSource: "Vendor Price List",
          preferredVendorName: chosenQuote.vendorName,
          priceListId: chosenQuote.priceListId,
          vendorId: chosenQuote.vendorId,
          isPreferred: Boolean(chosenQuote.isPreferred),
          isSecondaryUnit: Boolean(isSecPrice),
          pricingUnit: isSecPrice ? secUnit : (chosenQuote.pricingUnit || baseUnit),
          taxRate: chosenQuote.taxRate !== undefined ? chosenQuote.taxRate : 18,
          remarks: chosenQuote.remarks || "",
          updatedByName: chosenQuote.updatedByName || "",
          updatedAt: chosenQuote.updatedAtDate || null,
          hasSecondaryUnit: hasSec,
          secondaryUnit: secUnit,
          conversionFactor: convFactor
        };
      }

      const invRate = Number(inv?.unitPrice || 0);
      if (invRate > 0) {
        return {
          unitCost: invRate,
          rawPrice: invRate,
          costSource: "Inventory Valuation",
          preferredVendorName: "",
          isSecondaryUnit: false,
          pricingUnit: baseUnit,
          taxRate: 18,
          remarks: "",
          hasSecondaryUnit: hasSec,
          secondaryUnit: secUnit,
          conversionFactor: convFactor
        };
      }

      const bomRate = Number(bomUnitPrice || 0);
      if (bomRate > 0) {
        return {
          unitCost: bomRate,
          rawPrice: bomRate,
          costSource: "BOM Rate",
          preferredVendorName: "",
          isSecondaryUnit: false,
          pricingUnit: baseUnit,
          taxRate: 18,
          remarks: "",
          hasSecondaryUnit: hasSec,
          secondaryUnit: secUnit,
          conversionFactor: convFactor
        };
      }

      const masterRate =
        Number(rmBoObj?.baseRate || rmBoObj?.price || rmBoObj?.unitPrice || rmBoObj?.rate || 0) ||
        Number(rawMatObj?.price || rawMatObj?.unitPrice || rawMatObj?.rate || rawMatObj?.baseRate || 0) ||
        Number(boObj?.price || boObj?.unitPrice || boObj?.rate || boObj?.baseRate || 0);

      return {
        unitCost: masterRate,
        rawPrice: masterRate,
        costSource: masterRate > 0 ? "Master Rate" : "Estimated Rate",
        preferredVendorName: "",
        isSecondaryUnit: false,
        pricingUnit: baseUnit,
        taxRate: 18,
        remarks: "",
        hasSecondaryUnit: hasSec,
        secondaryUnit: secUnit,
        conversionFactor: convFactor
      };
    };

    // Helper to find BOM for a product (from BOM collection OR FGItem embedded BOM)
    const findBOM = (pName, pCode, bId, fgId) => {
      if (bId) {
        const found = allBOMs.find((b) => b._id && b._id.toString() === bId.toString());
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;

        const foundByNum = allBOMs.find((b) => b.bomNumber && b.bomNumber.toString().toLowerCase() === bId.toString().toLowerCase());
        if (foundByNum && Array.isArray(foundByNum.items) && foundByNum.items.length > 0) return foundByNum;
      }

      if (fgId) {
        const foundFG = allFGItems.find((f) => f._id && f._id.toString() === fgId.toString());
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: foundFG.bom.map((b) => ({
              item: b.item ? String(typeof b.item === 'object' ? (b.item._id || b.item) : b.item) : null,
              materialName: b.itemName || b.name || "Material",
              materialCode: b.itemCode || b.code || "",
              quantity: Number(b.quantity) || 1,
              unit: b.unit || "PCS",
              unitPrice: Number(b.unitPrice || b.rate || b.price || 0),
              itemType: b.itemType || "Material",
              description: b.description || b.descriptions || ""
            })),
          };
        }
      }

      if (pName) {
        const cleanPName = pName.trim().toLowerCase();
        const found = allBOMs.find(
          (b) => b.productName && b.productName.trim().toLowerCase() === cleanPName
        );
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;

        const foundFG = allFGItems.find(
          (f) => f.name && f.name.trim().toLowerCase() === cleanPName
        );
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: foundFG.bom.map((b) => ({
              item: b.item ? String(typeof b.item === 'object' ? (b.item._id || b.item) : b.item) : null,
              materialName: b.itemName || b.name || "Material",
              materialCode: b.itemCode || b.code || "",
              quantity: Number(b.quantity) || 1,
              unit: b.unit || "PCS",
              unitPrice: Number(b.unitPrice || b.rate || b.price || 0),
              itemType: b.itemType || "Material",
              description: b.description || b.descriptions || ""
            })),
          };
        }
      }

      if (pCode) {
        const cleanPCode = pCode.trim().toLowerCase();
        const found = allBOMs.find(
          (b) => b.productCode && b.productCode.trim().toLowerCase() === cleanPCode
        );
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;

        const foundFG = allFGItems.find(
          (f) => f.code && f.code.trim().toLowerCase() === cleanPCode
        );
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: foundFG.bom.map((b) => ({
              item: b.item ? String(typeof b.item === 'object' ? (b.item._id || b.item) : b.item) : null,
              materialName: b.itemName || b.name || "Material",
              materialCode: b.itemCode || b.code || "",
              quantity: Number(b.quantity) || 1,
              unit: b.unit || "PCS",
              unitPrice: Number(b.unitPrice || b.rate || b.price || 0),
              itemType: b.itemType || "Material",
              description: b.description || b.descriptions || ""
            })),
          };
        }
      }

      return null;
    };

    const rmMap = new Map();
    const boMap = new Map();
    const fgLineCosts = [];

    const explodeTree = (itemName, itemCode, multiplierQty, level, fgId, bId, lineTracker) => {
      const subBOM = findBOM(itemName, itemCode, bId, fgId);
      if (subBOM && Array.isArray(subBOM.items) && subBOM.items.length > 0 && level <= 5) {
        for (const subItem of subBOM.items) {
          const sName = (subItem.materialName || "").trim();
          const sCode = (subItem.materialCode || "").trim();
          const perQty = Number(subItem.quantity) || 1;
          const grossQty = parseFloat((perQty * multiplierQty).toFixed(4));
          const unit = subItem.unit || "PCS";
          const bomUnitPrice = Number(subItem.unitPrice || subItem.rate || subItem.price || 0);
          const explicitTypeHint = (subItem.itemType || "").trim();

          const rmBo = allRmBoItems.find(
            (r) =>
              (sCode && r.code && r.code.toLowerCase() === sCode.toLowerCase()) ||
              (r.name && r.name.toLowerCase() === sName.toLowerCase())
          );
          const rawMat = (explicitTypeHint !== "BoughtOut" && explicitTypeHint !== "BO" && explicitTypeHint !== "FGItem")
            ? allRawMaterials.find(
                (r) =>
                  (subItem.item && String(r._id) === String(subItem.item)) ||
                  (sCode && r.code && r.code.toLowerCase() === sCode.toLowerCase()) ||
                  (r.name && r.name.toLowerCase() === sName.toLowerCase())
              )
            : null;
          const boughtOut = (explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM" && explicitTypeHint !== "Material" && explicitTypeHint !== "FGItem")
            ? allBoughtOuts.find(
                (r) =>
                  (subItem.item && String(r._id) === String(subItem.item)) ||
                  (sCode && r.code && r.code.toLowerCase() === sCode.toLowerCase()) ||
                  (r.name && r.name.toLowerCase() === sName.toLowerCase())
              )
            : null;

          const matchedFG = (explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM" && explicitTypeHint !== "Material" && explicitTypeHint !== "BoughtOut" && explicitTypeHint !== "BO")
            ? allFGItems.find(
                (f) =>
                  (subItem.item && String(f._id) === String(subItem.item)) ||
                  (sCode && f.code && f.code.toLowerCase() === sCode.toLowerCase()) ||
                  (f.name && f.name.toLowerCase() === sName.toLowerCase())
              )
            : null;
          const nestedSubBOM = matchedFG ? findBOM(sName, sCode, undefined, matchedFG._id) : null;
          const fgType = matchedFG?.type || subItem.fgType || subItem.itemClassification;
          const hasChildBOM = Boolean(nestedSubBOM);
          const isComponent = fgType === "Component";
          const isAssembly = fgType === "Assembly";
          const isSubAssembly = fgType === "Sub Assembly" || (!isComponent && !isAssembly && hasChildBOM);

          const assignedMasterCat = rawMat?.categoryId?.name || boughtOut?.categoryId?.name || rmBo?.categoryId?.name || rawMat?.category || boughtOut?.category || rmBo?.category || "";
          const catName = (assignedMasterCat || rmBo?.categoryId?.name || rmBo?.category || "").toLowerCase();
          const rawItemType = (rawMat?.itemType || boughtOut?.itemType || rmBo?.itemType || explicitTypeHint || "").toLowerCase();
          const isBO = explicitTypeHint === "BoughtOut" || explicitTypeHint === "BO" || Boolean(boughtOut) || rawItemType === 'bought out' || rawItemType === 'bo' || catName.includes('bought') || catName.includes('hardware') || catName.includes('fastener');

          const sDesc = subItem.description || matchedFG?.description || matchedFG?.descriptions || rmBo?.description || rmBo?.descriptions || rawMat?.descriptions || rawMat?.description || boughtOut?.descriptions || boughtOut?.description || "";

          if (hasChildBOM && !isBO && explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM") {
            explodeTree(sName, sCode, grossQty, level + 1, matchedFG?._id, undefined, lineTracker);
          } else if (isBO) {
            const matId = boughtOut?._id || rmBo?._id;
            const canonicalUnit = subItem.unit && subItem.unit !== "PCS" ? subItem.unit : (boughtOut?.unit || rmBo?.unit || subItem.unit || "NOS");
            const itemKey = matId ? `bo_${String(matId)}` : `bo_${(sCode || sName).toLowerCase()}`;
            if (!boMap.has(itemKey)) {
              boMap.set(itemKey, {
                material: matId,
                materialName: sName,
                materialCode: sCode,
                description: sDesc,
                requiredQuantity: 0,
                unit: canonicalUnit,
                bomUnitPrice,
                rmBoObj: boughtOut || rmBo
              });
            }
            const existing = boMap.get(itemKey);
            existing.requiredQuantity = parseFloat((existing.requiredQuantity + grossQty).toFixed(4));
            if (!existing.bomUnitPrice && bomUnitPrice > 0) existing.bomUnitPrice = bomUnitPrice;
            if (!existing.description && sDesc) existing.description = sDesc;
            if (lineTracker) {
              const pricing = resolveMaterialPrice(sName, sCode, matId, boughtOut || rmBo, bomUnitPrice, 'BO');
              lineTracker.boOnlyCost += grossQty * pricing.unitCost;
              const matKey = matId ? `bo_${String(matId)}` : `bo_${cleanStr(sCode || sName)}`;
              if (!lineTracker.materialsMap.has(matKey)) {
                lineTracker.materialsMap.set(matKey, {
                  materialKey: matKey,
                  materialId: matId ? String(matId) : undefined,
                  materialName: sName,
                  materialCode: sCode,
                  description: sDesc,
                  itemType: 'BO',
                  unit: canonicalUnit,
                  hasSecondaryUnit: Boolean(pricing.hasSecondaryUnit),
                  secondaryUnit: pricing.secondaryUnit || '',
                  conversionFactor: Number(pricing.conversionFactor) || 1,
                  quantityPerFG: 0,
                  requiredQuantity: 0,
                  secondaryRequiredQuantity: 0,
                  unitCost: pricing.unitCost,
                  rawPrice: pricing.rawPrice !== undefined ? pricing.rawPrice : pricing.unitCost,
                  pricingUnit: pricing.pricingUnit || canonicalUnit,
                  isSecondaryUnit: Boolean(pricing.isSecondaryUnit),
                  priceListId: pricing.priceListId,
                  vendorId: pricing.vendorId,
                  isPreferred: Boolean(pricing.isPreferred),
                  taxRate: pricing.taxRate !== undefined ? pricing.taxRate : 18,
                  remarks: pricing.remarks || '',
                  updatedByName: pricing.updatedByName || '',
                  updatedAt: pricing.updatedAt || null,
                  grossCost: 0,
                  costSource: pricing.costSource,
                  preferredVendorName: pricing.preferredVendorName || ''
                });
              }
              const mEntry = lineTracker.materialsMap.get(matKey);
              mEntry.requiredQuantity = Math.round((mEntry.requiredQuantity + grossQty) * 10000) / 10000;
              mEntry.secondaryRequiredQuantity = mEntry.hasSecondaryUnit
                ? Math.round(mEntry.requiredQuantity * mEntry.conversionFactor * 10000) / 10000
                : 0;
              mEntry.quantityPerFG = lineTracker.fgQty > 0 ? Math.round((mEntry.requiredQuantity / lineTracker.fgQty) * 10000) / 10000 : perQty;
              mEntry.grossCost = Math.round(mEntry.requiredQuantity * mEntry.unitCost * 100) / 100;
            }
          } else {
            const matId = rawMat?._id || rmBo?._id;
            const canonicalUnit = subItem.unit && subItem.unit !== "PCS" ? subItem.unit : (rawMat?.unit || rmBo?.unit || subItem.unit || "KG");
            const itemKey = matId ? `rm_${String(matId)}` : `rm_${(sCode || sName).toLowerCase()}`;
            if (!rmMap.has(itemKey)) {
              rmMap.set(itemKey, {
                material: matId,
                materialName: sName,
                materialCode: sCode,
                description: sDesc,
                requiredQuantity: 0,
                unit: canonicalUnit,
                bomUnitPrice,
                rmBoObj: rawMat || rmBo
              });
            }
            const existing = rmMap.get(itemKey);
            existing.requiredQuantity = parseFloat((existing.requiredQuantity + grossQty).toFixed(4));
            if (!existing.bomUnitPrice && bomUnitPrice > 0) existing.bomUnitPrice = bomUnitPrice;
            if (!existing.description && sDesc) existing.description = sDesc;
            if (lineTracker) {
              const pricing = resolveMaterialPrice(sName, sCode, matId, rawMat || rmBo, bomUnitPrice, 'RM');
              lineTracker.rmOnlyCost += grossQty * pricing.unitCost;
              const matKey = matId ? `rm_${String(matId)}` : `rm_${cleanStr(sCode || sName)}`;
              if (!lineTracker.materialsMap.has(matKey)) {
                lineTracker.materialsMap.set(matKey, {
                  materialKey: matKey,
                  materialId: matId ? String(matId) : undefined,
                  materialName: sName,
                  materialCode: sCode,
                  description: sDesc,
                  itemType: 'RM',
                  unit: canonicalUnit,
                  hasSecondaryUnit: Boolean(pricing.hasSecondaryUnit),
                  secondaryUnit: pricing.secondaryUnit || '',
                  conversionFactor: Number(pricing.conversionFactor) || 1,
                  quantityPerFG: 0,
                  requiredQuantity: 0,
                  secondaryRequiredQuantity: 0,
                  unitCost: pricing.unitCost,
                  rawPrice: pricing.rawPrice !== undefined ? pricing.rawPrice : pricing.unitCost,
                  pricingUnit: pricing.pricingUnit || canonicalUnit,
                  isSecondaryUnit: Boolean(pricing.isSecondaryUnit),
                  priceListId: pricing.priceListId,
                  vendorId: pricing.vendorId,
                  isPreferred: Boolean(pricing.isPreferred),
                  taxRate: pricing.taxRate !== undefined ? pricing.taxRate : 18,
                  remarks: pricing.remarks || '',
                  updatedByName: pricing.updatedByName || '',
                  updatedAt: pricing.updatedAt || null,
                  grossCost: 0,
                  costSource: pricing.costSource,
                  preferredVendorName: pricing.preferredVendorName || ''
                });
              }
              const mEntry = lineTracker.materialsMap.get(matKey);
              mEntry.requiredQuantity = Math.round((mEntry.requiredQuantity + grossQty) * 10000) / 10000;
              mEntry.secondaryRequiredQuantity = mEntry.hasSecondaryUnit
                ? Math.round(mEntry.requiredQuantity * mEntry.conversionFactor * 10000) / 10000
                : 0;
              mEntry.quantityPerFG = lineTracker.fgQty > 0 ? Math.round((mEntry.requiredQuantity / lineTracker.fgQty) * 10000) / 10000 : perQty;
              mEntry.grossCost = Math.round(mEntry.requiredQuantity * mEntry.unitCost * 100) / 100;
            }
          }
        }
      }
    };

    // Explode each FG item and track per-line BOM costs & materials
    for (let idx = 0; idx < fgItems.length; idx++) {
      const fg = fgItems[idx];
      const rawQty = Math.max(0, Number(fg.quantity) || 0);
      const lineTracker = { rmOnlyCost: 0, boOnlyCost: 0, fgQty: rawQty, materialsMap: new Map() };
      if (rawQty > 0) {
        explodeTree(fg.fgItemName, fg.fgItemCode, rawQty, 1, fg.fgItem, fg.bomId, lineTracker);
      }
      const rmOnlyCost = Math.round(lineTracker.rmOnlyCost * 100) / 100;
      const boOnlyCost = Math.round(lineTracker.boOnlyCost * 100) / 100;
      const rmTotalCost = Math.round((rmOnlyCost + boOnlyCost) * 100) / 100;
      const rmUnitCost = rawQty > 0 ? Math.round((rmTotalCost / rawQty) * 100) / 100 : 0;
      fgLineCosts.push({
        index: idx,
        fgItem: fg.fgItem,
        fgItemName: fg.fgItemName,
        fgItemCode: fg.fgItemCode,
        quantity: rawQty,
        rmOnlyCost,
        boOnlyCost,
        rmTotalCost,
        rmUnitCost,
        materials: Array.from(lineTracker.materialsMap.values())
      });
    }

    let totalRmCost = 0;
    const rmItems = [];
    rmMap.forEach((r) => {
      const pricing = resolveMaterialPrice(r.materialName, r.materialCode, r.material, r.rmBoObj, r.bomUnitPrice, 'RM');
      const unitCost = pricing.unitCost;
      const grossCost = Math.round(r.requiredQuantity * unitCost * 100) / 100;
      totalRmCost += grossCost;
      rmItems.push({
        materialName: r.materialName,
        materialCode: r.materialCode,
        description: r.description,
        requiredQuantity: r.requiredQuantity,
        unit: r.unit,
        unitCost,
        grossCost,
        costSource: pricing.costSource,
        preferredVendorName: pricing.preferredVendorName
      });
    });

    let totalBoCost = 0;
    const boItems = [];
    boMap.forEach((b) => {
      const pricing = resolveMaterialPrice(b.materialName, b.materialCode, b.material, b.rmBoObj, b.bomUnitPrice, 'BO');
      const unitCost = pricing.unitCost;
      const grossCost = Math.round(b.requiredQuantity * unitCost * 100) / 100;
      totalBoCost += grossCost;
      boItems.push({
        materialName: b.materialName,
        materialCode: b.materialCode,
        description: b.description,
        requiredQuantity: b.requiredQuantity,
        unit: b.unit,
        unitCost,
        grossCost,
        costSource: pricing.costSource,
        preferredVendorName: pricing.preferredVendorName
      });
    });

    totalRmCost = Math.round(totalRmCost * 100) / 100;
    totalBoCost = Math.round(totalBoCost * 100) / 100;
    const totalBOMCost = Math.round((totalRmCost + totalBoCost) * 100) / 100;

    res.status(200).json({
      success: true,
      data: {
        totalRmCost,
        totalBoCost,
        totalBOMCost,
        rmCount: rmMap.size,
        boCount: boMap.size,
        rmItems,
        boItems,
        fgLineCosts
      }
    });
  } catch (error) {
    console.error("Error previewing MRP BOM budget:", error);
    res.status(500).json({ message: error.message || "Failed to calculate BOM budget preview" });
  }
};

/**
 * Shared Engine to recalculate an MRP Plan with the latest FG BOMs.
 * Recursively explodes BOM, looks up physical inventory stock and vendor pricing,
 * preserves existing procurement states (PO Raised, active PO numbers, RFQs),
 * recalculates gross/shortage costs and budget metrics, and updates the plan.
 */
export const recalculateMRPWithLatestBOM = async (planDocOrId, req, options = {}) => {
  const companyId = getCompanyId(req) || options.companyId || (planDocOrId?.company?._id || planDocOrId?.company);
  const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
  const BOM = req.getModel("BOM", bomSchema);
  const Inventory = req.getModel("Inventory", inventorySchema);
  const RmBoItem = req.getModel("RmBoItem", rmBoItemSchema);
  const RawMaterial = req.getModel("RawMaterial", rawMaterialSchema);
  const BoughtOut = req.getModel("BoughtOut", boughtOutSchema);
  const FGItem = req.getModel("FGItem", fgItemSchema);
  const Component = req.getModel("Component", componentSchema);
  const VendorPriceList = req.getModel("VendorPriceList", vendorPriceListSchema);
  const PurchaseOrder = req.getModel("PurchaseOrder", purchaseOrderSchema);
  req.getModel("Vendor", vendorSchema);

  let plan = planDocOrId;
  if (typeof planDocOrId === "string" || planDocOrId instanceof mongoose.Types.ObjectId) {
    plan = await MRPPlan.findOne({
      company: companyId,
      $or: [
        { _id: mongoose.isValidObjectId(planDocOrId) ? planDocOrId : undefined },
        { mrpNumber: String(planDocOrId) }
      ].filter(Boolean)
    });
  }
  if (!plan) return null;

  // Don't recalculate if Completed or Cancelled unless explicitly requested
  if (!options.force && (plan.status === "Completed" || plan.status === "Cancelled")) {
    return plan;
  }

  // Maps to aggregate RM, BO, SubAssemblies, Components, and Consumables across all FG items
  const rmMap = new Map();
  const boMap = new Map();
  const subAssemblyMap = new Map();
  const componentMap = new Map();
  const consumableMap = new Map();

  const PriceList = req.getModel("PriceList", priceListSchema);
  const StorePrefix = req.getModel("StorePrefix", storePrefixSchema);

  // Cache inventory, RM/BO items, BOMs, FG items, components, vendor price lists, sales price lists, and prefixSettings
  const [
    allInventories,
    allRmBoItems,
    allRawMaterials,
    allBoughtOuts,
    allComponents,
    allBOMs,
    allFGItems,
    allPriceLists,
    allSalesPriceLists,
    openPOs,
    prefixSettings
  ] = await Promise.all([
    Inventory.find({ company: companyId }).lean(),
    RmBoItem.find({ company: companyId }).populate("categoryId").lean(),
    RawMaterial.find({ company: companyId }).populate("categoryId").lean(),
    BoughtOut.find({ company: companyId }).populate("categoryId").lean(),
    Component.find({ company: companyId }).populate("category").lean().catch(() => []),
    BOM.find({ company: companyId, status: { $ne: "Inactive" } }).lean(),
    FGItem.find({ company: companyId }).lean(),
    VendorPriceList.find({ company: companyId }).populate("vendor", "name code").lean().catch(() => []),
    PriceList.find({ company: companyId }).populate("fgItem", "name code").lean().catch(() => []),
    PurchaseOrder.find({
      company: companyId,
      $or: [{ mrpPlanId: plan._id }, { mrpNumber: plan.mrpNumber }],
      status: { $nin: ["Cancelled"] }
    }).lean().catch(() => []),
    StorePrefix.findOne({ company: companyId }).lean().catch(() => null)
      .then(p => p || StorePrefix.findOne().lean().catch(() => null))
  ]);

  // Fast O(1) Map lookups for recalculateMRPWithLatestBOM
  const invByCode = new Map();
  const invByName = new Map();
  (allInventories || []).forEach(i => {
    if (i.materialCode) invByCode.set(i.materialCode.toLowerCase().trim(), i);
    if (i.materialName) invByName.set(i.materialName.toLowerCase().trim(), i);
  });

  const bomById = new Map();
  const bomByName = new Map();
  const bomByCode = new Map();
  (allBOMs || []).forEach(b => {
    if (b._id) bomById.set(b._id.toString(), b);
    if (b.bomNumber) bomById.set(b.bomNumber.toString().toLowerCase().trim(), b);
    if (b.productName) bomByName.set(b.productName.toLowerCase().trim(), b);
    if (b.productCode) bomByCode.set(b.productCode.toLowerCase().trim(), b);
  });

  const fgById = new Map();
  const fgByName = new Map();
  const fgByCode = new Map();
  (allFGItems || []).forEach(f => {
    if (f._id) fgById.set(f._id.toString(), f);
    if (f.name) fgByName.set(f.name.toLowerCase().trim(), f);
    if (f.code) fgByCode.set(f.code.toLowerCase().trim(), f);
  });

  const compById = new Map();
  const compByName = new Map();
  const compByCode = new Map();
  (allComponents || []).forEach(c => {
    if (c._id) compById.set(c._id.toString(), c);
    const cName = c.name || c.componentName;
    const cCode = c.code || c.componentCode;
    if (cName) compByName.set(cName.toLowerCase().trim(), c);
    if (cCode) compByCode.set(cCode.toLowerCase().trim(), c);
  });

  const rmById = new Map();
  const rmByCode = new Map();
  const rmByName = new Map();
  (allRawMaterials || []).forEach(r => {
    if (r._id) rmById.set(r._id.toString(), r);
    if (r.code) rmByCode.set(r.code.toLowerCase().trim(), r);
    if (r.name) rmByName.set(r.name.toLowerCase().trim(), r);
  });

  const boById = new Map();
  const boByCode = new Map();
  const boByName = new Map();
  (allBoughtOuts || []).forEach(b => {
    if (b._id) boById.set(b._id.toString(), b);
    if (b.code) boByCode.set(b.code.toLowerCase().trim(), b);
    if (b.name) boByName.set(b.name.toLowerCase().trim(), b);
  });

  const rmBoById = new Map();
  const rmBoByCode = new Map();
  const rmBoByName = new Map();
  (allRmBoItems || []).forEach(r => {
    if (r._id) rmBoById.set(r._id.toString(), r);
    if (r.code) rmBoByCode.set(r.code.toLowerCase().trim(), r);
    if (r.name) rmByName.set(r.name.toLowerCase().trim(), r);
  });

  // Build Fast Sales Price List Map (Sales Price List is authoritative for internal FG pricing)
  const salesPriceMap = new Map();
  (allSalesPriceLists || []).forEach((spl) => {
    const fgId = (spl.fgItem?._id || spl.fgItem)?.toString();
    const fgName = spl.fgItem?.name || "";
    const fgCode = spl.fgItem?.code || "";
    const rawPrice = Number(spl.price || 0);
    const curr = (spl.currency || "INR").trim().toUpperCase();
    const exRate = resolveExchangeRateToINR(curr, prefixSettings);
    const priceInINR = Math.round(rawPrice * exRate * 100) / 100;

    const entry = {
      price: rawPrice,
      currency: curr,
      exchangeRate: exRate,
      rateInINR: priceInINR,
      taxRate: Number(spl.taxRate || 0),
      priceSource: curr !== "INR" ? `Sales Price List (${curr} @ ₹${exRate})` : "Sales Price List"
    };

    [fgId, cleanStr(fgName), cleanStr(fgCode), cleanKey(fgName), cleanKey(fgCode)].filter(Boolean).forEach(k => {
      if (!salesPriceMap.has(k)) salesPriceMap.set(k, entry);
    });
  });

  // Build Fast In-Transit PO Quantities Map & PO Item Lookup for this specific MRP Plan
  const inTransitPoQtyMap = new Map();
  const validPlanPoNumbers = new Set();
  const poItemLookup = new Map();

  openPOs.forEach(po => {
    if (po.poNumber) validPlanPoNumbers.add(po.poNumber.trim().toLowerCase());
    (po.items || []).forEach(item => {
      const orderedQty = Number(item.quantity || 0);
      const recQty = Number(item.receivedQuantity || 0);
      const pendingQty = Number(item.pendingQuantity ?? (orderedQty - recQty)) || 0;
      const rate = Number(item.rate || 0);

      const k1 = cleanStr(item.materialName || item.itemName);
      const k2 = cleanStr(item.materialCode || item.itemCode);
      const matIdK = item.material ? String(item.material) : null;

      [k1, k2, cleanKey(k1), cleanKey(k2), matIdK].filter(Boolean).forEach(k => {
        inTransitPoQtyMap.set(k, (inTransitPoQtyMap.get(k) || 0) + (pendingQty > 0 ? pendingQty : orderedQty));

        if (!poItemLookup.has(k)) {
          poItemLookup.set(k, {
            poNumber: po.poNumber || "",
            rate,
            orderedQuantity: orderedQty,
            receivedQuantity: recQty
          });
        } else {
          const existing = poItemLookup.get(k);
          existing.orderedQuantity += orderedQty;
          existing.receivedQuantity += recQty;
          if (rate > 0) existing.rate = rate;
          if (po.poNumber && !existing.poNumber.split(',').map(s => s.trim().toLowerCase()).includes(po.poNumber.trim().toLowerCase())) {
            existing.poNumber = existing.poNumber ? `${existing.poNumber}, ${po.poNumber}` : po.poNumber;
          }
        }
      });
    });
  });

  // Build Contracted PO Price Map from Outward POs linked to this plan
  const contractedPoPriceMap = new Map();
  openPOs.forEach(po => {
    (po.items || []).forEach(item => {
      const itemRate = Number(item.rate || 0);
      if (itemRate > 0) {
        const nameK = cleanStr(item.materialName || item.itemName);
        const codeK = cleanStr(item.materialCode || item.itemCode);
        const matIdK = item.material ? String(item.material) : null;
        const entry = {
          unitCost: itemRate,
          costSource: `Contracted PO Rate (${po.poNumber})`,
          preferredVendor: po.vendor?._id || po.vendor,
          preferredVendorName: po.vendorName || po.vendor?.name || "Contracted Vendor"
        };
        [nameK, codeK, cleanKey(nameK), cleanKey(codeK), matIdK].filter(Boolean).forEach(k => {
          if (!contractedPoPriceMap.has(k)) contractedPoPriceMap.set(k, entry);
        });
      }
    });
  });

  // Build Fast Vendor Price List Map (supporting Dual-UOM secondary unit pricing)
  const vendorPriceMap = new Map();
  (allPriceLists || []).forEach((vpl) => {
    const vendorId = vpl.vendor?._id || vpl.vendor;
    const vendorName = vpl.vendor?.name || vpl.vendorName || "Vendor";
    const rawMatId = (vpl.material?._id || vpl.material)?.toString();
    const updatedAt = new Date(vpl.updatedAt || vpl.createdAt || 0).getTime();

    const addPriceEntry = (keys, rate, isPref, isSec = false, pUnit = "") => {
      const entry = {
        priceListId: vpl._id ? String(vpl._id) : undefined,
        vendorId,
        vendorName,
        rate: Number(rate) || 0,
        isPreferred: Boolean(isPref),
        isSecondaryUnit: Boolean(isSec),
        pricingUnit: String(pUnit || "").trim().toUpperCase(),
        updatedAt
      };
      keys.filter(Boolean).forEach((k) => {
        if (!vendorPriceMap.has(k)) vendorPriceMap.set(k, []);
        vendorPriceMap.get(k).push(entry);
      });
    };

    if (vpl.material || rawMatId) {
      const mat = vpl.material;
      const resolvedMasterMat = rawMatId ? (rmById.get(rawMatId) || boById.get(rawMatId) || rmBoById.get(rawMatId)) : null;
      const matName = (typeof mat === "object" ? (mat.name || mat.materialName || "") : "") || resolvedMasterMat?.name || "";
      const matCode = (typeof mat === "object" ? (mat.code || mat.materialCode || "") : "") || resolvedMasterMat?.code || "";
      const keys = [
        rawMatId,
        cleanStr(matName),
        cleanStr(matCode),
        cleanKey(matName),
        cleanKey(matCode),
      ];
      addPriceEntry(keys, vpl.price, vpl.isPreferred, vpl.isSecondaryUnit, vpl.pricingUnit);
    }

    if (Array.isArray(vpl.items)) {
      vpl.items.forEach((vItem) => {
        const vName = cleanStr(vItem.materialName || vItem.itemName);
        const vCode = cleanStr(vItem.materialCode || vItem.itemCode);
        const keys = [vName, vCode, cleanKey(vName), cleanKey(vCode)];
        addPriceEntry(
          keys,
          vItem.rate || vItem.unitPrice || 0,
          vItem.isPreferred || vpl.isPreferred,
          vItem.isSecondaryUnit || vpl.isSecondaryUnit,
          vItem.pricingUnit || vpl.pricingUnit
        );
      });
    }
  });

  const customPriceMap = new Map();
  const seedManualOverrides = (list, typePrefix) => {
    (list || []).forEach(r => {
      if (r && r.costSource === "Manual Override" && Number(r.unitCost) >= 0) {
        const uCost = Number(r.unitCost);
        const mId = r.material ? String(r.material?._id || r.material) : null;
        const mCode = cleanStr(r.materialCode);
        const mName = cleanStr(r.materialName);
        [
          mId ? `${typePrefix}_${mId}` : null,
          mCode ? `${typePrefix}_${mCode}` : null,
          mName ? `${typePrefix}_${mName}` : null,
          mId,
          mCode,
          mName
        ].filter(Boolean).forEach(k => customPriceMap.set(k, uCost));
      }
    });
  };
  seedManualOverrides(plan.rmRequirements, 'rm');
  seedManualOverrides(plan.boRequirements, 'bo');
  seedManualOverrides(plan.componentRequirements, 'rm');
  seedManualOverrides(plan.consumableRequirements, 'rm');

  if (options.customMaterialPrices && typeof options.customMaterialPrices === "object") {
    Object.entries(options.customMaterialPrices).forEach(([k, v]) => {
      const num = Number(v);
      if (k && !isNaN(num) && num >= 0) {
        customPriceMap.set(String(k).trim(), num);
        customPriceMap.set(cleanStr(k), num);
        customPriceMap.set(cleanKey(k), num);
      }
    });
  }

  const resolveMaterialPrice = (name, code, matId, rmBoObj, bomUnitPrice = 0, itemType = '') => {
    const tLowerHint = String(itemType || '').toLowerCase().includes('bo') ? 'bo' : 'rm';
    const keys = [
      matId ? `${tLowerHint}_${String(matId)}` : null,
      code ? `${tLowerHint}_${cleanStr(code)}` : null,
      name ? `${tLowerHint}_${cleanStr(name)}` : null,
      matId ? String(matId) : null,
      cleanStr(code),
      cleanStr(name),
      cleanKey(code),
      cleanKey(name)
    ].filter(Boolean);

    // 0. User Manual Override from MRP Modal
    for (const k of keys) {
      if (customPriceMap.has(k)) {
        return {
          unitCost: customPriceMap.get(k),
          costSource: "Manual Override",
          preferredVendor: undefined,
          preferredVendorName: ""
        };
      }
    }

    // 1. Highest Priority: Contracted outward PO rate already raised for this plan
    for (const k of keys) {
      if (contractedPoPriceMap.has(k)) {
        return contractedPoPriceMap.get(k);
      }
    }

    const typeHint = String(itemType || '').toLowerCase();
    const rawMatObj = typeHint !== 'bo' && typeHint !== 'boughtout'
      ? ((matId && rmById.get(String(matId))) || (code && rmByCode.get(cleanStr(code))) || (name && rmByName.get(cleanStr(name))))
      : null;
    const boObj = typeHint !== 'rm' && typeHint !== 'rawmaterial'
      ? ((matId && boById.get(String(matId))) || (code && boByCode.get(cleanStr(code))) || (name && boByName.get(cleanStr(name))))
      : null;
    const compObj = (matId && compById.get(String(matId))) || (code && compByCode.get(cleanStr(code))) || (name && compByName.get(cleanStr(name)));
    const inv = (code && invByCode.get(code.toLowerCase().trim())) ||
                (name && invByName.get(name.toLowerCase().trim())) ||
                null;
    const masterDoc = rmBoObj || rawMatObj || boObj || compObj;

    let quotes = [];
    for (const k of keys) {
      if (vendorPriceMap.has(k)) {
        quotes = vendorPriceMap.get(k);
        break;
      }
    }

    if (quotes.length > 0) {
      const preferred = quotes.find((q) => q.isPreferred);
      const chosen = preferred || quotes.slice().sort((a, b) => ((b.updatedAt || 0) - (a.updatedAt || 0)) || (a.rate - b.rate))[0];
      if (chosen && chosen.rate > 0) {
        const hasSec = Boolean(masterDoc?.hasSecondaryUnit || inv?.hasSecondaryUnit || (masterDoc?.secondaryUnit && Number(masterDoc?.conversionFactor) > 0));
        const secUnit = String(masterDoc?.secondaryUnit || inv?.secondaryUnit || "").trim().toUpperCase();
        const convFactor = Number(masterDoc?.conversionFactor || inv?.conversionFactor || 1);
        const isSecPrice = hasSec && convFactor > 0 && (
          chosen.isSecondaryUnit ||
          (chosen.pricingUnit && secUnit && chosen.pricingUnit === secUnit)
        );
        const effectiveUnitCost = isSecPrice
          ? Math.round(chosen.rate * convFactor * 100) / 100
          : chosen.rate;
        return {
          unitCost: effectiveUnitCost,
          costSource: "Vendor Price List",
          preferredVendor: chosen.vendorId,
          preferredVendorName: chosen.vendorName
        };
      }
    }

    const invRate = Number(inv?.unitPrice || 0);
    if (invRate > 0) {
      return {
        unitCost: invRate,
        costSource: "Inventory Valuation",
        preferredVendor: undefined,
        preferredVendorName: ""
      };
    }

    const bomRate = Number(bomUnitPrice || 0);
    if (bomRate > 0) {
      return {
        unitCost: bomRate,
        costSource: "BOM Rate",
        preferredVendor: undefined,
        preferredVendorName: ""
      };
    }

    const masterRate =
      Number(rmBoObj?.baseRate || rmBoObj?.price || rmBoObj?.unitPrice || rmBoObj?.rate || 0) ||
      Number(rawMatObj?.price || rawMatObj?.unitPrice || rawMatObj?.rate || rawMatObj?.baseRate || 0) ||
      Number(boObj?.price || boObj?.unitPrice || boObj?.rate || boObj?.baseRate || 0) ||
      Number(compObj?.price || compObj?.unitPrice || compObj?.rate || compObj?.cost || 0);

    return {
      unitCost: masterRate,
      costSource: masterRate > 0 ? "Master Rate" : "Estimated Rate",
      preferredVendor: undefined,
      preferredVendorName: ""
    };
  };

  const mapRecalcBomItem = (b) => {
    const rawItemId = b.item ? String(typeof b.item === 'object' ? (b.item._id || b.item) : b.item) : null;
    const explicitType = (b.itemType || "").trim();
    const masterComp = (rawItemId && compById.get(rawItemId)) || (explicitType === "Component" && b.itemName && compByName.get(cleanStr(b.itemName)));
    const masterRM = (rawItemId && rmById.get(rawItemId)) || ((explicitType === "RawMaterial" || explicitType === "Material" || explicitType === "RM" || !explicitType) && b.itemName && rmByName.get(cleanStr(b.itemName)));
    const masterBO = (rawItemId && boById.get(rawItemId)) || ((explicitType === "BoughtOut" || explicitType === "BO" || !explicitType) && b.itemName && boByName.get(cleanStr(b.itemName)));
    const masterFG = (rawItemId && fgById.get(rawItemId)) || ((explicitType === "FGItem" || explicitType === "Assembly" || explicitType === "SubAssembly" || !explicitType) && b.itemName && fgByName.get(cleanStr(b.itemName)));
    const masterRmBo = (rawItemId && rmBoById.get(rawItemId)) || (b.itemName && rmBoByName.get(cleanStr(b.itemName)));

    const resolvedMaster =
      (explicitType === "RawMaterial" || explicitType === "RM" ? masterRM : null) ||
      (explicitType === "BoughtOut" || explicitType === "BO" ? masterBO : null) ||
      (explicitType === "FGItem" ? masterFG : null) ||
      (explicitType === "Component" ? masterComp : null) ||
      masterComp || masterRM || masterBO || masterFG || masterRmBo;

    const itemCode = b.itemCode || b.code || resolvedMaster?.code || resolvedMaster?.componentCode || "";
    const itemDesc = b.description || b.descriptions || resolvedMaster?.descriptions || resolvedMaster?.description || "";
    const masterType = explicitType || (masterComp ? "Component" : masterRM ? "RawMaterial" : masterBO ? "BoughtOut" : masterFG ? "FGItem" : b.itemType);

    return {
      item: rawItemId,
      materialName: b.itemName || b.name || resolvedMaster?.name || resolvedMaster?.componentName || "Material",
      materialCode: itemCode,
      description: itemDesc,
      quantity: Number(b.quantity) || 1,
      unit: (b.itemType === 'RawMaterial' || b.itemType === 'Material' || masterType === 'RawMaterial') ? 'KG' : (b.unit || resolvedMaster?.unit || "NOS"),
      unitPrice: Number(b.unitPrice || b.rate || b.price || 0),
      itemType: masterType || b.itemType || "Material",
      fgType: masterFG?.type || b.fgType,
      itemClassification: b.itemClassification,
      hasSecondaryUnit: Boolean(b.hasSecondaryUnit || resolvedMaster?.hasSecondaryUnit),
      secondaryUnit: b.secondaryUnit || resolvedMaster?.secondaryUnit || "",
      conversionFactor: Number(b.conversionFactor || resolvedMaster?.conversionFactor) || 1,
    };
  };

  // Helper to find the absolute latest BOM for an FG using O(1) Map lookups
  const findBOM = (pName, pCode, bId, fgId) => {
    // 1. Direct FG Item ID match with embedded BOM (LATEST)
    if (fgId) {
      const strId = String(typeof fgId === 'object' && fgId !== null ? fgId._id || fgId : fgId);
      const foundFG = fgById.get(strId);
      if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
        return {
          _id: foundFG._id,
          bomNumber: `BOM-${foundFG.code || foundFG.name}`,
          productName: foundFG.name,
          productCode: foundFG.code,
          items: foundFG.bom.map(mapRecalcBomItem),
        };
      }
    }

    // 2. Match by Product Name on FGItem embedded BOM (ignore generic placeholders)
    if (pName) {
      const cleanPName = cleanStr(pName);
      if (cleanPName !== 'finished good' && cleanPName !== 'finish goods' && cleanPName !== 'finished goods' && cleanPName !== 'unspecified fg item') {
        const foundFG = fgByName.get(cleanPName);
        if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
          return {
            _id: foundFG._id,
            bomNumber: `BOM-${foundFG.code || foundFG.name}`,
            productName: foundFG.name,
            productCode: foundFG.code,
            items: foundFG.bom.map(mapRecalcBomItem),
          };
        }
      }
    }

    // 3. Match by Product Code on FGItem embedded BOM
    if (pCode) {
      const cleanPCode = cleanStr(pCode);
      const foundFG = fgByCode.get(cleanPCode);
      if (foundFG && Array.isArray(foundFG.bom) && foundFG.bom.length > 0) {
        return {
          _id: foundFG._id,
          bomNumber: `BOM-${foundFG.code || foundFG.name}`,
          productName: foundFG.name,
          productCode: foundFG.code,
          items: foundFG.bom.map(mapRecalcBomItem),
        };
      }
    }

    // 4. Match in separate BOM collection
    if (bId) {
      const found = bomById.get(bId.toString()) || bomById.get(bId.toString().toLowerCase().trim());
      if (found && Array.isArray(found.items) && found.items.length > 0) return found;
    }

    if (pName) {
      const cleanPName = cleanStr(pName);
      if (cleanPName !== 'finished good' && cleanPName !== 'finish goods' && cleanPName !== 'finished goods' && cleanPName !== 'unspecified fg item') {
        const found = bomByName.get(cleanPName);
        if (found && Array.isArray(found.items) && found.items.length > 0) return found;
      }
    }

    if (pCode) {
      const cleanPCode = cleanStr(pCode);
      const found = bomByCode.get(cleanPCode);
      if (found && Array.isArray(found.items) && found.items.length > 0) return found;
    }

    return null;
  };

  // Build Previous Requirements Lookup Maps to preserve active PO and RFQ references
  const oldReqMap = new Map();
  const registerOldReqs = (list) => {
    (list || []).forEach(item => {
      const k1 = cleanStr(item.materialName);
      const k2 = cleanStr(item.materialCode);
      const mId = item.material ? String(item.material) : null;
      [k1, k2, mId].filter(Boolean).forEach(k => {
        if (!oldReqMap.has(k)) oldReqMap.set(k, item);
      });
    });
  };
  registerOldReqs(plan.rmRequirements);
  registerOldReqs(plan.boRequirements);
  registerOldReqs(plan.componentRequirements);
  registerOldReqs(plan.subAssemblyRequirements);
  registerOldReqs(plan.consumableRequirements);

  // Recursive BOM explosion function
  const explodeItemTree = (itemName, itemCode, multiplierQty, parentName, level, nestedList, fgId, bId, sourcePoNumber) => {
    const subBOM = findBOM(itemName, itemCode, bId, fgId);
    if (subBOM && Array.isArray(subBOM.items) && subBOM.items.length > 0 && level <= 5) {
      for (const subItem of subBOM.items) {
        const sName = (subItem.materialName || subItem.itemName || "").trim();
        const sCode = (subItem.materialCode || subItem.itemCode || "").trim();
        const perQty = Number(subItem.quantity) || 1;
        const grossQty = parseFloat((perQty * multiplierQty).toFixed(4));
        const unit = subItem.unit || "PCS";
        const bomUnitPrice = Number(subItem.unitPrice || subItem.rate || subItem.price || 0);
        const explicitTypeHint = (subItem.itemType || "").trim();

        // Fast Stock lookup
        const inv = (sCode && invByCode.get(sCode.toLowerCase())) ||
                    (sName && invByName.get(sName.toLowerCase())) ||
                    null;
        const currentStock = inv ? Number(inv.currentStock || 0) : 0;
        const shortage = parseFloat(Math.max(0, grossQty - currentStock).toFixed(4));

        // Fast RM/BO lookup respecting explicitTypeHint
        const subItemId = subItem.item || subItem._id;
        const rmBo = (subItemId && rmBoById.get(String(subItemId))) ||
                     (sCode && rmBoByCode.get(sCode.toLowerCase())) ||
                     (sName && rmBoByName.get(sName.toLowerCase())) ||
                     null;
        const rawMat = (explicitTypeHint !== "BoughtOut" && explicitTypeHint !== "BO" && explicitTypeHint !== "FGItem" && explicitTypeHint !== "Component")
          ? ((subItemId && rmById.get(String(subItemId))) || (sCode && rmByCode.get(sCode.toLowerCase())) || (sName && rmByName.get(sName.toLowerCase())) || null)
          : null;
        const boughtOut = (explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM" && explicitTypeHint !== "Material" && explicitTypeHint !== "FGItem" && explicitTypeHint !== "Component")
          ? ((subItemId && boById.get(String(subItemId))) || (sCode && boByCode.get(sCode.toLowerCase())) || (sName && boByName.get(sName.toLowerCase())) || null)
          : null;

        // Check if this subItem itself is a PPC Component or FGItem / Sub-Assembly
        const matchedComp = (explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM" && explicitTypeHint !== "BoughtOut" && explicitTypeHint !== "BO")
          ? ((subItemId && compById.get(String(subItemId))) || (sCode && compByCode.get(sCode.toLowerCase())) || (sName && compByName.get(sName.toLowerCase())) || null)
          : null;
        const matchedFG = (explicitTypeHint !== "RawMaterial" && explicitTypeHint !== "RM" && explicitTypeHint !== "Material" && explicitTypeHint !== "BoughtOut" && explicitTypeHint !== "BO" && explicitTypeHint !== "Component")
          ? ((subItemId && fgById.get(String(subItemId))) || (sCode && fgByCode.get(sCode.toLowerCase())) || (sName && fgByName.get(sName.toLowerCase())) || null)
          : null;
        const nestedSubBOM = matchedFG ? findBOM(sName, sCode, undefined, matchedFG?._id) : null;
        const fgType = matchedFG?.type || subItem.fgType || subItem.itemClassification;

        const isAssembly = fgType === "Assembly" || matchedFG?.type === "Assembly" || subItem.itemType === "Assembly";
        const isSubAssembly = fgType === "Sub Assembly" || matchedFG?.type === "Sub Assembly" || subItem.itemType === "SubAssembly" || (!isAssembly && Boolean(nestedSubBOM) && !matchedComp);
        const isComponent = !isSubAssembly && !isAssembly && (Boolean(matchedComp) || fgType === "Component" || subItem.itemType === "Component" || matchedFG?.type === "Component");

        const assignedMasterCat = matchedComp?.category?.name || matchedComp?.categoryId?.name || rawMat?.categoryId?.name || boughtOut?.categoryId?.name || rmBo?.categoryId?.name || rawMat?.category || boughtOut?.category || rmBo?.category || "";
        const catName = (assignedMasterCat || rmBo?.categoryId?.name || rmBo?.category || "").toLowerCase();
        const rawItemType = (rawMat?.itemType || boughtOut?.itemType || rmBo?.itemType || explicitTypeHint || "").toLowerCase();
        const isBO = !isComponent && !isSubAssembly && !isAssembly && (explicitTypeHint === "BoughtOut" || explicitTypeHint === "BO" || Boolean(boughtOut) || rawItemType === "bought out" || rawItemType === "bo" || catName.includes("bought") || catName.includes("hardware") || catName.includes("fastener") || sCode.toLowerCase().startsWith("bo-"));
        const isConsumable = !isComponent && !isSubAssembly && !isAssembly && !isBO && (rawItemType === "consumable" || catName.includes("consumable"));

        let resolvedItemType = "RM";
        let categoryLabel = assignedMasterCat || "Raw Material";

        if (isAssembly) {
          resolvedItemType = "Assembly";
          categoryLabel = "Finished Good / Assembly";
        } else if (isSubAssembly) {
          resolvedItemType = "SubAssembly";
          categoryLabel = "Sub Assembly";
        } else if (isComponent) {
          resolvedItemType = "Component";
          categoryLabel = "In-House Component";
        } else if (isBO) {
          resolvedItemType = "BO";
          categoryLabel = assignedMasterCat || "Bought Out";
        } else if (isConsumable) {
          resolvedItemType = "Consumable";
          categoryLabel = assignedMasterCat || "Consumable";
        }

        const sDesc = subItem.description || matchedComp?.description || matchedComp?.descriptions || matchedFG?.description || matchedFG?.descriptions || rmBo?.description || rmBo?.descriptions || rawMat?.descriptions || rawMat?.description || boughtOut?.descriptions || boughtOut?.description || "";

        const resolvedMat = matchedComp || (isBO ? (boughtOut || rmBo) : (rawMat || rmBo)) || matchedFG;
        const resolvedMatId = resolvedMat?._id || inv?.materialId || inv?._id;
        const canonicalUnit = (isBO || resolvedItemType === 'BO')
          ? (boughtOut?.unit || 'NOS')
          : (isComponent || resolvedItemType === 'Component')
            ? (matchedComp?.unit || matchedFG?.unit || 'NOS')
            : (resolvedItemType === 'RM' ? (rawMat?.unit || 'KG') : (matchedFG?.unit || 'NOS'));

        const hasSec = Boolean(
          subItem.hasSecondaryUnit ||
          resolvedMat?.hasSecondaryUnit ||
          inv?.hasSecondaryUnit ||
          (resolvedMat?.secondaryUnit && Number(resolvedMat?.conversionFactor) > 0)
        );
        const secUnit = subItem.secondaryUnit || resolvedMat?.secondaryUnit || inv?.secondaryUnit || "";
        const rawConv = Number(subItem.conversionFactor || resolvedMat?.conversionFactor || inv?.conversionFactor || 1);
        const convFactor = (!isNaN(rawConv) && rawConv > 0) ? rawConv : 1;

        const secTotalRequired = hasSec ? parseFloat((grossQty * convFactor).toFixed(4)) : 0;
        const secCurrentStock = hasSec ? parseFloat((currentStock * convFactor).toFixed(4)) : 0;
        const secShortage = hasSec ? parseFloat((shortage * convFactor).toFixed(4)) : 0;

        nestedList.push({
          materialName: sName,
          materialCode: sCode,
          description: sDesc,
          itemType: resolvedItemType,
          category: categoryLabel,
          fgType: fgType || undefined,
          quantityPerFG: perQty,
          totalRequired: grossQty,
          currentStock: currentStock,
          shortage: shortage,
          unit: canonicalUnit,
          bomUnitPrice,
          hasSecondaryUnit: hasSec,
          secondaryUnit: secUnit,
          conversionFactor: convFactor,
          secondaryRequiredQuantity: secTotalRequired,
          secondaryCurrentStock: secCurrentStock,
          secondaryShortage: secShortage,
          parentItemName: parentName,
          level: level,
        });

        // Consolidate into specific maps using canonical material key + itemType so RM/BO/FG with same code stay distinct
        const itemKey = resolvedMatId
          ? `${resolvedItemType}_${String(resolvedMatId)}`
          : (cleanStr(sCode) ? `${resolvedItemType}_code_${cleanStr(sCode)}` : `${resolvedItemType}_name_${cleanKey(sName)}`);

        let targetMap = rmMap;
        if (isAssembly || isSubAssembly) targetMap = subAssemblyMap;
        else if (isComponent) targetMap = componentMap;
        else if (isBO) targetMap = boMap;
        else if (isConsumable) targetMap = consumableMap;

        if (!targetMap.has(itemKey)) {
          targetMap.set(itemKey, {
            material: resolvedMatId || rmBo?._id || rawMat?._id || boughtOut?._id || matchedComp?._id,
            materialName: sName,
            materialCode: sCode,
            description: sDesc,
            category: categoryLabel,
            itemType: resolvedItemType,
            requiredQuantity: 0,
            currentStock: currentStock,
            shortage: 0,
            unit: canonicalUnit,
            bomUnitPrice,
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor,
            secondaryRequiredQuantity: 0,
            secondaryCurrentStock: secCurrentStock,
            secondaryShortage: 0,
            sourceFGName: parentName,
            sourceFGNames: [],
            sourceCustomerPOs: [],
            status: "Pending",
          });
        }
        const existing = targetMap.get(itemKey);
        if (!existing.material && resolvedMatId) {
          existing.material = resolvedMatId;
        }
        if (!existing.materialCode && sCode) {
          existing.materialCode = sCode;
        }
        if (!existing.description && sDesc) {
          existing.description = sDesc;
        }
        if (!existing.bomUnitPrice && bomUnitPrice > 0) {
          existing.bomUnitPrice = bomUnitPrice;
        }
        existing.requiredQuantity = parseFloat((existing.requiredQuantity + grossQty).toFixed(4));
        existing.shortage = parseFloat(Math.max(0, existing.requiredQuantity - existing.currentStock).toFixed(4));
        if (existing.hasSecondaryUnit && existing.conversionFactor > 0) {
          existing.secondaryRequiredQuantity = parseFloat((existing.requiredQuantity * existing.conversionFactor).toFixed(4));
          existing.secondaryCurrentStock = parseFloat((existing.currentStock * existing.conversionFactor).toFixed(4));
          existing.secondaryShortage = parseFloat((existing.shortage * existing.conversionFactor).toFixed(4));
        }

        if (!existing.sourceCustomerPOs) existing.sourceCustomerPOs = [];
        if (sourcePoNumber && !existing.sourceCustomerPOs.includes(sourcePoNumber)) {
          existing.sourceCustomerPOs.push(sourcePoNumber);
        }

        const poTag = sourcePoNumber ? ` [PO: ${sourcePoNumber}]` : "";
        const fgLabel = `${parentName}${poTag} (${grossQty} ${unit})`;
        if (!existing.sourceFGNames.includes(fgLabel)) {
          existing.sourceFGNames.push(fgLabel);
        }

        if (isSubAssembly || isAssembly || (nestedSubBOM && !isBO && !isConsumable)) {
          explodeItemTree(sName, sCode, grossQty, sName, level + 1, nestedList, matchedFG?._id, nestedSubBOM?._id, sourcePoNumber);
        }
      }
    }
  };

  // Fetch linked Incoming POs to recover exact Customer PO unit prices in INR
  const IncomingPO = req.getModel("IncomingPO", incomingPOSchema);
  const poDocIds = [];
  if (plan.customerPo) poDocIds.push(plan.customerPo);
  if (Array.isArray(plan.customerPOs)) {
    plan.customerPOs.forEach(cp => {
      if (cp.customerPo) poDocIds.push(cp.customerPo);
      if (cp._id && mongoose.Types.ObjectId.isValid(cp._id)) poDocIds.push(cp._id);
    });
  }
  (plan.fgItems || []).forEach(f => {
    if (f.customerPo) poDocIds.push(f.customerPo);
    if (Array.isArray(f.sourceBreakdown)) {
      f.sourceBreakdown.forEach(b => {
        if (b.customerPo && mongoose.Types.ObjectId.isValid(b.customerPo)) poDocIds.push(b.customerPo);
      });
    }
  });

  const poNumbersToQuery = [];
  if (plan.customerPoNumber) {
    plan.customerPoNumber.split(",").map(s => s.trim()).filter(Boolean).forEach(p => poNumbersToQuery.push(p));
  }
  (plan.fgItems || []).forEach(f => {
    if (Array.isArray(f.sourceCustomerPOs)) {
      f.sourceCustomerPOs.forEach(p => { if (p) poNumbersToQuery.push(p); });
    }
    if (Array.isArray(f.sourceBreakdown)) {
      f.sourceBreakdown.forEach(b => { if (b.customerPoNumber) poNumbersToQuery.push(b.customerPoNumber); });
    }
  });

  let linkedCustomerPOs = [];
  if (poDocIds.length > 0 || poNumbersToQuery.length > 0) {
    linkedCustomerPOs = await IncomingPO.find({
      company: companyId,
      $or: [
        poDocIds.length > 0 ? { _id: { $in: poDocIds } } : null,
        poNumbersToQuery.length > 0 ? { poNumber: { $in: poNumbersToQuery } } : null
      ].filter(Boolean)
    }).lean().catch(() => []);
  }

  const customerPoPriceMap = new Map();
  linkedCustomerPOs.forEach(cpo => {
    const cpoCurrency = (cpo.currency || 'INR').trim().toUpperCase();
    const cpoExRate = cpoCurrency !== 'INR' && Number(cpo.exchangeRate) > 0
      ? Number(cpo.exchangeRate)
      : resolveExchangeRateToINR(cpoCurrency, prefixSettings);

    (cpo.items || []).forEach(item => {
      const rawRate = Number(item.rate || (item.quantity > 0 ? item.amount / item.quantity : 0) || 0);
      const inrRate = Math.round(rawRate * cpoExRate * 100) / 100;
      const entry = {
        customerPo: cpo._id,
        customerPoNumber: cpo.poNumber || "",
        customerName: cpo.customerName || (typeof cpo.customer === 'object' ? cpo.customer?.name : "") || "",
        currency: cpoCurrency,
        originalRate: rawRate,
        exchangeRate: cpoExRate,
        rateInINR: inrRate,
      };

      const fgIdK = item.fgItem ? String(item.fgItem) : null;
      const nameK = cleanStr(item.productName || item.name || item.itemName);
      const codeK = cleanStr(item.productCode || item.code || item.itemCode);
      const poNumK = cleanStr(cpo.poNumber);
      const poIdK = String(cpo._id);

      [fgIdK, nameK, codeK, cleanKey(nameK), cleanKey(codeK)].filter(Boolean).forEach(k => {
        customerPoPriceMap.set(`${poIdK}_${k}`, entry);
        if (poNumK) customerPoPriceMap.set(`${poNumK}_${k}`, entry);
        if (!customerPoPriceMap.has(`general_${k}`)) customerPoPriceMap.set(`general_${k}`, entry);
      });
    });
  });

  // Live PO Item aggregation map for syncing customer PO edits
  const livePoItemMap = new Map();
  if (linkedCustomerPOs.length > 0) {
    linkedCustomerPOs.forEach(cpo => {
      const cpoCurrency = (cpo.currency || 'INR').trim().toUpperCase();
      const cpoExRate = cpoCurrency !== 'INR' && Number(cpo.exchangeRate) > 0
        ? Number(cpo.exchangeRate)
        : resolveExchangeRateToINR(cpoCurrency, prefixSettings);

      (cpo.items || []).forEach(item => {
        const rawQty = Number(item.quantity || 0);
        if (rawQty <= 0) return;
        const rawRate = Number(item.rate || (rawQty > 0 ? item.amount / rawQty : 0) || 0);
        const inrRate = Math.round(rawRate * cpoExRate * 100) / 100;
        const amtInINR = Math.round(rawQty * inrRate * 100) / 100;

        const breakdownEntry = {
          customerPo: cpo._id,
          customerPoNumber: cpo.poNumber || "",
          customerName: cpo.customerName || (typeof cpo.customer === 'object' ? cpo.customer?.name : "") || "",
          quantity: rawQty,
          currency: cpoCurrency,
          originalRate: rawRate,
          exchangeRate: cpoExRate,
          rateInINR: inrRate,
          amountInINR: amtInINR
        };

        const fgIdK = item.fgItem ? String(item.fgItem) : null;
        const nameK = cleanStr(item.productName || item.name || item.itemName);
        const codeK = cleanStr(item.productCode || item.code || item.itemCode);
        const primaryKey = fgIdK || nameK || codeK;

        if (primaryKey) {
          if (!livePoItemMap.has(primaryKey)) {
            const rawItemName = (item.productName || item.name || item.itemName || item.description || (item.productCode || item.code ? `Item ${item.productCode || item.code}` : "Finished Good")).trim();
            livePoItemMap.set(primaryKey, {
              fgItem: item.fgItem,
              fgItemName: rawItemName,
              fgItemCode: item.productCode || item.code || item.itemCode || "",
              description: item.description || item.descriptions || "",
              unit: item.unit || "PCS",
              quantity: rawQty,
              sourceBreakdown: [breakdownEntry],
              sourceCustomerPOs: cpo.poNumber ? [cpo.poNumber] : [],
              targetDate: item.deliveryDate ? new Date(item.deliveryDate) : (cpo.committedDispatchDate ? new Date(cpo.committedDispatchDate) : undefined),
              poDeliveryDate: cpo.date ? new Date(cpo.date) : undefined
            });
          } else {
            const existing = livePoItemMap.get(primaryKey);
            existing.quantity = parseFloat((existing.quantity + rawQty).toFixed(4));
            existing.sourceBreakdown.push(breakdownEntry);
            if (cpo.poNumber && !existing.sourceCustomerPOs.includes(cpo.poNumber)) {
              existing.sourceCustomerPOs.push(cpo.poNumber);
            }
            if (item.deliveryDate && (!existing.targetDate || new Date(item.deliveryDate) < existing.targetDate)) {
              existing.targetDate = new Date(item.deliveryDate);
            }
          }
        }
      });
    });

    // Helper to safely convert Mongoose subdocuments to plain JS objects so object spread `{ ...subdoc }` never strips schema properties
    const toPlainSubdoc = (doc) => {
      if (!doc) return {};
      if (typeof doc.toObject === "function") return doc.toObject();
      if (doc._doc && typeof doc._doc === "object") return { ...doc._doc };
      return { ...doc };
    };

    // Refresh plan.customerPOs with latest live PO header info (currencies, totals, dates)
    if (Array.isArray(plan.customerPOs) && plan.customerPOs.length > 0) {
      plan.customerPOs = plan.customerPOs.map(rawCpoEntry => {
        const cpoEntry = toPlainSubdoc(rawCpoEntry);
        const livePO = linkedCustomerPOs.find(p => 
          (cpoEntry.customerPo && String(p._id) === String(cpoEntry.customerPo)) ||
          (cpoEntry.customerPoNumber && p.poNumber === cpoEntry.customerPoNumber)
        );
        if (livePO) {
          const cCode = (livePO.currency || "INR").trim().toUpperCase();
          const exRate = cCode !== "INR" && Number(livePO.exchangeRate) > 0
            ? Number(livePO.exchangeRate)
            : resolveExchangeRateToINR(cCode, prefixSettings);
          const totAmt = Number(livePO.totalAmount || 0);
          return {
            ...cpoEntry,
            customerPo: toValidObjectId(cpoEntry.customerPo || livePO._id),
            customer: toValidObjectId(cpoEntry.customer || livePO.customer?._id || livePO.customer),
            customerName: livePO.customerName || (typeof livePO.customer === 'object' ? livePO.customer?.name : "") || cpoEntry.customerName,
            customerPoNumber: livePO.poNumber || cpoEntry.customerPoNumber,
            poDate: livePO.date ? new Date(livePO.date) : cpoEntry.poDate,
            targetDate: livePO.committedDispatchDate ? new Date(livePO.committedDispatchDate) : cpoEntry.targetDate,
            currency: cCode,
            exchangeRate: exRate,
            totalAmount: totAmt,
            totalAmountInINR: Math.round(totAmt * exRate * 100) / 100,
          };
        }
        return {
          ...cpoEntry,
          customerPo: toValidObjectId(cpoEntry.customerPo),
          customer: toValidObjectId(cpoEntry.customer)
        };
      });
    }
  }

  // Helper to safely convert Mongoose subdocuments to plain JS objects even when linkedCustomerPOs is empty
  const toPlainFgSubdoc = (doc) => {
    if (!doc) return {};
    const plain = typeof doc.toObject === "function"
      ? doc.toObject()
      : (doc._doc && typeof doc._doc === "object" ? { ...doc._doc } : { ...doc });
    if (Array.isArray(plain.sourceBreakdown)) {
      plain.sourceBreakdown = plain.sourceBreakdown.map(b =>
        typeof b?.toObject === "function" ? b.toObject() : (b?._doc ? { ...b._doc } : { ...b })
      );
    }
    return plain;
  };

  // If the plan is Customer PO backed, sync fgItems with live Customer PO line items
  // Preserve explicit user-edited fgItems or partial/monthly schedule quantities
  const hasExplicitFgItemsEdit = Boolean(options.fgItems && Array.isArray(options.fgItems) && options.fgItems.length > 0);
  const isPartialOrMonthScopedPlan = Boolean(
    plan.planningMonth ||
    plan.isConsolidated ||
    (plan.mrpNumber && String(plan.mrpNumber).startsWith("MRP-DEMAND-")) ||
    (plan.remarks && String(plan.remarks).includes("Month-Wise Item Matrix"))
  );

  let workingFgItems = (hasExplicitFgItemsEdit ? options.fgItems : (plan.fgItems || [])).map(toPlainFgSubdoc);

  // Filter out corrupted placeholder rows ("FG Item" with no fgItem ID and no fgItemCode) if livePoItemMap can recover them
  if (livePoItemMap.size > 0 && !hasExplicitFgItemsEdit) {
    const validWorkingFgItems = workingFgItems.filter(fg => {
      const rawFgRef = typeof fg.fgItem === "object" && fg.fgItem !== null ? fg.fgItem._id : fg.fgItem;
      const hasValidFgId = Boolean(rawFgRef && fgById.has(String(rawFgRef)));
      const hasValidName = Boolean(fg.fgItemName && !isGenericPlaceholder(fg.fgItemName));
      const hasValidCode = Boolean(fg.fgItemCode && String(fg.fgItemCode).trim());
      return hasValidFgId || hasValidName || hasValidCode;
    });

    const matchedPoKeys = new Set();
    const syncedList = [];

    validWorkingFgItems.forEach(fg => {
      const rawFgRef = typeof fg.fgItem === "object" && fg.fgItem !== null ? fg.fgItem._id : fg.fgItem;
      const fgId = rawFgRef || (fg._id && fgById.has(String(fg._id)) ? fg._id : null);
      const fgIdK = fgId ? String(fgId) : null;
      const nameK = cleanStr(fg.fgItemName || fg.name);
      const codeK = cleanStr(fg.fgItemCode || fg.code);

      const matchedKey = (fgIdK && livePoItemMap.has(fgIdK) && fgIdK) ||
                         (nameK && livePoItemMap.has(nameK) && nameK) ||
                         (codeK && livePoItemMap.has(codeK) && codeK);

      if (matchedKey) {
        const livePOItem = livePoItemMap.get(matchedKey);
        matchedPoKeys.add(matchedKey);
        const existingQty = Number(fg.quantity || 0);
        const preserveExistingQty = isPartialOrMonthScopedPlan && existingQty > 0;
        syncedList.push({
          ...fg,
          fgItem: fg.fgItem || livePOItem.fgItem,
          fgItemName: (!isGenericPlaceholder(fg.fgItemName) ? fg.fgItemName : "") || livePOItem.fgItemName,
          fgItemCode: fg.fgItemCode || livePOItem.fgItemCode,
          description: fg.description || livePOItem.description,
          quantity: preserveExistingQty ? existingQty : livePOItem.quantity,
          sourceBreakdown: (preserveExistingQty && Array.isArray(fg.sourceBreakdown) && fg.sourceBreakdown.length > 0)
            ? fg.sourceBreakdown
            : livePOItem.sourceBreakdown,
          sourceCustomerPOs: (Array.isArray(fg.sourceCustomerPOs) && fg.sourceCustomerPOs.length > 0)
            ? fg.sourceCustomerPOs
            : livePOItem.sourceCustomerPOs,
          targetDate: fg.targetDate || livePOItem.targetDate,
          poDeliveryDate: fg.poDeliveryDate || livePOItem.poDeliveryDate
        });
      } else {
        // Retain manual / internal FG line that was not in Customer PO
        syncedList.push(fg);
      }
    });

    // Auto-append newly added items from live Customer POs if this is a full single-PO plan,
    // OR self-heal if all existing items were previously erased (`syncedList.length === 0`)
    if (!isPartialOrMonthScopedPlan || syncedList.length === 0) {
      livePoItemMap.forEach((livePOItem, key) => {
        if (!matchedPoKeys.has(key)) {
          syncedList.push({
            fgItem: livePOItem.fgItem,
            fgItemName: livePOItem.fgItemName,
            fgItemCode: livePOItem.fgItemCode,
            description: livePOItem.description,
            unit: livePOItem.unit,
            quantity: livePOItem.quantity,
            sourceBreakdown: livePOItem.sourceBreakdown,
            sourceCustomerPOs: livePOItem.sourceCustomerPOs,
            targetDate: livePOItem.targetDate,
            poDeliveryDate: livePOItem.poDeliveryDate
          });
        }
      });
    }

    workingFgItems = syncedList;
  }

  // Deduplicate and aggregate Finished Goods line items before BOM explosion
  const mergedWorkingFgMap = new Map();
  for (const rawFg of workingFgItems) {
    const fg = toPlainFgSubdoc(rawFg);
    const rawQty = Number(fg.quantity) || 1;
    const rawName = (
      (!isGenericPlaceholder(fg.fgItemName) ? fg.fgItemName : "") ||
      (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.name : '') ||
      fg.name ||
      fg.productName ||
      fg.itemName ||
      ""
    ).trim();
    const fgCode = (
      fg.fgItemCode ||
      (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.code : '') ||
      fg.code ||
      fg.productCode ||
      ""
    ).trim();
    const rawFgRef = typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem._id : fg.fgItem;
    const fgId = rawFgRef || (fg._id && fgById.has(String(fg._id)) ? fg._id : null);

    const freshFG = (fgId && toValidObjectId(fgId) && fgById.get(String(toValidObjectId(fgId)))) ||
                    (rawName && fgByName.get(cleanStr(rawName))) ||
                    (fgCode && fgByCode.get(cleanStr(fgCode)));

    const rawFGId = freshFG?._id || fgId;
    const resolvedFGId = toValidObjectId(rawFGId);
    const cleanNameKey = cleanKey(rawName || fg.fgItemName || "");
    const itemKey = resolvedFGId
      ? String(resolvedFGId)
      : (rawFGId ? String(rawFGId) : (cleanStr(fgCode) ? `code_${cleanStr(fgCode)}` : (cleanNameKey ? `name_${cleanNameKey}` : "")));
    if (!itemKey) continue;

    if (!mergedWorkingFgMap.has(itemKey)) {
      mergedWorkingFgMap.set(itemKey, {
        ...fg,
        fgItem: resolvedFGId,
        fgItemName: freshFG?.name || fg.fgItemName || rawName,
        fgItemCode: freshFG?.code || fg.fgItemCode || fgCode,
        quantity: 0,
        sourceBreakdown: [],
        sourceCustomerPOs: []
      });
    }
    const existing = mergedWorkingFgMap.get(itemKey);
    existing.quantity = parseFloat((existing.quantity + rawQty).toFixed(4));
    if (fg.priceSource === "Manual Override" && Number(fg.sellingPrice) >= 0) {
      existing.sellingPrice = Number(fg.sellingPrice);
      existing.priceSource = "Manual Override";
    }
    if (!existing.description && (fg.description || freshFG?.description)) {
      existing.description = fg.description || freshFG?.description || freshFG?.descriptions || "";
    }
    if (fg.targetDate && (!existing.targetDate || new Date(fg.targetDate) < new Date(existing.targetDate))) {
      existing.targetDate = fg.targetDate;
    }
    if (fg.poDeliveryDate && (!existing.poDeliveryDate || new Date(fg.poDeliveryDate) < new Date(existing.poDeliveryDate))) {
      existing.poDeliveryDate = fg.poDeliveryDate;
    }
    if (Array.isArray(fg.sourceBreakdown)) {
      fg.sourceBreakdown.forEach(b => existing.sourceBreakdown.push(b));
    }
    if (Array.isArray(fg.sourceCustomerPOs)) {
      fg.sourceCustomerPOs.forEach(p => { if (p && !existing.sourceCustomerPOs.includes(p)) existing.sourceCustomerPOs.push(p); });
    }
  }

  const consolidatedWorkingFgItems = Array.from(mergedWorkingFgMap.values());

  // Re-explode all FG items in this plan with their latest BOM
  const enrichedFgItems = [];

  for (const fg of consolidatedWorkingFgItems) {
    const fgQty = Number(fg.quantity) || 1;
    let rawName = (
      (!isGenericPlaceholder(fg.fgItemName) ? fg.fgItemName : "") ||
      (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.name : '') ||
      fg.name ||
      fg.productName ||
      fg.itemName ||
      ""
    ).trim();
    const fgCode = (
      fg.fgItemCode ||
      (typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem.code : '') ||
      fg.code ||
      fg.productCode ||
      ""
    ).trim();
    const rawFgRef = typeof fg.fgItem === 'object' && fg.fgItem !== null ? fg.fgItem._id : fg.fgItem;
    const fgId = rawFgRef || (fg._id && fgById.has(String(fg._id)) ? fg._id : null);

    // Refresh FG details from latest master catalog
    let freshFG = (fgId && fgById.get(String(fgId))) ||
                  (rawName && fgByName.get(cleanStr(rawName))) ||
                  (fgCode && fgByCode.get(cleanStr(fgCode))) ||
                  allFGItems.find(
                    (f) => (fgId && f._id && f._id.toString() === fgId.toString()) ||
                           (rawName && f.name && cleanStr(f.name) === cleanStr(rawName)) ||
                           (fgCode && f.code && cleanStr(f.code) === cleanStr(fgCode))
                  );

    // Self-healing: If still not found and we have customer PO docs, recover actual item from linked customer PO
    if (!freshFG && isGenericPlaceholder(fg.fgItemName) && linkedCustomerPOs.length > 0) {
      for (const cpo of linkedCustomerPOs) {
        const matchedItem = (cpo.items || []).find(it => {
          const itId = it.fgItem?._id || it.fgItem;
          return (fgId && itId && String(itId) === String(fgId)) ||
                 (fgCode && (it.productCode === fgCode || it.code === fgCode));
        }) || (cpo.items || [])[0];
        if (matchedItem) {
          const poName = (matchedItem.productName || matchedItem.name || matchedItem.description || "").trim();
          if (poName && !isGenericPlaceholder(poName)) {
            rawName = poName;
            freshFG = fgByName.get(cleanStr(poName)) || allFGItems.find(f => cleanStr(f.name) === cleanStr(poName));
            break;
          }
        }
      }
    }

    const resolvedFGName = (freshFG?.name || (!isGenericPlaceholder(rawName) ? rawName : "") || (fgCode ? `Item ${fgCode}` : "") || (freshFG?.code ? `Item ${freshFG.code}` : "") || "FG Item").trim();
    const resolvedFGCode = freshFG?.code || fgCode;
    const rawFGId = freshFG?._id || fgId;
    const resolvedFGId = toValidObjectId(rawFGId);
    const resolvedDesc = freshFG?.description || freshFG?.descriptions || freshFG?.specification || (!isGenericPlaceholder(fg.description) ? fg.description : "") || "";

    const combinedPoNumbers = Array.isArray(fg.sourceCustomerPOs) && fg.sourceCustomerPOs.length > 0
      ? fg.sourceCustomerPOs.join(", ")
      : (fg.customerPoNumber || plan.customerPoNumber || "");

    // Reconstruct sourceBreakdown with full multi-currency and exchange rate details
    let updatedBreakdown = [];
    if (Array.isArray(fg.sourceBreakdown) && fg.sourceBreakdown.length > 0) {
      updatedBreakdown = fg.sourceBreakdown.map(b => {
        const poId = b.customerPo ? String(b.customerPo) : "";
        const poNo = cleanStr(b.customerPoNumber);
        const match = (poId && customerPoPriceMap.get(`${poId}_${fgId}`)) ||
                      (poNo && customerPoPriceMap.get(`${poNo}_${fgId}`)) ||
                      (poId && customerPoPriceMap.get(`${poId}_${cleanStr(resolvedFGName)}`)) ||
                      (poNo && customerPoPriceMap.get(`${poNo}_${cleanStr(resolvedFGName)}`)) ||
                      (poId && customerPoPriceMap.get(`${poId}_${cleanStr(resolvedFGCode)}`)) ||
                      (poNo && customerPoPriceMap.get(`${poNo}_${cleanStr(resolvedFGCode)}`)) ||
                      customerPoPriceMap.get(`general_${fgId}`) ||
                      customerPoPriceMap.get(`general_${cleanStr(resolvedFGName)}`);

        const curr = b.currency || match?.currency || "INR";
        const exRate = b.exchangeRate || match?.exchangeRate || resolveExchangeRateToINR(curr, prefixSettings);
        const origRate = Number(b.originalRate || match?.originalRate || b.rateInINR || b.sellingPrice || 0);
        const inrRate = Number(b.rateInINR || (origRate * exRate) || match?.rateInINR || 0);
        const bQty = Number(b.quantity || 0);
        const amtInINR = Math.round(bQty * inrRate * 100) / 100;

        return {
          customerPo: b.customerPo || match?.customerPo,
          customerPoNumber: b.customerPoNumber || match?.customerPoNumber || "",
          customerName: b.customerName || match?.customerName || "",
          quantity: bQty,
          monthKey: b.monthKey || undefined,
          currency: curr,
          originalRate: origRate,
          exchangeRate: exRate,
          rateInINR: inrRate,
          amountInINR: amtInINR
        };
      });
    } else {
      const match = customerPoPriceMap.get(`general_${fgId}`) ||
                    customerPoPriceMap.get(`general_${cleanStr(resolvedFGName)}`) ||
                    customerPoPriceMap.get(`general_${cleanStr(resolvedFGCode)}`);
      if (match) {
        const amtInINR = Math.round(fgQty * match.rateInINR * 100) / 100;
        updatedBreakdown = [{
          customerPo: match.customerPo,
          customerPoNumber: match.customerPoNumber,
          customerName: match.customerName,
          quantity: fgQty,
          currency: match.currency,
          originalRate: match.originalRate,
          exchangeRate: match.exchangeRate,
          rateInINR: match.rateInINR,
          amountInINR: amtInINR
        }];
      }
    }

    // Compute weighted average selling price in INR (respecting Manual Override first)
    const totalBreakdownAmountINR = updatedBreakdown.reduce((s, b) => s + (Number(b.amountInINR) || 0), 0);
    const totalBreakdownQty = updatedBreakdown.reduce((s, b) => s + (Number(b.quantity) || 0), 0);

    let resolvedSellingPrice = 0;
    let calculatedTotalPrice = 0;
    let resolvedPriceSource = fg.priceSource || "";
    let resolvedCurrency = "INR";
    let resolvedOriginalPrice = 0;
    let resolvedExchangeRate = 1;

    if (fg.priceSource === "Manual Override" && Number(fg.sellingPrice) > 0) {
      resolvedSellingPrice = Math.round(Number(fg.sellingPrice) * 100) / 100;
      calculatedTotalPrice = Math.round(fgQty * resolvedSellingPrice * 100) / 100;
      resolvedPriceSource = "Manual Override";
      resolvedCurrency = "INR";
      resolvedOriginalPrice = resolvedSellingPrice;
      resolvedExchangeRate = 1;
    } else if (totalBreakdownAmountINR > 0 && totalBreakdownQty > 0) {
      resolvedSellingPrice = Math.round((totalBreakdownAmountINR / totalBreakdownQty) * 100) / 100;
      calculatedTotalPrice = Math.abs(totalBreakdownQty - fgQty) < 0.001
        ? Math.round(totalBreakdownAmountINR * 100) / 100
        : Math.round(fgQty * resolvedSellingPrice * 100) / 100;
      const uniqueCurrs = [...new Set(updatedBreakdown.map(b => b.currency).filter(Boolean))];
      if (uniqueCurrs.length === 1 && uniqueCurrs[0] !== 'INR') {
        resolvedCurrency = uniqueCurrs[0];
        resolvedOriginalPrice = updatedBreakdown[0].originalRate;
        resolvedExchangeRate = updatedBreakdown[0].exchangeRate;
        resolvedPriceSource = `Customer PO (${uniqueCurrs[0]} @ ₹${resolvedExchangeRate})`;
      } else if (uniqueCurrs.length > 1) {
        resolvedCurrency = "MIXED";
        resolvedPriceSource = `Customer PO (Consolidated Multi-Currency: ${uniqueCurrs.join(', ')})`;
      } else {
        resolvedCurrency = "INR";
        resolvedOriginalPrice = resolvedSellingPrice;
        resolvedExchangeRate = 1;
        resolvedPriceSource = "Customer PO";
      }
    } else {
      // For Internal MRP (no Customer PO) or when PO price is not present: check Sales Price List first
      const sMatch = salesPriceMap.get(fgId ? String(fgId) : null) ||
                     salesPriceMap.get(cleanStr(resolvedFGName)) ||
                     salesPriceMap.get(cleanStr(resolvedFGCode)) ||
                     salesPriceMap.get(cleanKey(resolvedFGName)) ||
                     salesPriceMap.get(cleanKey(resolvedFGCode));

      if (sMatch && sMatch.rateInINR > 0) {
        resolvedSellingPrice = sMatch.rateInINR;
        calculatedTotalPrice = Math.round(fgQty * resolvedSellingPrice * 100) / 100;
        resolvedPriceSource = sMatch.priceSource || "Sales Price List";
        resolvedCurrency = sMatch.currency;
        resolvedOriginalPrice = sMatch.price;
        resolvedExchangeRate = sMatch.exchangeRate;
      } else if (Number(fg.sellingPrice || 0) > 0) {
        resolvedSellingPrice = Number(fg.sellingPrice);
        calculatedTotalPrice = Math.round(fgQty * resolvedSellingPrice * 100) / 100;
        resolvedCurrency = fg.currency || "INR";
        resolvedOriginalPrice = fg.originalSellingPrice || resolvedSellingPrice;
        resolvedExchangeRate = fg.exchangeRate || 1;
        resolvedPriceSource = fg.priceSource || "Customer PO";
      } else if (freshFG && Number(freshFG.sellingPrice || freshFG.price || 0) > 0) {
        const mCurr = (freshFG.currency || "INR").trim().toUpperCase();
        const mExRate = resolveExchangeRateToINR(mCurr, prefixSettings);
        resolvedSellingPrice = Math.round(Number(freshFG.sellingPrice || freshFG.price) * mExRate * 100) / 100;
        calculatedTotalPrice = Math.round(fgQty * resolvedSellingPrice * 100) / 100;
        resolvedPriceSource = mCurr !== "INR" ? `Master Catalog (${mCurr} @ ₹${mExRate})` : "Master Catalog";
        resolvedCurrency = mCurr;
        resolvedOriginalPrice = Number(freshFG.sellingPrice || freshFG.price);
        resolvedExchangeRate = mExRate;
      }
    }

    const bomDoc = findBOM(resolvedFGName, resolvedFGCode, fg.bomId, resolvedFGId);
    const nestedMaterials = [];

    explodeItemTree(resolvedFGName, resolvedFGCode, fgQty, resolvedFGName, 1, nestedMaterials, resolvedFGId, fg.bomId, combinedPoNumbers);

    enrichedFgItems.push({
      fgItem: resolvedFGId,
      fgItemName: resolvedFGName,
      fgItemCode: resolvedFGCode,
      description: resolvedDesc,
      quantity: fgQty,
      receivedQuantity: Number(fg.receivedQuantity) || 0,
      unit: fg.unit || freshFG?.unit || "PCS",
      sellingPrice: resolvedSellingPrice,
      totalPrice: calculatedTotalPrice,
      currency: resolvedCurrency,
      originalSellingPrice: resolvedOriginalPrice,
      exchangeRate: resolvedExchangeRate,
      priceSource: resolvedPriceSource || (combinedPoNumbers ? "Customer PO" : "Sales Price List"),
      poDeliveryDate: fg.poDeliveryDate ? new Date(fg.poDeliveryDate) : undefined,
      targetDate: fg.targetDate ? new Date(fg.targetDate) : undefined,
      customerPo: toValidObjectId(fg.customerPo),
      customerPoNumber: combinedPoNumbers,
      customerName: fg.customerName || plan.customerName || "",
      bomId: toValidObjectId(bomDoc?._id || fg.bomId),
      bomNumber: bomDoc?.bomNumber || (nestedMaterials.length > 0 ? "BOM-Active" : "BOM-Auto"),
      sourceBreakdown: (updatedBreakdown || []).map((b) => ({
        ...b,
        customerPo: toValidObjectId(b.customerPo),
      })),
      sourceCustomerPOs: fg.sourceCustomerPOs || [],
      nestedMaterials: nestedMaterials,
    });
  }

  // Reconcile procurement state from live linked Outward POs into requirements
  const reconcileReqList = (reqMap) => {
    reqMap.forEach((req, key) => {
      const prev = oldReqMap.get(key) || oldReqMap.get(cleanStr(req.materialName)) || oldReqMap.get(cleanStr(req.materialCode));
      const k1 = cleanStr(req.materialName);
      const k2 = cleanStr(req.materialCode);
      const mId = req.material ? String(req.material) : null;
      const poData = poItemLookup.get(mId) || poItemLookup.get(k1) || poItemLookup.get(k2) || poItemLookup.get(cleanKey(k1)) || poItemLookup.get(cleanKey(k2));

      if (poData && (poData.orderedQuantity > 0 || poData.poNumber)) {
        req.poNumber = poData.poNumber;
        req.orderedQuantity = poData.orderedQuantity;
        req.receivedQuantity = poData.receivedQuantity;
        if (req.receivedQuantity >= req.requiredQuantity && req.requiredQuantity > 0) {
          req.status = "Completed";
        } else {
          req.status = "PO Raised";
        }
      } else {
        // UNLINKED or No Active Linked PO: explicitly reset PO tracking
        req.poNumber = "";
        req.orderedQuantity = 0;
        req.receivedQuantity = 0;
        req.status = "Pending";
      }

      if (prev?.rfqNumber) req.rfqNumber = prev.rfqNumber;
      if (prev?.preferredVendor && !req.preferredVendor) req.preferredVendor = prev.preferredVendor;
      if (prev?.preferredVendorName && !req.preferredVendorName) req.preferredVendorName = prev.preferredVendorName;

      const ordered = req.orderedQuantity || (inTransitPoQtyMap.get(key) || 0);
      req.shortage = Math.max(0, req.requiredQuantity - req.currentStock - ordered);
    });
  };

  reconcileReqList(rmMap);
  reconcileReqList(boMap);
  reconcileReqList(componentMap);
  reconcileReqList(subAssemblyMap);
  reconcileReqList(consumableMap);

  // Preserve removed items that have active Purchase Orders so they are not orphaned
  const preserveRemovedWithPOs = (oldList, targetMap, itemType) => {
    (oldList || []).forEach((oldItem) => {
      const k = (oldItem.materialCode || oldItem.materialName || "").toLowerCase();
      const oldPo = oldItem.poNumber ? String(oldItem.poNumber).trim().toLowerCase() : "";
      const isPoActive = oldPo && validPlanPoNumbers.has(oldPo);
      if (!targetMap.has(k) && isPoActive && (oldItem.orderedQuantity > 0 || oldItem.status === "PO Raised")) {
        targetMap.set(k, {
          material: oldItem.material,
          materialName: oldItem.materialName,
          materialCode: oldItem.materialCode,
          description: oldItem.description || "(Retained: PO active, removed from latest BOM)",
          category: oldItem.category || "Retained Active Item",
          itemType: oldItem.itemType || itemType,
          requiredQuantity: 0,
          currentStock: oldItem.currentStock || 0,
          shortage: 0,
          unit: (itemType === "RM" || oldItem.itemType === "RM") ? "KG" : "NOS",
          status: oldItem.status || "PO Raised",
          poNumber: oldItem.poNumber || "",
          rfqNumber: oldItem.rfqNumber || "",
          orderedQuantity: oldItem.orderedQuantity || 0,
          receivedQuantity: oldItem.receivedQuantity || 0,
          preferredVendor: oldItem.preferredVendor,
          preferredVendorName: oldItem.preferredVendorName,
          sourceFGNames: oldItem.sourceFGNames || [],
          sourceCustomerPOs: oldItem.sourceCustomerPOs || []
        });
      }
    });
  };

  preserveRemovedWithPOs(plan.rmRequirements, rmMap, "RM");
  preserveRemovedWithPOs(plan.boRequirements, boMap, "BO");
  preserveRemovedWithPOs(plan.componentRequirements, componentMap, "Component");
  preserveRemovedWithPOs(plan.subAssemblyRequirements, subAssemblyMap, "SubAssembly");

  const rmRequirements = Array.from(rmMap.values());
  const boRequirements = Array.from(boMap.values());
  const componentRequirements = Array.from(componentMap.values());
  const subAssemblyRequirements = Array.from(subAssemblyMap.values());
  const consumableRequirements = Array.from(consumableMap.values());

  // Financial Metrics Calculation
  let totalIncome = 0;
  enrichedFgItems.forEach((f) => {
    totalIncome += Number(f.totalPrice || 0);
  });

  let totalGrossMaterialCost = 0;
  let totalEstimatedExpense = 0;

  const populateReqPricing = (reqList) => {
    reqList.forEach((r) => {
      const rmBoObj = allRmBoItems.find(
        (item) =>
          (item._id && r.material && String(item._id) === String(r.material)) ||
          (r.materialCode && item.code && item.code.toLowerCase() === r.materialCode.toLowerCase()) ||
          (r.materialName && item.name && item.name.toLowerCase() === r.materialName.toLowerCase())
      );
      const pricing = resolveMaterialPrice(r.materialName, r.materialCode, r.material, rmBoObj, r.bomUnitPrice, r.itemType);
      r.unitCost = pricing.unitCost;
      r.costSource = pricing.costSource;
      if (pricing.preferredVendor && !r.preferredVendor) r.preferredVendor = pricing.preferredVendor;
      if (pricing.preferredVendorName && !r.preferredVendorName) r.preferredVendorName = pricing.preferredVendorName;

      r.grossCost = Math.round(Number(r.requiredQuantity || 0) * r.unitCost * 100) / 100;
      r.shortageCost = Math.round(Number(r.shortage || 0) * r.unitCost * 100) / 100;

      totalGrossMaterialCost += r.grossCost;
      totalEstimatedExpense += r.shortageCost;
    });
  };

  populateReqPricing(rmRequirements);
  populateReqPricing(boRequirements);
  populateReqPricing(componentRequirements);
  populateReqPricing(consumableRequirements);

  enrichedFgItems.forEach((fg) => {
    let fgRmOnlyCost = 0;
    let fgBoOnlyCost = 0;
    if (Array.isArray(fg.nestedMaterials)) {
      const nList = fg.nestedMaterials;
      for (let idx = 0; idx < nList.length; idx++) {
        const nMat = nList[idx];
        const k1 = cleanStr(nMat.materialName);
        const k2 = cleanStr(nMat.materialCode);
        const poData = poItemLookup.get(k1) || poItemLookup.get(k2) || poItemLookup.get(cleanKey(k1)) || poItemLookup.get(cleanKey(k2));
        if (poData && (poData.orderedQuantity > 0 || poData.poNumber)) {
          nMat.poNumber = poData.poNumber;
          if (poData.receivedQuantity >= (Number(nMat.totalRequired) || 0) && (Number(nMat.totalRequired) || 0) > 0) {
            nMat.status = "Completed";
          } else {
            nMat.status = "PO Raised";
          }
        } else {
          nMat.poNumber = "";
          nMat.status = "Pending";
        }

        const pricing = resolveMaterialPrice(nMat.materialName, nMat.materialCode, undefined, undefined, nMat.bomUnitPrice, nMat.itemType);
        nMat.unitCost = pricing.unitCost;
        nMat.costSource = pricing.costSource;
        nMat.grossCost = Math.round(Number(nMat.totalRequired || 0) * pricing.unitCost * 100) / 100;
        nMat.shortageCost = Math.round(Number(nMat.shortage || 0) * pricing.unitCost * 100) / 100;

        // Only sum leaf nodes into FG RM/BO cost to avoid double-counting exploded sub-assemblies
        const nextMat = nList[idx + 1];
        const isParentExploded = Boolean(nextMat && Number(nextMat.level || 1) > Number(nMat.level || 1));
        if (!isParentExploded) {
          if (nMat.itemType === "BO") {
            fgBoOnlyCost += nMat.grossCost;
          } else {
            fgRmOnlyCost += nMat.grossCost;
          }
        }
      }
    }
    const fgQty = Math.max(1, Number(fg.quantity) || 1);
    fg.rmOnlyCost = Math.round(fgRmOnlyCost * 100) / 100;
    fg.boOnlyCost = Math.round(fgBoOnlyCost * 100) / 100;
    fg.rmTotalCost = Math.round((fgRmOnlyCost + fgBoOnlyCost) * 100) / 100;
    fg.rmUnitCost = Math.round((fg.rmTotalCost / fgQty) * 100) / 100;
  });

  // 5. Total Income from FG items (preserving Customer PO selling rates)
  totalIncome = Math.round(totalIncome * 100) / 100;
  totalGrossMaterialCost = Math.round(totalGrossMaterialCost * 100) / 100;
  totalEstimatedExpense = Math.round(totalEstimatedExpense * 100) / 100;

  // 6. Committed Expense from linked active Outward POs
  const committedExpense = Math.round(
    openPOs.reduce((sum, po) => {
      const amt = Number(po.grandTotal != null ? po.grandTotal : (po.totalAmount != null ? po.totalAmount : 0)) || 0;
      return sum + amt;
    }, 0) * 100
  ) / 100;

  const targetExpense = Number(plan.targetExpense || 0);
  const effectiveExpense = committedExpense > 0 ? committedExpense : totalEstimatedExpense;

  let budgetStatus = "Unset";
  if (targetExpense > 0) {
    if (effectiveExpense > targetExpense) {
      budgetStatus = "Over Budget";
    } else if (effectiveExpense >= targetExpense * 0.85) {
      budgetStatus = "Near Limit";
    } else {
      budgetStatus = "Within Budget";
    }
  }

  const projectedGrossProfit = Math.round((totalIncome - (committedExpense > 0 ? committedExpense : totalGrossMaterialCost)) * 100) / 100;
  const projectedMarginPercentage = totalIncome > 0
    ? Math.round((projectedGrossProfit / totalIncome) * 10000) / 100
    : 0;

  // Update plan fields
  plan.fgItems = enrichedFgItems;
  plan.rmRequirements = rmRequirements;
  plan.boRequirements = boRequirements;
  plan.componentRequirements = componentRequirements;
  plan.subAssemblyRequirements = subAssemblyRequirements;
  plan.consumableRequirements = consumableRequirements;
  plan.totalIncome = totalIncome;
  plan.totalGrossMaterialCost = totalGrossMaterialCost;
  plan.totalEstimatedExpense = totalEstimatedExpense;
  plan.committedExpense = committedExpense;
  plan.projectedGrossProfit = projectedGrossProfit;
  plan.projectedMarginPercentage = projectedMarginPercentage;
  plan.budgetStatus = budgetStatus;
  plan.bomSyncedAt = new Date();
  plan.isBOMOutdated = false;

  await plan.save();
  return plan;
};

/**
 * Synchronize MRP Plan Financials & Outward PO Commitments:
 * - Recalculates MRP Plan with live active Outward POs, Vendor Price Lists, and Inventory Valuations
 * - Automatically handles unlinking/deletions, resetting committed values and requirement statuses
 */
export const syncMRPPlanFinancials = async (planDocOrId, req) => {
  return await recalculateMRPWithLatestBOM(planDocOrId, req, { force: true });
};

/**
 * Controller to trigger explicit BOM sync for a single MRP Plan
 */
export const syncMRPPlanBOM = async (req, res) => {
  try {
    const { id } = req.params;
    const updatedPlan = await recalculateMRPWithLatestBOM(id, req, { force: true });
    if (!updatedPlan) {
      return res.status(404).json({ success: false, message: "MRP Plan not found" });
    }

    res.status(200).json({
      success: true,
      message: `MRP Plan ${updatedPlan.mrpNumber} synchronized successfully with latest BOM configurations, Customer PO data, and Sales Price Lists`,
      mrpPlan: updatedPlan
    });
  } catch (error) {
    console.error("Error syncing MRP Plan BOM:", error);
    res.status(500).json({ success: false, message: error.message || "Failed to sync MRP Plan BOM" });
  }
};

/**
 * Controller to bulk sync all active MRP Plans with latest FG BOMs
 */
export const syncAllMRPPlansBOM = async (req, res) => {
  try {
    const companyId = getCompanyId(req);
    const MRPPlan = req.getModel("MRPPlan", mrpPlanSchema);
    const activePlans = await MRPPlan.find({
      company: companyId,
      status: { $in: ["Planned", "In Procurement", "Draft", "Partially Completed"] }
    });

    const synced = [];
    for (const p of activePlans) {
      try {
        const syncedPlan = await recalculateMRPWithLatestBOM(p, req);
        if (syncedPlan) synced.push(syncedPlan.mrpNumber);
      } catch (err) {
        console.warn(`Failed to sync MRP Plan ${p.mrpNumber}:`, err);
      }
    }

    res.status(200).json({
      success: true,
      message: `Synchronized ${synced.length} active MRP plans with latest BOM configurations`,
      syncedMrpNumbers: synced
    });
  } catch (error) {
    console.error("Error bulk syncing MRP plans:", error);
    res.status(500).json({ success: false, message: error.message || "Failed to bulk sync MRP plans" });
  }
};

