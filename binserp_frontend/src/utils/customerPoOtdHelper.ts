/**
 * Customer PO On-Time Delivery (OTD) Calculation & Excel Export Helper
 *
 * Evaluates line-item OTD against PO Date, OA Date, Line-Item Committed Date,
 * and Actual Invoice Bill Date(s) & Quantities (supporting multiple partial invoices).
 * Follows AGENTS.md Rule 1: Always displays Item Name & Technical Description (never raw item codes).
 */

import { getPoOaNumber } from '@/src/utils/oaHelper';

export interface OtdBillEntry {
  invoiceId: string;
  invoiceNumber: string;
  billDate: string;
  quantity: number;
  unit: string;
  varianceDays: number | null;
  shipmentStatus: 'On Time' | 'Delayed' | 'No Commitment';
}

export type OtdStatusType =
  | 'On Time'
  | 'Delayed'
  | 'Partial — On Track'
  | 'Partial — Delayed'
  | 'Pending'
  | 'Overdue'
  | 'No Commitment';

export interface CustomerPoOtdRow {
  index: number;
  itemName: string;
  description: string;
  unit: string;
  orderedQty: number;
  billedQty: number;
  pendingQty: number;
  poDate: string | null;
  oaDate: string | null;
  committedDate: string | null;
  committedSource: 'Line Item' | 'PO OA' | 'Expected' | 'None';
  billEntries: OtdBillEntry[];
  latestBillDate: string | null;
  varianceDays: number | null;
  status: OtdStatusType;
}

export interface CustomerPoOtdSummary {
  totalItems: number;
  onTimeCount: number;
  delayedCount: number;
  partialOnTrackCount: number;
  partialDelayedCount: number;
  pendingCount: number;
  overdueCount: number;
  noCommitmentCount: number;
  evaluableCount: number;
  otdPercent: number | null;
}

