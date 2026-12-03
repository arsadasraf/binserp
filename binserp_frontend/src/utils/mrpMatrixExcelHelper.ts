/**
 * MRP -> Demand & Customer PO -> Month-Wise Matrix Selected Items Excel Export Helper
 * 100% read-only client-side export generating a 2-sheet .xlsx workbook strictly for selected cells:
 *   Sheet 1: Selected Matrix Summary (Selected Line Items x Selected Month Qty columns + Customer(s) + PO Count + PO Numbers + Valuation)
 *   Sheet 2: PO-Wise Complete Details (Granular breakdown per Contributing PO x Item x Selected Month)
 */

import { getPoOaNumber } from "@/src/utils/oaHelper";

export interface MrpMatrixExcelExportOptions {
    monthMatrixData: any[];
    selectedMatrixCells: Set<string>;
    filterCustomers?: string[];
    customerOptions?: Array<{ value: string; label: string }>;
    searchTerm?: string;
    companyInfo?: any;
    convertToINR: (amount: number, currency?: string) => { inrAmount: number; rate: number; isForeign: boolean };
}

const formatDateIN = (val?: string | Date | null): string => {
    if (!val) return "-";
    const d = new Date(val);
    if (isNaN(d.getTime())) return "-";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const formatMonthKeyShort = (key: string): string => {
    const [y, m] = String(key || "").split("-").map(Number);
    if (y && m) {
        const d = new Date(y, m - 1, 1);
        if (!isNaN(d.getTime())) {
            return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
        }
    }
    return key || "-";
};

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

const resolveLineRateFromPo = (poRaw: any, fgId: string, itemName: string): number => {
    if (!poRaw || !Array.isArray(poRaw.items)) return 0;
    const normName = String(itemName || "").trim().toLowerCase();
    const matched = poRaw.items.find((it: any) => {
        const itFgId = String(it?.fgItem?._id || it?.fgItem || "");
        if (fgId && itFgId && itFgId === String(fgId)) return true;
        const itName = String(it?.productName || it?.fgItem?.name || "").trim().toLowerCase();
        return Boolean(normName && itName && itName === normName);
    });
    if (!matched) return 0;
    return Number(matched.rate || matched.pricePerQuantity || 0);
};

const resolveCompanyName = (companyInfo?: any): string => {
    if (companyInfo?.companyName || companyInfo?.name) {
        return String(companyInfo.companyName || companyInfo.name);
    }
    if (typeof window !== "undefined") {
        try {
            const cached = localStorage.getItem("storeCompanyInfo") || localStorage.getItem("companyInfo");
            if (cached) {
                const parsed = JSON.parse(cached);
                if (parsed?.companyName || parsed?.name) return String(parsed.companyName || parsed.name);
            }
            const userRaw = localStorage.getItem("userInfo");
            if (userRaw) {
                const parsedUser = JSON.parse(userRaw);
                const comp = parsedUser?.company || parsedUser;
                if (comp?.companyName || comp?.name) return String(comp.companyName || comp.name);
            }
        } catch {
            // ignore storage parse issues
        }
    }
    return "BinsERP";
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

export async function exportMrpMatrixSelectionToExcel({
    monthMatrixData,
    selectedMatrixCells,
    filterCustomers = [],
    customerOptions = [],
    searchTerm = "",
    companyInfo,
    convertToINR,
}: MrpMatrixExcelExportOptions): Promise<{ itemCount: number; monthCount: number; poCount: number } | null> {
    if (!Array.isArray(monthMatrixData) || !selectedMatrixCells || selectedMatrixCells.size === 0) {
        return null;
    }

    // 1. Collect all chronologically sorted selected months & selected item rows
    const selectedMonthSet = new Set<string>();
    const selectedRowsData: Array<{
        row: any;
        selectedMonthKeys: string[];
        monthQtyMap: Record<string, number>;
        totalSelectedQty: number;
        totalPlannedQty: number;
        totalBalanceQty: number;
        customers: string[];
        poNumbers: string[];
        poIds: string[];
        valuationInr: number;
        detailEntries: any[];
    }> = [];

    const allUniquePoIds = new Set<string>();
    const allContributingCustomers = new Set<string>();

    monthMatrixData.forEach((row) => {
        const rowSelectedMonths: string[] = [];
        const monthQtyMap: Record<string, number> = {};
        let rowTotalQty = 0;
        let rowPlannedQty = 0;

        Object.entries(row.monthlyQuantities || {}).forEach(([mKey, rawQty]) => {
            const qty = Number(rawQty || 0);
            if (qty > 0 && selectedMatrixCells.has(`${row.fgId}::${mKey}`)) {
                selectedMonthSet.add(mKey);
                rowSelectedMonths.push(mKey);
                monthQtyMap[mKey] = qty;
                rowTotalQty += qty;
                rowPlannedQty += Number(row.monthlyPlannedQuantities?.[mKey] || 0);
            }
        });

        if (rowSelectedMonths.length === 0) return;

        const rowSelectedMonthSet = new Set(rowSelectedMonths);
        const matchingContributingPOs = (Array.isArray(row.contributingPOs) ? row.contributingPOs : []).filter((cPo: any) =>
            rowSelectedMonthSet.has(cPo.monthKey)
        );

        const rowCustomerSet = new Set<string>();
        const rowPoIdSet = new Set<string>();
        const rowPoNumberSet = new Set<string>();
        let rowValuationInr = 0;

        matchingContributingPOs.forEach((cPo: any) => {
            const cName = String(cPo.customerName || cPo.poRaw?.customerName || cPo.poRaw?.customer?.name || "Customer").trim();
            if (cName) {
                rowCustomerSet.add(cName);
                allContributingCustomers.add(cName);
            }
            if (cPo.poId) {
                rowPoIdSet.add(String(cPo.poId));
                allUniquePoIds.add(String(cPo.poId));
            }
            if (cPo.poNumber) {
                rowPoNumberSet.add(String(cPo.poNumber));
            }

            const rate = resolveLineRateFromPo(cPo.poRaw, row.fgId, row.name);
            const curr = String(cPo.poRaw?.currency || "INR").trim().toUpperCase();
            const lineAmtOrig = Number(cPo.quantity || 0) * rate;
            rowValuationInr += convertToINR(lineAmtOrig, curr).inrAmount;
        });

        selectedRowsData.push({
            row,
            selectedMonthKeys: rowSelectedMonths.sort(),
            monthQtyMap,
            totalSelectedQty: rowTotalQty,
            totalPlannedQty: rowPlannedQty,
            totalBalanceQty: Math.max(0, rowTotalQty - rowPlannedQty),
            customers: Array.from(rowCustomerSet),
            poNumbers: Array.from(rowPoNumberSet),
            poIds: Array.from(rowPoIdSet),
            valuationInr: rowValuationInr,
            detailEntries: matchingContributingPOs,
        });
    });

    if (selectedRowsData.length === 0) {
        return null;
    }

    const sortedSelectedMonths = Array.from(selectedMonthSet).sort((a, b) => a.localeCompare(b));
    const sortedMonthLabels = sortedSelectedMonths.map(formatMonthKeyShort);

    // Resolve customer filter display text
    const activeFilterCustomerIds = (filterCustomers || []).filter((id) => id && id !== "All" && id !== "all");
    const customerFilterText =
        activeFilterCustomerIds.length > 0
            ? activeFilterCustomerIds
                  .map((id) => customerOptions.find((o) => o.value === id)?.label || id)
                  .join(", ")
            : allContributingCustomers.size > 0
            ? `All Customers (${Array.from(allContributingCustomers).join(", ")})`
            : "All Customers";

    const XLSX = await import("xlsx");
    const companyName = resolveCompanyName(companyInfo);
    const exportedAt = new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    });

    // =========================================================================
    // SHEET 1: Selected Matrix Summary (Selected Line Items x Selected Months)
    // =========================================================================
    const summaryHeaders = [
        "S.No",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Customer(s)",
        "PO Count",
        "PO Numbers",
        ...sortedMonthLabels.map((lbl) => `${lbl} Qty`),
        "Selected Total Qty",
        "Planned (MRP) Qty",
        "Balance / Pending Qty",
        "Est. Valuation (INR)",
    ];

    const summaryRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND — SELECTED MONTH-WISE MATRIX SUMMARY"],
        [
            `Exported On: ${exportedAt} | Selected Line Items: ${selectedRowsData.length} | Selected Month(s): ${sortedMonthLabels.join(", ")} | Unique Customer POs: ${allUniquePoIds.size}`,
        ],
        [
            `Selected Customer(s): ${customerFilterText}${searchTerm.trim() ? ` | Search Filter: "${searchTerm.trim()}"` : ""}`,
        ],
        [],
        summaryHeaders,
    ];

    const monthTotals: Record<string, number> = {};
    sortedSelectedMonths.forEach((m) => (monthTotals[m] = 0));
    let sumSelectedTotalQty = 0;
    let sumPlannedQty = 0;
    let sumBalanceQty = 0;
    let sumValuationInr = 0;

    selectedRowsData.forEach((itemEntry, idx) => {
        const { row, monthQtyMap, totalSelectedQty, totalPlannedQty, totalBalanceQty, customers, poNumbers, poIds, valuationInr } =
            itemEntry;

        const monthValues = sortedSelectedMonths.map((mKey) => {
            const q = Number(monthQtyMap[mKey] || 0);
            monthTotals[mKey] += q;
            return q > 0 ? round2(q) : "-";
        });

        sumSelectedTotalQty += totalSelectedQty;
        sumPlannedQty += totalPlannedQty;
        sumBalanceQty += totalBalanceQty;
        sumValuationInr += valuationInr;

        summaryRows.push([
            idx + 1,
            row.name || "Finished Good",
            row.description || "-",
            row.hsnCode || "-",
            String(row.unit || "PCS").toUpperCase(),
            customers.length > 0 ? customers.join(", ") : "-",
            poIds.length || poNumbers.length,
            poNumbers.length > 0 ? poNumbers.join(", ") : "-",
            ...monthValues,
            round2(totalSelectedQty),
            round2(totalPlannedQty),
            round2(totalBalanceQty),
            round2(valuationInr),
        ]);
    });

    summaryRows.push([
        "",
        "TOTAL",
        `${selectedRowsData.length} Selected Line Item(s)`,
        "",
        "",
        "",
        `${allUniquePoIds.size} Unique PO(s)`,
        "",
        ...sortedSelectedMonths.map((mKey) => round2(monthTotals[mKey] || 0)),
        round2(sumSelectedTotalQty),
        round2(sumPlannedQty),
        round2(sumBalanceQty),
        round2(sumValuationInr),
    ]);

    // =========================================================================
    // SHEET 2: PO-Wise Complete Details (Granular PO x Item x Month Breakdown)
    // =========================================================================
    const detailHeaders = [
        "S.No",
        "Delivery Month",
        "PO Number",
        "OA Number",
        "PO Date",
        "Delivery / Target Date",
        "Customer Name",
        "PO Status",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Demanded Qty",
        "Planned (MRP) Qty",
        "Balance / Pending Qty",
        "Planning Status",
        "Linked MRP Plan(s)",
        "Currency",
        "Unit Rate",
        "Line Value (Original)",
        "Line Value (INR)",
        "Schedule Type",
        "Schedule / PO Notes",
    ];

    const detailRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND — SELECTED ITEMS PO-WISE COMPLETE DETAILS"],
        [
            `Exported On: ${exportedAt} | Selected Months: ${sortedMonthLabels.join(", ")} | Unique Customer POs: ${allUniquePoIds.size}`,
        ],
        [
            `Selected Customer(s): ${customerFilterText}${searchTerm.trim() ? ` | Search Filter: "${searchTerm.trim()}"` : ""}`,
        ],
        [],
        detailHeaders,
    ];

    // Flatten and sort chronologically by monthKey -> itemName -> poNumber
    const flattenedDetails: Array<{ row: any; cPo: any }> = [];
    selectedRowsData.forEach(({ row, detailEntries }) => {
        detailEntries.forEach((cPo) => {
            flattenedDetails.push({ row, cPo });
        });
    });

    flattenedDetails.sort((a, b) => {
        const mCmp = String(a.cPo.monthKey || "").localeCompare(String(b.cPo.monthKey || ""));
        if (mCmp !== 0) return mCmp;
        const nCmp = String(a.row.name || "").localeCompare(String(b.row.name || ""));
        if (nCmp !== 0) return nCmp;
        return String(a.cPo.poNumber || "").localeCompare(String(b.cPo.poNumber || ""));
    });

    let detailSumDemand = 0;
    let detailSumPlanned = 0;
    let detailSumBalance = 0;
    let detailSumValInr = 0;

    flattenedDetails.forEach(({ row, cPo }, idx) => {
        const poRaw = cPo.poRaw || {};
        const qty = Number(cPo.quantity || 0);
        const planned = Number(cPo.plannedQty || 0);
        const balance = Math.max(0, Number(cPo.balanceQty ?? qty - planned));

        const planningStatus =
            planned >= qty && qty > 0
                ? "MRP Done"
                : planned > 0
                ? "Partially Planned"
                : "Unplanned";

        const linkedMrpsStr =
            Array.isArray(cPo.linkedMrps) && cPo.linkedMrps.length > 0
                ? cPo.linkedMrps.map((m: any) => m.mrpNumber).filter(Boolean).join(", ")
                : cPo.mrpNumber || "-";

        const curr = String(poRaw.currency || "INR").trim().toUpperCase();
        const rate = resolveLineRateFromPo(poRaw, row.fgId, row.name);
        const lineOrig = qty * rate;
        const lineInr = convertToINR(lineOrig, curr).inrAmount;

        const scheduleType = cPo.isScheduled
            ? "Scheduled"
            : cPo.isUnscheduled
            ? "Unscheduled Remainder"
            : "PO Default";

        const notesStr = [cPo.scheduleNote, cPo.notes, poRaw.remarks].filter(Boolean).join(" | ") || "-";

        detailSumDemand += qty;
        detailSumPlanned += planned;
        detailSumBalance += balance;
        detailSumValInr += lineInr;

        detailRows.push([
            idx + 1,
            formatMonthKeyShort(cPo.monthKey),
            cPo.poNumber || "-",
            getPoOaNumber(poRaw) || "-",
            formatDateIN(cPo.poDate || poRaw.date || poRaw.createdAt),
            formatDateIN(cPo.deliveryDate || poRaw.committedDispatchDate),
            cPo.customerName || poRaw.customerName || poRaw.customer?.name || "-",
            poRaw.status || "Received",
            row.name || "Finished Good",
            row.description || "-",
            row.hsnCode || "-",
            String(cPo.unit || row.unit || "PCS").toUpperCase(),
            round2(qty),
            round2(planned),
            round2(balance),
            planningStatus,
            linkedMrpsStr || "-",
            curr,
            round2(rate),
            round2(lineOrig),
            round2(lineInr),
            scheduleType,
            notesStr,
        ]);
    });

    detailRows.push([
        "",
        "TOTAL",
        `${allUniquePoIds.size} Unique PO(s)`,
        "",
        "",
        "",
        "",
        "",
        `${flattenedDetails.length} PO Line(s)`,
        "",
        "",
        "",
        round2(detailSumDemand),
        round2(detailSumPlanned),
        round2(detailSumBalance),
        "",
        "",
        "INR",
        "",
        "",
        round2(detailSumValInr),
        "",
        "",
    ]);

    // Build Workbook
    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = autoSizeColumns(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Selected Matrix Summary");

    const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
    wsDetails["!cols"] = autoSizeColumns(detailRows);
    XLSX.utils.book_append_sheet(wb, wsDetails, "PO-Wise Complete Details");

    const todayTag = new Date().toISOString().slice(0, 10);
    const monthsTag =
        sortedSelectedMonths.length === 1
            ? sortedSelectedMonths[0]
            : `${sortedSelectedMonths[0]}_to_${sortedSelectedMonths[sortedSelectedMonths.length - 1]}`;
    const fileName = `MRP_Matrix_Selected_${monthsTag}_${todayTag}.xlsx`;

    XLSX.writeFile(wb, fileName);

    return {
        itemCount: selectedRowsData.length,
        monthCount: sortedSelectedMonths.length,
        poCount: allUniquePoIds.size,
    };
}

