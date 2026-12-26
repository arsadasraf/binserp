/**
 * Central Human-Readable Error Formatter
 *
 * Converts raw MongoDB / Mongoose / Express / Multer errors (both Error objects
 * and raw error message strings) into clean, business-friendly messages so users
 * never see internal DB names, index names, ObjectIds, or stack traces.
 */

const COLLECTION_LABELS = {
  incomingpos: "Customer PO",
  incomingpo: "Customer PO",
  salesorders: "Sales Order",
  orderacknowledgements: "Order Acknowledgement",
  quotations: "Quotation",
  deliverychallans: "Delivery Challan",
  invoices: "Sales Invoice",
  pricelists: "Price List",
  purchaseorders: "Purchase Order",
  purchasebills: "Purchase Bill",
  incomingquotations: "Vendor Quotation",
  outwardrfqs: "Outward RFQ",
  mrpplans: "MRP Demand Plan",
  grns: "Material GRN",
  fggrns: "FG GRN",
  fgitems: "Finished Good",
  rawmaterials: "Raw Material",
  boughtouts: "Bought-Out Item",
  rmboitems: "Material Item",
  consumableitems: "Consumable Item",
  inventories: "Inventory Item",
  vendors: "Vendor",
  customers: "Customer",
  categories: "Category",
  locations: "Storage Location",
  jobworks: "Job Work Challan",
  jobworkchallans: "Job Work Challan",
  jobworksuppliers: "Job Work Supplier",
  materialrequests: "Material Request",
  materialissues: "Material Issue",
  boms: "BOM",
  components: "Component",
  employees: "Employee",
  users: "User",
  companies: "Company",
  roles: "Role",
  departments: "Department",
  incomingqcs: "Incoming QC Report",
  fgqcs: "FG QC Report",
  jobworkqcs: "Job Work QC Report",
  leads: "Lead",
  salaries: "Salary Record",
};

const FIELD_LABELS = {
  poNumber: "PO Number",
  orderNumber: "Order Number",
  oaNumber: "OA Number",
  acknowledgementNumber: "OA Number",
  billNumber: "Bill Number",
  grnNumber: "GRN Number",
  invoiceNumber: "Invoice Number",
  challanNumber: "Challan Number",
  dcNumber: "DC Number",
  quotationNumber: "Quotation Number",
  rfqNumber: "RFQ Number",
  mrpNumber: "MRP Number",
  requestNumber: "Request Number",
  issueNumber: "Issue Number",
  bomNumber: "BOM Number",
  code: "Code",
  materialCode: "Item Code",
  componentCode: "Component Code",
  name: "Name",
  materialName: "Item Name",
  componentName: "Component Name",
  revisionNumber: "Revision Number",
  email: "Email Address",
  phone: "Phone Number",
  mobile: "Mobile Number",
  employeeId: "Employee ID",
  empCode: "Employee Code",
  gst: "GST Number",
  gstNumber: "GST Number",
  pan: "PAN Number",
  username: "Username",
  companyId: "Company ID",
  customer: "Customer",
  vendor: "Vendor",
  supplier: "Supplier",
  material: "Material",
  fgItem: "Finished Good",
  categoryId: "Category",
  locationId: "Storage Location",
  mrpPlan: "MRP Plan",
  mrpPlanId: "MRP Plan",
  _id: "Record ID",
};

