/**
 * Outward PO (Purchase Order) Filter-Based Complete Excel Export Helper
 * Mirrors Sales -> Customer PO 2-sheet export architecture:
 *   Sheet 1: Outward PO Summary (one row per filtered PO with full metadata, fulfillment & tax breakdown)
 *   Sheet 2: Item-Wise PO Details (one row per line item / part-wise breakdown with Item Name & Technical Description, never raw item codes)
 */

export interface OutwardPoExcelExportOptions {
    pos: any[];
    companyInfo?: any;
    vendors?: any[];
    localMrpMap?: Record<string, { mrpNumber?: string; mrpPlanId?: any }>;
    filters?: {
        periodLabel?: string;
        poTypeFilter?: string;
        statusList?: string[];
        vendorNames?: string[];
        materialTypes?: string[];
        searchTerm?: string;
        scopeTag?: string;
    };
}

const formatDateIN = (val?: string | Date | null): string => {
    if (!val) return "-";
    const d = new Date(val);
    if (isNaN(d.getTime())) return "-";
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

const isJobWorkPO = (po: any): boolean => String(po?.poType || "").toLowerCase() === "jobwork";

const isServicePO = (po: any): boolean => {
    if (String(po?.poType || "").toLowerCase() === "service") return true;
    const firstType =
        Array.isArray(po?.items) && po.items.length > 0
            ? String(po.items[0]?.itemType || "").toLowerCase()
            : "";
    return firstType === "service";
};

const getPoTypeLabel = (po: any): string => {
    if (isJobWorkPO(po)) return "Job Work PO";
    if (isServicePO(po)) return "Service PO";
    return "Purchase PO";
};

const normalizeItemTypeLabel = (rawType?: string, po?: any): string => {
    if (po && isJobWorkPO(po)) return "Job Work";
    const t = String(rawType || "").toLowerCase().trim();
    if (t === "rm" || t === "raw_material") return "RM";
    if (t === "bo" || t === "bought_out") return "BO";
    if (t === "consumable") return "Consumable";
    if (t === "fg" || t === "finished_good") return "FG";
    if (t === "service") return "Service";
    if (t === "component" || t === "subassembly" || t === "assembly") return "Component";
    if (t === "custom") return "Custom";
    return t ? t.toUpperCase() : "RM";
};

const getPoMaterialCategoryLabel = (po: any): string => {
    if (isJobWorkPO(po)) return "Job Work";
    if (isServicePO(po)) return "Service";
    const items = Array.isArray(po?.items) ? po.items : [];
    if (items.length === 0) return normalizeItemTypeLabel(po?.itemType, po);
    const uniqueTypes: string[] = Array.from(
        new Set<string>(items.map((it: any) => normalizeItemTypeLabel(it?.itemType || it?.material?.category, po)))
    );
    return uniqueTypes.length === 1 ? uniqueTypes[0] : uniqueTypes.join(" / ");
};

const resolveVendor = (po: any, vendors?: any[]): { name: string; gstin: string } => {
    const vendorObj = typeof po?.vendor === "object" && po.vendor ? po.vendor : null;
    const vendorId = vendorObj ? String(vendorObj._id || vendorObj.id || "") : String(po?.vendor || po?.vendorId || "");
    const masterVendor =
        vendorId && Array.isArray(vendors)
            ? vendors.find((v: any) => String(v._id || v.id) === vendorId)
            : null;
    const resolved = vendorObj || masterVendor || {};

    const name =
        (typeof po?.vendorName === "string" && po.vendorName.trim()) ||
        resolved.name ||
        resolved.vendorName ||
        resolved.companyName ||
        (typeof po?.vendor === "string" ? po.vendor : "") ||
        "-";
    const gstin =
        resolved.gstin ||
        resolved.gstNumber ||
        resolved.gst ||
        po?.vendorGST ||
        po?.vendorGstin ||
        "-";

    return { name, gstin };
};

const getResolvedMrpNumber = (
    po: any,
    localMrpMap?: Record<string, { mrpNumber?: string; mrpPlanId?: any }>
): string => {
    const poId = po?._id || po?.id;
    const override = poId && localMrpMap ? localMrpMap[String(poId)] : undefined;
    const mrpNo =
        override?.mrpNumber ||
        po?.mrpNumber ||
        (typeof po?.mrpPlanId === "object" ? po.mrpPlanId?.mrpNumber : "") ||
        "";
    return String(mrpNo || "").trim() || "-";
};

const getPoItemsNormalized = (po: any): any[] => {
    if (Array.isArray(po?.items) && po.items.length > 0) return po.items;
    if (po?.materialName || po?.material || po?.quantity) {
        return [
            {
                material: po.material,
                component: po.component,
                itemType: po.itemType || (isServicePO(po) ? "service" : "rm"),
                materialName: po.materialName || (typeof po.material === "object" ? po.material?.name : "Material Item"),
                description: po.description || (typeof po.material === "object" ? (po.material?.descriptions || po.material?.description || "") : ""),
                hsnCode: po.hsnCode || "",
                sacCode: po.sacCode || "",
                quantity: Number(po.quantity || 0),
                receivedQuantity: Number(po.receivedQuantity || 0),
                pendingQuantity: po.pendingQuantity,
                unit: po.unit || "PCS",
                hasSecondaryUnit: po.hasSecondaryUnit,
                secondaryUnit: po.secondaryUnit,
                secondaryQuantity: po.secondaryQuantity,
                rate: Number(po.rate || 0),
                taxRate: Number(po.taxRate || 0),
                taxAmount: Number(po.totalTax || po.taxAmount || 0),
                amount: Number(po.amount || po.subtotal || 0),
                pieceCount: Number(po.pieceCount || po.count || 0),
                processType: po.processType || "",
            },
        ];
    }
    return [];
};

const getPOFinancialBreakdown = (po: any) => {
    const items = getPoItemsNormalized(po);
    const itemsSubtotal = items.reduce(
        (sum: number, it: any) => sum + Number(it.amount ?? Number(it.quantity || 0) * Number(it.rate || 0)),
        0
    );
    const subtotal = Number(po.subtotal ?? itemsSubtotal);
    const transportCharge = Number(po.transportCharge || po.transportationCharges || 0);
    const packingCharge = Number(po.packingCharge || po.packagingCharges || 0);

    const cgst = Number(po.cgstAmount || 0);
    const sgst = Number(po.sgstAmount || 0);
    const igst = Number(po.igstAmount || 0);
    const gstSum = cgst + sgst + igst;

    let totalTax = Number(po.totalTax ?? po.taxAmount ?? gstSum);
    if (!totalTax && items.length > 0) {
        totalTax = items.reduce((sum: number, it: any) => {
            const itTax = Number(it.taxAmount || 0);
            if (itTax > 0) return sum + itTax;
            const itAmt = Number(it.amount ?? Number(it.quantity || 0) * Number(it.rate || 0));
            const itRate = Number(it.taxRate || it.gstRate || 0);
            return sum + (itRate > 0 ? (itAmt * itRate) / 100 : 0);
        }, 0);
    }

    const roundOff = Number(po.roundOff || 0);
    const grandTotal = Number(
        po.grandTotal ||
            po.totalAmount ||
            po.amount ||
            subtotal + transportCharge + packingCharge + totalTax + roundOff
    );

    const gstTypeLabel =
        String(po.gstType || "").toLowerCase() === "inter_state" || igst > 0
            ? "Inter-State (IGST)"
            : "Intra-State (CGST+SGST)";

    return {
        subtotal,
        transportCharge,
        packingCharge,
        gstTypeLabel,
        cgst,
        sgst,
        igst,
        totalTax,
        roundOff,
        grandTotal,
    };
};

const buildFilterSummaryText = (filters?: OutwardPoExcelExportOptions["filters"]): string => {
    if (!filters) return "All Records";
    const parts: string[] = [];
    if (filters.periodLabel) parts.push(`Period: ${filters.periodLabel}`);
    if (filters.poTypeFilter && filters.poTypeFilter !== "all") {
        const typeMap: Record<string, string> = {
            standard: "Purchase PO",
            jobwork: "Job Work PO",
            service: "Service PO",
        };
        parts.push(`PO Type: ${typeMap[filters.poTypeFilter] || filters.poTypeFilter}`);
    }
    if (filters.statusList && filters.statusList.length > 0) {
        parts.push(`Status: ${filters.statusList.join(", ")}`);
    }
    if (filters.vendorNames && filters.vendorNames.length > 0) {
        parts.push(`Vendor(s): ${filters.vendorNames.join(", ")}`);
    }
    if (filters.materialTypes && filters.materialTypes.length > 0) {
        parts.push(`Material Type: ${filters.materialTypes.join(", ")}`);
    }
    if (filters.searchTerm && filters.searchTerm.trim()) {
        parts.push(`Search: "${filters.searchTerm.trim()}"`);
    }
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

export async function exportOutwardPOsToExcel({
    pos,
    companyInfo,
    vendors,
    localMrpMap,
    filters,
}: OutwardPoExcelExportOptions): Promise<void> {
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
    // SHEET 1: Outward PO Summary (One Row per Filtered PO)
    // =========================================================================
    const summaryHeaders = [
        "S.No",
        "PO Number",
        "PO Date",
        "Expected Delivery Date",
        "PO Type",
        "Material Category",
        "Vendor Name",
        "Vendor GSTIN",
        "Status",
        "Linked MRP Plan",
        "Quotation / RFQ Ref",
        "Job Work Challan",
        "Total Items",
        "Total Ordered Qty",
        "Total Received Qty",
        "Pending Receipt Qty",
        "Total Piece Count",
        "Subtotal (Without Tax)",
        "Transport Charges",
        "Packing Charges",
        "GST Type",
        "CGST (₹)",
        "SGST (₹)",
        "IGST (₹)",
        "Total Tax (GST)",
        "Round Off",
        "Grand Total (With Tax)",
        "Approved By",
        "Created By",
        "Remarks",
    ];

    const summaryRows: any[][] = [
        [companyName.toUpperCase()],
        ["OUTWARD PURCHASE ORDERS — COMPLETE SUMMARY REGISTER"],
        [
            `Exported On: ${exportedAt} | Records: ${pos.length} PO(s) | Note: Cancelled POs are excluded from financial & quantity totals.`,
        ],
        [`Active Filters: ${filterSummary}`],
        [],
        summaryHeaders,
    ];

    let sumItems = 0;
    let sumOrdered = 0;
    let sumReceived = 0;
    let sumPending = 0;
    let sumPieces = 0;
    let sumSubtotal = 0;
    let sumTransport = 0;
    let sumPacking = 0;
    let sumCgst = 0;
    let sumSgst = 0;
    let sumIgst = 0;
    let sumTax = 0;
    let sumRoundOff = 0;
    let sumGrandTotal = 0;

    pos.forEach((po, idx) => {
        const items = getPoItemsNormalized(po);
        const isCancelled = po.status === "Cancelled";
        const { name: vendorName, gstin: vendorGstin } = resolveVendor(po, vendors);
        const mrpNo = getResolvedMrpNumber(po, localMrpMap);

        const refParts = [po.quotationNumber, po.rfqNumber].filter(Boolean);
        const quoteRfqRef = refParts.length > 0 ? refParts.join(" / ") : "-";
        const jwChallan =
            po.challanNumber ||
            (typeof po.jobWorkChallan === "object" ? po.jobWorkChallan?.challanNumber : "") ||
            "-";

        const orderedQty = items.reduce((s: number, it: any) => s + Number(it.quantity || 0), 0);
        const receivedQty = items.reduce((s: number, it: any) => s + Number(it.receivedQuantity || 0), 0);
        const pendingQty = Math.max(0, orderedQty - receivedQty);
        const piecesCount = items.reduce((s: number, it: any) => s + Number(it.pieceCount || it.count || 0), 0);

        const fin = getPOFinancialBreakdown(po);

        if (!isCancelled) {
            sumItems += items.length;
            sumOrdered += orderedQty;
            sumReceived += receivedQty;
            sumPending += pendingQty;
            sumPieces += piecesCount;
            sumSubtotal += fin.subtotal;
            sumTransport += fin.transportCharge;
            sumPacking += fin.packingCharge;
            sumCgst += fin.cgst;
            sumSgst += fin.sgst;
            sumIgst += fin.igst;
            sumTax += fin.totalTax;
            sumRoundOff += fin.roundOff;
            sumGrandTotal += fin.grandTotal;
        }

        summaryRows.push([
            idx + 1,
            po.poNumber || "-",
            formatDateIN(po.date || po.createdAt),
            formatDateIN(po.expectedDeliveryDate || po.deliveryDate),
            getPoTypeLabel(po),
            getPoMaterialCategoryLabel(po),
            vendorName,
            vendorGstin,
            po.status || "Released",
            mrpNo,
            quoteRfqRef,
            jwChallan,
            items.length,
            round2(orderedQty),
            round2(receivedQty),
            round2(pendingQty),
            piecesCount > 0 ? piecesCount : "-",
            round2(fin.subtotal),
            round2(fin.transportCharge),
            round2(fin.packingCharge),
            fin.gstTypeLabel,
            round2(fin.cgst),
            round2(fin.sgst),
            round2(fin.igst),
            round2(fin.totalTax),
            round2(fin.roundOff),
            round2(fin.grandTotal),
            po.approvedByName || po.approvedBy?.name || "-",
            po.createdByName || po.createdBy?.name || "-",
            po.remarks || "-",
        ]);
    });

    summaryRows.push([
        "",
        "TOTAL (Excl. Cancelled)",
        "",
        "",
        `${pos.filter((p) => p.status !== "Cancelled").length} Active PO(s)`,
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        sumItems,
        round2(sumOrdered),
        round2(sumReceived),
        round2(sumPending),
        sumPieces > 0 ? sumPieces : "-",
        round2(sumSubtotal),
        round2(sumTransport),
        round2(sumPacking),
        "",
        round2(sumCgst),
        round2(sumSgst),
        round2(sumIgst),
        round2(sumTax),
        round2(sumRoundOff),
        round2(sumGrandTotal),
        "",
        "",
        "",
    ]);

    // =========================================================================
    // SHEET 2: Item-Wise (Part-Wise) PO Details (Rule 1: Item Name & Technical Description)
    // =========================================================================
    const itemHeaders = [
        "S.No",
        "PO Number",
        "PO Date",
        "Expected Delivery Date",
        "PO Type",
        "Vendor Name",
        "PO Status",
        "Item Type",
        "Item Name",
        "Technical Description",
        "HSN / SAC Code",
        "Unit",
        "Ordered Qty",
        "Secondary Qty & Unit",
        "Received Qty",
        "Pending Qty",
        "Item Status",
        "Piece Count",
        "Unit Rate (₹)",
        "Taxable Value (Without Tax)",
        "GST %",
        "Tax Amount (₹)",
        "Line Total (With Tax)",
        "Process / Job Work Note",
        "Linked MRP Plan",
    ];

    const itemRows: any[][] = [
        [companyName.toUpperCase()],
        ["OUTWARD PURCHASE ORDERS — ITEM-WISE (PART-WISE) COMPLETE DETAILS"],
        [`Exported On: ${exportedAt} | Filtered POs: ${pos.length} | Note: Cancelled POs are excluded from totals.`],
        [`Active Filters: ${filterSummary}`],
        [],
        itemHeaders,
    ];

    let itemSno = 0;
    let itemSumOrdered = 0;
    let itemSumReceived = 0;
    let itemSumPending = 0;
    let itemSumPieces = 0;
    let itemSumBase = 0;
    let itemSumTax = 0;
    let itemSumTotal = 0;

    pos.forEach((po) => {
        const isCancelled = po.status === "Cancelled";
        const { name: vendorName } = resolveVendor(po, vendors);
        const poDateStr = formatDateIN(po.date || po.createdAt);
        const expDateStr = formatDateIN(po.expectedDeliveryDate || po.deliveryDate);
        const poTypeLabel = getPoTypeLabel(po);
        const mrpNo = getResolvedMrpNumber(po, localMrpMap);
        const items = getPoItemsNormalized(po);

        items.forEach((it: any) => {
            itemSno += 1;
            const matObj = typeof it.material === "object" && it.material ? it.material : null;
            const fgObj = typeof it.fgItem === "object" && it.fgItem ? it.fgItem : null;
            const compObj = typeof it.component === "object" && it.component ? it.component : null;

            const itemName =
                it.materialName ||
                matObj?.name ||
                fgObj?.name ||
                compObj?.name ||
                "Material Item";
            const itemDesc =
                it.description ||
                matObj?.descriptions ||
                matObj?.description ||
                matObj?.specification ||
                fgObj?.description ||
                fgObj?.descriptions ||
                compObj?.description ||
                "-";
            const hsnSac =
                it.hsnCode ||
                it.sacCode ||
                matObj?.hsnCode ||
                fgObj?.hsnCode ||
                po.sacCode ||
                "-";
            const unit = String(it.selectedUnit || it.unit || matObj?.unit || fgObj?.unit || "PCS").toUpperCase();

            const qty = Number(it.quantity || 0);
            const received = Number(it.receivedQuantity || 0);
            const pending = Math.max(0, qty - received);
            const pieces = Number(it.pieceCount || it.count || 0);

            const secQtyStr =
                it.hasSecondaryUnit && Number(it.secondaryQuantity || 0) > 0 && it.secondaryUnit
                    ? `${round2(Number(it.secondaryQuantity))} ${String(it.secondaryUnit).toUpperCase()}`
                    : "-";

            const itemStatus =
                it.itemStatus ||
                (received >= qty && qty > 0
                    ? "Completed"
                    : received > 0
                    ? "Partially Received"
                    : "Pending");

            const rate = Number(it.rate || 0);
            const baseAmt = Number(it.amount ?? qty * rate);
            const taxRate = Number(it.taxRate ?? po.taxRate ?? 0);
            const taxAmt = Number(it.taxAmount ?? baseAmt * (taxRate / 100));
            const lineTotal = baseAmt + taxAmt;

            const processNoteParts = [it.processType || po.processType, it.processNote].filter(Boolean);
            const processNoteStr = processNoteParts.length > 0 ? processNoteParts.join(" — ") : "-";

            if (!isCancelled) {
                itemSumOrdered += qty;
                itemSumReceived += received;
                itemSumPending += pending;
                itemSumPieces += pieces;
                itemSumBase += baseAmt;
                itemSumTax += taxAmt;
                itemSumTotal += lineTotal;
            }

            itemRows.push([
                itemSno,
                po.poNumber || "-",
                poDateStr,
                expDateStr,
                poTypeLabel,
                vendorName,
                po.status || "Released",
                normalizeItemTypeLabel(it.itemType || matObj?.category, po),
                itemName,
                itemDesc,
                hsnSac,
                unit,
                round2(qty),
                secQtyStr,
                round2(received),
                round2(pending),
                itemStatus,
                pieces > 0 ? pieces : "-",
                round2(rate),
                round2(baseAmt),
                taxRate,
                round2(taxAmt),
                round2(lineTotal),
                processNoteStr,
                mrpNo,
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
        "",
        "",
        `${itemSno} Line Item(s)`,
        "",
        "",
        "",
        round2(itemSumOrdered),
        "",
        round2(itemSumReceived),
        round2(itemSumPending),
        "",
        itemSumPieces > 0 ? itemSumPieces : "-",
        "",
        round2(itemSumBase),
        "",
        round2(itemSumTax),
        round2(itemSumTotal),
        "",
        "",
    ]);

    // Build Workbook
    const wb = XLSX.utils.book_new();

    const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
    wsSummary["!cols"] = autoSizeColumns(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, "Outward PO Summary");

    const wsItems = XLSX.utils.aoa_to_sheet(itemRows);
    wsItems["!cols"] = autoSizeColumns(itemRows);
    XLSX.utils.book_append_sheet(wb, wsItems, "Item-Wise PO Details");

    const todayTag = new Date().toISOString().slice(0, 10);
    const scopeTag = (filters?.scopeTag || "Filtered").replace(/\s+/g, "_");
    const fileName = `Outward_POs_${scopeTag}_${todayTag}.xlsx`;

    XLSX.writeFile(wb, fileName);
}
