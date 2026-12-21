import * as XLSX from "xlsx";

export type BomExcelItemType = "RawMaterial" | "BoughtOut" | "FGItem";

export interface ParsedBomExcelRow {
  rowNumber: number;
  itemType: BomExcelItemType;
  itemTypeLabel: string;
  itemName: string;
  quantity: number;
  unit: string;
  description: string;
  category: string;
  hsnCode: string;
  secondaryUnit: string;
  conversionFactor?: number;
  fgType?: "Component" | "Sub Assembly" | "Assembly";
  matchStatus: "matched" | "new" | "invalid";
  matchedMaster?: {
    _id: string;
    name: string;
    description: string;
    unit: string;
    hasSecondaryUnit?: boolean;
    secondaryUnit?: string;
    conversionFactor?: number;
  };
  errors: string[];
}

export interface ParsedBomExcelResult {
  allRows: ParsedBomExcelRow[];
  validRows: ParsedBomExcelRow[];
  matchedRows: ParsedBomExcelRow[];
  newMasterRows: ParsedBomExcelRow[];
  invalidRows: ParsedBomExcelRow[];
}

export const downloadFgBomExcelTemplate = () => {
  const headers = [
    "Item Type",
    "Item Name",
    "Quantity",
    "Unit",
    "Description",
    "Category",
    "HSN Code",
    "Secondary Unit",
    "Conversion Factor",
    "FG Type",
  ];

  const sampleRows = [
    [
      "RM",
      "MS Sheet 2mm",
      12.5,
      "KG",
      "IS 2062 Grade A Cold Rolled Sheet 2mm Thick",
      "Sheet Metal",
      "7208",
      "PCS",
      2,
      "",
    ],
    [
      "BO",
      "M8 x 25 Hex Bolt SS304",
      8,
      "NOS",
      "Stainless Steel 304 Full Thread Hex Bolt",
      "Fasteners",
      "7318",
      "",
      "",
      "",
    ],
    [
      "FG",
      "Main Mounting Bracket",
      2,
      "NOS",
      "Laser Cut & Powder Coated Bracket Sub-Assembly",
      "Sub Assemblies",
      "8483",
      "",
      "",
      "Sub Assembly",
    ],
  ];

  const wb = XLSX.utils.book_new();
  const wsData = [headers, ...sampleRows];
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  ws["!cols"] = [
    { wch: 14 }, // Item Type
    { wch: 28 }, // Item Name
    { wch: 12 }, // Quantity
    { wch: 10 }, // Unit
    { wch: 42 }, // Description
    { wch: 18 }, // Category
    { wch: 12 }, // HSN Code
    { wch: 16 }, // Secondary Unit
    { wch: 18 }, // Conversion Factor
    { wch: 16 }, // FG Type
  ];

  XLSX.utils.book_append_sheet(wb, ws, "BOM_Materials");

  const instructionsData = [
    ["FG BOM Excel Import — Instructions"],
    [""],
    ["Column", "Required?", "Details & Allowed Values"],
    [
      "Item Type",
      "Required",
      "Use RM (Raw Material), BO (Bought Out), or FG (Finished Good / Component / Sub Assembly / Assembly).",
    ],
    [
      "Item Name",
      "Required",
      "Exact material name. If it already exists in Master, it will be linked automatically; otherwise a new Master will be created.",
    ],
    ["Quantity", "Required", "Positive number (> 0) required per 1 unit of the parent FG Item."],
    [
      "Unit",
      "Required",
      "Primary UOM such as KG, NOS, PCS, MTR, SET, LTR. If matched to an existing master with Dual-UOM, secondary unit is also supported.",
    ],
    ["Description", "Optional", "Technical specification / grade / size (saved when auto-creating a new Master)."],
    ["Category", "Optional", "Category name (matched to existing Category or auto-created for new Masters)."],
    ["HSN Code", "Optional", "HSN code for newly created Masters."],
    ["Secondary Unit", "Optional", "Optional Dual-UOM secondary unit for newly created Masters (e.g. PCS)."],
    ["Conversion Factor", "Optional", "Numeric ratio (1 Primary Unit = X Secondary Units) when Secondary Unit is provided."],
    ["FG Type", "Optional", "Only for Item Type = FG: Component (default), Sub Assembly, or Assembly."],
  ];

  const wsInstr = XLSX.utils.aoa_to_sheet(instructionsData);
  wsInstr["!cols"] = [{ wch: 20 }, { wch: 12 }, { wch: 85 }];
  XLSX.utils.book_append_sheet(wb, wsInstr, "Instructions");

  XLSX.writeFile(wb, "FG_BOM_Import_Template.xlsx");
};

