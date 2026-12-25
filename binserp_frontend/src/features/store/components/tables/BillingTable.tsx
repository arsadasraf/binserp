import React, { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { Edit2, Trash2, Download, Truck, FileText, Search, User, Calendar, X, Eye, Plus, Clock, Lock, Coins, TrendingUp, Globe, ChevronDown, ChevronUp, RotateCcw, Tag, Settings, IndianRupee, Filter, LayoutGrid, ShieldCheck, FileSpreadsheet } from 'lucide-react';
import { CompanyInfo } from "@/src/features/store/types/store.types";
import { download4CopyPDF, downloadFrontendExcel, downloadInvoiceExcelDocument } from '@/src/utils/frontendDocumentHelper';
import { getCurrencySymbol, normalizeCurrencyCode } from '@/src/utils/currencyHelper';
import { useExchangeRates } from '@/src/hooks/useExchangeRates';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import InvoicePreviewModal from '../modals/InvoicePreviewModal';
import EWayBillHelperModal from '../modals/EWayBillHelperModal';
import SearchableMultiSelect from '../SearchableMultiSelect';
import { showDestructiveConfirm, showWarningDialog, showInfoDialog, showSuccessToast } from '@/src/features/store/utils/storeDialogHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { exportSalesInvoicesToExcel } from '@/src/utils/salesTabsExcelHelper';
import ColumnFilter from './ColumnFilter';
import { getFinancialYearOptions, isDateInFinancialYear } from '@/src/utils/financialYearHelper';

interface BillingTableProps {
    data: any[];
    companyInfo?: CompanyInfo;
    onEdit: (item: any) => void;
    onDelete: (id: string) => void;
    onAddBill?: () => void;
    addLabel?: string;
}

const formatDateTime = (dateStr?: string | Date) => {
    if (!dateStr) return "-";
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return "-";
    return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
};

const getCurrentMonth = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
};

const formatLocalYMD = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const getLast2MonthsRange = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: formatLocalYMD(start), to: formatLocalYMD(end) };
};

const getThisMonthRange = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { from: formatLocalYMD(start), to: formatLocalYMD(end) };
};

const getLastMonthRange = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    return { from: formatLocalYMD(start), to: formatLocalYMD(end) };
};

type DateFilterPreset = 'last2months' | 'thisMonth' | 'lastMonth' | 'all' | 'specificMonth' | 'specificDay' | 'custom' | string;

