import * as XLSX from 'xlsx';

export interface VendorExpectedReturnSummary {
    itemName: string;
    itemDesc?: string;
    unit: string;
    selectedUnit?: string;
    hasSecondaryUnit?: boolean;
    secondaryUnit?: string;
    expectedQty: number;
    receivedQty: number;
    pendingQty: number;
    secondaryExpectedQty?: number;
    secondaryReceivedQty?: number;
    secondaryPendingQty?: number;
}

export interface VendorItemStockRow {
    vendorId: string;
    vendorName: string;
    vendorCity?: string;
    itemId?: string;
    itemName: string;
    itemDescription?: string;
    itemType?: string;
    unit: string;
    selectedUnit?: string;
    hasSecondaryUnit?: boolean;
    secondaryUnit?: string;
    totalSentQty: number;
    totalReceivedQty: number;
    balanceQty: number;
    totalSecondarySentQty?: number;
    totalSecondaryReceivedQty?: number;
    balanceSecondaryQty?: number;
    expectedReturnItemName?: string;
    expectedReturnItemDesc?: string;
    expectedReturnUnit?: string;
    pendingReturnQty?: number;
    expectedReturns?: VendorExpectedReturnSummary[];
    challanNumbers: string[];
    latestDate?: string;
    status: 'Pending' | 'Cleared';
}

interface ExportVendorItemStockOptions {
    items: VendorItemStockRow[];
    vendorName?: string;
    companyInfo?: any;
    onlyPending?: boolean;
}

const fmtQty = (n?: number) => {
    const num = Number(n) || 0;
    return Number.isInteger(num) ? num : parseFloat(num.toFixed(4));
};

