"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo, useEffect } from 'react';
import { 
  Search, Plus, Filter, Calendar, Download, Eye, CreditCard, 
  Trash2, RefreshCw, AlertCircle, CheckCircle2, Clock, IndianRupee,
  FileCheck2, Truck, Receipt, MessageSquare, LayoutDashboard, ChevronDown, ChevronUp, ChevronLeft, ChevronRight
} from 'lucide-react';
import { PurchaseBill, PurchaseBillMetrics } from '@/src/features/purchase/types/purchaseBill.types';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { ItemNameAndDescription } from '@/src/utils/itemDisplayHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { getFinancialYearOptions, getFinancialYearYmdRange } from '@/src/utils/financialYearHelper';
import RecordPaymentModal from '../modals/RecordPaymentModal';
import PurchaseBillDetailModal from '../modals/PurchaseBillDetailModal';
import JobWorkBillModal from '../modals/JobWorkBillModal';
import { showDestructiveConfirm, showSuccessToast, showErrorDialog } from '@/src/features/store/utils/storeDialogHelper';
import { apiDelete } from '@/src/lib/api';

const formatDateTime = (dateStr?: string | Date): string => {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

interface JobWorkBillTableProps {
  bills: PurchaseBill[];
  metrics?: PurchaseBillMetrics;
  loading: boolean;
  onRefresh: () => void;
  vendors?: any[];
}

export default function JobWorkBillTable({
  bills = [],
  metrics: serverMetrics,
  loading,
  onRefresh,
  vendors = []
}: JobWorkBillTableProps) {
  const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';
  const { isTimeLockExpired, formatRemainingTime } = useTimeLockPolicy(token);

  const formatLocalYMD = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getLastTwoMonthsRange = () => {
    const now = new Date();
    return {
      start: formatLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      end: formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
  };

  // Filter States (Default: Last 2 Months)
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [debouncedSearch, setDebouncedSearch] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<string>('last_2_months');
  const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
  const [startDate, setStartDate] = useState<string>(() => getLastTwoMonthsRange().start);
  const [endDate, setEndDate] = useState<string>(() => getLastTwoMonthsRange().end);
  const [showDashboard, setShowDashboard] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchTerm), 150);
    return () => clearTimeout(t);
  }, [searchTerm]);

  const handleDatePresetChange = (preset: string) => {
    setDatePreset(preset);
    const now = new Date();
    if (preset.startsWith('FY-')) {
      const r = getFinancialYearYmdRange(preset);
      if (r) {
        setStartDate(r.start);
        setEndDate(r.end);
      }
      return;
    }
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'last_2_months') {
      const r = getLastTwoMonthsRange();
      setStartDate(r.start);
      setEndDate(r.end);
    } else if (preset === 'this_month') {
      setStartDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1)));
      setEndDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
    } else if (preset === 'last_month') {
      setStartDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
      setEndDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0)));
    } else if (preset === 'custom' && !startDate && !endDate) {
      const today = formatLocalYMD(now);
      setStartDate(today);
      setEndDate(today);
    }
  };

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [paymentModalBill, setPaymentModalBill] = useState<PurchaseBill | null>(null);
  const [detailModalBill, setDetailModalBill] = useState<PurchaseBill | null>(null);

  // Filtered Bills
  const filteredBills = useMemo(() => {
    return bills.filter(bill => {
      // Payment Status
      if (statusFilter !== 'all' && (bill.paymentStatus || 'Unpaid').toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }

      // Vendor Filter
      if (vendorFilter !== 'all') {
        const vId = bill.vendor?._id || bill.vendor;
        if (vId !== vendorFilter) return false;
      }

      // Date Range Filter (Default: Last 2 Months)
      if (startDate || endDate) {
        const rawDate = bill.date || bill.createdAt;
        if (!rawDate) return false;
        const bYmd = formatLocalYMD(new Date(rawDate));
        if (startDate && bYmd < startDate) return false;
        if (endDate && bYmd > endDate) return false;
      }

      // Search (Debounced, Space-free across billNumber, invoice, vendor, items, challan, po)
      if (debouncedSearch.trim()) {
        const vendorName = bill.vendorName || bill.vendor?.name || '';
        const itemsText = (bill.items || []).map((it: any) => `${it.materialName || ''} ${it.serviceName || ''} ${it.description || ''}`).join(' ');
        const combined = `${bill.billNumber || ''} ${bill.supplierInvoiceNumber || ''} ${vendorName} ${bill.jobWorkChallanNumber || ''} ${bill.poNumber || ''} ${itemsText}`;
        if (!isSpaceFreeMatch(combined, debouncedSearch)) {
          return false;
        }
      }

      return true;
    });
  }, [bills, statusFilter, vendorFilter, startDate, endDate, debouncedSearch]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, vendorFilter, startDate, endDate, debouncedSearch, pageSize]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredBills.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedBills = useMemo(() => {
    if (pageSize === 0) return filteredBills;
    const start = (safePage - 1) * pageSize;
    return filteredBills.slice(start, start + pageSize);
  }, [filteredBills, safePage, pageSize]);

  // Lazy Financial Metrics (calculated ONLY when Dashboard is opened, with Actual / Tax / Total breakdown over filteredBills)
  const calculatedMetrics = useMemo(() => {
    if (!showDashboard) return null;
    let totalActual = 0;
    let totalTax = 0;
    let totalBilled = 0;
    let paidActual = 0;
    let paidTax = 0;
    let totalPaid = 0;
    let balanceActual = 0;
    let balanceTax = 0;
    let totalOutstanding = 0;
    let overdueActual = 0;
    let overdueTax = 0;
    let overdueCount = 0;
    let overdueAmount = 0;
    let unpaidCount = 0;
    let paidCount = 0;

    filteredBills.forEach(b => {
      const gTotal = Number(b.netPayableAmount || b.grandTotal || 0);
      const tax = Number(b.taxAmount || 0);
      const actual = Math.max(0, gTotal - tax);
      const paid = Number(b.paidAmount || 0);
      const balance = Number(b.balanceAmount !== undefined ? b.balanceAmount : Math.max(0, gTotal - paid));

      let balAct = 0;
      let balTx = 0;
      if (balance > 0) {
        if (gTotal > 0 && Math.abs(balance - gTotal) > 0.005) {
          const ratio = Math.min(1, Math.max(0, balance / gTotal));
          balAct = actual * ratio;
          balTx = tax * ratio;
        } else {
          balAct = actual;
          balTx = tax;
        }
      }

      totalActual += actual;
      totalTax += tax;
      totalBilled += gTotal;
      paidActual += Math.max(0, actual - balAct);
      paidTax += Math.max(0, tax - balTx);
      totalPaid += paid;
      balanceActual += balAct;
      balanceTax += balTx;
      totalOutstanding += balance;

      const st = (b.paymentStatus || 'Unpaid').toLowerCase();
      if (st === 'overdue') {
        overdueCount++;
        overdueActual += balAct;
        overdueTax += balTx;
        overdueAmount += balance;
      } else if (st === 'paid') {
        paidCount++;
      } else {
        unpaidCount++;
      }
    });

    const round2 = (v: number) => Number(v.toFixed(2));
    return {
      totalBills: filteredBills.length,
      totalActual: round2(totalActual),
      totalTax: round2(totalTax),
      totalBilled: round2(totalBilled),
      paidActual: round2(paidActual),
      paidTax: round2(paidTax),
      totalPaid: round2(totalPaid),
      balanceActual: round2(balanceActual),
      balanceTax: round2(balanceTax),
      totalOutstanding: round2(totalOutstanding),
      overdueActual: round2(overdueActual),
      overdueTax: round2(overdueTax),
      overdueCount,
      overdueAmount: round2(overdueAmount),
      unpaidCount,
      paidCount
    };
  }, [showDashboard, filteredBills]);

  // Delete Bill
  const handleDeleteBill = async (bill: PurchaseBill) => {
    if (isTimeLockExpired(bill.createdAt, 'jobWorkBill')) {
      showErrorDialog("Time-Lock Expired", `The allowed deletion window for Job Work Bill ${bill.billNumber} has expired.`);
      return;
    }
    const confirmed = await showDestructiveConfirm({
      title: `Delete Job Work Bill ${bill.billNumber}?`,
      text: "Are you sure you want to delete this bill? This will rollback the billed status on any linked Job Work Challan.",
      confirmButtonText: "Yes, Delete Bill"
    });
    if (!confirmed) return;
    try {
      await apiDelete(`/api/purchase/bill/${bill._id}`, token);
      showSuccessToast("Job Work Bill deleted successfully");
      onRefresh();
    } catch (err: any) {
      showErrorDialog("Error", err.message || "Failed to delete bill");
    }
  };

  return (
    <div className="space-y-4">
      
      {/* Financial KPI Cards (Lazy: calculated only when Dashboard is opened) */}
      {showDashboard && calculatedMetrics && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
          
          {/* Total Billed (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Total Billed</div>
              <div className="text-xl font-black text-slate-900 dark:text-white mt-1 font-mono">
                ₹{calculatedMetrics.totalActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">Actual (Excl. Tax) • {calculatedMetrics.totalBills} Invoices</div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{calculatedMetrics.totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-indigo-50/60 dark:bg-indigo-950/40 px-2 py-1 rounded-lg">
                <span className="text-indigo-500 dark:text-indigo-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                  ₹{calculatedMetrics.totalBilled.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Paid Amount (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-emerald-950/60 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Paid Amount</div>
              <div className="text-xl font-black text-emerald-700 dark:text-emerald-300 mt-1 font-mono">
                ₹{calculatedMetrics.paidActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] text-emerald-500/70 mt-0.5">Actual (Excl. Tax) • {calculatedMetrics.paidCount} Fully Paid</div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{calculatedMetrics.paidTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-emerald-50/60 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                  ₹{calculatedMetrics.totalPaid.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Outstanding Balance (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-950/60 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">Balance Payable</div>
              <div className="text-xl font-black text-amber-700 dark:text-amber-300 mt-1 font-mono">
                ₹{calculatedMetrics.balanceActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] text-amber-500/70 mt-0.5">Actual (Excl. Tax) • {calculatedMetrics.unpaidCount} Pending</div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{calculatedMetrics.balanceTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-amber-50/70 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                <span className="text-amber-600 dark:text-amber-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                  ₹{calculatedMetrics.totalOutstanding.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Overdue Amount (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-rose-100 dark:border-rose-950/60 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400">Overdue Liabilities</div>
              <div className="text-xl font-black text-rose-700 dark:text-rose-300 mt-1 font-mono">
                ₹{calculatedMetrics.overdueActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[10px] text-rose-500/70 mt-0.5">Actual (Excl. Tax) • {calculatedMetrics.overdueCount} Overdue</div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{calculatedMetrics.overdueTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-rose-50/70 dark:bg-rose-950/40 px-2 py-1 rounded-lg">
                <span className="text-rose-600 dark:text-rose-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                  ₹{calculatedMetrics.overdueAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

        </div>
      )}

      {/* Action Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs">
        
        {/* Left: Filters */}
        <div className="flex flex-wrap items-center gap-2 flex-1">
          
          {/* Search */}
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search bill #, invoice, vendor..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Payment Status Filter */}
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
          >
            <option value="all">All Payment Status</option>
            <option value="unpaid">Unpaid</option>
            <option value="partially paid">Partially Paid</option>
            <option value="paid">Paid</option>
            <option value="overdue">Overdue</option>
          </select>

          {/* Vendor Filter */}
          <select
            value={vendorFilter}
            onChange={e => setVendorFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 max-w-[180px] truncate"
          >
            <option value="all">All Vendors</option>
            {vendors.map(v => (
              <option key={v._id || v.id} value={v._id || v.id}>
                {v.name || v.vendorName}
              </option>
            ))}
          </select>

          {/* Date Range Filter Dropdown (Default: Last 2 Months) */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <select
              value={datePreset}
              onChange={e => handleDatePresetChange(e.target.value as any)}
              className="px-2.5 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
              title="Filter by Date Range"
            >
              <option value="last_2_months">Last 2 Months</option>
              <option value="this_month">This Month</option>
              <option value="last_month">Last Month</option>
              <option value="all">All Time</option>
              <optgroup label="Financial Year (Apr - Mar)">
                {financialYearOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </optgroup>
              <option value="custom">Custom Range...</option>
            </select>
            {datePreset === 'custom' && (
              <div className="flex items-center gap-1">
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                />
                <span className="text-[10px] text-slate-400">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300"
                />
              </div>
            )}
          </div>

          {/* Dashboard Expand/Collapse Toggle */}
          <button
            onClick={() => setShowDashboard(prev => !prev)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
              showDashboard
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/60 dark:border-emerald-800 dark:text-emerald-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
            title="Toggle Financial Dashboard"
          >
            <LayoutDashboard size={13} />
            <span>Financials</span>
            {showDashboard ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {/* Refresh */}
          <button
            onClick={onRefresh}
            className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 cursor-pointer"
            title="Refresh bills"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* Right: Record Bill Button */}
        <button
          onClick={() => setIsCreateModalOpen(true)}
          className="flex items-center justify-center gap-2 px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold rounded-xl shadow-md shadow-emerald-500/25 transition-all active:scale-95 cursor-pointer shrink-0"
        >
          <Plus size={15} />
          <span>Record Job Work Bill</span>
        </button>
      </div>

      {/* Main Bills Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-3.5">Bill # & Date</th>
                <th className="py-3 px-3.5">Vendor / Subcontractor</th>
                <th className="py-3 px-3.5">Linked Reference</th>
                <th className="py-3 px-3.5 min-w-[200px]">Service Items</th>
                <th className="py-3 px-3.5 text-right">Invoice Total</th>
                <th className="py-3 px-3.5 text-right">Net Payable / Balance</th>
                <th className="py-3 px-3.5 text-center">Status</th>
                <th className="py-3 px-3.5 text-right min-w-[140px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <IndianRupee size={32} className="text-slate-300 dark:text-slate-700" />
                      <p className="font-semibold text-xs">No Job Work Bills found</p>
                      <button
                        onClick={() => setIsCreateModalOpen(true)}
                        className="mt-1 text-xs text-emerald-600 font-bold hover:underline cursor-pointer"
                      >
                        Record your first Job Work Bill
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedBills.map(bill => {
                  const status = bill.paymentStatus || 'Unpaid';
                  const isPaid = status.toLowerCase() === 'paid';
                  const isPartially = status.toLowerCase() === 'partially paid';
                  const isOverdue = status.toLowerCase() === 'overdue';

                  const badgeClass = isPaid
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
                    : isOverdue
                    ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900'
                    : isPartially
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900'
                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900';

                  const netPayable = Number(bill.netPayableAmount || bill.grandTotal || 0);
                  const paid = Number(bill.paidAmount || 0);
                  const balance = Number(bill.balanceAmount !== undefined ? bill.balanceAmount : netPayable - paid);

                  return (
                    <tr key={bill._id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                      
                      {/* Bill # & Date */}
                      <td className="py-3 px-3.5">
                        <div className="font-black text-slate-900 dark:text-white">
                          {bill.billNumber}
                        </div>
                        {bill.supplierInvoiceNumber && (
                          <div className="text-[11px] text-slate-500 font-medium">
                            Inv: {bill.supplierInvoiceNumber}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {formatDateTime(bill.date)}
                        </div>
                      </td>

                      {/* Vendor */}
                      <td className="py-3 px-3.5">
                        <div className="font-bold text-slate-800 dark:text-slate-200">
                          {bill.vendorName || bill.vendor?.name || 'Subcontractor'}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          {bill.vendor?.gstNumber || bill.vendor?.gst || ''}
                        </div>
                      </td>

                      {/* Linked Reference */}
                      <td className="py-3 px-3.5">
                        {bill.jobWorkChallanNumber ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-900">
                            <Truck size={11} />
                            <span>DC: {bill.jobWorkChallanNumber}</span>
                          </span>
                        ) : bill.poNumber ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200/60 dark:border-blue-900">
                            <FileCheck2 size={11} />
                            <span>PO: {bill.poNumber}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-400 italic">
                            Direct Service
                          </span>
                        )}
                      </td>

                      {/* Items (Item Name & Description & Process Type & SAC) */}
                      <td className="py-3 px-3.5">
                        <div className="space-y-1 max-w-sm">
                          {(bill.items || []).slice(0, 2).map((it, idx) => (
                            <div key={idx} className="space-y-0.5">
                              <ItemNameAndDescription
                                name={it.materialName || it.serviceName || 'Service Item'}
                                description={it.description || ''}
                              />
                              {(it.processType || it.sacCode) && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
                                  {it.processType && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 font-semibold border border-emerald-200/50">
                                      {it.processType}
                                    </span>
                                  )}
                                  {it.sacCode && (
                                    <span className="text-slate-400 font-mono">
                                      SAC: {it.sacCode}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          ))}
                          {(bill.items || []).length > 2 && (
                            <span className="text-[10px] font-bold text-slate-400">
                              +{(bill.items || []).length - 2} more items
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Invoice Total & TDS */}
                      <td className="py-3 px-3.5 text-right">
                        <div className="font-black text-slate-900 dark:text-white">
                          ₹{Number(bill.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        {bill.tdsApplicable && Number(bill.tdsAmount || 0) > 0 && (
                          <div className="text-[10px] text-rose-500 font-semibold mt-0.5">
                            TDS 194C: -₹{Number(bill.tdsAmount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                          </div>
                        )}
                      </td>

                      {/* Net Payable & Balance */}
                      <td className="py-3 px-3.5 text-right">
                        <div className="font-black text-emerald-600 dark:text-emerald-400">
                          ₹{netPayable.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                          Bal: ₹{balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3 px-3.5 text-center">
                        <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${badgeClass}`}>
                          {status}
                        </span>
                        {bill.dueDate && (
                          <div className="text-[10px] text-slate-400 mt-1">
                            Due: {formatDateTime(bill.dueDate)}
                          </div>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          
                          {/* Record Payment Button */}
                          {!isPaid && (
                            <button
                              onClick={() => setPaymentModalBill(bill)}
                              title="Record Payment"
                              className="px-2.5 py-1 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 rounded-lg transition-colors flex items-center gap-1 cursor-pointer active:scale-95"
                            >
                              <CreditCard size={12} />
                              <span>Pay</span>
                            </button>
                          )}

                          {/* View Detail & Notes */}
                          <button
                            onClick={() => setDetailModalBill(bill)}
                            title="View Details & Comments"
                            className="p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                          >
                            <Eye size={14} />
                          </button>

                                                    {/* Time Lock Countdown */}
                          {(() => {
                            const isExpired = isTimeLockExpired(bill.createdAt, 'jobWorkBill');
                            const rem = formatRemainingTime(bill.createdAt, 'jobWorkBill');
                            if (rem === 'Unlimited') return null;
                            return (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold mr-1 flex items-center gap-0.5 ${
                                  isExpired
                                    ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                                    : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                                }`}
                                title={isExpired ? 'Time lock expired (locked from deletion)' : `Remaining edit/delete window: ${rem}`}
                              >
                                <Clock size={10} />
                                <span>{rem}</span>
                              </span>
                            );
                          })()}

                          {/* Delete */}
                          <button
                            onClick={() => handleDeleteBill(bill)}
                            disabled={isTimeLockExpired(bill.createdAt, 'jobWorkBill')}
                            title={isTimeLockExpired(bill.createdAt, 'jobWorkBill') ? "Time lock expired" : "Delete Bill"}
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Trash2 size={14} />
                          </button>

                        </div>
                      </td>

                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {filteredBills.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-500 dark:text-slate-400 font-medium">
              Showing <span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1}</span>–<span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? filteredBills.length : Math.min(safePage * pageSize, filteredBills.length)}</span> of <span className="font-bold text-slate-900 dark:text-white">{filteredBills.length}</span> bills
            </div>
            <div className="flex items-center gap-2">
              <select
                value={pageSize}
                onChange={e => setPageSize(Number(e.target.value))}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
              >
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
                <option value={200}>200 / page</option>
                <option value={0}>All ({filteredBills.length})</option>
              </select>
              {pageSize !== 0 && totalPages > 1 && (
                <div className="flex items-center gap-1">
                  <button type="button" disabled={safePage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronLeft size={14} /></button>
                  <span className="px-2 font-bold text-slate-700 dark:text-slate-300">{safePage} / {totalPages}</span>
                  <button type="button" disabled={safePage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronRight size={14} /></button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Record Job Work Bill Modal */}
      {isCreateModalOpen && (
        <JobWorkBillModal
          isOpen={isCreateModalOpen}
          onClose={() => setIsCreateModalOpen(false)}
          onSuccess={() => {
            showSuccessToast("Job Work Bill recorded successfully");
            onRefresh();
          }}
          vendors={vendors}
        />
      )}

      {/* Record Payment Modal */}
      {paymentModalBill && (
        <RecordPaymentModal
          bill={paymentModalBill}
          isOpen={Boolean(paymentModalBill)}
          onClose={() => setPaymentModalBill(null)}
          onSuccess={() => {
            showSuccessToast("Payment recorded successfully");
            setPaymentModalBill(null);
            onRefresh();
          }}
        />
      )}

      {/* Bill Detail / View Modal */}
      {detailModalBill && (
        <PurchaseBillDetailModal
          bill={detailModalBill}
          isOpen={Boolean(detailModalBill)}
          onClose={() => setDetailModalBill(null)}
          onRefresh={onRefresh}
          onOpenRecordPayment={() => {
            const b = detailModalBill;
            setDetailModalBill(null);
            setPaymentModalBill(b);
          }}
        />
      )}

    </div>
  );
}
