/**
 * Customer PO Filter-Based Complete Excel Export Helper
 * Generates a 2-sheet .xlsx workbook from the currently filtered Customer POs:
 *   Sheet 1: Customer PO Summary (one row per PO with full metadata, fulfillment & With/Without Tax INR totals)
 *   Sheet 2: Item-Wise PO Details (one row per line item with Item Name & Technical Description, never raw item codes)
 */

import { getPoOaNumber } from "@/src/utils/oaHelper";

export interface CustomerPoExcelExportOptions {
    pos: any[];
    companyInfo?: any;
    convertToINR: (amount: number, currency?: string) => { inrAmount: number; rate: number; isForeign: boolean };
    filters?: {
        searchTerm?: string;
        status?: string;
        customerNames?: string[];
        month?: string;
        dateType?: "entry" | "committed" | "either";
        excludeMrpDone?: boolean;
    };
}

const formatDateIN = (val?: string | Date | null): string => {
    if (!val) return "-";
    const d = new Date(val);
    if (isNaN(d.getTime())) return "-";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

const collectPoMrpNumbers = (po: any): string => {
    const set = new Set<string>();
    if (po?.mrpNumber) set.add(String(po.mrpNumber).trim());
    if (po?.mrpPlan?.mrpNumber) set.add(String(po.mrpPlan.mrpNumber).trim());
    (Array.isArray(po?.items) ? po.items : []).forEach((it: any) => {
        if (Array.isArray(it?.linkedMrps)) {
            it.linkedMrps.forEach((m: any) => {
                if (m?.mrpNumber) set.add(String(m.mrpNumber).trim());
            });
        }
        if (Array.isArray(it?.deliverySchedule)) {
            it.deliverySchedule.forEach((ds: any) => {
                if (ds?.mrpNumber) set.add(String(ds.mrpNumber).trim());
                if (Array.isArray(ds?.linkedMrps)) {
                    ds.linkedMrps.forEach((m: any) => {
                        if (m?.mrpNumber) set.add(String(m.mrpNumber).trim());
                    });
                }
            });
        }
    });
    return set.size > 0 ? Array.from(set).join(", ") : "-";
};

const collectItemMrpNumbers = (po: any, item: any): string => {
    const set = new Set<string>();
    if (Array.isArray(item?.linkedMrps)) {
        item.linkedMrps.forEach((m: any) => {
            if (m?.mrpNumber) set.add(String(m.mrpNumber).trim());
        });
    }
    if (Array.isArray(item?.deliverySchedule)) {
        item.deliverySchedule.forEach((ds: any) => {
            if (ds?.mrpNumber) set.add(String(ds.mrpNumber).trim());
            if (Array.isArray(ds?.linkedMrps)) {
                ds.linkedMrps.forEach((m: any) => {
                    if (m?.mrpNumber) set.add(String(m.mrpNumber).trim());
                });
            }
        });
    }
    if (set.size === 0) {
        if (po?.mrpNumber) set.add(String(po.mrpNumber).trim());
        if (po?.mrpPlan?.mrpNumber) set.add(String(po.mrpPlan.mrpNumber).trim());
    }
    return set.size > 0 ? Array.from(set).join(", ") : "-";
};

const formatDeliverySchedule = (item: any): string => {
    if (!Array.isArray(item?.deliverySchedule) || item.deliverySchedule.length === 0) return "-";
    return item.deliverySchedule
        .map((ds: any) => {
            const label = ds.monthLabel || ds.monthKey || formatDateIN(ds.targetDate);
            const qty = Number(ds.quantity || 0);
            return `${label}: ${qty}`;
        })
        .join(", ");
};

const buildFilterSummaryText = (filters?: CustomerPoExcelExportOptions["filters"]): string => {
    if (!filters) return "All Records";
    const parts: string[] = [];
    if (filters.status && filters.status !== "All") parts.push(`Status: ${filters.status}`);
    if (filters.customerNames && filters.customerNames.length > 0) {
        parts.push(`Customer(s): ${filters.customerNames.join(", ")}`);
    }
    if (filters.month) {
        const basisLabel =
            filters.dateType === "committed"
                ? "Committed/Due Date"
                : filters.dateType === "either"
                ? "PO or Due Date"
                : "PO Date";
        parts.push(`Month: ${filters.month} (${basisLabel})`);
    }
    if (filters.excludeMrpDone) parts.push("Excluding MRP Done");
    if (filters.searchTerm && filters.searchTerm.trim()) parts.push(`Search: "${filters.searchTerm.trim()}"`);
    return parts.length > 0 ? parts.join(" | ") : "All Records (No active filters)";
};

const autoSizeColumns = (rows: any[][], minWidth = 10, maxWidth = 48) => {
    const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0);
    const cols: Array<{ wch: number }> = [];
    for (let c = 0; c < colCount; c++) {
        let maxLen = minWidth;
        for (let r = 0; r < rows.length; r++) {
            // Skip full-width banner rows (rows 0-3)
            if (r < 4 && c === 0) continue;
            const cell = rows[r]?.[c];
            if (cell !== undefined && cell !== null) {
                const len = String(cell).length;
                if (len + 2 > maxLen) maxLen = len + 2;
            }
        }
        cols.push({ wch: Math.min(maxLen, maxWidth) });
    }
    return cols;
};