export interface MrpSelectedPosExcelExportOptions {
    selectedPOs: any[];
    filterCustomers?: string[];
    customerOptions?: Array<{ value: string; label: string }>;
    searchTerm?: string;
    statusFilter?: string;
    selectedMonthFilter?: string;
    companyInfo?: any;
    convertToINR: (amount: number, currency?: string) => { inrAmount: number; rate: number; isForeign: boolean };
}

/**
 * 100% read-only 2-sheet Excel export for selected Customer POs in MRP -> Demand & Customer PO -> Customer POs view:
 *   Sheet 1: Selected Items Summary (Consolidated selected line items with Customer(s), PO Count, PO Numbers, Qty & Valuation)
 *   Sheet 2: PO-Wise Complete Details (Granular PO x Line Item breakdown with OA #, dates, schedule, MRP links & financials)
 */
export async function exportMrpSelectedPosToExcel({
    selectedPOs,
    filterCustomers = [],
    customerOptions = [],
    searchTerm = "",
    statusFilter = "all",
    selectedMonthFilter = "all",
    companyInfo,
    convertToINR,
}: MrpSelectedPosExcelExportOptions): Promise<{ poCount: number; itemCount: number } | null> {
    if (!Array.isArray(selectedPOs) || selectedPOs.length === 0) return null;

    const itemAggMap = new Map<
        string,
        {
            name: string;
            description: string;
            hsnCode: string;
            unit: string;
            customers: Set<string>;
            poIds: Set<string>;
            poNumbers: Set<string>;
            orderedQty: number;
            plannedQty: number;
            dispatchedQty: number;
            billedQty: number;
            valuationInr: number;
        }
    >();

    const allCustomerNames = new Set<string>();
    const detailRecords: Array<{ po: any; item: any }> = [];

    selectedPOs.forEach((po) => {
        const custName = String(po.customerName || po.customer?.name || po.customer?.companyName || "Customer").trim();
        if (custName) allCustomerNames.add(custName);
        const curr = String(po.currency || "INR").trim().toUpperCase();

        (Array.isArray(po.items) ? po.items : []).forEach((it: any) => {
            const fgObj = it.fgItem && typeof it.fgItem === "object" ? it.fgItem : null;
            const fgId = String(fgObj?._id || (typeof it.fgItem === "string" ? it.fgItem : "") || "");
            const name = String(it.productName || fgObj?.name || "Finished Good").trim();
            const desc = String(it.description || fgObj?.description || fgObj?.descriptions || "").trim();
            const hsn = String(it.hsnCode || fgObj?.hsnCode || "").trim();
            const unit = String(it.unit || fgObj?.unit || "PCS").toUpperCase();
            const key = fgId || `name_${name.toLowerCase()}`;

            const qty = Number(it.quantity || 0);
            const planned = Number(it.plannedQuantity || 0);
            const dispatched = Number(it.dispatchedQuantity || 0);
            const billed = Number(it.billedQuantity || 0);
            const rate = Number(it.rate || it.pricePerQuantity || 0);
            const lineAmtOrig = Number(it.amount ?? qty * rate);
            const lineInr = convertToINR(lineAmtOrig, curr).inrAmount;

            if (!itemAggMap.has(key)) {
                itemAggMap.set(key, {
                    name,
                    description: desc,
                    hsnCode: hsn,
                    unit,
                    customers: new Set<string>(),
                    poIds: new Set<string>(),
                    poNumbers: new Set<string>(),
                    orderedQty: 0,
                    plannedQty: 0,
                    dispatchedQty: 0,
                    billedQty: 0,
                    valuationInr: 0,
                });
            }

            const agg = itemAggMap.get(key)!;
            if (!agg.description && desc) agg.description = desc;
            if (!agg.hsnCode && hsn) agg.hsnCode = hsn;
            if (custName) agg.customers.add(custName);
            if (po._id) agg.poIds.add(String(po._id));
            if (po.poNumber) agg.poNumbers.add(String(po.poNumber));
            agg.orderedQty += qty;
            agg.plannedQty += planned;
            agg.dispatchedQty += dispatched;
            agg.billedQty += billed;
            agg.valuationInr += lineInr;

            detailRecords.push({ po, item: it });
        });
    });

    const activeFilterCustomerIds = (filterCustomers || []).filter((id) => id && id !== "All" && id !== "all");
    const customerFilterText =
        activeFilterCustomerIds.length > 0
            ? activeFilterCustomerIds
                  .map((id) => customerOptions.find((o) => o.value === id)?.label || id)
                  .join(", ")
            : allCustomerNames.size > 0
            ? Array.from(allCustomerNames).join(", ")
            : "All Customers";

    const filterParts: string[] = [`Selected Customer(s): ${customerFilterText}`];
    if (statusFilter && statusFilter !== "all") filterParts.push(`Status: ${statusFilter}`);
    if (selectedMonthFilter && selectedMonthFilter !== "all") {
        filterParts.push(`Month: ${formatMonthKeyShort(selectedMonthFilter)}`);
    }
    if (searchTerm.trim()) filterParts.push(`Search: "${searchTerm.trim()}"`);

    const XLSX = await import("xlsx");
    const companyName = resolveCompanyName(companyInfo);
    const exportedAt = new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    });

    // =========================================================================
    // SHEET 1: Selected Items Summary (Aggregated across Selected Customer POs)
    // =========================================================================
    const summaryHeaders = [
        "S.No",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Customer(s)",
        "PO Count",
        "PO Numbers",
        "Total Ordered Qty",
        "Planned (MRP) Qty",
        "Balance / Pending Qty",
        "Dispatched Qty",
        "Billed Qty",
        "Est. Valuation (INR)",
    ];

    const summaryRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND — SELECTED CUSTOMER POs ITEM-WISE SUMMARY"],
        [`Exported On: ${exportedAt} | Selected Customer POs: ${selectedPOs.length} | Distinct Line Items: ${itemAggMap.size}`],
        [filterParts.join(" | ")],
        [],
        summaryHeaders,
    ];

    let sumOrd = 0;
    let sumPlan = 0;
    let sumBal = 0;
    let sumDisp = 0;
    let sumBill = 0;
    let sumValInr = 0;

    Array.from(itemAggMap.values()).forEach((agg, idx) => {
        const balance = Math.max(0, agg.orderedQty - agg.plannedQty);
        sumOrd += agg.orderedQty;
        sumPlan += agg.plannedQty;
        sumBal += balance;
        sumDisp += agg.dispatchedQty;
        sumBill += agg.billedQty;
        sumValInr += agg.valuationInr;

        summaryRows.push([
            idx + 1,
            agg.name,
            agg.description || "-",
            agg.hsnCode || "-",
            agg.unit,
            agg.customers.size > 0 ? Array.from(agg.customers).join(", ") : "-",
            agg.poIds.size || agg.poNumbers.size,
            agg.poNumbers.size > 0 ? Array.from(agg.poNumbers).join(", ") : "-",
            round2(agg.orderedQty),
            round2(agg.plannedQty),
            round2(balance),
            round2(agg.dispatchedQty),
            round2(agg.billedQty),
            round2(agg.valuationInr),
        ]);
    });

    summaryRows.push([
        "",
        "TOTAL",
        `${itemAggMap.size} Distinct Line Item(s)`,
        "",
        "",
        "",
        `${selectedPOs.length} Selected PO(s)`,
        "",
        round2(sumOrd),
        round2(sumPlan),
        round2(sumBal),
        round2(sumDisp),
        round2(sumBill),
        round2(sumValInr),
    ]);

    // =========================================================================
    // SHEET 2: PO-Wise Complete Details (Every Line Item of Selected POs)
    // =========================================================================
    const detailHeaders = [
        "S.No",
        "PO Number",
        "OA Number",
        "PO Date",
        "Committed / Due Date",
        "Customer Name",
        "PO Status",
        "Linked MRP Plan(s)",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Ordered Qty",
        "Planned (MRP) Qty",
        "Balance / Pending Qty",
        "Dispatched Qty",
        "Billed Qty",
        "Currency",
        "Unit Rate",
        "Line Value (Original)",
        "Line Value (INR)",
        "Delivery Schedule (Multi-Month)",
        "Remarks",
    ];

    const detailRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND — SELECTED CUSTOMER POs COMPLETE LINE-WISE DETAILS"],
        [`Exported On: ${exportedAt} | Selected Customer POs: ${selectedPOs.length} | Total PO Lines: ${detailRecords.length}`],
        [filterParts.join(" | ")],
        [],
        detailHeaders,
    ];

    let dSumOrd = 0;
    let dSumPlan = 0;
    let dSumBal = 0;
    let dSumDisp = 0;
    let dSumBill = 0;
    let dSumInr = 0;

    detailRecords.forEach(({ po, item }, idx) => {
        const fgObj = item.fgItem && typeof item.fgItem === "object" ? item.fgItem : null;
        const itemName = item.productName || fgObj?.name || "Finished Good";
        const itemDesc = item.description || fgObj?.description || fgObj?.descriptions || "-";
        const hsn = item.hsnCode || fgObj?.hsnCode || "-";
        const unit = String(item.unit || fgObj?.unit || "PCS").toUpperCase();
        const curr = String(po.currency || "INR").trim().toUpperCase();

        const qty = Number(item.quantity || 0);
        const planned = Number(item.plannedQuantity || 0);
        const balance = Math.max(0, qty - planned);
        const dispatched = Number(item.dispatchedQuantity || 0);
        const billed = Number(item.billedQuantity || 0);
        const rate = Number(item.rate || item.pricePerQuantity || 0);
        const lineOrig = Number(item.amount ?? qty * rate);
        const lineInr = convertToINR(lineOrig, curr).inrAmount;

        const mrpSet = new Set<string>();
        if (po.mrpNumber) mrpSet.add(String(po.mrpNumber));
        if (po.mrpPlan?.mrpNumber) mrpSet.add(String(po.mrpPlan.mrpNumber));
        (Array.isArray(item.linkedMrps) ? item.linkedMrps : []).forEach((m: any) => {
            if (m?.mrpNumber) mrpSet.add(String(m.mrpNumber));
        });

        const schedStr =
            Array.isArray(item.deliverySchedule) && item.deliverySchedule.length > 0
                ? item.deliverySchedule
                      .filter((s: any) => Number(s.quantity || 0) > 0)
                      .map((s: any) => `${s.monthLabel || formatMonthKeyShort(s.monthKey)}: ${s.quantity}`)
                      .join(", ")
                : "-";

        dSumOrd += qty;
        dSumPlan += planned;
        dSumBal += balance;
        dSumDisp += dispatched;
        dSumBill += billed;
        dSumInr += lineInr;

        detailRows.push([
            idx + 1,
            po.poNumber || "-",
            getPoOaNumber(po) || "-",
            formatDateIN(po.date || po.createdAt),
            formatDateIN(item.committedDeliveryDate || item.expectedDeliveryDate || po.committedDispatchDate),
            po.customerName || po.customer?.name || po.customer?.companyName || "-",
            po.status || "Received",
            mrpSet.size > 0 ? Array.from(mrpSet).join(", ") : "-",
            itemName,
            itemDesc,
            hsn,
            unit,
            round2(qty),
            round2(planned),
            round2(balance),
            round2(dispatched),
            round2(billed),
            curr,
            round2(rate),
            round2(lineOrig),
            round2(lineInr),
            schedStr || "-",
            po.remarks || po.acknowledgementRemarks || "-",
        ]);
    });

    detailRows.push([
        "",
        "TOTAL",
        `${selectedPOs.length} Selected PO(s)`,
        "",
        "",
        "",
        "",
        "",
        `${detailRecords.length} Line Item(s)`,
        "",
        "",
        "",
        round2(dSumOrd),
        round2(dSumPlan),
        round2(dSumBal),
        round2(dSumDisp),
        round2(dSumBill),
        "INR",
        "",
        "",
        round2(dSumInr),
        "",
        "",
    ]);

    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = autoSizeColumns(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Selected Items Summary");

    const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
    wsDetails["!cols"] = autoSizeColumns(detailRows);
    XLSX.utils.book_append_sheet(wb, wsDetails, "PO-Wise Complete Details");

    const todayTag = new Date().toISOString().slice(0, 10);
    const fileName = `MRP_Selected_Customer_POs_${selectedPOs.length}POs_${todayTag}.xlsx`;

    XLSX.writeFile(wb, fileName);

    return {
        poCount: selectedPOs.length,
        itemCount: itemAggMap.size,
    };
}

