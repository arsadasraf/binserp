import React, { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { Edit2, Trash2, Download, Truck, FileText, Search, User, Calendar, X, Eye, Plus, Clock, Lock, ChevronDown, ChevronUp, RotateCcw, Package, CheckCircle2, TrendingUp, Filter, LayoutGrid, ShieldCheck, IndianRupee, Tag, Settings, FileSpreadsheet } from 'lucide-react';
import { CompanyInfo } from "@/src/features/store/types/store.types";
import { download4CopyPDF, downloadFrontendExcel, downloadDCExcelDocument } from '@/src/utils/frontendDocumentHelper';
import { getCurrencySymbol, normalizeCurrencyCode } from '@/src/utils/currencyHelper';
import { useExchangeRates } from '@/src/hooks/useExchangeRates';
import DCPreviewModal from '../modals/DCPreviewModal';
import EWayBillHelperModal from '../modals/EWayBillHelperModal';
import SearchableMultiSelect from '../SearchableMultiSelect';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { showDestructiveConfirm, showSuccessToast } from '@/src/features/store/utils/storeDialogHelper';
import { matchesAnyField } from '@/src/utils/spaceFreeSearchHelper';
import { exportSalesDCsToExcel } from '@/src/utils/salesTabsExcelHelper';
import ColumnFilter from './ColumnFilter';
import { getFinancialYearOptions, isDateInFinancialYear } from '@/src/utils/financialYearHelper';

interface DCTableProps {
    data: any[];
    companyInfo?: CompanyInfo;
    onEdit: (item: any) => void;
    onDelete: (id: string) => void;
    onCreateDC?: () => void;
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

const downloadSingleDCExcel = (dc: any, companyInfo?: CompanyInfo) => {
    downloadDCExcelDocument(dc, companyInfo);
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

export default function DCTable({ data = [], companyInfo, onEdit, onDelete, onCreateDC }: DCTableProps) {
    const { exchangeRates, convertToINR } = useExchangeRates();
    const currentMonthStr = useMemo(() => getCurrentMonth(), []);
    const [searchTerm, setSearchTerm] = useState("");
    const [debouncedSearch, setDebouncedSearch] = useState("");
    const [selectedDcType, setSelectedDcType] = useState<'all' | 'sales' | 'jobwork' | 'service'>('all');
    const [selectedCustomerFilters, setSelectedCustomerFilters] = useState<string[]>([]);
    const [dateFilterPreset, setDateFilterPreset] = useState<DateFilterPreset>('last2months');
    const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
    const [selectedMonth, setSelectedMonth] = useState(getCurrentMonth);
    const [selectedDay, setSelectedDay] = useState("");
    const [customStartDate, setCustomStartDate] = useState("");
    const [customEndDate, setCustomEndDate] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<number>(50);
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

    const getDcColValues = (dc: any, col: string): string[] => {
        switch (col) {
            case 'dcNumber': return [dc.dcNumber || '-'];
            case 'dcType': return [(dc.dcType || 'sales').toUpperCase()];
            case 'poRef': {
                const list: string[] = Array.isArray(dc.customerPoReferences) && dc.customerPoReferences.length > 0
                    ? dc.customerPoReferences
                    : (dc.customerPoReference ? String(dc.customerPoReference).split(',').map((s: string) => s.trim()).filter(Boolean) : ['-']);
                return Array.from(new Set(list));
            }
            case 'customer': return [dc.customerName || dc.customer?.name || '-'];
            case 'items': {
                const list = Array.isArray(dc.items) && dc.items.length > 0
                    ? dc.items.map((it: any) => it.materialName || it.productName || it.fgItem?.name || it.rawMaterial?.name || it.boughtOut?.name || it.consumableItem?.name || it.name || 'Item')
                    : ['-'];
                return Array.from(new Set(list));
            }
            case 'createdBy': {
                const u = dc.createdBy || dc.preparedBy;
                if (!u) return [dc.createdByName || '-'];
                return [typeof u === 'string' ? u : (u.name || u.username || u.email || '-')];
            }
            case 'date': return [formatDateTime(dc.createdAt || dc.date)];
            default: return ['-'];
        }
    };
    const [selectedDCPreview, setSelectedDCPreview] = useState<any | null>(null);
    const [selectedDCEWay, setSelectedDCEWay] = useState<any | null>(null);
    const [showDashboard, setShowDashboard] = useState<boolean>(false);
    const [showFilters, setShowFilters] = useState<boolean>(false);

    useEffect(() => {
        const t = setTimeout(() => setDebouncedSearch(searchTerm), 150);
        return () => clearTimeout(t);
    }, [searchTerm]);

    const { getPolicyHours } = useTimeLockPolicy();
    const dcPolicyHours = getPolicyHours('deliveryChallan');

    // Only run the 1-second timer when a finite policy window is active and at least one DC is within it
    const [currentTime, setCurrentTime] = useState(Date.now());
    const hasActiveCountdown = useMemo(() => {
        if (dcPolicyHours <= 0 || dcPolicyHours === -1) return false;
        const now = Date.now();
        const limitMs = dcPolicyHours * 3600 * 1000;
        return (data || []).some((it: any) => {
            const ts = new Date(it?.createdAt || it?.date || 0).getTime();
            return !isNaN(ts) && (now - ts) < limitMs;
        });
    }, [data, dcPolicyHours]);

    useEffect(() => {
        if (!hasActiveCountdown) return;
        const interval = setInterval(() => setCurrentTime(Date.now()), 1000);
        return () => clearInterval(interval);
    }, [hasActiveCountdown]);

    const getRemainingEditSeconds = (dateStr?: string | Date) => {
        if (!dateStr) return 0;
        const policyHours = getPolicyHours('deliveryChallan');
        if (policyHours === -1) return Infinity;
        if (policyHours <= 0) return 0;
        const createdMs = new Date(dateStr).getTime();
        if (isNaN(createdMs)) return 0;
        const elapsedSecs = Math.floor((currentTime - createdMs) / 1000);
        const remaining = policyHours * 3600 - elapsedSecs;
        return remaining > 0 ? remaining : 0;
    };

    const isEditAllowed = (dateStr?: string | Date) => {
        const policyHours = getPolicyHours('deliveryChallan');
        if (policyHours === -1) return true;
        if (policyHours <= 0) return false;
        return getRemainingEditSeconds(dateStr) > 0;
    };

    const formatRemainingTime = (totalSeconds: number) => {
        if (totalSeconds === Infinity) return 'Unlimited';
        if (totalSeconds <= 0) return '00:00:00';
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    };

    const customerOptions = useMemo(() => {
        const list: { value: string; label: string }[] = [];
        const seen = new Set();
        (data || []).forEach(item => {
            const custId = typeof item.customer === 'object' ? item.customer?._id : item.customer;
            const custName = item.customerName || item.customer?.name || item.customer?.companyName || '';
            const key = custId?.toString() || custName;
            if (key && !seen.has(key)) {
                seen.add(key);
                list.push({ value: key, label: custName || 'Customer' });
            }
        });
        return list;
    }, [data]);

    const resolveDcType = (item: any): 'sales' | 'jobwork' | 'service' => {
        const raw = String(item?.dcType || '').toLowerCase();
        if (raw === 'jobwork') return 'jobwork';
        if (raw === 'service') return 'service';
        return 'sales';
    };

    const renderDcTypeBadge = (item: any) => {
        const t = resolveDcType(item);
        if (t === 'jobwork') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
                    Job Work DC
                </span>
            );
        }
        if (t === 'service') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 whitespace-nowrap">
                    Service DC
                </span>
            );
        }
        return (
            <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 whitespace-nowrap">
                Sales DC
            </span>
        );
    };

    const dcTypeCounts = useMemo(() => {
        let sales = 0, jobwork = 0, service = 0;
        (data || []).forEach((it: any) => {
            const t = resolveDcType(it);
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

            if (selectedDcType !== 'all' && resolveDcType(item) !== selectedDcType) {
                return false;
            }

            if (selectedCustomerFilters.length > 0 && !selectedCustomerFilters.includes('all') && !selectedCustomerFilters.includes('All')) {
                const custId = (typeof item.customer === 'object' ? item.customer?._id : item.customer)?.toString();
                const custName = item.customerName || item.customer?.name || item.customer?.companyName || '';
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
                            if (itemYmd.slice(0, 7) !== selectedMonth) return false;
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
                const topLevelMatch = matchesAnyField(
                    item,
                    [
                        'dcNumber',
                        'customerName',
                        (d: any) => d.customer?.name,
                        (d: any) => d.customer?.companyName,
                        'customerPoReference',
                        (d: any) => Array.isArray(d.customerPoReferences) ? d.customerPoReferences.join(' ') : '',
                        'vehicleNumber',
                    ],
                    debouncedSearch
                );
                const matchItems = !topLevelMatch && Array.isArray(item.items) && item.items.some((it: any) =>
                    matchesAnyField(
                        it,
                        [
                            'materialName',
                            'productName',
                            'name',
                            'description',
                            'descriptions',
                            'poNumber',
                            (x: any) => x.fgItem?.name,
                            (x: any) => x.fgItem?.description,
                            (x: any) => x.rawMaterial?.name,
                            (x: any) => x.rawMaterial?.descriptions,
                            (x: any) => x.boughtOut?.name,
                            (x: any) => x.boughtOut?.descriptions,
                            (x: any) => x.consumableItem?.name,
                            (x: any) => x.consumableItem?.descriptions,
                            'hsnCode',
                        ],
                        debouncedSearch
                    )
                );
                if (!topLevelMatch && !matchItems) {
                    return false;
                }
            }
            for (const [col, selected] of Object.entries(colFilters)) {
                if (selected && selected.length > 0) {
                    const rowVals = getDcColValues(item, col);
                    if (!rowVals.some(v => selected.includes(v))) return false;
                }
            }
            return true;
        });
    }, [data, selectedDcType, selectedCustomerFilters, dateFilterPreset, selectedMonth, selectedDay, customStartDate, customEndDate, debouncedSearch, colFilters]);

    const sortedFilteredData = useMemo(() => {
        if (!sortConfig) return filteredData;
        const { key, direction } = sortConfig;
        const mult = direction === 'asc' ? 1 : -1;
        return [...filteredData].sort((a, b) => {
            if (key === 'date') {
                const ta = a.createdAt || a.date ? new Date(a.createdAt || a.date).getTime() : 0;
                const tb = b.createdAt || b.date ? new Date(b.createdAt || b.date).getTime() : 0;
                return (ta - tb) * mult;
            }
            const va = getDcColValues(a, key)[0] || '';
            const vb = getDcColValues(b, key)[0] || '';
            return va.localeCompare(vb, undefined, { numeric: true }) * mult;
        });
    }, [filteredData, sortConfig]);

    useEffect(() => {
        setPage(1);
    }, [selectedDcType, selectedCustomerFilters, dateFilterPreset, selectedMonth, selectedDay, customStartDate, customEndDate, debouncedSearch, colFilters, sortConfig, pageSize]);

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
        if (selectedDcType !== 'all') count++;
        if (selectedCustomerFilters.length > 0 && !selectedCustomerFilters.includes('all') && !selectedCustomerFilters.includes('All')) count++;
        if (dateFilterPreset !== 'last2months') count++;
        if (debouncedSearch.trim() !== '') count++;
        return count;
    }, [selectedDcType, selectedCustomerFilters, dateFilterPreset, debouncedSearch]);

    const hasActiveFilters = activeFilterCount > 0;

    const resetFilters = () => {
        setSelectedDcType('all');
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

    // Strictly Lazy Executive Delivery Challan KPIs (zero computation while Dashboard is closed)
    const dcKPIs = useMemo(() => {
        if (!showDashboard) return null;
        const totalDCCount = (filteredData || []).length;
        let totalQty = 0;
        let totalValueInr = 0;
        let totalActualInr = 0;
        let totalTaxInr = 0;
        let currentMonthDCCount = 0;
        let currentMonthQty = 0;
        let currentMonthValueInr = 0;
        let currentMonthActualInr = 0;
        let currentMonthTaxInr = 0;
        let within24hCount = 0;
        const customerSet = new Set<string>();
        const currencyTotals: Record<string, number> = {};
        const currencyInrTotals: Record<string, number> = {};

        const now = Date.now();
        (filteredData || []).forEach((dc: any) => {
            let dcQty = 0;
            let itemsTaxSum = 0;
            if (Array.isArray(dc.items)) {
                dc.items.forEach((it: any) => {
                    dcQty += Number(it.dispatchQuantity || it.quantity || 0);
                    itemsTaxSum += Number(it.taxAmount || 0);
                });
            }
            totalQty += dcQty;

            const amt = Number(dc.totalAmount ?? dc.grandTotal ?? dc.subtotal ?? 0);
            const taxRaw = Number(dc.taxAmount ?? dc.totalTax ?? itemsTaxSum ?? 0) || 0;
            const actualRaw = dc.subtotal != null && Number(dc.subtotal) > 0
                ? Number(dc.subtotal)
                : Math.max(0, amt - taxRaw);

            const curr = normalizeCurrencyCode(dc.currency || 'INR');
            const inrVal = convertToINR(amt, curr).inrAmount;
            const inrActualVal = convertToINR(actualRaw, curr).inrAmount;
            const inrTaxVal = convertToINR(taxRaw, curr).inrAmount;

            totalValueInr += inrVal;
            totalActualInr += inrActualVal;
            totalTaxInr += inrTaxVal;
            currencyTotals[curr] = (currencyTotals[curr] || 0) + amt;
            currencyInrTotals[curr] = (currencyInrTotals[curr] || 0) + inrVal;

            const custId = typeof dc.customer === 'object' ? dc.customer?._id : dc.customer;
            const custName = dc.customerName || dc.customer?.name || dc.customer?.companyName || '';
            if (custId || custName) customerSet.add(custId || custName);

            const rawDate = dc.date || dc.createdAt;
            if (rawDate) {
                const d = new Date(rawDate);
                if (!isNaN(d.getTime())) {
                    const itemMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
                    if (itemMonth === currentMonthStr) {
                        currentMonthDCCount += 1;
                        currentMonthQty += dcQty;
                        currentMonthValueInr += inrVal;
                        currentMonthActualInr += inrActualVal;
                        currentMonthTaxInr += inrTaxVal;
                    }
                    const createdTs = new Date(dc.createdAt || dc.date).getTime();
                    const policyHours = getPolicyHours('deliveryChallan');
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
            totalDCCount,
            totalQty,
            totalValueInr,
            formattedTotalValueInr: fmtInr(totalValueInr),
            formattedTotalActualInr: fmtInr(totalActualInr),
            formattedTotalTaxInr: fmtInr(totalTaxInr),
            currentMonthDCCount,
            currentMonthQty,
            currentMonthValueInr,
            formattedCurrentMonthValueInr: fmtInr(currentMonthValueInr),
            formattedCurrentMonthActualInr: fmtInr(currentMonthActualInr),
            formattedCurrentMonthTaxInr: fmtInr(currentMonthTaxInr),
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
            {showDashboard && dcKPIs && (
                <div className="space-y-3 shrink-0">
                    {/* Top Dashboard Header with Title and Accessible Hide / Collapse Button */}
                    <div className="flex items-center justify-between pb-1 px-1">
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">Executive Delivery Challan Dashboard</span>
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
                        {/* Card 1: Total Dispatched Value (Actual on Top + Taxes & With Taxes Below) */}
                        <div className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 shadow-xs relative overflow-hidden flex flex-col justify-between gap-2">
                            <div>
                                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Dispatched Value</span>
                                    <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center shrink-0">
                                        <IndianRupee size={16} />
                                    </div>
                                </div>
                                <div className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono tracking-tight truncate">
                                    {dcKPIs.formattedTotalActualInr}
                                </div>
                                <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                    <span>Actual (Excl. Tax) • Qty: <strong className="text-slate-700 dark:text-slate-200 font-mono">{dcKPIs.totalQty.toLocaleString('en-IN')}</strong></span>
                                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{dcKPIs.totalDCCount} DCs</span>
                                </div>
                            </div>
                            <div className="pt-2 border-t border-emerald-100/80 dark:border-emerald-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                    <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{dcKPIs.formattedTotalTaxInr}</span>
                                </div>
                                <div className="bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{dcKPIs.formattedTotalValueInr}</span>
                                </div>
                            </div>
                        </div>

                        {/* Card 2: Current Month Dispatches (Actual on Top + Taxes & With Taxes Below) */}
                        <div className="bg-gradient-to-br from-purple-50/90 via-white to-slate-50 dark:from-purple-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-purple-100 dark:border-purple-900/40 shadow-xs relative overflow-hidden flex flex-col justify-between gap-2">
                            <div>
                                <div className="flex items-center justify-between text-purple-600 dark:text-purple-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">This Month Dispatched</span>
                                    <div className="w-8 h-8 rounded-xl bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center shrink-0">
                                        <Calendar size={16} />
                                    </div>
                                </div>
                                <div className="text-xl sm:text-2xl font-black text-purple-600 dark:text-purple-400 font-mono tracking-tight truncate">
                                    {dcKPIs.formattedCurrentMonthActualInr}
                                </div>
                                <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                    <span>Actual (Excl. Tax) • Qty: <strong className="text-slate-700 dark:text-slate-200 font-mono">{dcKPIs.currentMonthQty.toLocaleString('en-IN')}</strong></span>
                                    <span className="font-bold text-purple-600 dark:text-purple-400">{dcKPIs.currentMonthDCCount} DCs</span>
                                </div>
                            </div>
                            <div className="pt-2 border-t border-purple-100/80 dark:border-purple-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                    <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{dcKPIs.formattedCurrentMonthTaxInr}</span>
                                </div>
                                <div className="bg-purple-50/70 dark:bg-purple-950/40 px-2 py-1 rounded-lg">
                                    <span className="text-purple-600 dark:text-purple-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                    <span className="font-mono font-bold text-purple-700 dark:text-purple-300">{dcKPIs.formattedCurrentMonthValueInr}</span>
                                </div>
                            </div>
                        </div>

                        {/* Card 3: Active Action Window */}
                        <div className="bg-gradient-to-br from-amber-50/90 via-white to-slate-50 dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-xs relative overflow-hidden">
                            <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 mb-1.5">
                                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">24-Hour Active Window</span>
                                <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center shrink-0">
                                    <Clock size={16} />
                                </div>
                            </div>
                            <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                {dcKPIs.within24hCount} Challans
                            </div>
                            <div className="mt-2 pt-2 border-t border-amber-100/80 dark:border-amber-900/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                <span>Editable / Reversible</span>
                                <span className="font-bold text-amber-600 dark:text-amber-400">&lt; 24h Old</span>
                            </div>
                        </div>

                        {/* Card 4: Active Clients */}
                        <div className="bg-gradient-to-br from-blue-50/90 via-white to-slate-50 dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-blue-100 dark:border-blue-900/40 shadow-xs relative overflow-hidden">
                            <div className="flex items-center justify-between text-blue-600 dark:text-blue-400 mb-1.5">
                                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Active Clients</span>
                                <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center shrink-0">
                                    <User size={16} />
                                </div>
                            </div>
                            <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                {dcKPIs.customerCount} Accounts
                            </div>
                            <div className="mt-2 pt-2 border-t border-blue-100/80 dark:border-blue-900/40 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                <span>Dispatch Destinations</span>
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
                    {dcKPIs.hasForeign && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                            <span className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1">Foreign Breakdown:</span>
                            {Object.keys(dcKPIs.currencyTotals).map(curr => {
                                const amt = dcKPIs.currencyTotals[curr];
                                if (amt <= 0) return null;
                                const sym = getCurrencySymbol(curr);
                                const isForeign = curr !== 'INR';
                                return (
                                    <div key={curr} className="px-2 py-0.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-medium flex items-center gap-1">
                                        <span className="font-bold text-slate-700 dark:text-slate-200">{sym}{amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {curr}</span>
                                        {isForeign && (
                                            <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold font-mono">
                                                (≈ ₹{(dcKPIs.currencyInrTotals[curr] || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })})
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
                                placeholder="Search DC, Customer, PO..."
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
                            {/* DC Type Dropdown (Default: All) */}
                            <select
                                value={selectedDcType}
                                onChange={(e) => setSelectedDcType(e.target.value as 'all' | 'sales' | 'jobwork' | 'service')}
                                className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer shrink-0"
                                title="Filter by DC Type"
                            >
                                <option value="all">All DCs ({dcTypeCounts.all})</option>
                                <option value="sales">Sales DC ({dcTypeCounts.sales})</option>
                                <option value="jobwork">Job Work DC ({dcTypeCounts.jobwork})</option>
                                <option value="service">Service DC ({dcTypeCounts.service})</option>
                            </select>

                            {/* Customer Filter */}
                            <SearchableMultiSelect
                                options={customerOptions}
                                selectedValues={selectedCustomerFilters}
                                onChange={setSelectedCustomerFilters}
                                placeholder="All Customers"
                                searchPlaceholder="Search customer..."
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
                            className={`lg:hidden p-2 rounded-xl transition-all flex items-center justify-center gap-1 cursor-pointer border ${showFilters || hasActiveFilters
                                ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-300'
                                : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                            title={showFilters ? "Hide Filters" : "Show Filters"}
                            aria-label="Toggle Filters"
                        >
                            <Filter size={15} />
                            {hasActiveFilters && (
                                <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] flex items-center justify-center font-bold">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* Executive KPI Dashboard Toggle: Small icon on mobile, compact labeled button on desktop */}
                        <button
                            type="button"
                            onClick={() => setShowDashboard(prev => !prev)}
                            className={`p-2 sm:px-2.5 sm:py-1.5 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${showDashboard
                                ? 'bg-blue-50 border-blue-300 text-blue-700 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-300'
                                : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                }`}
                            title={showDashboard ? "Hide Delivery Challan Dashboard" : "Show Delivery Challan Dashboard"}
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
                                    await exportSalesDCsToExcel({
                                        dcs: filteredData,
                                        companyInfo,
                                        filters: {
                                            searchTerm,
                                            dcType: selectedDcType,
                                            dateLabel: dateFilterPreset,
                                            customerCount: selectedCustomerFilters.length,
                                        },
                                    });
                                    showSuccessToast(`Exported ${filteredData.length} Delivery Challan(s) to Excel`);
                                } catch (err) {
                                    console.error('Failed to export DCs:', err);
                                } finally {
                                    setIsExportingExcel(false);
                                }
                            }}
                            title={`Export ${filteredData.length} filtered Delivery Challan(s) to Excel`}
                            className="px-2.5 sm:px-3 py-1.5 sm:py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs rounded-xl shadow-2xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            <FileSpreadsheet size={15} />
                            <span className="hidden sm:inline">{isExportingExcel ? 'Exporting...' : 'Export Excel'}</span>
                        </button>

                        {onCreateDC && (
                            <button
                                type="button"
                                onClick={onCreateDC}
                                className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                                <Plus size={15} />
                                <span className="hidden sm:inline">Create Delivery Challan</span>
                                <span className="sm:hidden">Create DC</span>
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
                            {/* DC Type Dropdown */}
                            <div className="flex flex-col gap-1">
                                <label className="text-[11px] font-bold text-slate-500">DC Type</label>
                                <select
                                    value={selectedDcType}
                                    onChange={(e) => setSelectedDcType(e.target.value as 'all' | 'sales' | 'jobwork' | 'service')}
                                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 outline-none"
                                >
                                    <option value="all">All DCs ({dcTypeCounts.all})</option>
                                    <option value="sales">Sales DC ({dcTypeCounts.sales})</option>
                                    <option value="jobwork">Job Work DC ({dcTypeCounts.jobwork})</option>
                                    <option value="service">Service DC ({dcTypeCounts.service})</option>
                                </select>
                            </div>

                            {/* Customer Filter */}
                            <div className="flex flex-col gap-1">
                                <label className="text-[11px] font-bold text-slate-500">Customer</label>
                                <SearchableMultiSelect
                                    options={customerOptions}
                                    selectedValues={selectedCustomerFilters}
                                    onChange={setSelectedCustomerFilters}
                                    placeholder="All Customers"
                                    searchPlaceholder="Search customer..."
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
                    <Truck className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                    <p className="text-slate-700 dark:text-slate-200 text-base font-bold">
                        {hasActiveFilters ? "No Delivery Challans Match Your Filters" : "No Delivery Challans Found"}
                    </p>
                    <p className="text-slate-400 text-xs mt-1">
                        {hasActiveFilters ? "Try adjusting your search, customer, month, or day filter." : "Create a Delivery Challan to log finished goods dispatches."}
                    </p>
                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-3.5 px-4 py-2 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold text-xs rounded-xl border border-blue-200 dark:border-blue-800 hover:bg-blue-100 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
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
                            <thead className="sticky top-0 z-20 bg-blue-50 dark:bg-slate-800 border-b border-blue-100 dark:border-slate-700 shadow-2xs">
                                <tr>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase sticky top-0 left-0 z-30 bg-blue-50 dark:bg-slate-800 border-r border-blue-100 dark:border-slate-700">
                                        <ColumnFilter column="dcNumber" title="DC Number" data={data} currentFilters={colFilters.dcNumber || []} onFilterChange={(v) => handleColFilterChange('dcNumber', v)} getValue={(d) => getDcColValues(d, 'dcNumber')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-center font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="dcType" title="DC Type" data={data} currentFilters={colFilters.dcType || []} onFilterChange={(v) => handleColFilterChange('dcType', v)} getValue={(d) => getDcColValues(d, 'dcType')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="poRef" title="PO Reference" data={data} currentFilters={colFilters.poRef || []} onFilterChange={(v) => handleColFilterChange('poRef', v)} getValues={(d) => getDcColValues(d, 'poRef')} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="customer" title="Customer Name" data={data} currentFilters={colFilters.customer || []} onFilterChange={(v) => handleColFilterChange('customer', v)} getValue={(d) => getDcColValues(d, 'customer')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="items" title="Items" data={data} currentFilters={colFilters.items || []} onFilterChange={(v) => handleColFilterChange('items', v)} getValues={(d) => getDcColValues(d, 'items')} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="createdBy" title="Created By" data={data} currentFilters={colFilters.createdBy || []} onFilterChange={(v) => handleColFilterChange('createdBy', v)} getValue={(d) => getDcColValues(d, 'createdBy')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-left font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">
                                        <ColumnFilter column="date" title="Creation Time" data={data} currentFilters={colFilters.date || []} onFilterChange={(v) => handleColFilterChange('date', v)} getValue={(d) => getDcColValues(d, 'date')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-6 py-3.5 text-right font-semibold text-blue-900 dark:text-blue-200 text-xs tracking-wider uppercase">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                                {paginatedData.map((item) => (
                                    <tr key={item._id} className="hover:bg-blue-50/50 dark:hover:bg-slate-800/40 transition-colors">
                                        <td className="px-6 py-4 font-mono text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap" onClick={() => setSelectedDCPreview(item)} title="Click to view full preview & PDF copy options">
                                            {item.dcNumber}
                                        </td>
                                        <td className="px-4 py-4 text-center">
                                            {renderDcTypeBadge(item)}
                                        </td>
                                        <td className="px-6 py-4 text-sm text-slate-500 font-mono">
                                            {(() => {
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
                                                return poList[0] || "-";
                                            })()}
                                        </td>
                                        <td className="px-6 py-4 text-sm font-medium text-slate-800 dark:text-slate-200">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span>{item.customerName || item.vendor?.name || "-"}</span>
                                                {(item.partyType === 'vendor' || (!item.customer && item.vendor)) && (
                                                    <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                                        Vendor
                                                    </span>
                                                )}
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-sm text-slate-600 dark:text-slate-300">
                                            <div className="max-w-[240px]">
                                                <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                                                    {item.items?.[0]?.materialName || item.items?.[0]?.productName || 'Item'}
                                                </div>
                                                {(item.items?.[0]?.description || item.items?.[0]?.descriptions) && (
                                                    <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                                        {item.items?.[0]?.description || item.items?.[0]?.descriptions}
                                                    </div>
                                                )}
                                                {item.items?.length > 1 && (
                                                    <span className="text-[10px] text-blue-600 dark:text-blue-400 font-bold">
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
                                            <div className="flex justify-end items-center gap-1.5">
                                                <button
                                                    onClick={() => setSelectedDCPreview(item)}
                                                    className="px-3 py-1.5 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-600 text-blue-600 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 border border-blue-200 dark:border-blue-800 shadow-xs cursor-pointer"
                                                    title="Preview DC (PDF, Excel, Details)"
                                                >
                                                    <Eye size={14} /> Preview
                                                </button>
                                                <button
                                                    onClick={() => setSelectedDCEWay(item)}
                                                    className="px-3 py-1.5 bg-amber-50 dark:bg-amber-900/30 hover:bg-amber-600 text-amber-600 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 border border-amber-200 dark:border-amber-800 shadow-xs cursor-pointer"
                                                    title="Copy Details & Open Official E-Way Bill Portal (ewaybillgst.gov.in)"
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
                                                                className="p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer border border-blue-200 dark:border-blue-800"
                                                                title={`Edit Delivery Challan (${formatRemainingTime(remainingSecs)} left)`}
                                                            >
                                                                <Edit2 size={13} />
                                                            </button>

                                                            <button
                                                                onClick={async () => {
                                                                    const confirmed = await showDestructiveConfirm({
                                                                        title: "Delete Delivery Challan",
                                                                        text: `Are you sure you want to delete Delivery Challan ${item.dcNumber}? Inventory will be restored and Customer PO status will revert.`,
                                                                        confirmButtonText: "Yes, Delete"
                                                                    });
                                                                    if (confirmed) {
                                                                        onDelete(item._id);
                                                                    }
                                                                }}
                                                                className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer border border-rose-200 dark:border-rose-800"
                                                                title={`Delete Delivery Challan (${formatRemainingTime(remainingSecs)} left)`}
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </div>
                                                    ) : (
                                                        <span
                                                            title={`Action window expired (Allowed within ${getPolicyHours('deliveryChallan')} hours of creation)`}
                                                            className="px-2 py-1 bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 rounded-xl text-[10px] font-semibold inline-flex items-center gap-1 border border-slate-200 dark:border-slate-700"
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
                                        <span onClick={() => setSelectedDCPreview(item)} className="text-xs font-mono text-blue-600 dark:text-blue-400 font-bold block mb-0.5 cursor-pointer hover:underline">DC #{item.dcNumber}</span>
                                        <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                            <span>{item.customerName || item.vendor?.name || "Customer"}</span>
                                            {(item.partyType === 'vendor' || (!item.customer && item.vendor)) && (
                                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-100 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                                    Vendor
                                                </span>
                                            )}
                                        </h4>
                                    </div>
                                    <div className="flex flex-col items-end gap-1">
                                        {renderDcTypeBadge(item)}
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
                                    <div className="flex justify-between">
                                        <span className="text-slate-400 font-medium">Items:</span>
                                        <div className="text-right">
                                            <span className="font-bold text-slate-800 dark:text-slate-100 block">
                                                {item.items?.[0]?.materialName || '-'}
                                                {item.items?.length > 1 && ` (+${item.items.length - 1} more)`}
                                            </span>
                                            {(item.items?.[0]?.description || item.items?.[0]?.descriptions) && (
                                                <span className="text-[10px] text-slate-400 italic block line-clamp-1">
                                                    {item.items?.[0]?.description || item.items?.[0]?.descriptions}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-slate-400 font-medium">Prepared By:</span>
                                        <span className="text-slate-600 dark:text-slate-400 font-medium">{item.createdBy?.name || item.preparedBy?.name || item.updatedBy?.name || 'Admin User'}</span>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                    <div className="flex items-center gap-1.5 flex-1">
                                        <button onClick={() => setSelectedDCPreview(item)} className="flex-1 py-1.5 text-blue-600 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-600 hover:text-white rounded-xl text-xs font-bold flex justify-center items-center gap-1 border border-blue-200 dark:border-blue-800 transition-all"><Eye size={13} /> Preview</button>
                                        <button onClick={() => setSelectedDCEWay(item)} className="flex-1 py-1.5 text-amber-600 bg-amber-50 dark:bg-amber-900/30 hover:bg-amber-600 hover:text-white rounded-xl text-xs font-bold flex justify-center items-center gap-1 border border-amber-200 dark:border-amber-800 transition-all"><Truck size={13} /> E-Way</button>
                                    </div>

                                    {(() => {
                                        const remainingSecs = getRemainingEditSeconds(item.createdAt || item.date);
                                        const isWithinLimit = isEditAllowed(item.createdAt || item.date);

                                        return isWithinLimit ? (
                                            <div className="flex items-center gap-1 shrink-0">
                                                {remainingSecs === Infinity ? (
                                                    <span className="px-2 py-0.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-lg font-mono text-[10px] font-bold border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1">
                                                        <ShieldCheck size={10} className="text-emerald-600" />
                                                        Unlimited
                                                    </span>
                                                ) : (
                                                    <span className="px-2 py-0.5 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 rounded-lg font-mono text-[10px] font-bold border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1">
                                                        <Clock size={10} className="text-amber-600 animate-pulse" />
                                                        {formatRemainingTime(remainingSecs)}
                                                    </span>
                                                )}
                                                <button onClick={() => onEdit(item)} className="p-1.5 text-blue-600 bg-blue-50 dark:bg-blue-900/30 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-bold"><Edit2 size={13} /></button>
                                                <button onClick={async () => {
                                                    const confirmed = await showDestructiveConfirm({
                                                        title: "Delete Delivery Challan",
                                                        text: `Delete Delivery Challan ${item.dcNumber}?`,
                                                        confirmButtonText: "Yes, Delete"
                                                    });
                                                    if (confirmed) {
                                                        onDelete(item._id);
                                                    }
                                                }} className="p-1.5 text-rose-600 bg-rose-50 dark:bg-rose-900/30 rounded-lg border border-rose-200 dark:border-rose-800 text-xs font-bold"><Trash2 size={13} /></button>
                                            </div>
                                        ) : (
                                            <span className="px-2 py-0.5 bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1 border border-slate-200 dark:border-slate-700">
                                                <Lock size={10} /> Locked
                                            </span>
                                        );
                                    })()}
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

            {/* DC Preview & PDF Copy Types Modal */}
            {selectedDCPreview && (
                <DCPreviewModal
                    isOpen={!!selectedDCPreview}
                    onClose={() => setSelectedDCPreview(null)}
                    dc={selectedDCPreview}
                    companyInfo={companyInfo}
                    onEdit={onEdit}
                    onDelete={onDelete}
                />
            )}

            {/* E-Way Bill Assistant & Portal Launcher Modal */}
            {selectedDCEWay && (
                <EWayBillHelperModal
                    isOpen={!!selectedDCEWay}
                    onClose={() => setSelectedDCEWay(null)}
                    dc={selectedDCEWay}
                    companyInfo={companyInfo}
                />
            )}
        </div>
    );
}