export async function exportCustomerPOsToExcel({
    pos,
    companyInfo,
    convertToINR,
    filters,
}: CustomerPoExcelExportOptions): Promise<void> {
    if (!Array.isArray(pos) || pos.length === 0) return;

    const XLSX = await import("xlsx");
    const companyName = companyInfo?.companyName || companyInfo?.name || "BinsERP";
    const exportedAt = new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    });
    const filterSummary = buildFilterSummaryText(filters);

    // =========================================================================
    // SHEET 1: Customer PO Summary (One Row per Filtered PO)
    // =========================================================================
    const summaryHeaders = [
        "S.No",
        "PO Number",
        "OA Number",
        "PO Date",
        "Committed Dispatch / Due Date",
        "Customer Name",
        "Customer GSTIN",
        "Status",
        "Quotation Ref",
        "Linked MRP Plan(s)",
        "Total Items",
        "Total Ordered Qty",
        "Total Planned (MRP) Qty",
        "Total Dispatched Qty",
        "Total Billed Qty",
        "Pending Dispatch Qty",
        "Currency",
        "Subtotal (Without Tax)",
        "Tax (GST)",
        "Transport Charges",
        "Discount",
        "Grand Total (With Tax)",
        "Subtotal (INR)",
        "Tax (INR)",
        "Grand Total (INR)",
        "Transport Method",
        "Created By",
        "Remarks",
    ];

    const summaryRows: any[][] = [
        [companyName.toUpperCase()],
        ["CUSTOMER PURCHASE ORDERS — COMPLETE SUMMARY REGISTER"],
        [`Exported On: ${exportedAt} | Records: ${pos.length} PO(s) | Note: Cancelled POs are excluded from financial totals.`],
        [`Active Filters: ${filterSummary}`],
        [],
        summaryHeaders,
    ];

    let sumItems = 0;
    let sumOrdered = 0;
    let sumPlanned = 0;
    let sumDispatched = 0;
    let sumBilled = 0;
    let sumPending = 0;
    let sumSubtotalInr = 0;
    let sumTaxInr = 0;
    let sumGrandTotalInr = 0;

    pos.forEach((po, idx) => {
        const items = Array.isArray(po.items) ? po.items : [];
        const isCancelled = po.status === "Cancelled";
        const custObj = typeof po.customer === "object" ? po.customer : null;
        const custName = po.customerName || custObj?.name || custObj?.companyName || "-";
        const custGst = custObj?.gstin || custObj?.gstNumber || custObj?.gst || po.customerGST || "-";
        const quoteRef =
            typeof po.quotationReference === "object"
                ? po.quotationReference?.quotationNumber || "-"
                : po.quotationNumber || "-";

        const orderedQty = items.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
        const plannedQty = items.reduce((s: number, it: any) => s + Number(it.plannedQuantity || 0), 0);
        const dispatchedQty = items.reduce((s: number, it: any) => s + Number(it.dispatchedQuantity || 0), 0);
        const billedQty = items.reduce((s: number, it: any) => s + Number(it.billedQuantity || 0), 0);
        const pendingQty = Math.max(0, orderedQty - dispatchedQty);

        const curr = String(po.currency || "INR").trim().toUpperCase();
        const subtotalRaw = Number(
            po.subtotal ??
                items.reduce((s: number, it: any) => s + Number(it.amount ?? Number(it.quantity || 0) * Number(it.rate || 0)), 0)
        );
        const taxRaw = Number(
            po.taxAmount ??
                items.reduce((s: number, it: any) => {
                    const base = Number(it.amount ?? Number(it.quantity || 0) * Number(it.rate || 0));
                    return s + Number(it.taxAmount ?? base * (Number(it.taxRate || 0) / 100));
                }, 0)
        );
        const transportRaw = Number(po.transportationCharges || 0);
        const discountRaw = Number(po.discount || 0);
        const grandTotalRaw = Number(po.totalAmount ?? subtotalRaw + taxRaw + transportRaw - discountRaw);

        const subtotalInr = convertToINR(subtotalRaw, curr).inrAmount;
        const taxInr = convertToINR(taxRaw, curr).inrAmount;
        const grandTotalInr = convertToINR(grandTotalRaw, curr).inrAmount;

        if (!isCancelled) {
            sumItems += items.length;
            sumOrdered += orderedQty;
            sumPlanned += plannedQty;
            sumDispatched += dispatchedQty;
            sumBilled += billedQty;
            sumPending += pendingQty;
            sumSubtotalInr += subtotalInr;
            sumTaxInr += taxInr;
            sumGrandTotalInr += grandTotalInr;
        }

        summaryRows.push([
            idx + 1,
            po.poNumber || "-",
            getPoOaNumber(po) || "-",
            formatDateIN(po.date || po.poDate || po.createdAt),
            formatDateIN(po.committedDispatchDate || po.committedDeliveryDate || po.deliveryDate),
            custName,
            custGst,
            po.status || "Received",
            quoteRef,
            collectPoMrpNumbers(po),
            items.length,
            round2(orderedQty),
            round2(plannedQty),
            round2(dispatchedQty),
            round2(billedQty),
            round2(pendingQty),
            curr,
            round2(subtotalRaw),
            round2(taxRaw),
            round2(transportRaw),
            round2(discountRaw),
            round2(grandTotalRaw),
            round2(subtotalInr),
            round2(taxInr),
            round2(grandTotalInr),
            po.transportationMethod || "-",
            po.createdBy?.name || po.receivedBy?.name || "-",
            po.remarks || po.acknowledgementRemarks || "-",
        ]);
    });

    summaryRows.push([
        "",
        "TOTAL (Excl. Cancelled)",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        sumItems,
        round2(sumOrdered),
        round2(sumPlanned),
        round2(sumDispatched),
        round2(sumBilled),
        round2(sumPending),
        "INR",
        "",
        "",
        "",
        "",
        "",
        round2(sumSubtotalInr),
        round2(sumTaxInr),
        round2(sumGrandTotalInr),
        "",
        "",
        "",
    ]);

    // =========================================================================
    // SHEET 2: Item-Wise PO Details (Rule 1: Item Name & Technical Description)
    // =========================================================================
    const itemHeaders = [
        "S.No",
        "PO Number",
        "OA Number",
        "PO Date",
        "Customer Name",
        "PO Status",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Ordered Qty",
        "Planned (MRP) Qty",
        "Dispatched Qty",
        "Billed Qty",
        "Pending Qty",
        "Currency",
        "Unit Rate",
        "Taxable Value (Without Tax)",
        "GST %",
        "Tax Amount",
        "Line Total (With Tax)",
        "Taxable Value (INR)",
        "Tax (INR)",
        "Line Total (INR)",
        "Expected / Committed Date",
        "Delivery Schedule (Multi-Month)",
        "Linked MRP Plan(s)",
    ];

    const itemRows: any[][] = [
        [companyName.toUpperCase()],
        ["CUSTOMER PURCHASE ORDERS — ITEM-WISE COMPLETE DETAILS"],
        [`Exported On: ${exportedAt} | Filtered POs: ${pos.length}`],
        [`Active Filters: ${filterSummary}`],
        [],
        itemHeaders,
    ];

    let itemSno = 0;
    let itemSumOrdered = 0;
    let itemSumPlanned = 0;
    let itemSumDispatched = 0;
    let itemSumBilled = 0;
    let itemSumPending = 0;
    let itemSumBaseInr = 0;
    let itemSumTaxInr = 0;
    let itemSumTotalInr = 0;

    pos.forEach((po) => {
        const isCancelled = po.status === "Cancelled";
        const custObj = typeof po.customer === "object" ? po.customer : null;
        const custName = po.customerName || custObj?.name || custObj?.companyName || "-";
        const curr = String(po.currency || "INR").trim().toUpperCase();
        const oaNo = getPoOaNumber(po) || "-";
        const poDateStr = formatDateIN(po.date || po.poDate || po.createdAt);

        (Array.isArray(po.items) ? po.items : []).forEach((it: any) => {
            itemSno += 1;
            const fgObj = it.fgItem && typeof it.fgItem === "object" ? it.fgItem : null;
            const itemName = it.productName || fgObj?.name || it.materialName || "Product Item";
            const itemDesc = it.description || fgObj?.description || it.descriptions || "-";
            const hsn = it.hsnCode || fgObj?.hsnCode || "-";
            const unit = (it.unit || fgObj?.unit || "PCS").toUpperCase();

            const qty = Number(it.quantity || 0);
            const planned = Number(it.plannedQuantity || 0);
            const dispatched = Number(it.dispatchedQuantity || 0);
            const billed = Number(it.billedQuantity || 0);
            const pending = Math.max(0, qty - dispatched);

            const rate = Number(it.rate || it.pricePerQuantity || 0);
            const baseAmt = Number(it.amount ?? qty * rate);
            const taxRate = Number(it.taxRate || 0);
            const taxAmt = Number(it.taxAmount ?? baseAmt * (taxRate / 100));
            const lineTotal = baseAmt + taxAmt;

            const baseInr = convertToINR(baseAmt, curr).inrAmount;
            const taxInr = convertToINR(taxAmt, curr).inrAmount;
            const lineTotalInr = convertToINR(lineTotal, curr).inrAmount;

            if (!isCancelled) {
                itemSumOrdered += qty;
                itemSumPlanned += planned;
                itemSumDispatched += dispatched;
                itemSumBilled += billed;
                itemSumPending += pending;
                itemSumBaseInr += baseInr;
                itemSumTaxInr += taxInr;
                itemSumTotalInr += lineTotalInr;
            }

            itemRows.push([
                itemSno,
                po.poNumber || "-",
                oaNo,
                poDateStr,
                custName,
                po.status || "Received",
                itemName,
                itemDesc,
                hsn,
                unit,
                round2(qty),
                round2(planned),
                round2(dispatched),
                round2(billed),
                round2(pending),
                curr,
                round2(rate),
                round2(baseAmt),
                taxRate,
                round2(taxAmt),
                round2(lineTotal),
                round2(baseInr),
                round2(taxInr),
                round2(lineTotalInr),
                formatDateIN(it.committedDeliveryDate || it.expectedDeliveryDate || po.committedDispatchDate),
                formatDeliverySchedule(it),
                collectItemMrpNumbers(po, it),
            ]);
        });
    });

    itemRows.push([
        "",
        "TOTAL (Excl. Cancelled)",
        "",
        "",
        "",
        "",
        `${itemSno} Line Item(s)`,
        "",
        "",
        "",
        round2(itemSumOrdered),
        round2(itemSumPlanned),
        round2(itemSumDispatched),
        round2(itemSumBilled),
        round2(itemSumPending),
        "INR",
        "",
        "",
        "",
        "",
        "",
        round2(itemSumBaseInr),
        round2(itemSumTaxInr),
        round2(itemSumTotalInr),
        "",
        "",
        "",
    ]);

    // Build Workbook
    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = autoSizeColumns(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Customer PO Summary");

    const wsItems = XLSX.utils.aoa_to_sheet(itemRows);
    wsItems["!cols"] = autoSizeColumns(itemRows);
    XLSX.utils.book_append_sheet(wb, wsItems, "Item-Wise PO Details");

    const todayTag = new Date().toISOString().slice(0, 10);
    const scopeTag = filters?.month
        ? filters.month
        : filters?.status && filters.status !== "All"
        ? filters.status.replace(/\s+/g, "_")
        : "Filtered";
    const fileName = `Customer_POs_${scopeTag}_${todayTag}.xlsx`;

    XLSX.writeFile(wb, fileName);
}
