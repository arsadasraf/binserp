/**
 * Store -> Sales Filter-Based Complete Excel Export Helpers
 * Generates multi-sheet .xlsx workbooks from currently filtered Sales data using SheetJS (xlsx):
 *   - exportInwardRfqsToExcel (2 sheets: Summary + Item-Wise)
 *   - exportOutwardQuotationsToExcel (2 sheets: Summary + Item-Wise)
 *   - exportSalesDCsToExcel (2 sheets: Summary + Item-Wise)
 *   - exportSalesInvoicesToExcel (2 sheets: Summary + Item-Wise)
 *   - exportFgPriceListToExcel (1 sheet: FG Price List)
 *
 * Follows AGENTS.md Rule 1: Always displays Item Name & Technical Description (never raw item codes).
 */

const formatDateIN = (val?: string | Date | null): string => {
  if (!val) return '-';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

const round2 = (n: any): number => Math.round((Number(n) || 0) * 100) / 100;

const resolveUserName = (u: any, fallback = '-'): string => {
  if (!u) return fallback;
  if (typeof u === 'string') return u;
  const full = [u.firstName, u.lastName].filter(Boolean).join(' ').trim();
  return full || u.name || u.username || u.email || fallback;
};

const resolveItemName = (it: any): string =>
  it?.productName ||
  it?.itemName ||
  it?.materialName ||
  it?.fgItem?.name ||
  it?.material?.name ||
  it?.rawMaterial?.name ||
  it?.boughtOut?.name ||
  it?.consumableItem?.name ||
  it?.component?.componentName ||
  it?.name ||
  '-';

const resolveItemDesc = (it: any): string =>
  it?.description ||
  it?.descriptions ||
  it?.fgItem?.description ||
  it?.fgItem?.descriptions ||
  it?.fgItem?.specification ||
  it?.material?.descriptions ||
  it?.material?.description ||
  it?.rawMaterial?.descriptions ||
  it?.boughtOut?.descriptions ||
  it?.consumableItem?.descriptions ||
  it?.component?.description ||
  '';

interface SheetCol {
  header: string;
  key: string;
  width: number;
}

const appendSheet = (
  XLSX: any,
  wb: any,
  sheetName: string,
  title: string,
  subtitle: string,
  columns: SheetCol[],
  rows: Record<string, any>[],
  totalRow?: Record<string, any>
) => {
  const aoa: any[][] = [];
  aoa.push([title]);
  aoa.push([subtitle]);
  aoa.push([]);
  aoa.push(columns.map((c) => c.header));

  rows.forEach((r) => {
    aoa.push(columns.map((c) => (r[c.key] !== undefined ? r[c.key] : '')));
  });

  if (totalRow) {
    aoa.push(columns.map((c) => (totalRow[c.key] !== undefined ? totalRow[c.key] : '')));
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = columns.map((c) => ({ wch: c.width }));
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: Math.max(0, columns.length - 1) } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: Math.max(0, columns.length - 1) } },
  ];
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
};

const buildFilterSubtitle = (companyInfo: any, recordCount: number, filterParts: string[]) => {
  const company = companyInfo?.companyName || companyInfo?.name || 'Company';
  const nowStr = new Date().toLocaleString('en-IN');
  const active = filterParts.filter(Boolean).join(' | ') || 'All Filtered Records';
  return `${company}  •  Exported: ${nowStr}  •  Records: ${recordCount}  •  Filters: ${active}`;
};

const dateStamp = () => new Date().toISOString().slice(0, 10);