const normalizeHeaderKey = (k: string) =>
  String(k || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const getCell = (row: Record<string, any>, aliases: string[]): string => {
  const entries = Object.entries(row);
  for (const alias of aliases) {
    const normAlias = normalizeHeaderKey(alias);
    for (const [key, val] of entries) {
      if (normalizeHeaderKey(key) === normAlias) {
        return val !== undefined && val !== null ? String(val).trim() : "";
      }
    }
  }
  return "";
};

const parseItemType = (raw: string): { type: BomExcelItemType | null; label: string } => {
  const t = String(raw || "").trim().toLowerCase();
  if (!t) return { type: null, label: "" };
  if (t === "rm" || t === "rawmaterial" || t === "raw material" || t === "raw-material") {
    return { type: "RawMaterial", label: "Raw Material" };
  }
  if (t === "bo" || t === "boughtout" || t === "bought out" || t === "bought-out") {
    return { type: "BoughtOut", label: "Bought Out" };
  }
  if (
    t === "fg" ||
    t === "fgitem" ||
    t === "fg item" ||
    t === "finished good" ||
    t === "finished goods" ||
    t === "component" ||
    t === "sub assembly" ||
    t === "sub-assembly" ||
    t === "subassembly" ||
    t === "assembly"
  ) {
    return { type: "FGItem", label: "FG Item" };
  }
  return { type: null, label: raw };
};

const parseFgSubType = (rawType: string, rawFgType: string): "Component" | "Sub Assembly" | "Assembly" => {
  const combined = String(rawFgType || rawType || "").trim().toLowerCase();
  if (combined.includes("sub")) return "Sub Assembly";
  if (combined === "assembly") return "Assembly";
  return "Component";
};

export const parseFgBomExcelFile = async (
  file: File,
  context: {
    rawMaterials: any[];
    boughtOuts: any[];
    fgItems: any[];
    parentFgName?: string;
  }
): Promise<ParsedBomExcelResult> => {
  const data = await file.arrayBuffer();
  const workbook = XLSX.read(data, { type: "array" });
  const sheetName =
    workbook.SheetNames.find((s) => s.toLowerCase().includes("bom")) || workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rawRows: Record<string, any>[] = XLSX.utils.sheet_to_json(sheet, { defval: "" });

  // Build fast O(1) lookup maps for existing masters
  const rmMap = new Map<string, any>();
  (context.rawMaterials || []).forEach((m) => {
    const key = String(m?.name || "").trim().toLowerCase();
    if (key && !rmMap.has(key)) rmMap.set(key, m);
  });

  const boMap = new Map<string, any>();
  (context.boughtOuts || []).forEach((m) => {
    const key = String(m?.name || "").trim().toLowerCase();
    if (key && !boMap.has(key)) boMap.set(key, m);
  });

  const fgMap = new Map<string, any>();
  (context.fgItems || []).forEach((m) => {
    const key = String(m?.name || "").trim().toLowerCase();
    if (key && !fgMap.has(key)) fgMap.set(key, m);
  });

  const parentFgLower = String(context.parentFgName || "").trim().toLowerCase();
  const allRows: ParsedBomExcelRow[] = [];

  rawRows.forEach((raw, idx) => {
    const rowNumber = idx + 2; // Excel row number (header = 1)
    const rawType = getCell(raw, ["Item Type", "Type", "Material Type", "Category Type"]);
    const itemName = getCell(raw, ["Item Name", "Material Name", "Name", "Component Name", "Part Name"]);
    const rawQty = getCell(raw, ["Quantity", "Qty", "Required Qty", "BOM Qty"]);
    const rawUnit = getCell(raw, ["Unit", "UOM", "Primary Unit"]);
    const description = getCell(raw, ["Description", "Descriptions", "Technical Description", "Specification", "Specs"]);
    const category = getCell(raw, ["Category", "Category Name"]);
    const hsnCode = getCell(raw, ["HSN Code", "HSN"]);
    const secondaryUnit = getCell(raw, ["Secondary Unit", "Sec Unit", "Alt Unit"]);
    const rawConv = getCell(raw, ["Conversion Factor", "Conv Factor", "Ratio"]);
    const rawFgType = getCell(raw, ["FG Type", "Sub Type", "Assembly Type"]);

    // Skip completely blank trailing rows
    if (!rawType && !itemName && !rawQty && !rawUnit && !description) {
      return;
    }

    const errors: string[] = [];
    const { type: parsedType, label: typeLabel } = parseItemType(rawType);
    if (!parsedType) {
      errors.push(`Invalid Item Type "${rawType || "(blank)"}" — use RM, BO, or FG`);
    }

    if (!itemName) {
      errors.push("Item Name is required");
    }

    const qtyNum = Number(rawQty);
    if (!rawQty || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      errors.push("Quantity must be a positive number (> 0)");
    }

    const effectiveType: BomExcelItemType = parsedType || "RawMaterial";
    const unit = rawUnit || (effectiveType === "RawMaterial" ? "KG" : "NOS");

    if (effectiveType === "FGItem" && parentFgLower && itemName.toLowerCase() === parentFgLower) {
      errors.push("Cannot add parent FG Item to its own BOM (circular reference)");
    }

    const convNum = rawConv ? Number(rawConv) : undefined;
    if (secondaryUnit && (!convNum || !Number.isFinite(convNum) || convNum <= 0)) {
      errors.push("Conversion Factor (> 0) is required when Secondary Unit is provided");
    }

    let matchedMaster: ParsedBomExcelRow["matchedMaster"] | undefined;
    if (errors.length === 0) {
      const lookupKey = itemName.toLowerCase();
      const found =
        effectiveType === "RawMaterial"
          ? rmMap.get(lookupKey)
          : effectiveType === "BoughtOut"
            ? boMap.get(lookupKey)
            : fgMap.get(lookupKey);

      if (found) {
        matchedMaster = {
          _id: String(found._id || found.id || ""),
          name: found.name || itemName,
          description: found.descriptions || found.description || found.specification || "",
          unit: found.unit || unit,
          hasSecondaryUnit: Boolean(found.hasSecondaryUnit),
          secondaryUnit: found.secondaryUnit || "",
          conversionFactor: Number(found.conversionFactor) || 1,
        };
      }
    }

    allRows.push({
      rowNumber,
      itemType: effectiveType,
      itemTypeLabel: typeLabel || (effectiveType === "RawMaterial" ? "Raw Material" : effectiveType === "BoughtOut" ? "Bought Out" : "FG Item"),
      itemName,
      quantity: Number.isFinite(qtyNum) ? qtyNum : 0,
      unit,
      description,
      category,
      hsnCode,
      secondaryUnit,
      conversionFactor: convNum,
      fgType: effectiveType === "FGItem" ? parseFgSubType(rawType, rawFgType) : undefined,
      matchStatus: errors.length > 0 ? "invalid" : matchedMaster ? "matched" : "new",
      matchedMaster,
      errors,
    });
  });

  const validRows = allRows.filter((r) => r.matchStatus !== "invalid");
  const matchedRows = allRows.filter((r) => r.matchStatus === "matched");
  const newMasterRows = allRows.filter((r) => r.matchStatus === "new");
  const invalidRows = allRows.filter((r) => r.matchStatus === "invalid");

  return {
    allRows,
    validRows,
    matchedRows,
    newMasterRows,
    invalidRows,
  };
};