const toLocalYmd = (val?: string | Date | null): string | null => {
  if (!val) return null;
  const d = new Date(val);
  if (isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const diffCalendarDays = (actualYmd: string, committedYmd: string): number => {
  const [ay, am, ad] = actualYmd.split('-').map(Number);
  const [cy, cm, cd] = committedYmd.split('-').map(Number);
  const aUtc = Date.UTC(ay, am - 1, ad);
  const cUtc = Date.UTC(cy, cm - 1, cd);
  return Math.round((aUtc - cUtc) / (1000 * 60 * 60 * 24));
};

export const formatOtdDate = (val?: string | Date | null): string => {
  if (!val) return '-';
  const d = new Date(val);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

const normName = (s?: string | null): string =>
  String(s || '')
    .toLowerCase()
    .replace(/[\s\-_./\\,]+/g, '')
    .trim();

const extractId = (val: any): string => {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') return String(val._id || val.id || '').trim();
  return '';
};

export function computeCustomerPoOtd(
  po: any,
  invoices: any[] = []
): { rows: CustomerPoOtdRow[]; summary: CustomerPoOtdSummary } {
  const items = Array.isArray(po?.items) ? po.items : [];
  const activeInvoices = (Array.isArray(invoices) ? invoices : [])
    .filter((inv) => String(inv?.status || '').toLowerCase() !== 'cancelled')
    .sort((a, b) => new Date(a.date || a.createdAt || 0).getTime() - new Date(b.date || b.createdAt || 0).getTime());

  const poDate = po?.date || po?.createdAt || null;
  const oaDate = po?.acknowledgementDate || null;
  const todayYmd = toLocalYmd(new Date())!;

  const rows: CustomerPoOtdRow[] = items.map((it: any, idx: number) => {
    const fgId = extractId(it.fgItem);
    const itemName = (it.productName || it.fgItem?.name || it.itemName || 'Finished Good').trim();
    const itemNameNorm = normName(itemName);
    const description =
      it.description || it.fgItem?.description || it.fgItem?.descriptions || it.fgItem?.specification || '';
    const unit = it.unit || it.fgItem?.unit || 'PCS';
    const orderedQty = Number(it.quantity || 0);

    // Resolve line-item committed date with clear source attribution
    let committedDate: string | null = null;
    let committedSource: CustomerPoOtdRow['committedSource'] = 'None';
    if (it.committedDeliveryDate) {
      committedDate = it.committedDeliveryDate;
      committedSource = 'Line Item';
    } else if (po?.committedDispatchDate) {
      committedDate = po.committedDispatchDate;
      committedSource = 'PO OA';
    } else if (it.expectedDeliveryDate) {
      committedDate = it.expectedDeliveryDate;
      committedSource = 'Expected';
    }
    const committedYmd = toLocalYmd(committedDate);

    // Match non-cancelled invoice items to this PO line item
    const billEntries: OtdBillEntry[] = [];
    activeInvoices.forEach((inv) => {
      const invItems = Array.isArray(inv.items) ? inv.items : [];
      const matchedQty = invItems.reduce((sum: number, invIt: any) => {
        const invFgId = extractId(invIt.fgItem) || extractId(invIt.material);
        const invName = normName(invIt.productName || invIt.materialName || invIt.name || invIt.fgItem?.name);
        const isMatch =
          (fgId && invFgId && fgId === invFgId) ||
          (itemNameNorm && invName && itemNameNorm === invName);
        if (!isMatch) return sum;
        return sum + (Number(invIt.quantity) || 0);
      }, 0);

      if (matchedQty > 0) {
        const billDate = inv.date || inv.createdAt || '';
        const billYmd = toLocalYmd(billDate);
        const shipVar = billYmd && committedYmd ? diffCalendarDays(billYmd, committedYmd) : null;
        const shipmentStatus: OtdBillEntry['shipmentStatus'] =
          shipVar === null ? 'No Commitment' : shipVar <= 0 ? 'On Time' : 'Delayed';

        billEntries.push({
          invoiceId: String(inv._id || inv.id || ''),
          invoiceNumber: inv.invoiceNumber || inv.billNumber || 'Invoice',
          billDate,
          quantity: Math.round(matchedQty * 100) / 100,
          unit,
          varianceDays: shipVar,
          shipmentStatus,
        });
      }
    });

    const summedFromInvoices = billEntries.reduce((s, b) => s + b.quantity, 0);
    const billedQty =
      summedFromInvoices > 0
        ? Math.round(summedFromInvoices * 100) / 100
        : Math.round((Number(it.billedQuantity) || 0) * 100) / 100;
    const pendingQty = Math.max(0, Math.round((orderedQty - billedQty) * 100) / 100);
    const latestBillDate = billEntries.length > 0 ? billEntries[billEntries.length - 1].billDate : null;
    const latestBillYmd = toLocalYmd(latestBillDate);

    let varianceDays: number | null = null;
    let status: OtdStatusType = 'No Commitment';

    if (!committedYmd) {
      status = 'No Commitment';
    } else if (orderedQty > 0 && billedQty >= orderedQty) {
      if (latestBillYmd) {
        varianceDays = diffCalendarDays(latestBillYmd, committedYmd);
        status = varianceDays <= 0 ? 'On Time' : 'Delayed';
      } else {
        // Fully billed via legacy billedQuantity without itemized invoice date
        status = 'On Time';
      }
    } else if (billedQty > 0 && billedQty < orderedQty) {
      const todayVar = diffCalendarDays(todayYmd, committedYmd);
      const maxBillVar = billEntries.reduce<number | null>((mx, b) => {
        if (b.varianceDays === null) return mx;
        return mx === null ? b.varianceDays : Math.max(mx, b.varianceDays);
      }, null);
      const worstVar = maxBillVar !== null ? Math.max(todayVar, maxBillVar) : todayVar;
      varianceDays = worstVar;
      status = worstVar > 0 ? 'Partial — Delayed' : 'Partial — On Track';
    } else {
      // Unbilled
      varianceDays = diffCalendarDays(todayYmd, committedYmd);
      status = varianceDays > 0 ? 'Overdue' : 'Pending';
    }

    return {
      index: idx + 1,
      itemName,
      description,
      unit,
      orderedQty,
      billedQty,
      pendingQty,
      poDate,
      oaDate,
      committedDate,
      committedSource,
      billEntries,
      latestBillDate,
      varianceDays,
      status,
    };
  });

  const onTimeCount = rows.filter((r) => r.status === 'On Time').length;
  const delayedCount = rows.filter((r) => r.status === 'Delayed').length;
  const partialOnTrackCount = rows.filter((r) => r.status === 'Partial — On Track').length;
  const partialDelayedCount = rows.filter((r) => r.status === 'Partial — Delayed').length;
  const pendingCount = rows.filter((r) => r.status === 'Pending').length;
  const overdueCount = rows.filter((r) => r.status === 'Overdue').length;
  const noCommitmentCount = rows.filter((r) => r.status === 'No Commitment').length;

  // Evaluable = all items that are fully billed or already late/overdue
  const evaluableCount = onTimeCount + delayedCount + partialDelayedCount + overdueCount;
  const otdPercent =
    evaluableCount > 0 ? Math.round((onTimeCount / evaluableCount) * 1000) / 10 : null;

  return {
    rows,
    summary: {
      totalItems: rows.length,
      onTimeCount,
      delayedCount,
      partialOnTrackCount,
      partialDelayedCount,
      pendingCount,
      overdueCount,
      noCommitmentCount,
      evaluableCount,
      otdPercent,
    },
  };
}

export async function exportCustomerPoOtdToExcel(opts: {
  po: any;
  invoices: any[];
  companyInfo?: any;
}) {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const { po, invoices, companyInfo } = opts;
  const { rows, summary } = computeCustomerPoOtd(po, invoices);

  const companyName = companyInfo?.companyName || companyInfo?.name || 'Company';
  const poNumber = po?.poNumber || 'PO';
  const oaNumber = getPoOaNumber(po) || '-';
  const customerName = po?.customerName || po?.customer?.name || '-';
  const dateStamp = new Date().toISOString().slice(0, 10);

  // Sheet 1: OTD Summary (Line-Item Wise)
  const sheet1Headers = [
    'Sr #',
    'Item Name',
    'Technical Description',
    'Ordered Qty',
    'Billed Qty',
    'Pending Qty',
    'Unit',
    'PO Date',
    'OA Date',
    'Committed Date',
    'Committed Source',
    'Actual Bill Qty & Invoice Date(s)',
    'Latest Bill Date',
    'Variance (Days)',
    'OTD Status',
  ];

  const aoa1: any[][] = [
    [`CUSTOMER PO ON-TIME DELIVERY (OTD) REPORT — ${poNumber}`],
    [
      `${companyName}  •  Customer: ${customerName}  •  OA #: ${oaNumber}  •  PO Date: ${formatOtdDate(
        po?.date || po?.createdAt
      )}  •  OA Date: ${formatOtdDate(po?.acknowledgementDate)}  •  OTD: ${
        summary.otdPercent !== null ? `${summary.otdPercent}%` : 'N/A'
      } (${summary.onTimeCount}/${summary.evaluableCount} On Time)`,
    ],
    [],
    sheet1Headers,
  ];

  rows.forEach((r) => {
    const billsText =
      r.billEntries.length > 0
        ? r.billEntries
            .map((b) => `${b.quantity} ${b.unit} (${b.invoiceNumber} • ${formatOtdDate(b.billDate)})`)
            .join('; ')
        : r.billedQty > 0
        ? `${r.billedQty} ${r.unit} (Billed)`
        : 'Not Billed';

    const varText =
      r.varianceDays === null
        ? '-'
        : r.varianceDays === 0
        ? '0 (On Time)'
        : r.varianceDays < 0
        ? `${r.varianceDays} (Early)`
        : `+${r.varianceDays} (Late)`;

    aoa1.push([
      r.index,
      r.itemName,
      r.description || '-',
      r.orderedQty,
      r.billedQty,
      r.pendingQty,
      r.unit,
      formatOtdDate(r.poDate),
      formatOtdDate(r.oaDate),
      formatOtdDate(r.committedDate),
      r.committedSource,
      billsText,
      formatOtdDate(r.latestBillDate),
      varText,
      r.status,
    ]);
  });

  const ws1 = XLSX.utils.aoa_to_sheet(aoa1);
  ws1['!cols'] = [
    { wch: 7 },
    { wch: 28 },
    { wch: 36 },
    { wch: 13 },
    { wch: 12 },
    { wch: 12 },
    { wch: 8 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 14 },
    { wch: 42 },
    { wch: 15 },
    { wch: 16 },
    { wch: 20 },
  ];
  ws1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: sheet1Headers.length - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: sheet1Headers.length - 1 } },
  ];
  XLSX.utils.book_append_sheet(wb, ws1, 'OTD Summary');

  // Sheet 2: Invoice-Wise Breakdown (Each Partial / Full Bill Entry)
  const sheet2Headers = [
    'Sr #',
    'Customer PO #',
    'Item Name',
    'Technical Description',
    'Committed Date',
    'Invoice #',
    'Actual Bill Date',
    'Billed Qty',
    'Unit',
    'Variance (Days)',
    'Shipment OTD',
  ];

  const aoa2: any[][] = [
    [`INVOICE-WISE BILLING BREAKDOWN — ${poNumber}`],
    [`${companyName}  •  Customer: ${customerName}  •  Exported: ${new Date().toLocaleString('en-IN')}`],
    [],
    sheet2Headers,
  ];

  let s2Idx = 1;
  rows.forEach((r) => {
    r.billEntries.forEach((b) => {
      const varText =
        b.varianceDays === null
          ? '-'
          : b.varianceDays === 0
          ? '0 (On Time)'
          : b.varianceDays < 0
          ? `${b.varianceDays} (Early)`
          : `+${b.varianceDays} (Late)`;
      aoa2.push([
        s2Idx++,
        poNumber,
        r.itemName,
        r.description || '-',
        formatOtdDate(r.committedDate),
        b.invoiceNumber,
        formatOtdDate(b.billDate),
        b.quantity,
        b.unit,
        varText,
        b.shipmentStatus,
      ]);
    });
  });

  const ws2 = XLSX.utils.aoa_to_sheet(aoa2);
  ws2['!cols'] = [
    { wch: 7 },
    { wch: 20 },
    { wch: 28 },
    { wch: 36 },
    { wch: 15 },
    { wch: 22 },
    { wch: 15 },
    { wch: 12 },
    { wch: 8 },
    { wch: 16 },
    { wch: 16 },
  ];
  ws2['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: sheet2Headers.length - 1 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: sheet2Headers.length - 1 } },
  ];
  XLSX.utils.book_append_sheet(wb, ws2, 'Invoice-Wise Breakdown');

  const safePo = String(poNumber).replace(/[^a-zA-Z0-9_-]/g, '_');
  XLSX.writeFile(wb, `PO_OTD_${safePo}_${dateStamp}.xlsx`);
}