// 1. INWARD RFQ EXPORT
export async function exportInwardRfqsToExcel(opts: {
  rfqs: any[];
  companyInfo?: any;
  filters?: { searchTerm?: string; status?: string; month?: string; customerCount?: number };
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { rfqs, companyInfo, filters } = opts;

  const filterParts = [
    filters?.status && filters.status !== 'All' ? `Status: ${filters.status}` : '',
    filters?.month ? `Month: ${filters.month}` : '',
    filters?.customerCount ? `Customers: ${filters.customerCount} selected` : '',
    filters?.searchTerm ? `Search: "${filters.searchTerm}"` : '',
  ];
  const subtitle = buildFilterSubtitle(companyInfo, rfqs.length, filterParts);

  let sumItems = 0;
  let sumQty = 0;
  const summaryRows = rfqs.map((r, idx) => {
    const items = Array.isArray(r.items) ? r.items : [];
    const totalQty = items.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0);
    sumItems += items.length;
    sumQty += totalQty;
    return {
      sr: idx + 1,
      rfqNumber: r.rfqNumber || '-',
      date: formatDateIN(r.date || r.createdAt),
      expected: formatDateIN(r.expectedDeliveryDate || r.dueDate),
      customer: r.customerName || r.customer?.name || '-',
      status: r.status || 'Open',
      currency: (r.currency || 'INR').toUpperCase(),
      itemCount: items.length,
      totalQty: round2(totalQty),
      remarks: r.remarks || '-',
      createdBy: resolveUserName(r.createdBy || r.receivedBy, r.createdByName || '-'),
    };
  });

  appendSheet(
    XLSX,
    wb,
    'Inward RFQ Summary',
    'INWARD RFQ REGISTER (FILTERED)',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'RFQ Number', key: 'rfqNumber', width: 22 },
      { header: 'RFQ Date', key: 'date', width: 14 },
      { header: 'Expected Delivery', key: 'expected', width: 16 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Items', key: 'itemCount', width: 10 },
      { header: 'Total Qty', key: 'totalQty', width: 13 },
      { header: 'Remarks', key: 'remarks', width: 30 },
      { header: 'Created By', key: 'createdBy', width: 18 },
    ],
    summaryRows,
    { sr: '', rfqNumber: 'TOTAL', itemCount: sumItems, totalQty: round2(sumQty) }
  );

  const itemRows: Record<string, any>[] = [];
  let itemSr = 1;
  let itemTotalQty = 0;
  rfqs.forEach((r) => {
    const items = Array.isArray(r.items) ? r.items : [];
    items.forEach((it: any) => {
      const qty = Number(it.quantity) || 0;
      itemTotalQty += qty;
      itemRows.push({
        sr: itemSr++,
        rfqNumber: r.rfqNumber || '-',
        date: formatDateIN(r.date || r.createdAt),
        customer: r.customerName || r.customer?.name || '-',
        status: r.status || 'Open',
        itemName: resolveItemName(it),
        description: resolveItemDesc(it) || '-',
        hsnCode: it.hsnCode || '-',
        quantity: round2(qty),
        unit: it.unit || 'PCS',
        targetPrice: Number(it.targetPrice) || 0,
        currency: (r.currency || 'INR').toUpperCase(),
      });
    });
  });

  appendSheet(
    XLSX,
    wb,
    'Item-Wise RFQ Details',
    'INWARD RFQ — ITEM-WISE DETAILS',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'RFQ Number', key: 'rfqNumber', width: 22 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 26 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Item Name', key: 'itemName', width: 28 },
      { header: 'Technical Description', key: 'description', width: 36 },
      { header: 'HSN Code', key: 'hsnCode', width: 13 },
      { header: 'Qty', key: 'quantity', width: 12 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: 'Target Price', key: 'targetPrice', width: 14 },
      { header: 'Currency', key: 'currency', width: 10 },
    ],
    itemRows,
    { sr: '', rfqNumber: 'TOTAL', quantity: round2(itemTotalQty) }
  );

  XLSX.writeFile(wb, `Inward_RFQs_${dateStamp()}.xlsx`);
}