export default function BillingTable({ data = [], companyInfo, onEdit, onDelete, onAddBill, addLabel = "Add Invoice" }: BillingTableProps) {
    const { exchangeRates, convertToINR } = useExchangeRates();
    const isPurchase = (addLabel || "").toLowerCase().includes("purchase") || (addLabel || "").toLowerCase().includes("bill");
    const currentMonthStr = useMemo(() => getCurrentMonth(), []);
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [selectedInvoiceType, setSelectedInvoiceType] = useState<'all' | 'sales' | 'jobwork' | 'service'>('all');
    const [selectedCustomerFilters, setSelectedCustomerFilters] = useState<string[]>([]);
    const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
    const [colFilters, setColFilters] = useState<Record<string, string[]>>({});
    const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

    const handleColFilterChange = (col: string, vals: string[]) => {
        setColFilters(prev => {
            const next = { ...prev };
            if (!vals || vals.length === 0) delete next[col];
            else next[col] = vals;
            return next;
        });
    };

    const handleSortChange = (key: string, direction: 'asc' | 'desc') => {
        setSortConfig(prev => (prev?.key === key && prev?.direction === direction ? null : { key, direction }));
    };

    const getInvColValues = (inv: any, col: string): string[] => {
        switch (col) {
            case 'invoiceNumber': return [inv.invoiceNumber || inv.billNumber || '-'];
            case 'invoiceType': return [(inv.invoiceType || 'sales').toUpperCase()];
            case 'poDcRef': {
                const refs: string[] = [];
                if (Array.isArray(inv.customerPoReferences)) refs.push(...inv.customerPoReferences);
                else if (inv.customerPoReference) refs.push(...String(inv.customerPoReference).split(',').map((s: string) => s.trim()).filter(Boolean));
                if (inv.dcNumber || inv.dcReference) refs.push(inv.dcNumber || inv.dcReference);
                if (inv.grnNumber || inv.grn?.grnNumber) refs.push(inv.grnNumber || inv.grn?.grnNumber);
                return refs.length > 0 ? Array.from(new Set(refs)) : ['-'];
            }
            case 'customer': return [inv.customerName || inv.vendorName || inv.customer?.name || inv.vendor?.name || '-'];
            case 'items': {
                const list = Array.isArray(inv.items) && inv.items.length > 0
                    ? inv.items.map((it: any) => it.materialName || it.productName || it.fgItem?.name || it.material?.name || it.name || 'Item')
                    : ['-'];
                return Array.from(new Set(list));
            }
            case 'createdBy': {
                const u = inv.createdBy || inv.preparedBy;
                if (!u) return [inv.createdByName || '-'];
                return [typeof u === 'string' ? u : (u.name || u.username || u.email || '-')];
            }
            case 'date': return [formatDateTime(inv.createdAt || inv.date)];
            case 'amount': return [Number(inv.grandTotal ?? inv.totalAmount ?? inv.subtotal ?? 0).toFixed(2)];
            default: return ['-'];
        }
    };
    const [dateFilterPreset, setDateFilterPreset] = useState<DateFilterPreset>('last2months');
    const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
    const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth);
    const [selectedDay, setSelectedDay] = useState("");
    const [customStartDate, setCustomStartDate] = useState("");
    const [customEndDate, setCustomEndDate] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<number>(50);
    const [selectedInvoicePreview, setSelectedInvoicePreview] = useState<any | null>(null);
    const [selectedInvoiceEWay, setSelectedInvoiceEWay] = useState<any | null>(null);
    const [showDashboard, setShowDashboard] = useState<boolean>(false);
    const [showFilters, setShowFilters] = useState<boolean>(false);

    // 150ms debounced search for snappy typing on large lists
    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(searchTerm), 150);
        return () => clearTimeout(t);
    }, [searchTerm]);

    const { getPolicyHours } = useTimeLockPolicy();
    const invoicePolicyHours = getPolicyHours('invoice');

    // Only run the 1-second countdown timer when a finite policy window is active and at least one invoice is within it
    const [nowTime, setNowTime] = useState(Date.now());
    const hasActiveCountdown = useMemo(() => {
        if (invoicePolicyHours <= 0 || invoicePolicyHours === -1) return false;
        const now = Date.now();
        const limitMs = invoicePolicyHours * 3600 * 1000;
        return (data || []).some((it: any) => {
            const ts = new Date(it?.createdAt || it?.date || 0).getTime();
            return !isNaN(ts) && (now - ts) < limitMs;
        });
    }, [data, invoicePolicyHours]);

    useEffect(() => {
        if (!hasActiveCountdown) return;
        const timer = setInterval(() => setNowTime(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [hasActiveCountdown]);

    const getRemainingEditSeconds = (createdAt: string | Date | undefined) => {
        if (!createdAt) return 0;
        const policyHours = getPolicyHours('invoice');
        if (policyHours === -1) return Infinity;
        if (policyHours <= 0) return 0;
        const created = new Date(createdAt).getTime();
        if (isNaN(created)) return 0;
        const elapsed = Math.floor((nowTime - created) / 1000);
        const limit = policyHours * 3600;
        return Math.max(0, limit - elapsed);
    };

    const isEditAllowed = (createdAt: string | Date | undefined) => {
        const policyHours = getPolicyHours('invoice');
        if (policyHours === -1) return true;
        if (policyHours <= 0) return false;
        return getRemainingEditSeconds(createdAt) > 0;
    };

    const formatRemainingTime = (totalSeconds: number) => {
        if (totalSeconds === Infinity) return 'Unlimited';
        if (totalSeconds <= 0) return '00:00:00';
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    };

    const handleDeleteSafe = async (item: any) => {
        if (!isEditAllowed(item.createdAt || item.date)) {
            const hrs = getPolicyHours('invoice');
            await showWarningDialog("Time-Lock Expired", hrs <= 0 
                ? "This Tax Invoice cannot be deleted because it is locked immediately upon creation by company policy." 
                : `This Tax Invoice cannot be deleted because the ${hrs}-hour edit/delete window has expired.`);
            return;
        }
        const confirmed = await showDestructiveConfirm({
            title: "Delete Tax Invoice",
            text: `Are you sure you want to delete Tax Invoice #${item.invoiceNumber || ''}? This will return inventory stock and adjust linked Customer PO status.`,
            confirmButtonText: "Yes, Delete"
        });
        if (confirmed) {
            onDelete(item._id);
        }
    };

    const customerOptions = useMemo(() => {
        const list: { value: string; label: string }[] = [];
        const seen = new Set();
        (data || []).forEach(item => {
            const custId = typeof item.customer === 'object' ? item.customer?._id : item.customer;
            const custName = item.customerName || item.customer?.name || item.customer?.companyName || item.vendorName || item.vendor?.name || '';
            const key = custId?.toString() || custName;
            if (key && !seen.has(key)) {
                seen.add(key);
                list.push({ value: key, label: custName || (isPurchase ? 'Vendor' : 'Customer') });
            }
        });
        return list;
    }, [data, isPurchase]);

    const resolveInvoiceType = (item: any): 'sales' | 'jobwork' | 'service' => {
        const raw = String(item?.invoiceType || '').toLowerCase();
        if (raw === 'jobwork') return 'jobwork';
        if (raw === 'service') return 'service';
        return 'sales';
    };

    const renderInvoiceTypeBadge = (item: any) => {
        const t = resolveInvoiceType(item);
        if (t === 'jobwork') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
                    Job Work Invoice
                </span>
            );
        }
        if (t === 'service') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 whitespace-nowrap">
                    Service Invoice
                </span>
            );
        }
        return (
            <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 whitespace-nowrap">
                Sales Invoice
            </span>
        );
    };

    const invoiceTypeCounts = useMemo(() => {
        let sales = 0;
        let jobwork = 0;
        let service = 0;
        (data || []).forEach((it: any) => {
            const t = resolveInvoiceType(it);
            if (t === 'jobwork') jobwork++;
            else if (t === 'service') service++;
            else sales++;
        });
        return { all: (data || []).length, sales, jobwork, service };
    }, [data]);

    const filteredData = useMemo(() => {
        const activeRange =
            dateFilterPreset === 'last2months'
                ? getLast2MonthsRange()
                : dateFilterPreset === 'thisMonth'
                ? getThisMonthRange()
                : dateFilterPreset === 'lastMonth'
                ? getLastMonthRange()
                : dateFilterPreset === 'custom'
                ? { from: customStartDate, to: customEndDate }
                : null;

        return (data || []).filter((item: any) => {
            if (!item) return false;

            if (!isPurchase && selectedInvoiceType !== 'all' && resolveInvoiceType(item) !== selectedInvoiceType) {
                return false;
            }

            if (selectedCustomerFilters.length > 0 && !selectedCustomerFilters.includes('all') && !selectedCustomerFilters.includes('All')) {
                const custId = (typeof item.customer === 'object' ? item.customer?._id : item.customer)?.toString();
                const custName = item.customerName || item.customer?.name || item.customer?.companyName || item.vendorName || item.vendor?.name || '';
                const matches = (custId && selectedCustomerFilters.includes(custId)) || (custName && selectedCustomerFilters.includes(custName));
                if (!matches) {
                    return false;
                }
            }

            if (dateFilterPreset !== 'all') {
                const rawDate = item.date || item.createdAt;
                if (rawDate) {
                    const d = new Date(rawDate);
                    if (!isNaN(d.getTime())) {
                        const itemYmd = formatLocalYMD(d);
                        if (dateFilterPreset === 'specificMonth' && selectedMonth) {
                            const itemMonth = itemYmd.slice(0, 7);
                            if (itemMonth !== selectedMonth) return false;
                        } else if (dateFilterPreset === 'specificDay' && selectedDay) {
                            if (itemYmd !== selectedDay) return false;
                        } else if (dateFilterPreset.startsWith('FY-')) {
                            if (!isDateInFinancialYear(d, dateFilterPreset)) return false;
                        } else if (activeRange) {
                            if (activeRange.from && itemYmd < activeRange.from) return false;
                            if (activeRange.to && itemYmd > activeRange.to) return false;
                        }
                    }
                }
            }

            if (debouncedSearch.trim()) {
                const term = debouncedSearch.trim();
                const invNum = item.invoiceNumber || '';
                const custName = item.customerName || item.customer?.name || item.customer?.companyName || item.vendorName || item.vendor?.name || '';
                const poRef = [
                    item.customerPoReference || '',
                    ...(Array.isArray(item.customerPoReferences) ? item.customerPoReferences : [])
                ].join(' ');
                const dcRef = item.dcNumber || item.dcReference || '';
                const matchHeader =
                    isSpaceFreeMatch(invNum, term) ||
                    isSpaceFreeMatch(custName, term) ||
                    isSpaceFreeMatch(poRef, term) ||
                    isSpaceFreeMatch(dcRef, term);
                const matchItems = !matchHeader && Array.isArray(item.items) && item.items.some((it: any) =>
                    isSpaceFreeMatch(
                        `${it.materialName || it.productName || it.name || ''} ${it.description || it.descriptions || ''} ${it.fgItem?.name || ''} ${it.poNumber || ''}`,
                        term
                    )
                );
                if (!matchHeader && !matchItems) {
                    return false;
                }
            }
            for (const [col, selected] of Object.entries(colFilters)) {
                if (selected && selected.length > 0) {
                    const rowVals = getInvColValues(item, col);
                    if (!rowVals.some(v => selected.includes(v))) return false;
                }
            }
            return true;
        });
    }, [data, isPurchase, selectedInvoiceType, selectedCustomerFilters, dateFilterPreset, selectedMonth, selectedDay, customStartDate, customEndDate, debouncedSearch, colFilters]);

    const sortedFilteredData = useMemo(() => {
        if (!sortConfig) return filteredData;
        const { key, direction } = sortConfig;
        const mult = direction === 'asc' ? 1 : -1;
        return [...filteredData].sort((a, b) => {
            if (key === 'amount') {
                return (Number(a.grandTotal ?? a.totalAmount ?? a.subtotal ?? 0) - Number(b.grandTotal ?? b.totalAmount ?? b.subtotal ?? 0)) * mult;
            }
            if (key === 'date') {
                const ta = a.createdAt || a.date ? new Date(a.createdAt || a.date).getTime() : 0;
                const tb = b.createdAt || b.date ? new Date(b.createdAt || b.date).getTime() : 0;
                return (ta - tb) * mult;
            }
            const va = getInvColValues(a, key)[0] || '';
            const vb = getInvColValues(b, key)[0] || '';
            return va.localeCompare(vb, undefined, { numeric: true }) * mult;
        });
    }, [filteredData, sortConfig]);

    // Reset to page 1 whenever filters or page size change
    useEffect(() => {
        setPage(1);
    }, [selectedInvoiceType, selectedCustomerFilters, dateFilterPreset, selectedMonth, selectedDay, customStartDate, customEndDate, debouncedSearch, colFilters, sortConfig, pageSize]);

    const totalPages = useMemo(() => {
        if (pageSize <= 0) return 1;
        return Math.max(1, Math.ceil(sortedFilteredData.length / pageSize));
    }, [sortedFilteredData.length, pageSize]);

    const paginatedData = useMemo(() => {
        if (pageSize <= 0) return sortedFilteredData;
        const startIdx = (page - 1) * pageSize;
        return sortedFilteredData.slice(startIdx, startIdx + pageSize);
    }, [sortedFilteredData, page, pageSize]);

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (!isPurchase && selectedInvoiceType !== 'all') count++;
        if (selectedCustomerFilters.length > 0 && !selectedCustomerFilters.includes('all') && !selectedCustomerFilters.includes('All')) count++;
        if (dateFilterPreset !== 'last2months') count++;
        if (debouncedSearch.trim() !== '') count++;
        return count;
    }, [isPurchase, selectedInvoiceType, selectedCustomerFilters, dateFilterPreset, debouncedSearch]);

    const hasActiveFilters = activeFilterCount > 0;

    const resetFilters = () => {
        setSelectedInvoiceType('all');
        setSelectedCustomerFilters([]);
        setDateFilterPreset('last2months');
        setSelectedMonth(currentMonthStr);
        setSelectedDay('');
        setCustomStartDate('');
        setCustomEndDate('');
        setSearchTerm('');
        setDebouncedSearch('');
        setPage(1);
    };

    // Lazy on-demand Invoice / Bill KPIs (zero computation while Dashboard is closed)
    const billingKPIs = useMemo(() => {
        if (!showDashboard) return null;
        let totalInvoicedInr = 0;
        let totalWithoutTaxInr = 0;
        let totalTaxInr = 0;
        const totalCount = (filteredData || []).length;
        let currentMonthInr = 0;
        let currentMonthWithoutTaxInr = 0;
        let currentMonthTaxInr = 0;
        let currentMonthCount = 0;
        let within24hCount = 0;
        const customerSet = new Set<string>();
        const currencyTotals: Record<string, number> = {};
        const currencyInrTotals: Record<string, number> = {};

        const now = Date.now();
        (filteredData || []).forEach((item: any) => {
            const grandTotalRaw = Number(item.grandTotal ?? item.totalAmount ?? item.subtotal ?? 0);
            const itemsSubtotal = Array.isArray(item.items)
                ? item.items.reduce((acc: number, it: any) => acc + Number(it.amount ?? (Number(it.quantity || 0) * Number(it.rate || 0))), 0)
                : 0;
            const itemsTax = Array.isArray(item.items)
                ? item.items.reduce((acc: number, it: any) => {
                    const lineBase = Number(it.amount ?? (Number(it.quantity || 0) * Number(it.rate || 0)));
                    return acc + Number(it.taxAmount ?? (lineBase * (Number(it.taxRate || 0) / 100)));
                }, 0)
                : 0;
            const gstSum = Number(item.cgstAmount || 0) + Number(item.sgstAmount || 0) + Number(item.igstAmount || 0);
            const taxRaw = item.taxAmount !== undefined && item.taxAmount !== null
                ? Number(item.taxAmount)
                : (gstSum > 0 ? gstSum : itemsTax);
            const withoutTaxRaw = item.subtotal !== undefined && item.subtotal !== null && Number(item.subtotal) > 0
                ? Number(item.subtotal)
                : (itemsSubtotal > 0 ? itemsSubtotal : Math.max(0, grandTotalRaw - taxRaw));

            const curr = normalizeCurrencyCode(item.currency || 'INR');
            const inrVal = convertToINR(grandTotalRaw, curr).inrAmount;
            const inrWithoutTax = convertToINR(withoutTaxRaw, curr).inrAmount;
            const inrTax = convertToINR(taxRaw, curr).inrAmount;

            totalInvoicedInr += inrVal;
            totalWithoutTaxInr += inrWithoutTax;
            totalTaxInr += inrTax;
            currencyTotals[curr] = (currencyTotals[curr] || 0) + grandTotalRaw;
            currencyInrTotals[curr] = (currencyInrTotals[curr] || 0) + inrVal;

            const custId = typeof item.customer === 'object' ? item.customer?._id : item.customer;
            const custName = item.customerName || item.customer?.name || item.customer?.companyName || item.vendorName || item.vendor?.name || '';
            if (custId || custName) customerSet.add(custId || custName);

            const rawDate = item.date || item.createdAt;
            if (rawDate) {
                const d = new Date(rawDate);
                if (!isNaN(d.getTime())) {
                    const itemMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                    if (itemMonth === currentMonthStr) {
                        currentMonthInr += inrVal;
                        currentMonthWithoutTaxInr += inrWithoutTax;
                        currentMonthTaxInr += inrTax;
                        currentMonthCount += 1;
                    }
                    const createdTs = new Date(item.createdAt || item.date).getTime();
                    const policyHours = getPolicyHours('invoice');
                    if (policyHours === -1) {
                        within24hCount += 1;
                    } else if (policyHours > 0 && !isNaN(createdTs)) {
                        const elapsedSecs = Math.floor((now - createdTs) / 1000);
                        if (elapsedSecs < policyHours * 3600) {
                            within24hCount += 1;
                        }
                    }
                }
            }
        });

        const fmtInr = (val: number) => `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        return {
            totalInvoicedInr,
            totalWithoutTaxInr,
            totalTaxInr,
            formattedTotalInvoicedInr: fmtInr(totalInvoicedInr),
            formattedTotalWithoutTaxInr: fmtInr(totalWithoutTaxInr),
            formattedTotalTaxInr: fmtInr(totalTaxInr),
            totalCount,
            currentMonthInr,
            currentMonthWithoutTaxInr,
            currentMonthTaxInr,
            formattedCurrentMonthInr: fmtInr(currentMonthInr),
            formattedCurrentMonthWithoutTaxInr: fmtInr(currentMonthWithoutTaxInr),
            formattedCurrentMonthTaxInr: fmtInr(currentMonthTaxInr),
            currentMonthCount,
            within24hCount,
            customerCount: customerSet.size,
            currencyTotals,
            currencyInrTotals,
            hasForeign: Object.keys(currencyTotals).some(c => c !== 'INR' && currencyTotals[c] > 0)
        };
    }, [showDashboard, filteredData, currentMonthStr, convertToINR]);

    return (
        <div className="w-full flex-1 min-h-0 flex flex-col gap-3 overflow-hidden animate-in fade-in duration-300">
            {/* Executive KPI Overview (Lazy-computed only when opened) */}
            {showDashboard && billingKPIs && (
                <div className="space-y-3 shrink-0">
                    {/* Top Dashboard Header with Title and Accessible Hide / Collapse Button */}
                        <div className="flex items-center justify-between pb-1 px-1">
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                                    {isPurchase ? "Executive Vendor Bill Dashboard" : "Executive Invoice Dashboard"}
                                </span>
                                {hasActiveFilters && (
                                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                                        Filtered ({filteredData.length} of {data.length})
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowDashboard(false)}
                                className="px-2.5 py-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-1 cursor-pointer border border-slate-200 dark:border-slate-700"
                                title="Hide Executive KPI Dashboard"
                            >
                                <ChevronUp size={14} />
                                <span>Hide</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                            {/* Card 1: Total Invoiced Value (Actual on Top + Taxes & With Taxes Below) */}
                            <div className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 shadow-xs relative overflow-hidden flex flex-col justify-between gap-2">
                                <div>
                                    <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                            {isPurchase ? "Total Bill Value" : "Total Invoiced"}
                                        </span>
                                        <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center shrink-0">
                                            <IndianRupee size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono tracking-tight truncate">
                                        {billingKPIs.formattedTotalWithoutTaxInr}
                                    </div>
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 font-medium">
                                        Actual (Excl. Tax) • {billingKPIs.totalCount} Docs
                                    </span>
                                </div>
                                <div className="pt-2 border-t border-emerald-100/80 dark:border-emerald-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{billingKPIs.formattedTotalTaxInr}</span>
                                    </div>
                                    <div className="bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{billingKPIs.formattedTotalInvoicedInr}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 2: Current Month Invoiced (Actual on Top + Taxes & With Taxes Below) */}
                            <div className="bg-gradient-to-br from-purple-50/90 via-white to-slate-50 dark:from-purple-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-purple-100 dark:border-purple-900/40 shadow-xs relative overflow-hidden flex flex-col justify-between gap-2">
                                <div>
                                    <div className="flex items-center justify-between text-purple-600 dark:text-purple-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">This Month</span>
                                        <div className="w-8 h-8 rounded-xl bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center shrink-0">
                                            <Calendar size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-purple-600 dark:text-purple-400 font-mono tracking-tight truncate">
                                        {billingKPIs.formattedCurrentMonthWithoutTaxInr}
                                    </div>
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 font-medium">
                                        Actual (Excl. Tax) • {billingKPIs.currentMonthCount} Inv
                                    </span>
                                </div>
                                <div className="pt-2 border-t border-purple-100/80 dark:border-purple-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{billingKPIs.formattedCurrentMonthTaxInr}</span>
                                    </div>
                                    <div className="bg-purple-50/70 dark:bg-purple-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-purple-600 dark:text-purple-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-purple-700 dark:text-purple-300">{billingKPIs.formattedCurrentMonthInr}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 3: Active Action Window */}
                            <div className="bg-gradient-to-br from-amber-50/90 via-white to-slate-50 dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 mb-2">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">24-Hour Active Window</span>
                                    <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center">
                                        <Clock size={16} />
                                    </div>
                                </div>
                                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {billingKPIs.within24hCount} Invoices
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>Editable / Reversible</span>
                                    <span className="font-bold text-amber-600 dark:text-amber-400">&lt; 24h Old</span>
                                </div>
                            </div>

                            {/* Card 4: Accounts Invoiced */}
                            <div className="bg-gradient-to-br from-blue-50/90 via-white to-slate-50 dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-blue-100 dark:border-blue-900/40 shadow-xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-blue-600 dark:text-blue-400 mb-2">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {isPurchase ? "Active Vendors" : "Active Clients"}
                                    </span>
                                    <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center">
                                        <User size={16} />
                                    </div>
                                </div>
                                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {billingKPIs.customerCount} Accounts
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>Billed Parties</span>
                                    <span className="font-bold text-blue-600 dark:text-blue-400">Verified</span>
                                </div>
                            </div>
                        </div>

                        {/* Benchmark Exchange Rates & Store Prefix Setting Link */}
                        <div className="bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                                    <Tag size={12} className="text-indigo-500" />
                                    <span>Store Prefix Conversion Active:</span>
                                </span>
                                <span className="font-mono text-[11px]">
                                    USD: ₹{exchangeRates.USD?.toFixed(2) || '84.50'} | EUR: ₹{exchangeRates.EUR?.toFixed(2) || '92.00'} | GBP: ₹{exchangeRates.GBP?.toFixed(2) || '108.00'}
                                </span>
                            </div>

                            <Link 
                                href="/dashboard/store/masters/prefix-settings"
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 hover:underline shrink-0"
                            >
                                <Settings size={11} />
                                <span>Manage Exchange Rates</span>
                            </Link>
                        </div>

                        {/* Foreign Currency Breakdown Chips */}
                        {billingKPIs.hasForeign && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                                <span className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1">Foreign Breakdown:</span>
                                {Object.keys(billingKPIs.currencyTotals).map(curr => {
                                    const amt = billingKPIs.currencyTotals[curr];
                                    if (amt <= 0) return null;
                                    const sym = getCurrencySymbol(curr);
                                    const isForeign = curr !== 'INR';
                                    return (
                                        <div key={curr} className="px-2 py-0.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-medium flex items-center gap-1">
                                            <span className="font-bold text-slate-700 dark:text-slate-200">{sym}{amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {curr}</span>
                                            {isForeign && (
                                                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold font-mono">
                                                    (≈ ₹{(billingKPIs.currencyInrTotals[curr] || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })})
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                </div>
            )}

            {/* Top Control & Filter Bar — Compact Single-Line Desktop Layout */}
            <div className="bg-white dark:bg-slate-900 p-2.5 sm:p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-2">
                {/* Main Control Row - Fits in a SINGLE line on Desktop (`lg:flex`) */}
                <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2">
                    {/* Left & Center: Search + Desktop Inline Filters */}
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                        {/* Search Input */}
                        <div className="relative flex-1 lg:flex-initial lg:w-44 xl:w-52 shrink-0">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                            <input
                                type="text"
                                placeholder={isPurchase ? "Search Bill No, Vendor, PO..." : "Search Invoice, Customer, PO..."}
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-8 pr-7 py-1.5 bg-slate-50/50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    onClick={() => setSearchTerm('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                    title="Clear search"
                                >
                                    <X size={13} />
                                </button>
                            )}
                        </div>

                        {/* Inline Filters on Desktop (`lg:flex`) */}
                        <div className="hidden lg:flex items-center gap-2 min-w-0 flex-wrap">
                            {/* Invoice Type Dropdown (Default: All) */}
                            {!isPurchase && (
                                <select
                                    value={selectedInvoiceType}
                                    onChange={(e) => setSelectedInvoiceType(e.target.value as 'all' | 'sales' | 'jobwork' | 'service')}
                                    className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer shrink-0"
                                    title="Filter by Invoice Type"
                                >
                                    <option value="all">All Invoices ({invoiceTypeCounts.all})</option>
                                    <option value="sales">Sales Invoice ({invoiceTypeCounts.sales})</option>
                                    <option value="jobwork">Job Work Invoice ({invoiceTypeCounts.jobwork})</option>
                                    <option value="service">Service Invoice ({invoiceTypeCounts.service})</option>
                                </select>
                            )}

                            {/* Customer / Vendor Filter */}
                            <SearchableMultiSelect
                                options={customerOptions}
                                selectedValues={selectedCustomerFilters}
                                onChange={setSelectedCustomerFilters}
                                placeholder={isPurchase ? "All Vendors" : "All Customers"}
                                searchPlaceholder={isPurchase ? "Search vendor..." : "Search customer..."}
                                className="w-36 xl:w-44"
                            />

                            {/* Unified Date Filter Dropdown (Default: Last 2 Months) */}
                            <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs shrink-0">
                                <Calendar size={13} className="text-indigo-500 shrink-0" />
                                <select
                                    value={dateFilterPreset}
                                    onChange={(e) => setDateFilterPreset(e.target.value as DateFilterPreset)}
                                    className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer pr-1"
                                    title="Filter by Date Period"
                                >
                                    <option value="last2months" className="dark:bg-slate-900">Last 2 Months</option>
                                    <option value="thisMonth" className="dark:bg-slate-900">This Month</option>
                                    <option value="lastMonth" className="dark:bg-slate-900">Last Month</option>
                                    <option value="all" className="dark:bg-slate-900">All Time</option>
                                    <optgroup label="Financial Year (Apr - Mar)">
                                        {financialYearOptions.map((opt) => (
                                            <option key={opt.value} value={opt.value} className="dark:bg-slate-900">{opt.label}</option>
                                        ))}
                                    </optgroup>
                                    <option value="specificMonth" className="dark:bg-slate-900">Specific Month...</option>
                                    <option value="specificDay" className="dark:bg-slate-900">Specific Day...</option>
                                    <option value="custom" className="dark:bg-slate-900">Custom Range...</option>
                                </select>
                            </div>

                            {dateFilterPreset === 'specificMonth' && (
                                <input
                                    type="month"
                                    value={selectedMonth}
                                    onChange={(e) => setSelectedMonth(e.target.value)}
                                    className="bg-white dark:bg-slate-900 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                />
                            )}

                            {dateFilterPreset === 'specificDay' && (
                                <input
                                    type="date"
                                    value={selectedDay}
                                    onChange={(e) => setSelectedDay(e.target.value)}
                                    className="bg-white dark:bg-slate-900 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                />
                            )}

                            {dateFilterPreset === 'custom' && (
                                <div className="flex items-center gap-1">
                                    <input
                                        type="date"
                                        value={customStartDate}
                                        onChange={(e) => setCustomStartDate(e.target.value)}
                                        className="bg-white dark:bg-slate-900 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                        title="From Date"
                                    />
                                    <span className="text-[11px] font-bold text-slate-400">to</span>
                                    <input
                                        type="date"
                                        value={customEndDate}
                                        onChange={(e) => setCustomEndDate(e.target.value)}
                                        className="bg-white dark:bg-slate-900 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer"
                                        title="To Date"
                                    />
                                </div>
                            )}

                            {/* Reset Filters */}
                            {hasActiveFilters && (
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="p-1.5 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800 transition-all flex items-center gap-1 cursor-pointer shrink-0 text-xs font-bold"
                                    title="Reset all filters"
                                >
                                    <RotateCcw size={13} />
                                    <span className="hidden xl:inline">Reset</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Right Action Group: Mobile Toggles + Dashboard Toggle + Actions */}
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 self-end lg:self-auto">
                        {/* Mobile Only: Small Filter Toggle Icon */}
                        <button
                            type="button"
                            onClick={() => setShowFilters(prev => !prev)}
                            className={`lg:hidden p-2 rounded-xl transition-all flex items-center justify-center gap-1 cursor-pointer border ${
                                showFilters || hasActiveFilters
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                            title={showFilters ? "Hide Filters" : "Show Filters"}
                            aria-label="Toggle Filters"
                        >
                            <Filter size={15} />
                            {hasActiveFilters && (
                                <span className="w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px] flex items-center justify-center font-bold">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* Executive KPI Dashboard Toggle: Small icon on mobile, compact labeled button on desktop */}
                        <button
                            type="button"
                            onClick={() => setShowDashboard(prev => !prev)}
                            className={`p-2 sm:px-2.5 sm:py-1.5 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                                showDashboard
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-300'
                                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                            title={showDashboard ? "Hide Invoice Dashboard" : "Show Invoice Dashboard"}
                            aria-label="Toggle Dashboard"
                        >
                            <LayoutGrid size={15} />
                            <span className="hidden sm:inline">{showDashboard ? "Hide" : "Dashboard"}</span>
                        </button>

                        <button
                            type="button"
                            disabled={isExportingExcel || filteredData.length === 0}
                            onClick={async () => {
                                if (filteredData.length === 0) return;
                                setIsExportingExcel(true);
                                try {
                                    await exportSalesInvoicesToExcel({
                                        invoices: filteredData,
                                        companyInfo,
                                        filters: {
                                            searchTerm,
                                            invoiceType: selectedInvoiceType,
                                            dateLabel: dateFilterPreset,
                                            customerCount: selectedCustomerFilters.length,
                                        },
                                    });
                                    showSuccessToast(`Exported ${filteredData.length} Invoice(s) to Excel`);
                                } catch (err) {
                                    console.error('Failed to export Invoices:', err);
                                } finally {
                                    setIsExportingExcel(false);
                                }
                            }}
                            title={`Export ${filteredData.length} filtered Invoice(s) to Excel`}
                            className="px-2.5 sm:px-3 py-1.5 sm:py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs rounded-xl shadow-2xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            <FileSpreadsheet size={15} />
                            <span className="hidden sm:inline">{isExportingExcel ? 'Exporting...' : 'Export Excel'}</span>
                        </button>

                        {onAddBill && (
                            <button
                                type="button"
                                onClick={onAddBill}
                                className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                                <Plus size={15} />
                                <span className="hidden sm:inline">{addLabel}</span>
                                <span className="sm:hidden">{isPurchase ? "Add Bill" : "Add Invoice"}</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Mobile Collapsible Filter Drawer */}
                {showFilters && (
                    <div className="lg:hidden pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-2 animate-in fade-in duration-200">
                        <div className="flex items-center justify-between pb-1">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Filter Options</span>
                            <button
                                type="button"
                                onClick={() => setShowFilters(false)}
                                className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center gap-0.5"
                            >
                                <ChevronUp size={13} />
                                <span>Collapse</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {/* Invoice Type Dropdown */}
                            {!isPurchase && (
                                <div className="flex flex-col gap-1">
                                    <label className="text-[11px] font-bold text-slate-500">Invoice Type</label>
                                    <select
                                        value={selectedInvoiceType}
                                        onChange={(e) => setSelectedInvoiceType(e.target.value as 'all' | 'sales' | 'jobwork' | 'service')}
                                        className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
                                    >
                                        <option value="all">All Invoices ({invoiceTypeCounts.all})</option>
                                        <option value="sales">Sales Invoice ({invoiceTypeCounts.sales})</option>
                                        <option value="jobwork">Job Work Invoice ({invoiceTypeCounts.jobwork})</option>
                                        <option value="service">Service Invoice ({invoiceTypeCounts.service})</option>
                                    </select>
                                </div>
                            )}

                            {/* Customer / Vendor Filter */}
                            <div className="flex flex-col gap-1">
                                <label className="text-[11px] font-bold text-slate-500">{isPurchase ? "Vendor" : "Customer"}</label>
                                <SearchableMultiSelect
                                    options={customerOptions}
                                    selectedValues={selectedCustomerFilters}
                                    onChange={setSelectedCustomerFilters}
                                    placeholder={isPurchase ? "All Vendors" : "All Customers"}
                                    searchPlaceholder={isPurchase ? "Search vendor..." : "Search customer..."}
                                    className="w-full"
                                />
                            </div>

                            {/* Unified Date Period Filter */}
                            <div className="flex flex-col gap-1 sm:col-span-2">
                                <label className="text-[11px] font-bold text-slate-500">Date Period</label>
                                <div className="flex flex-wrap items-center gap-2">
                                    <select
                                        value={dateFilterPreset}
                                        onChange={(e) => setDateFilterPreset(e.target.value as DateFilterPreset)}
                                        className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
                                    >
                                        <option value="last2months">Last 2 Months</option>
                                        <option value="thisMonth">This Month</option>
                                        <option value="lastMonth">Last Month</option>
                                        <option value="all">All Time</option>
                                        <optgroup label="Financial Year (Apr - Mar)">
                                            {financialYearOptions.map((opt) => (
                                                <option key={opt.value} value={opt.value}>{opt.label}</option>
                                            ))}
                                        </optgroup>
                                        <option value="specificMonth">Specific Month...</option>
                                        <option value="specificDay">Specific Day...</option>
                                        <option value="custom">Custom Range...</option>
                                    </select>

                                    {dateFilterPreset === 'specificMonth' && (
                                        <input
                                            type="month"
                                            value={selectedMonth}
                                            onChange={(e) => setSelectedMonth(e.target.value)}
                                            className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                        />
                                    )}
                                    {dateFilterPreset === 'specificDay' && (
                                        <input
                                            type="date"
                                            value={selectedDay}
                                            onChange={(e) => setSelectedDay(e.target.value)}
                                            className="px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                        />
                                    )}
                                    {dateFilterPreset === 'custom' && (
                                        <div className="flex items-center gap-1.5 w-full">
                                            <input
                                                type="date"
                                                value={customStartDate}
                                                onChange={(e) => setCustomStartDate(e.target.value)}
                                                className="flex-1 px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                            />
                                            <span className="text-[11px] font-bold text-slate-400">to</span>
                                            <input
                                                type="date"
                                                value={customEndDate}
                                                onChange={(e) => setCustomEndDate(e.target.value)}
                                                className="flex-1 px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Mobile Reset Action */}
                        {hasActiveFilters && (
                            <div className="flex items-center justify-end pt-1">
                                <button
                                    type="button"
                                    onClick={resetFilters}
                                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center gap-1"
                                >
                                    <RotateCcw size={12} />
                                    <span>Reset Filters</span>
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {filteredData.length === 0 ? (
                <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                    <FileText className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                    <p className="text-slate-700 dark:text-slate-200 text-base font-bold">
                        {hasActiveFilters ? "No Tax Invoices Match Your Filters" : "No Tax Invoices Found"}
                    </p>
                    <p className="text-slate-400 text-xs mt-1">
                        {hasActiveFilters ? "Try adjusting your search, customer, month, or day filter." : "Create a Tax Invoice to bill dispatched deliveries."}
                    </p>
                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-3.5 px-4 py-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold text-xs rounded-xl border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                            <RotateCcw size={13} />
                            <span>Reset All Filters</span>
                        </button>
                    )}
                </div>
            ) : (
                <>
                    {/* Desktop Table View - Single Scrollable List with Sticky Column & Row Headers */}
                    <div className="hidden md:block flex-1 min-h-0 overflow-auto rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm bg-white dark:bg-slate-900">
                        <table className="min-w-full divide-y divide-gray-200 dark:divide-slate-800">
                            <thead className="sticky top-0 z-20 bg-indigo-50 dark:bg-slate-800 border-b border-indigo-100 dark:border-slate-700 shadow-2xs">
                                <tr>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">S.No</th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase sticky top-0 left-0 z-30 bg-indigo-50 dark:bg-slate-800 border-r border-indigo-100 dark:border-slate-700">
                                        <ColumnFilter column="invoiceNumber" title={isPurchase ? "Bill / Invoice #" : "Invoice Number"} data={data} currentFilters={colFilters.invoiceNumber || []} onFilterChange={(v) => handleColFilterChange('invoiceNumber', v)} getValue={(d) => getInvColValues(d, 'invoiceNumber')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    {!isPurchase && (
                                        <th className="px-4 py-3.5 text-center font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                            <ColumnFilter column="invoiceType" title="Invoice Type" data={data} currentFilters={colFilters.invoiceType || []} onFilterChange={(v) => handleColFilterChange('invoiceType', v)} getValue={(d) => getInvColValues(d, 'invoiceType')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                        </th>
                                    )}
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="poDcRef" title={isPurchase ? "Linked GRN / JW / PO" : "PO / DC Ref"} data={data} currentFilters={colFilters.poDcRef || []} onFilterChange={(v) => handleColFilterChange('poDcRef', v)} getValues={(d) => getInvColValues(d, 'poDcRef')} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="customer" title={isPurchase ? "Vendor Name" : "Customer Name"} data={data} currentFilters={colFilters.customer || []} onFilterChange={(v) => handleColFilterChange('customer', v)} getValue={(d) => getInvColValues(d, 'customer')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="items" title="Items" data={data} currentFilters={colFilters.items || []} onFilterChange={(v) => handleColFilterChange('items', v)} getValues={(d) => getInvColValues(d, 'items')} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="createdBy" title="Created By" data={data} currentFilters={colFilters.createdBy || []} onFilterChange={(v) => handleColFilterChange('createdBy', v)} getValue={(d) => getInvColValues(d, 'createdBy')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="date" title="Creation Date & Time" data={data} currentFilters={colFilters.date || []} onFilterChange={(v) => handleColFilterChange('date', v)} getValue={(d) => getInvColValues(d, 'date')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-right font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="amount" title="Invoice Amount" data={data} currentFilters={colFilters.amount || []} onFilterChange={(v) => handleColFilterChange('amount', v)} getValue={(d) => getInvColValues(d, 'amount')[0]} isNumeric sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-right font-semibold text-indigo-900 dark:text-indigo-200 text-xs tracking-wider uppercase">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                                {paginatedData.map((item, idx) => (
                                    <tr key={item._id} className="hover:bg-indigo-50/50 dark:hover:bg-slate-800/40 transition-colors">
                                        <td className="px-6 py-4 text-sm font-medium text-slate-500">{(pageSize > 0 ? (page - 1) * pageSize : 0) + idx + 1}</td>
                                        <td className="px-6 py-4 font-mono text-sm font-extrabold text-indigo-600 dark:text-indigo-400 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                                            <span 
                                                onClick={() => setSelectedInvoicePreview(item)} 
                                                className="cursor-pointer hover:underline flex items-center gap-1.5"
                                            >
                                                {item.invoiceNumber || `INV-00${idx + 1}`}
                                            </span>
                                        </td>
                                        {!isPurchase && (
                                            <td className="px-4 py-4 text-center">
                                                {renderInvoiceTypeBadge(item)}
                                            </td>
                                        )}
                                        <td className="px-6 py-4 text-sm font-mono text-slate-600 dark:text-slate-300 font-semibold">
                                            {isPurchase ? (
                                                <div className="space-y-0.5">
                                                    {(item.grnNumber || item.grn?.grnNumber) && (
                                                        <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                                            GRN: {item.grn?.grnNumber || item.grnNumber}
                                                        </span>
                                                    )}
                                                    {item.jobWorkChallanNumber && (
                                                        <span className="inline-block px-2 py-0.5 text-[11px] font-bold rounded-md bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                                            JW: {item.jobWorkChallanNumber}
                                                        </span>
                                                    )}
                                                    {item.purchaseOrder?.poNumber && (
                                                        <span className="block text-[10px] text-slate-500 font-mono">PO: {item.purchaseOrder?.poNumber}</span>
                                                    )}
                                                    {!item.grnNumber && !item.grn?.grnNumber && !item.jobWorkChallanNumber && (
                                                        item.customerPoReference || item.dcNumber || "-"
                                                    )}
                                                    {item.billType === "job-work-service" && (
                                                        <span className="block text-[10px] text-purple-600 font-semibold">Job Work Service</span>
                                                    )}
                                                </div>
                                            ) : (
                                                (() => {
                                                    const poList: string[] = Array.isArray(item.customerPoReferences) && item.customerPoReferences.length > 0
                                                        ? item.customerPoReferences
                                                        : (item.customerPoReference
                                                            ? String(item.customerPoReference).split(",").map((s: string) => s.trim()).filter(Boolean)
                                                            : []);
                                                    if (poList.length > 1) {
                                                        return (
                                                            <div className="flex flex-wrap gap-1 max-w-[200px]">
                                                                {poList.map((poNum, pIdx) => (
                                                                    <span key={`${poNum}_${pIdx}`} className="inline-block px-1.5 py-0.5 text-[10.5px] font-bold rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800 font-mono">
                                                                        {poNum}
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        );
                                                    }
                                                    return poList[0] || item.dcNumber || "-";
                                                })()
                                            )}
                                        </td>
                                        <td className="px-6 py-4 text-sm font-bold text-slate-900 dark:text-white">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span>{item.vendorName || item.vendor?.name || item.customerName || item.customer?.name || item.customer?.companyName || "-"}</span>
                                                {!isPurchase && (item.partyType === 'vendor' || (!item.customer && item.vendor)) && (
                                                    <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                                        Vendor
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-sm text-slate-600 dark:text-slate-300">
                                            <div className="max-w-[240px]">
                                                <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                                                    {item.items?.[0]?.materialName || item.items?.[0]?.productName || item.items?.[0]?.itemName || 'Item'}
                                                </div>
                                                {(item.items?.[0]?.description || item.items?.[0]?.descriptions) && (
                                                    <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">
                                                        {item.items?.[0]?.description || item.items?.[0]?.descriptions}
                                                    </div>
                                                )}
                                                {item.items?.length > 1 && (
                                                    <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold">
                                                        (+{item.items.length - 1} more items)
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-sm text-slate-600 dark:text-slate-300">
                                            <div className="flex items-center gap-1.5">
                                                <User size={13} className="text-slate-400" />
                                                <span className="font-medium text-xs text-slate-700 dark:text-slate-200">
                                                    {item.createdBy?.name || item.preparedBy?.name || item.updatedBy?.name || 'Admin User'}
                                                </span>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-sm text-slate-600 dark:text-slate-300 font-medium whitespace-nowrap">
                                            {formatDateTime(item.createdAt || item.date)}
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            {(() => {
                                                const amt = Number(item.grandTotal || item.totalAmount || item.subtotal || 0);
                                                const curr = normalizeCurrencyCode(item.currency || 'INR');
                                                const inr = convertToINR(amt, curr);
                                                return (
                                                    <div>
                                                        <div className="font-extrabold text-sm text-slate-900 dark:text-white font-mono flex items-center justify-end gap-1.5">
                                                            <span>{getCurrencySymbol(curr)}{amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                                                {curr}
                                                            </span>
                                                        </div>
                                                        {inr.isForeign ? (
                                                            <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-0.5" title={`Rate: 1 ${curr} = ₹${inr.rate.toFixed(2)}`}>
                                                                ≈ {inr.formattedINR} <span className="font-normal text-slate-400">(@ ₹{inr.rate.toFixed(2)})</span>
                                                            </div>
                                                        ) : (
                                                            <div className="text-[10px] font-medium text-slate-400 mt-0.5">
                                                                Consolidated: ₹{amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <div className="flex justify-end items-center gap-1.5">
                                                <button 
                                                    onClick={() => setSelectedInvoicePreview(item)} 
                                                    className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-600 text-indigo-600 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 border border-indigo-200 dark:border-indigo-800 shadow-xs cursor-pointer" 
                                                    title="Preview Invoice (PDF, Excel, Details)"
                                                >
                                                    <Eye size={14} /> Preview
                                                </button>
                                                <button 
                                                    onClick={() => setSelectedInvoiceEWay(item)} 
                                                    className="px-3 py-1.5 bg-amber-50 dark:bg-amber-900/30 hover:bg-amber-600 text-amber-600 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 border border-amber-200 dark:border-amber-800 shadow-xs cursor-pointer" 
                                                    title="E-Way Bill Assistant (Copy & Open GST Portal)"
                                                >
                                                    <Truck size={14} /> E-Way
                                                </button>

                                                {(() => {
                                                    const remainingSecs = getRemainingEditSeconds(item.createdAt || item.date);
                                                    const isWithinLimit = isEditAllowed(item.createdAt || item.date);

                                                    return isWithinLimit ? (
                                                        <div className="flex items-center gap-1 shrink-0 ml-0.5">
                                                            {remainingSecs === Infinity ? (
                                                                <span 
                                                                    title="Unlimited editing window configured by company policy"
                                                                    className="px-2 py-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-xl font-mono text-[10px] font-bold border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1 shrink-0"
                                                                >
                                                                    <ShieldCheck size={11} className="text-emerald-600" />
                                                                    Unlimited
                                                                </span>
                                                            ) : (
                                                                <span 
                                                                    title={`Edit and delete allowed for another ${formatRemainingTime(remainingSecs)}`}
                                                                    className="px-2 py-1 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 rounded-xl font-mono text-[10px] font-bold border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1 shrink-0"
                                                                >
                                                                    <Clock size={11} className="text-amber-600 animate-pulse" />
                                                                    {formatRemainingTime(remainingSecs)}
                                                                </span>
                                                            )}

                                                            <button 
                                                                onClick={() => onEdit(item)} 
                                                                className="p-1.5 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors cursor-pointer border border-indigo-200 dark:border-indigo-800" 
                                                                title={`Edit Tax Invoice (${formatRemainingTime(remainingSecs)} left)`}
                                                            >
                                                                <Edit2 size={14} />
                                                            </button>

                                                            <button 
                                                                onClick={() => handleDeleteSafe(item)} 
                                                                className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer border border-rose-200 dark:border-rose-800" 
                                                                title={`Delete Tax Invoice (${formatRemainingTime(remainingSecs)} left)`}
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <span 
                                                            title={`Compliance edit and delete window expired (${getPolicyHours('invoice')}h limit)`}
                                                            className="px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-400 text-[10px] font-semibold rounded-xl inline-flex items-center gap-1 opacity-75 shrink-0 ml-0.5"
                                                        >
                                                            <Lock size={11} /> Locked
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Card View - Scrollable */}
                    <div className="md:hidden flex-1 min-h-0 overflow-y-auto flex flex-col gap-3 p-2">
                        {paginatedData.map((item) => (
                            <div key={item._id} className="bg-white dark:bg-slate-900 p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col gap-3">
                                <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-800 pb-2">
                                    <div>
                                        <span onClick={() => setSelectedInvoicePreview(item)} className="text-xs font-mono text-indigo-600 dark:text-indigo-400 font-bold block mb-0.5 cursor-pointer hover:underline">INV #{item.invoiceNumber}</span>
                                        <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                            <span>{item.customerName || item.vendor?.name || "Customer"}</span>
                                            {!isPurchase && (item.partyType === 'vendor' || (!item.customer && item.vendor)) && (
                                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                                    Vendor
                                                </span>
                                            )}
                                        </h4>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        {!isPurchase && renderInvoiceTypeBadge(item)}
                                        {item.customerPoReference && (
                                            <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded text-[10px] font-mono font-semibold">
                                                PO: {item.customerPoReference}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <div className="text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                                    <div className="flex justify-between">
                                        <span className="text-slate-400 font-medium">Creation Date & Time:</span> 
                                        <span className="font-semibold text-slate-700 dark:text-slate-200">{formatDateTime(item.createdAt || item.date)}</span>
                                    </div>
                                    <div>
                                        <span className="text-slate-400 font-medium block">Item & Description:</span> 
                                        <div className="font-bold text-slate-800 dark:text-slate-100">
                                            {item.items?.[0]?.materialName || item.items?.[0]?.productName || '-'}
                                        </div>
                                        {(item.items?.[0]?.description || item.items?.[0]?.descriptions) && (
                                            <div className="text-[11px] text-slate-500 italic line-clamp-1">
                                                {item.items?.[0]?.description || item.items?.[0]?.descriptions}
                                            </div>
                                        )}
                                        {item.items?.length > 1 && (
                                            <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold">
                                                (+{item.items.length - 1} more items)
                                            </span>
                                        )}
                                    </div>
                                     <div className="flex justify-between items-baseline">
                                         <span className="text-slate-400 font-medium">Total Amount:</span> 
                                         <div className="text-right">
                                             <div className="font-bold text-indigo-600 dark:text-indigo-400 font-mono flex items-center justify-end gap-1.5">
                                                 <span>{getCurrencySymbol(item.currency)}{(item.grandTotal || item.totalAmount || item.subtotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                 <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                                     {normalizeCurrencyCode(item.currency)}
                                                 </span>
                                             </div>
                                             {(() => {
                                                 const inr = convertToINR(item.grandTotal || item.totalAmount || item.subtotal || 0, item.currency);
                                                 if (inr.isForeign) {
                                                     return (
                                                         <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 block font-mono">
                                                             ≈ {inr.formattedINR} <span className="font-normal text-slate-400">(@ ₹{inr.rate.toFixed(2)})</span>
                                                         </span>
                                                     );
                                                 }
                                                 return (
                                                     <span className="text-[10px] font-medium text-slate-400 block font-mono">
                                                         Consolidated: ₹{(item.grandTotal || item.totalAmount || item.subtotal || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                     </span>
                                                 );
                                             })()}
                                         </div>
                                     </div>
                                </div>

                                <div className="flex flex-col gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                    {(() => {
                                        const remainingSecs = getRemainingEditSeconds(item.createdAt || item.date);
                                        const isWithinLimit = isEditAllowed(item.createdAt || item.date);

                                        return isWithinLimit ? (
                                            <div className="flex items-center justify-between w-full">
                                                {remainingSecs === Infinity ? (
                                                    <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-lg font-mono text-[10px] font-bold border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1">
                                                        <ShieldCheck size={11} className="text-emerald-600" />
                                                        Unlimited edit window
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 rounded-lg font-mono text-[10px] font-bold border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1">
                                                        <Clock size={11} className="text-amber-600 animate-pulse" />
                                                        {formatRemainingTime(remainingSecs)} left to edit
                                                    </span>
                                                )}
                                                <div className="flex items-center gap-1.5">
                                                    <button 
                                                        onClick={() => onEdit(item)} 
                                                        className="px-2.5 py-1 text-xs font-bold text-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg border border-indigo-200 dark:border-indigo-800 flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <Edit2 size={13} /> Edit
                                                    </button>
                                                    <button 
                                                        onClick={() => handleDeleteSafe(item)} 
                                                        className="px-2.5 py-1 text-xs font-bold text-rose-600 bg-rose-50 dark:bg-rose-950/40 rounded-lg border border-rose-200 dark:border-rose-800 flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <Trash2 size={13} /> Delete
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-400 text-[10px] font-semibold rounded-lg inline-flex items-center gap-1 opacity-75">
                                                <Lock size={11} /> Edit Window Expired ({getPolicyHours('invoice')}h limit)
                                            </span>
                                        );
                                    })()}
                                    <div className="flex items-center gap-2">
                                        <button onClick={() => setSelectedInvoicePreview(item)} className="flex-1 py-2 text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-600 hover:text-white rounded-xl text-xs font-bold flex justify-center items-center gap-1.5 border border-indigo-200 dark:border-indigo-800 transition-all cursor-pointer"><Eye size={15} /> Preview</button>
                                        <button onClick={() => setSelectedInvoiceEWay(item)} className="flex-1 py-2 text-amber-600 bg-amber-50 dark:bg-amber-900/30 hover:bg-amber-600 hover:text-white rounded-xl text-xs font-bold flex justify-center items-center gap-1.5 border border-amber-200 dark:border-amber-800 transition-all cursor-pointer"><Truck size={15} /> E-Way</button>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Compact Pagination Footer */}
                    {filteredData.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900 px-3.5 py-2 rounded-2xl border border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-2">
                                <span className="font-semibold">
                                    Showing{' '}
                                    <span className="font-bold text-slate-900 dark:text-white">
                                        {pageSize > 0 ? (page - 1) * pageSize + 1 : 1}–{pageSize > 0 ? Math.min(page * pageSize, filteredData.length) : filteredData.length}
                                    </span>{' '}
                                    of <span className="font-bold text-slate-900 dark:text-white">{filteredData.length}</span>
                                </span>
                                <select
                                    value={pageSize}
                                    onChange={(e) => setPageSize(Number(e.target.value))}
                                    className="px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                                    title="Rows per page"
                                >
                                    <option value={50}>50 / page</option>
                                    <option value={100}>100 / page</option>
                                    <option value={200}>200 / page</option>
                                    <option value={0}>All</option>
                                </select>
                            </div>
                            {pageSize > 0 && totalPages > 1 && (
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        disabled={page <= 1}
                                        onClick={() => setPage(p => Math.max(1, p - 1))}
                                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                                    >
                                        Prev
                                    </button>
                                    <span className="px-2 font-mono font-bold text-slate-700 dark:text-slate-200">
                                        {page} / {totalPages}
                                    </span>
                                    <button
                                        type="button"
                                        disabled={page >= totalPages}
                                        onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                        className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-bold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                                    >
                                        Next
                                    </button>
                                </div>
                            )}
                        </div>
                    )}
                </>
            )}

            {/* Invoice Preview & PDF Copy Types Modal */}
            {selectedInvoicePreview && (
                <InvoicePreviewModal
                    isOpen={!!selectedInvoicePreview}
                    onClose={() => setSelectedInvoicePreview(null)}
                    invoice={selectedInvoicePreview}
                    companyInfo={companyInfo}
                    onEdit={onEdit}
                    onDelete={onDelete}
                />
            )}

            {/* E-Way Bill Helper Modal */}
            <EWayBillHelperModal
                isOpen={!!selectedInvoiceEWay}
                onClose={() => setSelectedInvoiceEWay(null)}
                invoice={selectedInvoiceEWay}
                documentType="invoice"
                companyInfo={companyInfo}
            />
        </div>
    );
}