const humanizeFieldName = (rawField = "") => {
  const clean = String(rawField || "").trim().replace(/^.*\./, "");
  if (!clean) return "Field";
  if (FIELD_LABELS[clean]) return FIELD_LABELS[clean];
  const spaced = clean
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

const humanizeCollectionName = (rawColl = "") => {
  const clean = String(rawColl || "")
    .trim()
    .split(".")
    .pop()
    .toLowerCase();
  if (!clean) return "Record";
  return COLLECTION_LABELS[clean] || "Record";
};

/**
 * Checks whether a string looks like a raw database/Mongoose/internal error.
 */
export const isRawDatabaseErrorMessage = (msg) => {
  if (!msg || typeof msg !== "string") return false;
  return (
    /E11000\s+duplicate\s+key/i.test(msg) ||
    /dup\s+key\s*:/i.test(msg) ||
    /Cast\s+to\s+(ObjectId|Number|Date|Boolean|Array)\s+failed/i.test(msg) ||
    /validation\s+failed\s*:/i.test(msg) ||
    /Path\s+`[^`]+`\s+is\s+required/i.test(msg) ||
    /is\s+not\s+a\s+valid\s+enum\s+value\s+for\s+path/i.test(msg) ||
    /Mongo(Server|Network|Parse|Timeout|BulkWrite|Error)/i.test(msg) ||
    /BSON(Type)?Error/i.test(msg) ||
    /bins_company_[a-z0-9_]+\./i.test(msg) ||
    /ObjectId\(['"][0-9a-fA-F]{24}['"]\)/.test(msg) ||
    /WriteConflict|TransientTransactionError/i.test(msg) ||
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(msg)
  );
};

const parseDuplicateKeyFromString = (rawMsg) => {
  // Collection: "... collection: bins_company_xxx.incomingpos index: ..."
  const collMatch = rawMsg.match(/collection:\s*([^\s]+)/i);
  const collectionLabel = humanizeCollectionName(collMatch ? collMatch[1] : "");

  // Index: "... index: company_1_poNumber_1_customer_1 ..."
  const indexMatch = rawMsg.match(/index:\s*([^\s]+)/i);
  const indexName = indexMatch ? indexMatch[1] : "";

  // Dup key payload: "... dup key: { company: ObjectId('...'), poNumber: "PO/123", customer: ObjectId('...') }"
  const dupMatch = rawMsg.match(/dup\s+key:\s*\{([^}]+)\}/i);
  const entries = [];
  let hasCustomerScope = false;
  let hasVendorScope = false;

  if (dupMatch && dupMatch[1]) {
    // Parse key: value pairs safely
    const pairRegex = /([a-zA-Z0-9_.$]+)\s*:\s*("([^"]*)"|'([^']*)'|ObjectId\([^)]*\)|[^,]+)/g;
    let m;
    while ((m = pairRegex.exec(dupMatch[1])) !== null) {
      const key = (m[1] || "").trim();
      const rawVal = (m[2] || "").trim();
      const unquotedVal = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : rawVal;

      if (key === "company" || key === "companyId" || key === "tenantId") continue;
      if (key === "customer" || key === "customerId") {
        hasCustomerScope = true;
        if (!/^ObjectId\(/i.test(rawVal) && unquotedVal && unquotedVal !== "null") {
          entries.push({ key, label: humanizeFieldName(key), value: unquotedVal });
        }
        continue;
      }
      if (key === "vendor" || key === "vendorId") {
        hasVendorScope = true;
        if (!/^ObjectId\(/i.test(rawVal) && unquotedVal && unquotedVal !== "null") {
          entries.push({ key, label: humanizeFieldName(key), value: unquotedVal });
        }
        continue;
      }
      if (/^ObjectId\(/i.test(rawVal)) continue;

      entries.push({
        key,
        label: humanizeFieldName(key),
        value: unquotedVal === "null" || unquotedVal === "undefined" ? "" : unquotedVal,
      });
    }
  }

  return { collectionLabel, indexName, entries, hasCustomerScope, hasVendorScope };
};

const formatDuplicateKeyErrorObject = (err, rawMsg) => {
  const parsed = parseDuplicateKeyFromString(rawMsg || "");
  let { collectionLabel, entries, hasCustomerScope, hasVendorScope } = parsed;

  // Also inspect structured Mongoose/MongoDB err.keyValue if present
  if (entries.length === 0 && err && typeof err === "object" && err.keyValue && typeof err.keyValue === "object") {
    for (const [k, v] of Object.entries(err.keyValue)) {
      if (k === "company" || k === "companyId" || k === "tenantId") continue;
      if (k === "customer" || k === "customerId") {
        hasCustomerScope = true;
        continue;
      }
      if (k === "vendor" || k === "vendorId") {
        hasVendorScope = true;
        continue;
      }
      const valStr = v === null || v === undefined ? "" : String(v).trim();
      if (/^[0-9a-fA-F]{24}$/.test(valStr)) continue;
      entries.push({ key: k, label: humanizeFieldName(k), value: valStr });
    }
  }

  const scopeSuffix = hasCustomerScope
    ? " for this customer"
    : hasVendorScope
    ? " for this vendor"
    : "";

  const nonEmptyEntries = entries.filter((e) => e.value !== "");
  if (nonEmptyEntries.length > 0) {
    const desc = nonEmptyEntries.map((e) => `${e.label} "${e.value}"`).join(" and ");
    return `A ${collectionLabel} with ${desc} already exists${scopeSuffix}. Please use a different value or edit the existing record.`;
  }

  if (entries.length > 0) {
    const fieldNames = entries.map((e) => e.label).join(", ");
    return `A duplicate ${collectionLabel} with the same ${fieldNames} already exists${scopeSuffix}. Please provide a unique value.`;
  }

  return `This ${collectionLabel} already exists${scopeSuffix}. Duplicate entries are not allowed.`;
};

const formatValidationString = (rawMsg) => {
  let msg = String(rawMsg || "");
  // Strip leading "<Model> validation failed: "
  msg = msg.replace(/^[A-Za-z0-9_]+\s+validation\s+failed:\s*/i, "");
  // Convert "Path `field` is required." -> "Field is required."
  msg = msg.replace(/Path\s+`([^`]+)`\s+is\s+required\.?/gi, (_m, f) => `${humanizeFieldName(f)} is required.`);
  // Convert "`val` is not a valid enum value for path `field`."
  msg = msg.replace(
    /`([^`]+)`\s+is\s+not\s+a\s+valid\s+enum\s+value\s+for\s+path\s+`([^`]+)`\.?/gi,
    (_m, val, f) => `"${val}" is not a valid option for ${humanizeFieldName(f)}.`
  );
  // Convert "Cast to Number failed for value "abc" (type string) at path "rate""
  msg = msg.replace(
    /Cast\s+to\s+([A-Za-z]+)\s+failed\s+for\s+value\s+"?([^"(]+)"?\s*(?:\([^)]*\))?\s*at\s+path\s+"?([^",\s]+)"?(?:\s+for\s+model\s+"[^"]*")?\.?/gi,
    (_m, typeName, _val, field) => {
      const label = humanizeFieldName(field);
      if (/ObjectId/i.test(typeName)) {
        return `Invalid selection for ${label}. Please select a valid option from the list.`;
      }
      if (/Number/i.test(typeName)) {
        return `${label} must be a valid number.`;
      }
      if (/Date/i.test(typeName)) {
        return `${label} must be a valid date.`;
      }
      return `Invalid value provided for ${label}.`;
    }
  );
  // Strip remaining field prefix like "items.0.rate: " when followed by clean sentence
  msg = msg.replace(/\b[a-zA-Z0-9_]+(?:\.\d+)?\.([a-zA-Z0-9_]+):\s*/g, (_m, f) => `${humanizeFieldName(f)}: `);
  return msg.trim() || "Some fields have invalid values. Please check your input and try again.";
};

/**
 * Formats an Error object OR raw error string into `{ statusCode, message }`.
 * Always safe and non-breaking: already human-readable messages pass through unchanged.
 */
export const formatHumanReadableError = (errOrMessage, fallbackStatus = 500) => {
  const isObj = errOrMessage && typeof errOrMessage === "object";
  const rawMsg = isObj ? String(errOrMessage.message || "") : String(errOrMessage || "");
  const code = isObj ? errOrMessage.code : undefined;
  const name = isObj ? errOrMessage.name : "";

  // 1. MongoDB Duplicate Key (E11000 / 11001)
  if (code === 11000 || code === 11001 || /E11000\s+duplicate\s+key/i.test(rawMsg) || /dup\s+key\s*:/i.test(rawMsg)) {
    return {
      statusCode: 409,
      message: formatDuplicateKeyErrorObject(isObj ? errOrMessage : null, rawMsg),
    };
  }

  // 2. Mongoose ValidationError
  if (name === "ValidationError" || /validation\s+failed\s*:/i.test(rawMsg) || /Path\s+`[^`]+`\s+is\s+required/i.test(rawMsg) || /is\s+not\s+a\s+valid\s+enum\s+value\s+for\s+path/i.test(rawMsg)) {
    if (isObj && errOrMessage.errors && typeof errOrMessage.errors === "object") {
      const parts = Object.values(errOrMessage.errors).map((e) => formatValidationString(e?.message || "Invalid input"));
      return {
        statusCode: 400,
        message: [...new Set(parts)].join("; ") || "Please check the required fields and try again.",
      };
    }
    return {
      statusCode: 400,
      message: formatValidationString(rawMsg),
    };
  }

  // 3. Mongoose CastError / BSONError
  if (name === "CastError" || name === "BSONError" || name === "BSONTypeError" || /Cast\s+to\s+(ObjectId|Number|Date|Boolean|Array)\s+failed/i.test(rawMsg)) {
    if (isObj && errOrMessage.path) {
      const label = humanizeFieldName(errOrMessage.path);
      if (errOrMessage.kind === "ObjectId") {
        return {
          statusCode: 400,
          message: `Invalid selection for ${label}. Please re-select from the dropdown and try again.`,
        };
      }
      return {
        statusCode: 400,
        message: `Invalid value for ${label}. Please check your input and try again.`,
      };
    }
    return {
      statusCode: 400,
      message: formatValidationString(rawMsg),
    };
  }

  // 4. Write Conflict / Transaction Retry
  if (/WriteConflict|TransientTransactionError/i.test(rawMsg)) {
    return {
      statusCode: 409,
      message: "This record was updated at the same time by another action. Please try again.",
    };
  }

  // 5. DB Connection / Network Timeout
  if (
    name === "MongoNetworkError" ||
    name === "MongoServerSelectionError" ||
    name === "MongoTimeoutError" ||
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|MongoNetworkError|MongoServerSelectionError/i.test(rawMsg)
  ) {
    return {
      statusCode: 503,
      message: "The server or database is temporarily busy. Please try again in a moment.",
    };
  }

  // 6. Multer File Upload Errors
  if (name === "MulterError" || code === "LIMIT_FILE_SIZE" || code === "LIMIT_UNEXPECTED_FILE") {
    if (code === "LIMIT_FILE_SIZE") {
      return { statusCode: 400, message: "Uploaded file is too large. Please upload a smaller file." };
    }
    return { statusCode: 400, message: "File upload failed. Please check the file format and try again." };
  }

  // 7. JSON Syntax Error in request body
  if (name === "SyntaxError" && /JSON/i.test(rawMsg)) {
    return { statusCode: 400, message: "Invalid request data format. Please refresh the page and try again." };
  }

  // 8. JWT Auth Errors
  if (name === "TokenExpiredError") {
    return { statusCode: 401, message: "Your session has expired. Please log in again." };
  }
  if (name === "JsonWebTokenError") {
    return { statusCode: 401, message: "Invalid session token. Please log in again." };
  }

  // 9. Scrub any remaining accidental internal DB/ObjectId leaks
  if (/bins_company_[a-z0-9_]+\.|ObjectId\(['"][0-9a-fA-F]{24}['"]\)|MongoServerError/i.test(rawMsg)) {
    return {
      statusCode: fallbackStatus >= 400 ? fallbackStatus : 500,
      message: "A database error occurred while processing your request. Please check your input or contact support.",
    };
  }

  return {
    statusCode: fallbackStatus,
    message: rawMsg || "Something went wrong. Please try again.",
  };
};