// 2. OUTWARD QUOTATION EXPORT
export async function exportOutwardQuotationsToExcel(opts: {
  quotations: any[];
  companyInfo?: any;
  filters?: { searchTerm?: string; status?: string; month?: string; customerCount?: number };
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { quotations, companyInfo, filters } = opts;

  const filterParts = [
    filters?.status && filters.status !== 'All' ? `Status: ${filters.status}` : '',
    filters?.month ? `Month: ${filters.month}` : '',
    filters?.customerCount ? `Customers: ${filters.customerCount} selected` : '',
    filters?.searchTerm ? `Search: "${filters.searchTerm}"` : '',
  ];
  const subtitle = buildFilterSubtitle(companyInfo, quotations.length, filterParts);

  let sumSub = 0;
  let sumTax = 0;
  let sumTotal = 0;
  const summaryRows = quotations.map((q, idx) => {
    const sub = round2(q.subtotal ?? q.totalAmount ?? 0);
    const tax = round2(q.taxAmount ?? q.totalTax ?? 0);
    const total = round2(q.grandTotal ?? q.totalAmount ?? sub + tax);
    sumSub += sub;
    sumTax += tax;
    sumTotal += total;
    return {
      sr: idx + 1,
      quotationNumber: q.quotationNumber || '-',
      rfqNumber: q.rfqNumber || q.rfq?.rfqNumber || '-',
      date: formatDateIN(q.date || q.createdAt),
      validUntil: formatDateIN(q.validUntil),
      customer: q.customerName || q.customer?.name || '-',
      status: q.status || 'Draft',
      currency: (q.currency || 'INR').toUpperCase(),
      itemCount: Array.isArray(q.items) ? q.items.length : 0,
      subtotal: sub,
      taxAmount: tax,
      totalAmount: total,
      createdBy: resolveUserName(q.createdBy || q.preparedBy, q.createdByName || '-'),
    };
  });

  appendSheet(
    XLSX,
    wb,
    'Quotation Summary',
    'OUTWARD SALES QUOTATIONS (FILTERED)',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Quotation #', key: 'quotationNumber', width: 22 },
      { header: 'Linked RFQ #', key: 'rfqNumber', width: 20 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Valid Until', key: 'validUntil', width: 14 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Items', key: 'itemCount', width: 9 },
      { header: 'Subtotal', key: 'subtotal', width: 15 },
      { header: 'Tax Amount', key: 'taxAmount', width: 14 },
      { header: 'Grand Total', key: 'totalAmount', width: 16 },
      { header: 'Created By', key: 'createdBy', width: 18 },
    ],
    summaryRows,
    {
      sr: '',
      quotationNumber: 'TOTAL',
      subtotal: round2(sumSub),
      taxAmount: round2(sumTax),
      totalAmount: round2(sumTotal),
    }
  );

  const itemRows: Record<string, any>[] = [];
  let itemSr = 1;
  let itemSumQty = 0;
  let itemSumAmt = 0;
  quotations.forEach((q) => {
    const items = Array.isArray(q.items) ? q.items : [];
    items.forEach((it: any) => {
      const qty = Number(it.quantity) || 0;
      const rate = Number(it.rate ?? it.unitPrice ?? 0);
      const amt = round2(it.amount ?? qty * rate);
      itemSumQty += qty;
      itemSumAmt += amt;
      itemRows.push({
        sr: itemSr++,
        quotationNumber: q.quotationNumber || '-',
        date: formatDateIN(q.date || q.createdAt),
        customer: q.customerName || q.customer?.name || '-',
        status: q.status || 'Draft',
        itemName: resolveItemName(it),
        description: resolveItemDesc(it) || '-',
        hsnCode: it.hsnCode || '-',
        quantity: round2(qty),
        unit: it.unit || 'PCS',
        rate: round2(rate),
        taxRate: Number(it.taxRate ?? it.gstRate ?? 0),
        amount: amt,
        currency: (q.currency || 'INR').toUpperCase(),
      });
    });
  });

  appendSheet(
    XLSX,
    wb,
    'Item-Wise Quotations',
    'OUTWARD QUOTATIONS — ITEM-WISE DETAILS',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Quotation #', key: 'quotationNumber', width: 22 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 26 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Item Name', key: 'itemName', width: 28 },
      { header: 'Technical Description', key: 'description', width: 36 },
      { header: 'HSN Code', key: 'hsnCode', width: 12 },
      { header: 'Qty', key: 'quantity', width: 11 },
      { header: 'Unit', key: 'unit', width: 9 },
      { header: 'Rate', key: 'rate', width: 13 },
      { header: 'GST %', key: 'taxRate', width: 9 },
      { header: 'Amount', key: 'amount', width: 15 },
      { header: 'Currency', key: 'currency', width: 10 },
    ],
    itemRows,
    { sr: '', quotationNumber: 'TOTAL', quantity: round2(itemSumQty), amount: round2(itemSumAmt) }
  );

  XLSX.writeFile(wb, `Outward_Quotations_${dateStamp()}.xlsx`);
}

