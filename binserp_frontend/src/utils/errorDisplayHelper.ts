/**
 * Frontend Fallback Human-Readable Error Sanitizer
 *
 * Ensures no raw MongoDB / Mongoose / network error strings ever leak to UI dialogs
 * or toasts (even from direct fetch calls or legacy endpoints).
 */

const COLLECTION_LABELS: Record<string, string> = {
  incomingpos: "Customer PO",
  salesorders: "Sales Order",
  quotations: "Quotation",
  deliverychallans: "Delivery Challan",
  invoices: "Sales Invoice",
  purchaseorders: "Purchase Order",
  purchasebills: "Purchase Bill",
  mrpplans: "MRP Demand Plan",
  grns: "Material GRN",
  fggrns: "FG GRN",
  fgitems: "Finished Good",
  rawmaterials: "Raw Material",
  boughtouts: "Bought-Out Item",
  consumableitems: "Consumable Item",
  vendors: "Vendor",
  customers: "Customer",
  categories: "Category",
  locations: "Storage Location",
  jobworks: "Job Work Challan",
  materialrequests: "Material Request",
  materialissues: "Material Issue",
  employees: "Employee",
  users: "User",
};

const FIELD_LABELS: Record<string, string> = {
  poNumber: "PO Number",
  orderNumber: "Order Number",
  billNumber: "Bill Number",
  grnNumber: "GRN Number",
  invoiceNumber: "Invoice Number",
  challanNumber: "Challan Number",
  quotationNumber: "Quotation Number",
  mrpNumber: "MRP Number",
  code: "Code",
  name: "Name",
  email: "Email Address",
  phone: "Phone Number",
  gst: "GST Number",
};

const humanizeField = (field: string): string => {
  const clean = (field || "").trim().replace(/^.*\./, "");
  if (!clean) return "Field";
  if (FIELD_LABELS[clean]) return FIELD_LABELS[clean];
  const spaced = clean.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export function humanizeErrorMessage(rawInput: unknown, fallback = "Something went wrong. Please try again."): string {
  const raw =
    typeof rawInput === "string"
      ? rawInput
      : rawInput && typeof rawInput === "object" && "message" in rawInput
      ? String((rawInput as any).message || "")
      : "";

  const msg = raw.trim();
  if (!msg) return fallback;

  // 1. MongoDB E11000 Duplicate Key Error
  if (/E11000\s+duplicate\s+key/i.test(msg) || /dup\s+key\s*:/i.test(msg)) {
    const collMatch = msg.match(/collection:\s*([^\s]+)/i);
    const collKey = collMatch ? collMatch[1].split(".").pop()?.toLowerCase() || "" : "";
    const collLabel = COLLECTION_LABELS[collKey] || "Record";

    const dupMatch = msg.match(/dup\s+key:\s*\{([^}]+)\}/i);
    const entries: Array<{ label: string; value: string }> = [];
    let hasCustomerScope = false;
    let hasVendorScope = false;

    if (dupMatch && dupMatch[1]) {
      const pairRegex = /([a-zA-Z0-9_.$]+)\s*:\s*("([^"]*)"|'([^']*)'|ObjectId\([^)]*\)|[^,]+)/g;
      let m: RegExpExecArray | null;
      while ((m = pairRegex.exec(dupMatch[1])) !== null) {
        const key = (m[1] || "").trim();
        const rawVal = (m[2] || "").trim();
        const val = m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : rawVal;
        if (key === "company" || key === "companyId") continue;
        if (key === "customer" || key === "customerId") {
          hasCustomerScope = true;
          continue;
        }
        if (key === "vendor" || key === "vendorId") {
          hasVendorScope = true;
          continue;
        }
        if (/^ObjectId\(/i.test(rawVal) || val === "null" || val === "undefined") continue;
        if (val) entries.push({ label: humanizeField(key), value: val });
      }
    }

    const scopeSuffix = hasCustomerScope ? " for this customer" : hasVendorScope ? " for this vendor" : "";
    if (entries.length > 0) {
      const desc = entries.map((e) => `${e.label} "${e.value}"`).join(" and ");
      return `A ${collLabel} with ${desc} already exists${scopeSuffix}. Please use a different value or edit the existing record.`;
    }
    return `This ${collLabel} already exists${scopeSuffix}. Duplicate entries are not allowed.`;
  }

  // 2. Mongoose CastError / ValidationError
  if (/Cast\s+to\s+ObjectId\s+failed/i.test(msg)) {
    return "An invalid item or reference was selected. Please re-select from the dropdown and try again.";
  }
  if (/Cast\s+to\s+Number\s+failed/i.test(msg)) {
    return "Please enter a valid numeric value in all number fields.";
  }
  if (/validation\s+failed\s*:/i.test(msg)) {
    return msg
      .replace(/^[A-Za-z0-9_]+\s+validation\s+failed:\s*/i, "")
      .replace(/Path\s+`([^`]+)`\s+is\s+required\.?/gi, (_m, f) => `${humanizeField(f)} is required.`);
  }

  // 3. Browser / Network fetch failures
  if (/^Failed to fetch$/i.test(msg) || /NetworkError/i.test(msg) || /Load failed/i.test(msg)) {
    return "Unable to reach the server. Please check your internet connection and try again.";
  }
  if (/^HTTP error!\s*status:\s*5\d\d$/i.test(msg)) {
    return "The server encountered an unexpected error. Please try again in a moment.";
  }

  // 4. Scrub accidental DB/ObjectId leaks
  if (/bins_company_[a-z0-9_]+\.|ObjectId\(['"][0-9a-fA-F]{24}['"]\)|MongoServerError/i.test(msg)) {
    return fallback;
  }

  return msg;
}
