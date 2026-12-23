import { useEffect, useRef } from "react";

export const DATA_MUTATED_EVENT = "binserp:data-mutated";

export interface DataMutatedDetail {
  endpoint: string;
  method: string;
  tags: string[];
}

const SKIP_MUTATION_PATTERNS = [
  "/login",
  "/logout",
  "/refresh",
  "/auth/",
  "/export",
  "/pdf",
  "/excel",
  "/preview",
  "/audit-",
  "/base64",
];

/**
 * Maps a mutated API endpoint path to the exact affected RTK Query tags.
 * Keeps invalidation surgical so unrelated modules/master lists stay cached.
 */
export function resolveTagsForEndpoint(endpoint: string): string[] {
  if (!endpoint) return [];
  const lower = endpoint.toLowerCase();

  if (SKIP_MUTATION_PATTERNS.some((p) => lower.includes(p))) {
    return [];
  }

  const tags = new Set<string>();
  const add = (...list: string[]) => list.forEach((t) => tags.add(t));

  // Store GRN / FG GRN
  if (lower.includes("/api/store/grn") || lower.includes("/api/store/fg-grn")) {
    add("StoreGrn", "StoreInventory", "StorePo", "PurchaseBill", "PurchaseMRP");
  }
  // Store Material Issue
  if (lower.includes("/api/store/material-issue")) {
    add("StoreMaterialIssue", "StoreInventory", "StoreMaterialRequest", "PurchaseMRP");
  }
  // Store Material Request
  if (lower.includes("/api/store/material-request")) {
    add("StoreMaterialRequest", "StoreMaterialIssue");
  }
  // Store Job Work (Challans, Returns, Receipts)
  if (lower.includes("/api/store/jobwork") || lower.includes("/api/store/job-work")) {
    add("StoreInventory", "StorePo", "PurchaseBill", "PurchaseMRP", "StoreMasters");
  }
  // Store WIP Transactions (Return to Store, Transfer to FG, Conversions)
  if (lower.includes("/api/store/wip")) {
    add("StoreInventory", "StoreGrn", "PurchaseMRP", "StoreMaterialIssue");
  }
  // Store MRB / Rejection & Rework
  if (lower.includes("/api/store/mrb") || lower.includes("/api/quality/")) {
    add("StoreInventory", "StoreGrn");
  }
  // Store Inventory & Master UOM Sync
  if (lower.includes("/api/store/inventory") || lower.includes("/api/store/sync-master-uoms")) {
    add("StoreInventory", "StoreMasters", "StoreBom");
  }
  // Store Item Masters & BOM
  if (
    lower.includes("/api/store/raw-material") ||
    lower.includes("/api/store/bought-out") ||
    lower.includes("/api/store/rm-bo-item") ||
    lower.includes("/api/store/consumable") ||
    lower.includes("/api/store/fg-item") ||
    lower.includes("/api/store/bom")
  ) {
    add("StoreMasters", "StoreInventory", "StoreBom");
  }
  // Store General Masters
  if (
    lower.includes("/api/store/vendor") ||
    lower.includes("/api/store/customer") ||
    lower.includes("/api/store/location") ||
    lower.includes("/api/store/category") ||
    lower.includes("/api/store/company-info") ||
    lower.includes("/api/store/process") ||
    lower.includes("/api/store/prefix")
  ) {
    add("StoreMasters");
  }
  // Purchase PO
  if (lower.includes("/api/purchase/po")) {
    add("StorePo", "PurchaseMRP", "PurchaseBill");
  }
  // Purchase Bill
  if (lower.includes("/api/purchase/bill")) {
    add("PurchaseBill", "PurchaseMRP", "StorePo", "StoreGrn");
  }
  // Purchase MRP
  if (lower.includes("/api/purchase/mrp")) {
    add("PurchaseMRP", "StorePo", "PurchaseBill");
  }
  // Purchase RFQ / Vendor Quotation / Vendor Price List
  if (lower.includes("/api/purchase/rfq")) {
    add("PurchaseRfq", "PurchaseMRP");
  }
  if (lower.includes("/api/purchase/quotation")) {
    add("VendorQuotation", "PurchaseRfq");
  }
  if (lower.includes("/api/purchase/price-list")) {
    add("VendorPriceList");
  }
  // Sales
  if (lower.includes("/api/sales/incoming-po")) {
    add("StorePo", "StoreOrder", "PurchaseMRP");
  }
  if (lower.includes("/api/sales/order")) {
    add("StoreOrder", "StorePo", "PurchaseMRP");
  }
  if (lower.includes("/api/sales/dc")) {
    add("StoreDc", "StoreInventory", "StoreOrder", "StoreInvoice");
  }
  if (lower.includes("/api/sales/invoice")) {
    add("StoreInvoice", "StoreInventory", "StoreOrder", "StoreDc");
  }
  if (lower.includes("/api/sales/quotation")) {
    add("StoreQuotation");
  }
  if (lower.includes("/api/sales/incoming-rfq")) {
    add("IncomingRFQ");
  }
  if (lower.includes("/api/sales/price-list")) {
    add("StorePriceList");
  }
  // HR
  if (lower.includes("/api/hr/") || lower.includes("/api/employee") || lower.includes("/api/attendance")) {
    add("Employees", "Attendance");
  }
  // PPC
  if (lower.includes("/api/ppc/")) {
    add("PpcOrders", "ProductionOrders", "RouteCards", "Jobs", "Components", "Allotments");
  }

  return Array.from(tags);
}

/**
 * Emits a lightweight browser event after any successful POST/PUT/PATCH/DELETE.
 * StoreProvider listens and invalidates only the affected RTK Query tags.
 */
export function notifyDataMutated(endpoint: string, method: string): void {
  if (typeof window === "undefined") return;
  const tags = resolveTagsForEndpoint(endpoint);
  if (tags.length === 0) return;

  window.dispatchEvent(
    new CustomEvent<DataMutatedDetail>(DATA_MUTATED_EVENT, {
      detail: { endpoint, method, tags },
    })
  );
}

/**
 * Reusable hook for standalone useState tabs (WIP, Job Work, MRP, etc.)
 * to automatically refresh (debounced) when a related mutation succeeds anywhere in the app.
 */
export function useDataMutationSync(
  watchedTags: string[],
  onMutate: () => void,
  debounceMs = 250
): void {
  const onMutateRef = useRef(onMutate);
  onMutateRef.current = onMutate;

  const watchedKey = watchedTags.join("|");

  useEffect(() => {
    if (typeof window === "undefined" || !watchedKey) return;
    const watchedSet = new Set(watchedKey.split("|"));
    let timer: ReturnType<typeof setTimeout> | null = null;

    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<DataMutatedDetail>).detail;
      if (!detail || !Array.isArray(detail.tags)) return;
      if (detail.tags.some((t) => watchedSet.has(t))) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          onMutateRef.current();
        }, debounceMs);
      }
    };

    window.addEventListener(DATA_MUTATED_EVENT, handler);
    return () => {
      window.removeEventListener(DATA_MUTATED_EVENT, handler);
      if (timer) clearTimeout(timer);
    };
  }, [watchedKey, debounceMs]);
}