// 3. DELIVERY CHALLAN (DC) EXPORT
export async function exportSalesDCsToExcel(opts: {
  dcs: any[];
  companyInfo?: any;
  filters?: { searchTerm?: string; dcType?: string; dateLabel?: string; customerCount?: number };
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { dcs, companyInfo, filters } = opts;

  const filterParts = [
    filters?.dcType && filters.dcType !== 'all' ? `Type: ${filters.dcType}` : '',
    filters?.dateLabel ? `Period: ${filters.dateLabel}` : '',
    filters?.customerCount ? `Customers: ${filters.customerCount} selected` : '',
    filters?.searchTerm ? `Search: "${filters.searchTerm}"` : '',
  ];
  const subtitle = buildFilterSubtitle(companyInfo, dcs.length, filterParts);

  let sumQty = 0;
  let sumSub = 0;
  let sumTax = 0;
  let sumGrand = 0;
  const summaryRows = dcs.map((dc, idx) => {
    const items = Array.isArray(dc.items) ? dc.items : [];
    const qty = items.reduce((s: number, it: any) => s + (Number(it.quantity) || 0), 0);
    const sub = round2(dc.subtotal ?? dc.totalAmount ?? 0);
    const tax = round2(dc.totalTax ?? dc.taxAmount ?? ((Number(dc.cgstAmount || 0) + Number(dc.sgstAmount || 0) + Number(dc.igstAmount || 0)) || 0));
    const grand = round2(dc.grandTotal ?? dc.totalAmount ?? sub + tax);
    const poRef = Array.isArray(dc.customerPoReferences) && dc.customerPoReferences.length > 0
      ? dc.customerPoReferences.join(', ')
      : (dc.customerPoReference || '-');
    sumQty += qty;
    sumSub += sub;
    sumTax += tax;
    sumGrand += grand;
    return {
      sr: idx + 1,
      dcNumber: dc.dcNumber || '-',
      dcType: (dc.dcType || 'sales').toUpperCase(),
      date: formatDateIN(dc.date || dc.createdAt),
      customer: dc.customerName || dc.customer?.name || '-',
      poRef,
      vehicleNo: dc.vehicleNumber || dc.vehicleNo || '-',
      itemCount: items.length,
      totalQty: round2(qty),
      subtotal: sub,
      taxAmount: tax,
      grandTotal: grand,
      status: dc.status || 'Dispatched',
      createdBy: resolveUserName(dc.createdBy || dc.preparedBy, dc.createdByName || '-'),
    };
  });

  appendSheet(
    XLSX,
    wb,
    'DC Summary',
    'DELIVERY CHALLAN REGISTER (FILTERED)',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'DC Number', key: 'dcNumber', width: 20 },
      { header: 'DC Type', key: 'dcType', width: 14 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Linked Customer PO(s)', key: 'poRef', width: 24 },
      { header: 'Vehicle #', key: 'vehicleNo', width: 15 },
      { header: 'Items', key: 'itemCount', width: 9 },
      { header: 'Total Qty', key: 'totalQty', width: 12 },
      { header: 'Taxable Value (₹)', key: 'subtotal', width: 16 },
      { header: 'Tax (₹)', key: 'taxAmount', width: 14 },
      { header: 'Grand Total (₹)', key: 'grandTotal', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Created By', key: 'createdBy', width: 18 },
    ],
    summaryRows,
    {
      sr: '',
      dcNumber: 'TOTAL',
      totalQty: round2(sumQty),
      subtotal: round2(sumSub),
      taxAmount: round2(sumTax),
      grandTotal: round2(sumGrand),
    }
  );

  const itemRows: Record<string, any>[] = [];
  let itemSr = 1;
  let itemSumQty = 0;
  let itemSumAmt = 0;
  dcs.forEach((dc) => {
    const items = Array.isArray(dc.items) ? dc.items : [];
    const poRef = Array.isArray(dc.customerPoReferences) && dc.customerPoReferences.length > 0
      ? dc.customerPoReferences.join(', ')
      : (dc.customerPoReference || '-');
    items.forEach((it: any) => {
      const qty = Number(it.quantity) || 0;
      const rate = Number(it.rate ?? it.unitPrice ?? 0);
      const amt = round2(it.amount ?? qty * rate);
      itemSumQty += qty;
      itemSumAmt += amt;
      itemRows.push({
        sr: itemSr++,
        dcNumber: dc.dcNumber || '-',
        date: formatDateIN(dc.date || dc.createdAt),
        customer: dc.customerName || dc.customer?.name || '-',
        poRef,
        itemName: resolveItemName(it),
        description: resolveItemDesc(it) || '-',
        hsnCode: it.hsnCode || '-',
        quantity: round2(qty),
        unit: it.unit || 'PCS',
        rate: round2(rate),
        taxRate: Number(it.taxRate ?? it.gstRate ?? 0),
        amount: amt,
      });
    });
  });

  appendSheet(
    XLSX,
    wb,
    'Item-Wise DC Details',
    'DELIVERY CHALLANS — ITEM-WISE DETAILS',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'DC Number', key: 'dcNumber', width: 20 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 26 },
      { header: 'Linked PO #', key: 'poRef', width: 22 },
      { header: 'Item Name', key: 'itemName', width: 28 },
      { header: 'Technical Description', key: 'description', width: 36 },
      { header: 'HSN Code', key: 'hsnCode', width: 12 },
      { header: 'Qty', key: 'quantity', width: 11 },
      { header: 'Unit', key: 'unit', width: 9 },
      { header: 'Rate (₹)', key: 'rate', width: 13 },
      { header: 'GST %', key: 'taxRate', width: 9 },
      { header: 'Amount (₹)', key: 'amount', width: 15 },
    ],
    itemRows,
    { sr: '', dcNumber: 'TOTAL', quantity: round2(itemSumQty), amount: round2(itemSumAmt) }
  );

  XLSX.writeFile(wb, `Delivery_Challans_${dateStamp()}.xlsx`);
}