export const exportVendorItemStockToExcel = ({
    items,
    vendorName,
    companyInfo,
    onlyPending = true
}: ExportVendorItemStockOptions) => {
    const wb = XLSX.utils.book_new();

    // 1. Report Header Banner
    const companyName = companyInfo?.name || companyInfo?.companyName || 'BINS ERP';
    const reportTitle = 'JOB WORK - VENDOR-WISE ITEM STOCK & BALANCE REGISTER (DUAL-UOM)';
    const dateGenerated = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
    const filterContext = vendorName ? `Vendor: ${vendorName}` : 'All Subcontractors / Vendors';
    const filterScope = onlyPending ? 'Items with Active Pending Balance (> 0)' : 'All Dispatched Items (Full History)';

    const sheetData: any[][] = [
        [companyName.toUpperCase()],
        [reportTitle],
        [`Generated On: ${dateGenerated} | Scope: ${filterScope} | Filter: ${filterContext}`],
        [] // Blank row separator
    ];

    // 2. Table Column Headers (Primary + Secondary Sent & Expected Return UOMs)
    const headers = [
        'S.No',
        'Subcontractor / Vendor',
        'Location / City',
        'Item Name',
        'Technical Description',
        'Category / Type',
        'Primary Unit',
        'Dispatched UOM',
        'Total Sent Qty',
        'Total Received Qty',
        'Balance at Vendor (Pending)',
        'Secondary Unit',
        'Total Sent Sec. Qty',
        'Total Received Sec. Qty',
        'Balance Sec. Qty',
        'Expected Return Item(s)',
        'Return Item Description',
        'Return Primary Unit',
        'Expected Return Qty',
        'Pending Return Qty',
        'Return Secondary Unit',
        'Pending Return Sec. Qty',
        'Active Challan Numbers',
        'Latest Dispatch Date',
        'Stock Status'
    ];
    sheetData.push(headers);

    // 3. Populate Rows
    const sentUnitTotals = new Map<string, number>();
    const recvUnitTotals = new Map<string, number>();
    const balUnitTotals = new Map<string, number>();

    items.forEach((row, index) => {
        const u = (row.unit || 'PCS').toUpperCase();
        sentUnitTotals.set(u, (sentUnitTotals.get(u) || 0) + (Number(row.totalSentQty) || 0));
        recvUnitTotals.set(u, (recvUnitTotals.get(u) || 0) + (Number(row.totalReceivedQty) || 0));
        balUnitTotals.set(u, (balUnitTotals.get(u) || 0) + (Number(row.balanceQty) || 0));

        const dateStr = row.latestDate
            ? new Date(row.latestDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : '-';

        const retList = row.expectedReturns && row.expectedReturns.length > 0 ? row.expectedReturns : [];
        const retNames = retList.length > 0
            ? retList.map(r => r.itemName).join(' | ')
            : (row.expectedReturnItemName || '-');
        const retDescs = retList.length > 0
            ? retList.map(r => r.itemDesc || '-').join(' | ')
            : (row.expectedReturnItemDesc || '-');
        const retUnits = retList.length > 0
            ? retList.map(r => r.unit || 'PCS').join(' | ')
            : (row.expectedReturnUnit || '-');
        const retExpQtys = retList.length > 0
            ? retList.map(r => `${fmtQty(r.expectedQty)} ${r.unit}`).join(' | ')
            : '-';
        const retPendQtys = retList.length > 0
            ? retList.map(r => `${fmtQty(r.pendingQty)} ${r.unit}`).join(' | ')
            : (row.pendingReturnQty ? `${fmtQty(row.pendingReturnQty)} ${row.expectedReturnUnit || ''}`.trim() : '0');
        const retSecUnits = retList.some(r => r.hasSecondaryUnit && r.secondaryUnit)
            ? retList.map(r => (r.hasSecondaryUnit && r.secondaryUnit ? r.secondaryUnit : '-')).join(' | ')
            : '-';
        const retSecPendQtys = retList.some(r => r.hasSecondaryUnit && r.secondaryUnit)
            ? retList.map(r => (r.hasSecondaryUnit && r.secondaryUnit ? `${fmtQty(r.secondaryPendingQty)} ${r.secondaryUnit}` : '-')).join(' | ')
            : '-';

        sheetData.push([
            index + 1,
            row.vendorName || 'Unknown Vendor',
            row.vendorCity || '-',
            row.itemName || '-',
            row.itemDescription || '-',
            (row.itemType || 'Material').toUpperCase(),
            row.unit || 'PCS',
            row.selectedUnit || row.unit || 'PCS',
            fmtQty(row.totalSentQty),
            fmtQty(row.totalReceivedQty),
            fmtQty(row.balanceQty),
            row.hasSecondaryUnit && row.secondaryUnit ? row.secondaryUnit : '-',
            row.hasSecondaryUnit && row.secondaryUnit ? fmtQty(row.totalSecondarySentQty) : '-',
            row.hasSecondaryUnit && row.secondaryUnit ? fmtQty(row.totalSecondaryReceivedQty) : '-',
            row.hasSecondaryUnit && row.secondaryUnit ? fmtQty(row.balanceSecondaryQty) : '-',
            retNames,
            retDescs,
            retUnits,
            retExpQtys,
            retPendQtys,
            retSecUnits,
            retSecPendQtys,
            row.challanNumbers.join(', ') || '-',
            dateStr,
            row.balanceQty > 0 ? 'Pending with Vendor' : 'Fully Received'
        ]);
    });

    const formatMapSummary = (m: Map<string, number>) =>
        Array.from(m.entries())
            .map(([unit, qty]) => `${fmtQty(qty)} ${unit}`)
            .join(' | ') || '0';

    // 4. Unit-Wise Summary Totals Row
    sheetData.push([
        '',
        'TOTAL SUMMARY (UNIT-WISE)',
        '',
        `${items.length} Unique Item(s)`,
        '',
        '',
        '',
        '',
        formatMapSummary(sentUnitTotals),
        formatMapSummary(recvUnitTotals),
        formatMapSummary(balUnitTotals),
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        ''
    ]);

    // 5. Convert to Worksheet
    const ws = XLSX.utils.aoa_to_sheet(sheetData);

    // 6. Set Optimal Column Widths
    ws['!cols'] = [
        { wch: 6 },   // S.No
        { wch: 26 },  // Vendor Name
        { wch: 15 },  // Location
        { wch: 30 },  // Item Name
        { wch: 34 },  // Description
        { wch: 12 },  // Category
        { wch: 12 },  // Primary Unit
        { wch: 14 },  // Dispatched UOM
        { wch: 15 },  // Sent Qty
        { wch: 16 },  // Recv Qty
        { wch: 20 },  // Balance at Vendor
        { wch: 14 },  // Secondary Unit
        { wch: 16 },  // Sent Sec Qty
        { wch: 18 },  // Recv Sec Qty
        { wch: 16 },  // Balance Sec Qty
        { wch: 28 },  // Expected Return Item
        { wch: 28 },  // Return Desc
        { wch: 16 },  // Return Unit
        { wch: 20 },  // Expected Return Qty
        { wch: 20 },  // Pending Return Qty
        { wch: 16 },  // Return Sec Unit
        { wch: 22 },  // Pending Return Sec Qty
        { wch: 25 },  // Challans
        { wch: 16 },  // Latest Date
        { wch: 18 }   // Status
    ];

    XLSX.utils.book_append_sheet(wb, ws, 'Vendor Item Stock');

    // 7. Trigger Download
    const cleanVendor = (vendorName || 'All_Vendors').replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateStamp = new Date().toISOString().slice(0, 10);
    const fileName = `JobWork_Vendor_Item_Stock_${cleanVendor}_${dateStamp}.xlsx`;

    XLSX.writeFile(wb, fileName);
};