export interface MrpPlanPreviewExcelExportOptions {
    mrpPlan: any;
    fgItems?: any[];
    rmRequirements?: any[];
    boRequirements?: any[];
    linkedOutwardPOs?: any[];
    companyInfo?: any;
}

/**
 * 100% read-only 3-sheet Excel export for a created MRP Demand Plan inside MRPDetailsModal:
 *   Sheet 1: Planned Items Summary (Item Name & Technical Description, Customer(s), PO Count, PO Numbers, Month Qty columns if present, Planned/Received/Balance Qty & Value)
 *   Sheet 2: PO-Wise Complete Details (Granular Customer PO x Planned FG Item x Month breakdown)
 *   Sheet 3: Material Requirements (BOM) (Deduplicated RM & BO requirements, stock, shortage & linked Outward POs)
 */
export async function exportMrpPlanPreviewToExcel({
    mrpPlan,
    fgItems: passedFgItems,
    rmRequirements = [],
    boRequirements = [],
    companyInfo,
}: MrpPlanPreviewExcelExportOptions): Promise<{ itemCount: number; poCount: number } | null> {
    if (!mrpPlan) return null;

    const fgList = Array.isArray(passedFgItems) && passedFgItems.length > 0
        ? passedFgItems
        : (Array.isArray(mrpPlan.fgItems) ? mrpPlan.fgItems : []);

    const allMonthSet = new Set<string>();
    const allUniquePoNumbers = new Set<string>();
    const allCustomerNames = new Set<string>();

    if (mrpPlan.customerName) allCustomerNames.add(String(mrpPlan.customerName).trim());
    if (mrpPlan.customerPoNumber) {
        String(mrpPlan.customerPoNumber)
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((n) => allUniquePoNumbers.add(n));
    }
    (Array.isArray(mrpPlan.customerPOs) ? mrpPlan.customerPOs : []).forEach((cp: any) => {
        if (cp?.customerPoNumber || cp?.poNumber) {
            allUniquePoNumbers.add(String(cp.customerPoNumber || cp.poNumber).trim());
        }
        if (cp?.customerName) allCustomerNames.add(String(cp.customerName).trim());
    });

    const planDetailRows: Array<{
        monthKey: string;
        poNumber: string;
        customerName: string;
        poDate?: any;
        deliveryDate?: any;
        itemName: string;
        description: string;
        hsnCode: string;
        unit: string;
        quantity: number;
        unitPrice: number;
        lineValue: number;
    }> = [];

    const normalizedFgRows = fgList.map((fg: any) => {
        const fgObj = fg.fgItem && typeof fg.fgItem === "object" ? fg.fgItem : null;
        const itemName = String(fg.fgItemName || fgObj?.name || "FG Item").trim();
        const description = String(
            fg.description || fg.descriptions || fgObj?.description || fgObj?.descriptions || ""
        ).trim();
        const hsnCode = String(fg.hsnCode || fgObj?.hsnCode || "").trim();
        const unit = String(fg.unit || fgObj?.unit || "PCS").toUpperCase();
        const plannedQty = Number(fg.quantity || 0);
        const receivedQty = Number(fg.receivedQuantity || 0);
        const balanceQty = Math.max(0, plannedQty - receivedQty);
        const progressPct = plannedQty > 0 ? Math.min(100, Math.round((receivedQty / plannedQty) * 100)) : 0;
        const unitPrice = Number(fg.sellingPrice || fg.rate || fgObj?.sellingPrice || 0);
        const lineValue = Number(fg.totalPrice || plannedQty * unitPrice);

        const rowCustomers = new Set<string>();
        const rowPoNumbers = new Set<string>();
        const rowMonthQty: Record<string, number> = {};

        const breakdown = Array.isArray(fg.sourceBreakdown) ? fg.sourceBreakdown : [];
        if (breakdown.length > 0) {
            breakdown.forEach((b: any) => {
                const poNum = String(b.poNumber || b.customerPoNumber || mrpPlan.customerPoNumber || "-").trim();
                const cName = String(b.customerName || mrpPlan.customerName || "Internal Production").trim();
                const mKey = String(b.monthKey || "").trim();
                const bQty = Number(b.quantity || 0);

                if (cName) {
                    rowCustomers.add(cName);
                    allCustomerNames.add(cName);
                }
                if (poNum && poNum !== "-") {
                    rowPoNumbers.add(poNum);
                    allUniquePoNumbers.add(poNum);
                }
                if (mKey && /^\d{4}-\d{2}$/.test(mKey)) {
                    allMonthSet.add(mKey);
                    rowMonthQty[mKey] = (rowMonthQty[mKey] || 0) + bQty;
                }

                planDetailRows.push({
                    monthKey: mKey,
                    poNumber: poNum,
                    customerName: cName,
                    poDate: b.poDate || mrpPlan.poDate,
                    deliveryDate: b.deliveryDate || b.targetDate || mrpPlan.targetDate,
                    itemName,
                    description: description || "-",
                    hsnCode: hsnCode || "-",
                    unit,
                    quantity: bQty,
                    unitPrice,
                    lineValue: bQty * unitPrice,
                });
            });
        } else {
            const fallbackCust = String(mrpPlan.customerName || "Internal Production").trim();
            const fallbackPo = String(mrpPlan.customerPoNumber || "").trim();
            if (fallbackCust) rowCustomers.add(fallbackCust);
            if (fallbackPo) {
                fallbackPo
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .forEach((n) => rowPoNumbers.add(n));
            }
            const fallbackDate = mrpPlan.targetDate || mrpPlan.poDate;
            let fallbackMonth = "";
            if (fallbackDate) {
                const d = new Date(fallbackDate);
                if (!isNaN(d.getTime())) {
                    fallbackMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
                }
            }

            planDetailRows.push({
                monthKey: fallbackMonth,
                poNumber: fallbackPo || "Internal / Direct",
                customerName: fallbackCust,
                poDate: mrpPlan.poDate,
                deliveryDate: mrpPlan.targetDate,
                itemName,
                description: description || "-",
                hsnCode: hsnCode || "-",
                unit,
                quantity: plannedQty,
                unitPrice,
                lineValue,
            });
        }

        return {
            itemName,
            description: description || "-",
            hsnCode: hsnCode || "-",
            bomNumber: fg.bomNumber || "-",
            unit,
            customers: Array.from(rowCustomers),
            poNumbers: Array.from(rowPoNumbers),
            rowMonthQty,
            plannedQty,
            receivedQty,
            balanceQty,
            progressPct,
            unitPrice,
            lineValue,
        };
    });

    const sortedMonths = Array.from(allMonthSet).sort((a, b) => a.localeCompare(b));
    const sortedMonthLabels = sortedMonths.map(formatMonthKeyShort);

    const XLSX = await import("xlsx");
    const companyName = resolveCompanyName(companyInfo);
    const exportedAt = new Date().toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    });
    const customersSummary =
        allCustomerNames.size > 0 ? Array.from(allCustomerNames).join(", ") : "Internal Production";

    // =========================================================================
    // SHEET 1: Planned Items Summary
    // =========================================================================
    const summaryHeaders = [
        "S.No",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "BOM Number",
        "Unit",
        "Customer(s)",
        "PO Count",
        "PO Numbers",
        ...sortedMonthLabels.map((lbl) => `${lbl} Qty`),
        "Planned Qty",
        "FG Received Qty",
        "Balance Qty",
        "Progress %",
        "Unit Price (INR)",
        "Line Value (INR)",
    ];

    const summaryRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND PLAN — PLANNED LINE ITEMS SUMMARY"],
        [
            `MRP Number: ${mrpPlan.mrpNumber || "-"} | Status: ${mrpPlan.status || "-"} | Target Date: ${formatDateIN(mrpPlan.targetDate)} | Exported On: ${exportedAt}`,
        ],
        [
            `Customer(s): ${customersSummary} | Linked Customer POs: ${allUniquePoNumbers.size} | Created By: ${mrpPlan.createdByName || "Planner"}`,
        ],
        [],
        summaryHeaders,
    ];

    const monthTotals: Record<string, number> = {};
    sortedMonths.forEach((m) => (monthTotals[m] = 0));
    let sumPlanned = 0;
    let sumReceived = 0;
    let sumBalance = 0;
    let sumLineVal = 0;

    normalizedFgRows.forEach((r: any, idx: number) => {
        const monthCells = sortedMonths.map((mKey) => {
            const q = Number(r.rowMonthQty[mKey] || 0);
            monthTotals[mKey] += q;
            return q > 0 ? round2(q) : "-";
        });

        sumPlanned += r.plannedQty;
        sumReceived += r.receivedQty;
        sumBalance += r.balanceQty;
        sumLineVal += r.lineValue;

        summaryRows.push([
            idx + 1,
            r.itemName,
            r.description,
            r.hsnCode,
            r.bomNumber,
            r.unit,
            r.customers.length > 0 ? r.customers.join(", ") : "-",
            r.poNumbers.length,
            r.poNumbers.length > 0 ? r.poNumbers.join(", ") : "-",
            ...monthCells,
            round2(r.plannedQty),
            round2(r.receivedQty),
            round2(r.balanceQty),
            `${r.progressPct}%`,
            round2(r.unitPrice),
            round2(r.lineValue),
        ]);
    });

    const overallProgress = sumPlanned > 0 ? Math.min(100, Math.round((sumReceived / sumPlanned) * 100)) : 0;
    summaryRows.push([
        "",
        "TOTAL",
        `${normalizedFgRows.length} Planned Line Item(s)`,
        "",
        "",
        "",
        "",
        `${allUniquePoNumbers.size} Unique PO(s)`,
        "",
        ...sortedMonths.map((mKey) => round2(monthTotals[mKey] || 0)),
        round2(sumPlanned),
        round2(sumReceived),
        round2(sumBalance),
        `${overallProgress}%`,
        "",
        round2(sumLineVal),
    ]);

    // =========================================================================
    // SHEET 2: PO-Wise Complete Details
    // =========================================================================
    const detailHeaders = [
        "S.No",
        "MRP Number",
        "Delivery Month",
        "PO Number",
        "Customer Name",
        "PO Date",
        "Target / Delivery Date",
        "Item Name",
        "Technical Description",
        "HSN Code",
        "Unit",
        "Planned Qty",
        "Unit Price (INR)",
        "Line Value (INR)",
    ];

    const detailRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND PLAN — PO-WISE COMPLETE DETAILS"],
        [
            `MRP Number: ${mrpPlan.mrpNumber || "-"} | Status: ${mrpPlan.status || "-"} | Exported On: ${exportedAt}`,
        ],
        [`Customer(s): ${customersSummary} | Linked Customer POs: ${allUniquePoNumbers.size}`],
        [],
        detailHeaders,
    ];

    planDetailRows.sort((a, b) => {
        const mCmp = String(a.monthKey || "").localeCompare(String(b.monthKey || ""));
        if (mCmp !== 0) return mCmp;
        const pCmp = String(a.poNumber || "").localeCompare(String(b.poNumber || ""));
        if (pCmp !== 0) return pCmp;
        return String(a.itemName || "").localeCompare(String(b.itemName || ""));
    });

    let detSumQty = 0;
    let detSumVal = 0;

    planDetailRows.forEach((d, idx) => {
        detSumQty += d.quantity;
        detSumVal += d.lineValue;
        detailRows.push([
            idx + 1,
            mrpPlan.mrpNumber || "-",
            d.monthKey ? formatMonthKeyShort(d.monthKey) : "-",
            d.poNumber || "-",
            d.customerName || "-",
            formatDateIN(d.poDate),
            formatDateIN(d.deliveryDate),
            d.itemName,
            d.description,
            d.hsnCode,
            d.unit,
            round2(d.quantity),
            round2(d.unitPrice),
            round2(d.lineValue),
        ]);
    });

    detailRows.push([
        "",
        "TOTAL",
        "",
        `${allUniquePoNumbers.size} Unique PO(s)`,
        "",
        "",
        "",
        `${planDetailRows.length} PO Line(s)`,
        "",
        "",
        "",
        round2(detSumQty),
        "",
        round2(detSumVal),
    ]);

    // =========================================================================
    // SHEET 3: Material Requirements (BOM — RM & BO)
    // =========================================================================
    const matHeaders = [
        "S.No",
        "Category",
        "Material Name",
        "Technical Description",
        "Unit",
        "Required Qty",
        "Available Stock",
        "Shortage Qty",
        "Linked Outward PO(s)",
        "Status",
    ];

    const matRows: any[][] = [
        [companyName.toUpperCase()],
        ["MRP DEMAND PLAN — BOM MATERIAL REQUIREMENTS (RM & BO)"],
        [
            `MRP Number: ${mrpPlan.mrpNumber || "-"} | Status: ${mrpPlan.status || "-"} | Exported On: ${exportedAt}`,
        ],
        [`Customer(s): ${customersSummary} | RM Items: ${rmRequirements.length} | BO Items: ${boRequirements.length}`],
        [],
        matHeaders,
    ];

    const combinedMats = [
        ...rmRequirements.map((m) => ({ ...m, _catLabel: "Raw Material (RM)" })),
        ...boRequirements.map((m) => ({ ...m, _catLabel: "Bought-Out (BO)" })),
    ];

    let matSumReq = 0;
    let matSumStock = 0;
    let matSumShort = 0;

    combinedMats.forEach((m: any, idx: number) => {
        const reqQty = Number(m.requiredQuantity ?? m.quantity ?? 0);
        const stockQty = Number(m.stockQuantity ?? m.currentStock ?? 0);
        const shortageQty = Number(m.shortage ?? Math.max(0, reqQty - stockQty));
        matSumReq += reqQty;
        matSumStock += stockQty;
        matSumShort += shortageQty;

        matRows.push([
            idx + 1,
            m._catLabel,
            m.materialName || m.name || "Material Item",
            m.description || m.descriptions || "-",
            String(m.unit || "PCS").toUpperCase(),
            round2(reqQty),
            round2(stockQty),
            round2(shortageQty),
            m.poNumber || "-",
            m.status || (shortageQty > 0 ? "Shortage" : "In Stock"),
        ]);
    });

    matRows.push([
        "",
        "TOTAL",
        `${combinedMats.length} Material(s)`,
        "",
        "",
        round2(matSumReq),
        round2(matSumStock),
        round2(matSumShort),
        "",
        "",
    ]);

    // Build Workbook
    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = autoSizeColumns(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Planned Items Summary");

    const wsDetails = XLSX.utils.aoa_to_sheet(detailRows);
    wsDetails["!cols"] = autoSizeColumns(detailRows);
    XLSX.utils.book_append_sheet(wb, wsDetails, "PO-Wise Complete Details");

    const wsMats = XLSX.utils.aoa_to_sheet(matRows);
    wsMats["!cols"] = autoSizeColumns(matRows);
    XLSX.utils.book_append_sheet(wb, wsMats, "Material Requirements");

    const todayTag = new Date().toISOString().slice(0, 10);
    const safeMrpTag = String(mrpPlan.mrpNumber || "Plan").replace(/[^a-zA-Z0-9_-]/g, "_");
    const fileName = `MRP_Plan_${safeMrpTag}_${todayTag}.xlsx`;

    XLSX.writeFile(wb, fileName);

    return {
        itemCount: normalizedFgRows.length,
        poCount: allUniquePoNumbers.size,
    };
}