// 4. TAX INVOICE (BILLING) EXPORT
export async function exportSalesInvoicesToExcel(opts: {
  invoices: any[];
  companyInfo?: any;
  filters?: { searchTerm?: string; invoiceType?: string; dateLabel?: string; customerCount?: number };
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { invoices, companyInfo, filters } = opts;

  const filterParts = [
    filters?.invoiceType && filters.invoiceType !== 'all' ? `Type: ${filters.invoiceType}` : '',
    filters?.dateLabel ? `Period: ${filters.dateLabel}` : '',
    filters?.customerCount ? `Customers: ${filters.customerCount} selected` : '',
    filters?.searchTerm ? `Search: "${filters.searchTerm}"` : '',
  ];
  const subtitle = buildFilterSubtitle(companyInfo, invoices.length, filterParts);

  let sumSub = 0;
  let sumTax = 0;
  let sumGrand = 0;
  const summaryRows = invoices.map((inv, idx) => {
    const sub = round2(inv.subtotal ?? inv.taxableValue ?? 0);
    const tax = round2(inv.totalTax ?? inv.taxAmount ?? ((Number(inv.cgstAmount || 0) + Number(inv.sgstAmount || 0) + Number(inv.igstAmount || 0)) || 0));
    const grand = round2(inv.grandTotal ?? inv.totalAmount ?? sub + tax);
    const poRef = Array.isArray(inv.customerPoReferences) && inv.customerPoReferences.length > 0
      ? inv.customerPoReferences.join(', ')
      : (inv.customerPoReference || inv.poNumber || '-');
    sumSub += sub;
    sumTax += tax;
    sumGrand += grand;
    return {
      sr: idx + 1,
      invoiceNumber: inv.invoiceNumber || inv.billNumber || '-',
      invoiceType: (inv.invoiceType || 'sales').toUpperCase(),
      date: formatDateIN(inv.date || inv.createdAt),
      customer: inv.customerName || inv.customer?.name || '-',
      customerGst: inv.customerGst || inv.customer?.gst || inv.customer?.gstin || '-',
      poRef,
      dcRef: inv.dcNumber || inv.dcReference || '-',
      subtotal: sub,
      taxAmount: tax,
      grandTotal: grand,
      paymentStatus: inv.paymentStatus || inv.status || 'Unpaid',
      createdBy: resolveUserName(inv.createdBy || inv.preparedBy, inv.createdByName || '-'),
    };
  });

  appendSheet(
    XLSX,
    wb,
    'Invoice Summary',
    'SALES TAX INVOICE REGISTER (FILTERED)',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Invoice Number', key: 'invoiceNumber', width: 22 },
      { header: 'Type', key: 'invoiceType', width: 12 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 28 },
      { header: 'Customer GST', key: 'customerGst', width: 18 },
      { header: 'Linked PO(s)', key: 'poRef', width: 22 },
      { header: 'Linked DC #', key: 'dcRef', width: 18 },
      { header: 'Subtotal (₹)', key: 'subtotal', width: 15 },
      { header: 'Tax (₹)', key: 'taxAmount', width: 14 },
      { header: 'Grand Total (₹)', key: 'grandTotal', width: 16 },
      { header: 'Payment Status', key: 'paymentStatus', width: 15 },
      { header: 'Created By', key: 'createdBy', width: 18 },
    ],
    summaryRows,
    {
      sr: '',
      invoiceNumber: 'TOTAL',
      subtotal: round2(sumSub),
      taxAmount: round2(sumTax),
      grandTotal: round2(sumGrand),
    }
  );

  const itemRows: Record<string, any>[] = [];
  let itemSr = 1;
  let itemSumQty = 0;
  let itemSumAmt = 0;
  invoices.forEach((inv) => {
    const items = Array.isArray(inv.items) ? inv.items : [];
    const poRef = Array.isArray(inv.customerPoReferences) && inv.customerPoReferences.length > 0
      ? inv.customerPoReferences.join(', ')
      : (inv.customerPoReference || inv.poNumber || '-');
    items.forEach((it: any) => {
      const qty = Number(it.quantity) || 0;
      const rate = Number(it.rate ?? it.unitPrice ?? 0);
      const amt = round2(it.amount ?? qty * rate);
      itemSumQty += qty;
      itemSumAmt += amt;
      itemRows.push({
        sr: itemSr++,
        invoiceNumber: inv.invoiceNumber || inv.billNumber || '-',
        date: formatDateIN(inv.date || inv.createdAt),
        customer: inv.customerName || inv.customer?.name || '-',
        poRef,
        itemName: resolveItemName(it),
        description: resolveItemDesc(it) || '-',
        hsnCode: it.hsnCode || '-',
        quantity: round2(qty),
        unit: it.unit || 'PCS',
        rate: round2(rate),
        taxRate: Number(it.taxRate ?? it.gstRate ?? 0),
        amount: amt,
      });
    });
  });

  appendSheet(
    XLSX,
    wb,
    'Item-Wise Invoices',
    'SALES INVOICES — ITEM-WISE DETAILS',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Invoice Number', key: 'invoiceNumber', width: 22 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Customer', key: 'customer', width: 26 },
      { header: 'Linked PO #', key: 'poRef', width: 22 },
      { header: 'Item Name', key: 'itemName', width: 28 },
      { header: 'Technical Description', key: 'description', width: 36 },
      { header: 'HSN Code', key: 'hsnCode', width: 12 },
      { header: 'Qty', key: 'quantity', width: 11 },
      { header: 'Unit', key: 'unit', width: 9 },
      { header: 'Rate (₹)', key: 'rate', width: 13 },
      { header: 'GST %', key: 'taxRate', width: 9 },
      { header: 'Amount (₹)', key: 'amount', width: 15 },
    ],
    itemRows,
    { sr: '', invoiceNumber: 'TOTAL', quantity: round2(itemSumQty), amount: round2(itemSumAmt) }
  );

  XLSX.writeFile(wb, `Sales_Invoices_${dateStamp()}.xlsx`);
}

// 5. FG PRICE LIST EXPORT
export async function exportFgPriceListToExcel(opts: {
  items: any[];
  priceListMap: Record<string, any>;
  getSubCategoryName: (item: any) => string;
  getAuditUserName: (config: any, item?: any) => string;
  filters?: { searchTerm?: string; type?: string; currency?: string; subCategories?: string[] };
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { items, priceListMap, getSubCategoryName, getAuditUserName, filters } = opts;

  const filterParts = [
    filters?.type && filters.type !== 'all' ? `Type: ${filters.type}` : '',
    filters?.currency && filters.currency !== 'all' ? `Currency: ${filters.currency}` : '',
    filters?.subCategories && filters.subCategories.length > 0 ? `Sub-Categories: ${filters.subCategories.join(', ')}` : '',
    filters?.searchTerm ? `Search: "${filters.searchTerm}"` : '',
  ];
  const subtitle = buildFilterSubtitle(null, items.length, filterParts);

  const rows = items.map((item, idx) => {
    const cfg = priceListMap[item._id?.toString()];
    const isAssigned = !!cfg;
    const price = isAssigned ? round2(cfg.price || 0) : 0;
    const taxRate = isAssigned ? Number(cfg.taxRate || 0) : 0;
    const priceInclTax = isAssigned ? round2(price * (1 + taxRate / 100)) : 0;
    return {
      sr: idx + 1,
      itemName: item.name || 'N/A',
      description: item.description || item.descriptions || '-',
      type: item.type || 'Component',
      subCategory: getSubCategoryName(item),
      unit: cfg?.pricingUnit || item.unit || 'PCS',
      hsnCode: item.hsnCode || cfg?.hsnCode || '-',
      status: isAssigned ? 'Assigned' : 'Unassigned',
      currency: isAssigned ? (cfg.currency || 'INR').toUpperCase() : '-',
      price: isAssigned ? price : '',
      taxRate: isAssigned ? taxRate : '',
      priceInclTax: isAssigned ? priceInclTax : '',
      updatedBy: isAssigned ? getAuditUserName(cfg, item) : '-',
      updatedAt: isAssigned ? formatDateIN(cfg.updatedAt || cfg.createdAt) : '-',
    };
  });

  appendSheet(
    XLSX,
    wb,
    'FG Price List',
    'FINISHED GOODS (FG) PRICE LIST (FILTERED)',
    subtitle,
    [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Item Name', key: 'itemName', width: 30 },
      { header: 'Technical Description', key: 'description', width: 38 },
      { header: 'Type', key: 'type', width: 15 },
      { header: 'Sub-Category', key: 'subCategory', width: 20 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: 'HSN Code', key: 'hsnCode', width: 14 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Currency', key: 'currency', width: 10 },
      { header: 'Selling Price', key: 'price', width: 15 },
      { header: 'Tax %', key: 'taxRate', width: 10 },
      { header: 'Price Incl. Tax', key: 'priceInclTax', width: 16 },
      { header: 'Last Updated By', key: 'updatedBy', width: 18 },
      { header: 'Updated Date', key: 'updatedAt', width: 14 },
    ],
    rows
  );

  XLSX.writeFile(wb, `FG_Price_List_${dateStamp()}.xlsx`);
}
