import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo, useRef, useEffect } from 'react';
import TablePaginationBar from '@/src/components/TablePaginationBar';
import { formatMrpDisplay, getMrpPlanName } from '@/src/utils/mrpDisplayHelper';
import { 
  Search, 
  Calendar, 
  RefreshCw, 
  CreditCard, 
  Eye, 
  MessageSquare, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  RotateCcw,
  Package, 
  Layers,
  ChevronDown,
  ChevronUp,
  X,
  Plus,
  Briefcase,
  Wrench,
  BarChart3,
  Filter,
  Pencil,
  Trash2,
  Lock,
  ShieldCheck,
  FileSpreadsheet,
  Link2,
  Link2Off,
  Loader2
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { PurchaseBill, PurchaseBillMetrics } from '@/src/features/purchase/types/purchaseBill.types';
import ColumnFilter from './ColumnFilter';
import { getCurrentFinancialYear, getFinancialYearOptions, getFinancialYearYmdRange } from '@/src/utils/financialYearHelper';
import SearchableSelect, { SearchableOption } from '../SearchableSelect';
import { apiGet, apiPut } from '@/src/lib/api';
import RecordPaymentModal from '../modals/RecordPaymentModal';
import PurchaseBillDetailModal from '../modals/PurchaseBillDetailModal';
import CreateServiceBillModal from '../modals/CreateServiceBillModal';
import EditPurchaseBillModal from '../modals/EditPurchaseBillModal';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import { showDestructiveConfirm, showSuccessToast, showErrorDialog, showWarningDialog } from '@/src/features/store/utils/storeDialogHelper';
import { API_BASE_URL } from '@/src/utils/config';

interface PurchaseBillTableProps {
  bills: PurchaseBill[];
  metrics?: PurchaseBillMetrics;
  loading: boolean;
  onRefresh: () => void;
  vendors?: any[];
  selectedBillType?: string;
  onBillTypeChange?: (type: string) => void;
  startDate: string;
  endDate: string;
  onDateChange: (start: string, end: string) => void;
  selectedVendorId: string;
  onVendorChange: (vendorId: string) => void;
  selectedStatus: string;
  onStatusChange: (status: string) => void;
  selectedCategory: string;
  onCategoryChange: (cat: string) => void;
  searchTerm: string;
  onSearchChange: (search: string) => void;
}

export default function PurchaseBillTable({
  bills = [],
  metrics,
  loading,
  onRefresh,
  vendors = [],
  selectedBillType = 'all',
  onBillTypeChange,
  startDate,
  endDate,
  onDateChange,
  selectedVendorId,
  onVendorChange,
  selectedStatus,
  onStatusChange,
  selectedCategory,
  onCategoryChange,
  searchTerm,
  onSearchChange
}: PurchaseBillTableProps) {
  const [selectedBillForPayment, setSelectedBillForPayment] = useState<PurchaseBill | null>(null);
  const [selectedBillForDetail, setSelectedBillForDetail] = useState<PurchaseBill | null>(null);
  const [selectedBillForEdit, setSelectedBillForEdit] = useState<PurchaseBill | null>(null);
  const [isCreateServiceBillOpen, setIsCreateServiceBillOpen] = useState<boolean>(false);
  const [deletingBillId, setDeletingBillId] = useState<string | null>(null);
  const [approvingBillId, setApprovingBillId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [syncMessage, setSyncMessage] = useState<string>("");

  // MRP Quick Linking Modal State
  const [linkingBill, setLinkingBill] = useState<PurchaseBill | null>(null);
  const [linkingMrpNumber, setLinkingMrpNumber] = useState<string>('');
  const [linkingMrpPlanId, setLinkingMrpPlanId] = useState<string>('');
  const [isSavingLinkMrp, setIsSavingLinkMrp] = useState<boolean>(false);
  const [mrpPlanList, setMrpPlanList] = useState<any[]>([]);
  const [isLoadingMrpPlans, setIsLoadingMrpPlans] = useState<boolean>(false);
  const [localMrpMap, setLocalMrpMap] = useState<Record<string, { mrpNumber?: string; mrpPlanId?: any }>>({});

  const getResolvedBillMrp = (bill: PurchaseBill): string => {
    if (!bill) return '';
    const billId = bill._id;
    if (billId && localMrpMap[billId]?.mrpNumber !== undefined) {
      return localMrpMap[billId]?.mrpNumber || '';
    }
    return (
      bill.mrpNumber ||
      (typeof bill.mrpPlanId === 'object' && bill.mrpPlanId ? (bill.mrpPlanId.mrpNumber || bill.mrpPlanId.planNumber || '') : '') ||
      ''
    );
  };

  const getResolvedBillMrpDisplay = (bill: PurchaseBill): string => {
    const num = getResolvedBillMrp(bill);
    if (!num) return '';
    const name = getMrpPlanName(bill, mrpPlanList);
    return name ? `${name} — ${num}` : num;
  };

  const mrpPlanOptions = useMemo<SearchableOption[]>(() => {
    const inactiveStatuses = new Set(['completed', 'cancelled', 'closed']);
    return (mrpPlanList || [])
      .filter((plan: any) => {
        const st = String(plan.status || '').trim().toLowerCase();
        if (!inactiveStatuses.has(st)) return true;
        const num = plan.mrpNumber || plan.planNumber || '';
        return (
          (linkingMrpPlanId && String(plan._id || plan.id) === String(linkingMrpPlanId)) ||
          (linkingMrpNumber && num.toLowerCase() === linkingMrpNumber.trim().toLowerCase())
        );
      })
      .map((plan: any) => {
        const num = plan.mrpNumber || plan.planNumber || 'MRP';
        const display = formatMrpDisplay(plan) || num;
        const cust = plan.customerName || plan.customerPoNumber || '';
        const st = plan.status || 'Active';
        return {
          value: String(plan._id || plan.id || num),
          label: `${display}${cust ? ` • ${cust}` : ''}`,
          description: `Status: ${st}`,
          mrpNumber: num,
          planId: String(plan._id || plan.id || ''),
        };
      });
  }, [mrpPlanList, linkingMrpPlanId, linkingMrpNumber]);

  const handleOpenLinkMrp = (bill: PurchaseBill) => {
    setLinkingBill(bill);
    const currentMrp = getResolvedBillMrp(bill);
    setLinkingMrpNumber(currentMrp || '');
    const curPlanId =
      bill.mrpPlanId && typeof bill.mrpPlanId === 'object'
        ? (bill.mrpPlanId._id || bill.mrpPlanId.id || '')
        : (bill.mrpPlanId || '');
    setLinkingMrpPlanId(localMrpMap[bill._id]?.mrpPlanId ?? curPlanId ?? '');

    if (mrpPlanList.length === 0) {
      setIsLoadingMrpPlans(true);
      apiGet('/api/purchase/mrp/plans', token)
        .then((res) => {
          const plans = Array.isArray(res?.mrpPlans)
            ? res.mrpPlans
            : Array.isArray(res?.data)
              ? res.data
              : Array.isArray(res)
                ? res
                : [];
          setMrpPlanList(plans);
        })
        .catch(() => setMrpPlanList([]))
        .finally(() => setIsLoadingMrpPlans(false));
    }
  };

  const handleSaveLinkMrp = async () => {
    if (!linkingBill) return;
    setIsSavingLinkMrp(true);
    try {
      await apiPut(
        `/api/purchase/bills/${linkingBill._id}`,
        {
          mrpNumber: linkingMrpNumber.trim(),
          mrpPlanId: linkingMrpPlanId || null,
        },
        token
      );
      setLocalMrpMap((prev) => ({
        ...prev,
        [linkingBill._id]: {
          mrpNumber: linkingMrpNumber.trim(),
          mrpPlanId: linkingMrpPlanId || null,
        },
      }));
      setLinkingBill(null);
      showSuccessToast(linkingMrpNumber.trim() ? `Linked to ${linkingMrpNumber.trim()}` : 'MRP link removed');
      onRefresh();
    } catch (err: any) {
      await showErrorDialog('MRP Link Failed', err?.message || 'Failed to update MRP link on Purchase Bill.');
    } finally {
      setIsSavingLinkMrp(false);
    }
  };

  const handleUnlinkMrp = async () => {
    if (!linkingBill) return;
    setIsSavingLinkMrp(true);
    try {
      await apiPut(
        `/api/purchase/bills/${linkingBill._id}`,
        { mrpNumber: '', mrpPlanId: null },
        token
      );
      setLocalMrpMap((prev) => ({
        ...prev,
        [linkingBill._id]: { mrpNumber: '', mrpPlanId: null },
      }));
      setLinkingBill(null);
      showSuccessToast('MRP Plan unlinked from Purchase Bill');
      onRefresh();
    } catch (err: any) {
      await showErrorDialog('Unlink Failed', err?.message || 'Failed to unlink MRP Plan.');
    } finally {
      setIsSavingLinkMrp(false);
    }
  };

  // Excel-style Table Column Filters & Sorting
  const [colFilters, setColFilters] = useState<Record<string, string[]>>({});
  const [tableSortConfig, setTableSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

  const handleColFilterChange = (colKey: string, vals: string[]) => {
    setColFilters((prev) => ({ ...prev, [colKey]: vals }));
  };

  const handleTableSortChange = (key: string, direction: 'asc' | 'desc' | null) => {
    if (!direction) {
      setTableSortConfig(null);
    } else {
      setTableSortConfig({ key, direction });
    }
  };

  const getBillTypeFilterLabel = (bill: PurchaseBill): string => {
    if (bill.billType === 'job-work-service') return 'Job Work Bill';
    if (bill.billType === 'other-service') return 'Service Bill';
    const rawCat = String(bill.grnCategory || 'rm').toLowerCase();
    const matLabel = (rawCat === 'bo' || rawCat.includes('bought'))
      ? 'BO'
      : rawCat.includes('consumable')
      ? 'Consumable'
      : 'RM';
    return `Purchase Bill (${matLabel})`;
  };

  const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';
  const { isTimeLockExpired, formatRemainingTime } = useTimeLockPolicy(token);
  const { isApprovalRequired, canUserApprove, getApproverDisplay } = useStoreApprovalSettings(token);

  const currentUser = useMemo(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('user');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);
  const currentUserType = typeof window !== 'undefined' ? localStorage.getItem('userType') || '' : '';

  const getBillApprovalDocType = (bill: PurchaseBill): 'jobWorkBill' | 'purchaseBill' => {
    if (bill.billType === 'job-work-service' && isApprovalRequired('jobWorkBill')) {
      return 'jobWorkBill';
    }
    return 'purchaseBill';
  };

  const isBillApproved = (bill: PurchaseBill): boolean =>
    Boolean(bill.isApproved || bill.approvalStatus === 'Approved' || bill.approvedByName || bill.approvedAt);

  const getApprovalStatusFilterLabel = (bill: PurchaseBill): string => {
    if (isBillApproved(bill)) return 'Approved';
    if (isApprovalRequired(getBillApprovalDocType(bill))) return 'Pending Approval';
    return 'Not Required';
  };

  const getFirstItemLabel = (bill: PurchaseBill): string => {
    const first = bill.items?.[0];
    return first ? (first.serviceName || first.materialName || 'Service / Item') : '-';
  };

  const displayedBills = useMemo(() => {
    let list = bills.filter((bill) => {
      return Object.entries(colFilters).every(([key, selectedVals]) => {
        if (!selectedVals || selectedVals.length === 0) return true;
        let val = '-';
        if (key === 'billNumber') val = bill.billNumber || '-';
        else if (key === 'vendorName') val = bill.vendorName || '-';
        else if (key === 'mrp') val = getResolvedBillMrp(bill) || 'No MRP';
        else if (key === 'billType') val = getBillTypeFilterLabel(bill);
        else if (key === 'itemName') val = getFirstItemLabel(bill);
        else if (key === 'grandTotal') val = `₹${Number(bill.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        else if (key === 'paymentTerms') val = bill.paymentTerms || `${bill.creditDays || 30} Days Net`;
        else if (key === 'paymentStatus') val = bill.paymentStatus || 'Unpaid';
        else if (key === 'approvalStatus') val = getApprovalStatusFilterLabel(bill);
        return selectedVals.includes(val);
      });
    });

    if (tableSortConfig) {
      const { key, direction } = tableSortConfig;
      list = [...list].sort((a, b) => {
        if (key === 'grandTotal') {
          const aNum = Number(a.grandTotal || 0);
          const bNum = Number(b.grandTotal || 0);
          return direction === 'asc' ? aNum - bNum : bNum - aNum;
        }
        if (key === 'billNumber') {
          const aDate = new Date(a.date || a.createdAt || 0).getTime();
          const bDate = new Date(b.date || b.createdAt || 0).getTime();
          return direction === 'asc' ? aDate - bDate : bDate - aDate;
        }
        let aStr = '';
        let bStr = '';
        if (key === 'vendorName') { aStr = a.vendorName || ''; bStr = b.vendorName || ''; }
        else if (key === 'mrp') { aStr = getResolvedBillMrp(a) || 'zzz'; bStr = getResolvedBillMrp(b) || 'zzz'; }
        else if (key === 'billType') { aStr = getBillTypeFilterLabel(a); bStr = getBillTypeFilterLabel(b); }
        else if (key === 'itemName') { aStr = getFirstItemLabel(a); bStr = getFirstItemLabel(b); }
        else if (key === 'paymentTerms') { aStr = a.paymentTerms || ''; bStr = b.paymentTerms || ''; }
        else if (key === 'paymentStatus') { aStr = a.paymentStatus || ''; bStr = b.paymentStatus || ''; }
        else if (key === 'approvalStatus') { aStr = getApprovalStatusFilterLabel(a); bStr = getApprovalStatusFilterLabel(b); }
        return direction === 'asc'
          ? aStr.localeCompare(bStr, undefined, { numeric: true })
          : bStr.localeCompare(aStr, undefined, { numeric: true });
      });
    }
    return list;
  }, [bills, colFilters, tableSortConfig, isApprovalRequired, localMrpMap]);

  // 50-Row Default Pagination for Purchase Bills
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const totalPages = Math.max(1, Math.ceil(displayedBills.length / pageSize));
  useEffect(() => {
    setCurrentPage(1);
  }, [colFilters, tableSortConfig, selectedBillType, startDate, endDate, selectedVendorId, selectedStatus, selectedCategory, searchTerm, pageSize]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(1);
  }, [displayedBills.length, totalPages, currentPage]);
  const paginatedBills = useMemo(() => {
    const safePage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (safePage - 1) * pageSize;
    return displayedBills.slice(start, start + pageSize);
  }, [displayedBills, currentPage, pageSize, totalPages]);

  // Dashboard is hidden by default per user specification (KPIs only calculate when opened)
  const [showDashboard, setShowDashboard] = useState<boolean>(false);

  // Helper to compute full KPI breakdown (Actual / Tax / Total) from a bill list
  const computeBillMetrics = (list: PurchaseBill[]) => {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    let totalActualAmount = 0;
    let totalTaxAmount = 0;
    let totalBillAmount = 0;

    let paidActualAmount = 0;
    let paidTaxAmount = 0;
    let totalPaidAmount = 0;

    let balanceActualAmount = 0;
    let balanceTaxAmount = 0;
    let totalOutstandingAmount = 0;

    let overdueActualAmount = 0;
    let overdueTaxAmount = 0;
    let overdueTotalAmount = 0;

    let paidCount = 0;
    let unpaidCount = 0;
    let overdueCount = 0;

    list.forEach((b) => {
      const grandTotal = Number(b.grandTotal || 0);
      const tax = Number(b.taxAmount || 0);
      const actual = Math.max(0, grandTotal - tax);
      const paid = Number(b.paidAmount || 0);
      const balance = Number(b.balanceAmount ?? Math.max(0, grandTotal - paid));

      totalActualAmount += actual;
      totalTaxAmount += tax;
      totalBillAmount += grandTotal;

      // Exact split for unpaid/paid bills; proportional split for partially paid bills
      let balActual = 0;
      let balTax = 0;
      if (balance > 0) {
        if (grandTotal > 0 && Math.abs(balance - grandTotal) > 0.005) {
          const ratio = Math.min(1, Math.max(0, balance / grandTotal));
          balActual = actual * ratio;
          balTax = tax * ratio;
        } else {
          balActual = actual;
          balTax = tax;
        }
      }
      const pActual = Math.max(0, actual - balActual);
      const pTax = Math.max(0, tax - balTax);

      paidActualAmount += pActual;
      paidTaxAmount += pTax;
      totalPaidAmount += paid;

      balanceActualAmount += balActual;
      balanceTaxAmount += balTax;
      totalOutstandingAmount += balance;

      const isPaid = b.paymentStatus === 'Paid' || (balance <= 0 && paid > 0);
      if (isPaid) {
        paidCount += 1;
      } else {
        unpaidCount += 1;
        const isOverdue =
          b.paymentStatus === 'Overdue' ||
          (Boolean(b.dueDate) && new Date(b.dueDate as string).getTime() < todayStart.getTime());
        if (isOverdue) {
          overdueCount += 1;
          overdueActualAmount += balActual;
          overdueTaxAmount += balTax;
          overdueTotalAmount += balance;
        }
      }
    });

    const round2 = (v: number) => Number(v.toFixed(2));
    return {
      totalBillsCount: list.length,
      totalActualAmount: round2(totalActualAmount),
      totalTaxAmount: round2(totalTaxAmount),
      totalBillAmount: round2(totalBillAmount),
      paidActualAmount: round2(paidActualAmount),
      paidTaxAmount: round2(paidTaxAmount),
      totalPaidAmount: round2(totalPaidAmount),
      balanceActualAmount: round2(balanceActualAmount),
      balanceTaxAmount: round2(balanceTaxAmount),
      totalOutstandingAmount: round2(totalOutstandingAmount),
      overdueActualAmount: round2(overdueActualAmount),
      overdueTaxAmount: round2(overdueTaxAmount),
      overdueTotalAmount: round2(overdueTotalAmount),
      paidCount,
      unpaidCount,
      overdueCount,
    };
  };

  // Lazy KPI calculation: runs ONLY when KPI panel is opened (showDashboard === true), keeping normal page loads fast
  const dynamicMetrics = useMemo(() => {
    if (!showDashboard) return null;
    return computeBillMetrics(displayedBills);
  }, [showDashboard, displayedBills]);

  // Mobile card multi-item expansion state
  const [expandedCardBillIds, setExpandedCardBillIds] = useState<Record<string, boolean>>({});
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);
  const toggleCardItems = (id: string) => setExpandedCardBillIds(prev => ({ ...prev, [id]: !prev[id] }));

  // Date Filter Popover state
  const [isDateOpen, setIsDateOpen] = useState<boolean>(false);
  const datePopoverRef = useRef<HTMLDivElement>(null);

  const parseMultiValues = (val?: string): string[] => {
    if (!val || val === 'all') return [];
    return val.split(',').map((s) => s.trim()).filter((s) => s.length > 0 && s !== 'all');
  };
  const serializeMultiValues = (vals: string[]): string => (vals.length === 0 ? 'all' : vals.join(','));

  const selectedBillTypes = useMemo(() => parseMultiValues(selectedBillType), [selectedBillType]);
  const selectedVendorIds = useMemo(() => parseMultiValues(selectedVendorId), [selectedVendorId]);
  const selectedCategories = useMemo(() => parseMultiValues(selectedCategory), [selectedCategory]);
  const selectedStatuses = useMemo(() => parseMultiValues(selectedStatus), [selectedStatus]);

  const billTypeOptions = useMemo(() => [
    { value: 'material', label: 'Purchase Bills', description: 'Commercial RM, BO & Consumables GRN bills' },
    { value: 'job-work-service', label: 'Job Work Bills', description: 'Subcontractor job work bills' },
    { value: 'other-service', label: 'Service Bills', description: 'Direct service & overhead bills' },
  ], []);

  const categoryOptions = useMemo(() => [
    { value: 'rm', label: 'Raw Material (RM)' },
    { value: 'bo', label: 'Bought-Out (BO)' },
    { value: 'consumable', label: 'Consumables' },
  ], []);

  const statusOptions = useMemo(() => [
    { value: 'Unpaid', label: 'Unpaid' },
    { value: 'Partially Paid', label: 'Partially Paid' },
    { value: 'Paid', label: 'Paid' },
    { value: 'Overdue', label: 'Overdue' },
  ], []);

  const getBillEntityKey = (bill: PurchaseBill): 'jobWorkBill' | 'purchaseBill' =>
    bill.billType === 'job-work-service' ? 'jobWorkBill' : 'purchaseBill';

  const isBillPaymentLockedByApproval = (bill: PurchaseBill): boolean => {
    const docType = getBillApprovalDocType(bill);
    return isApprovalRequired(docType) && !isBillApproved(bill);
  };

  const handleRecordPaymentClick = (bill: PurchaseBill) => {
    if (isBillPaymentLockedByApproval(bill)) {
      const docType = getBillApprovalDocType(bill);
      const approverLabel = getApproverDisplay(docType);
      showWarningDialog(
        'Bill Approval Required Before Payment',
        `Bill ${bill.billNumber} must be approved before recording payment. Please ask ${approverLabel} to approve it first.`
      );
      return;
    }
    setSelectedBillForPayment(bill);
  };

  const handleApproveBill = async (bill: PurchaseBill) => {
    if (isBillApproved(bill)) return;
    const docType = getBillApprovalDocType(bill);
    if (isApprovalRequired(docType) && !canUserApprove(docType, currentUser, currentUserType)) {
      const approverLabel = getApproverDisplay(docType);
      showWarningDialog(
        'Approval Restricted',
        `Only ${approverLabel} is authorized to approve Bill ${bill.billNumber}. Please ask them to approve this bill.`
      );
      return;
    }

    setApprovingBillId(bill._id);
    try {
      const res = await fetch(`${API_BASE_URL}/api/purchase/bill/${bill._id}/approve`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || 'Failed to approve Purchase Bill');
      }
      showSuccessToast(`Purchase Bill ${bill.billNumber} approved successfully`);
      onRefresh();
    } catch (err: any) {
      await showErrorDialog('Approval Failed', err.message || 'Failed to approve Purchase Bill');
    } finally {
      setApprovingBillId(null);
    }
  };

  const handleEditBillClick = (bill: PurchaseBill) => {
    const entityKey = getBillEntityKey(bill);
    if (isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'edit')) {
      showWarningDialog(
        'Edit Locked by Time Policy',
        `Bill ${bill.billNumber} can no longer be edited because the Master Edit Time-Lock window has expired. Adjust the policy in Store → Masters → Store Settings if needed.`
      );
      return;
    }
    setSelectedBillForEdit(bill);
  };

  const handleDeleteBillClick = async (bill: PurchaseBill) => {
    const entityKey = getBillEntityKey(bill);
    if (isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'delete')) {
      showWarningDialog(
        'Delete Locked by Time Policy',
        `Bill ${bill.billNumber} can no longer be deleted because the Master Delete Time-Lock window has expired. Adjust the policy in Store → Masters → Store Settings if needed.`
      );
      return;
    }

    const linkedNote = bill.grnNumber
      ? ` Linked GRN (${bill.grnNumber}) will be reset back to Unbilled.`
      : bill.jobWorkChallanNumber
      ? ` Linked Job Work Challan (${bill.jobWorkChallanNumber}) will be reset back to Unbilled.`
      : '';

    const confirmed = await showDestructiveConfirm(
      'Delete Purchase Bill?',
      `Are you sure you want to delete Purchase Bill ${bill.billNumber}?${linkedNote} This action cannot be undone.`,
      'Delete Bill'
    );
    if (!confirmed) return;

    setDeletingBillId(bill._id);
    try {
      const res = await fetch(`${API_BASE_URL}/api/purchase/bill/${bill._id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || 'Failed to delete Purchase Bill');
      }
      showSuccessToast(`Purchase Bill ${bill.billNumber} deleted successfully`);
      onRefresh();
    } catch (err: any) {
      await showErrorDialog('Delete Failed', err.message || 'Failed to delete Purchase Bill');
    } finally {
      setDeletingBillId(null);
    }
  };

  // Close date popover on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (datePopoverRef.current && !datePopoverRef.current.contains(event.target as Node)) {
        setIsDateOpen(false);
      }
    };
    if (isDateOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isDateOpen]);

  // Vendor options for SearchableSelect with type-ahead search
  const vendorOptions = useMemo(() => {
    const list = [{ value: 'all', label: 'All Vendors / Suppliers' }];
    vendors.forEach((v: any) => {
      const id = v._id || v.id;
      if (!id) return;
      const name = v.name || v.vendorName || 'Unknown Vendor';
      const type = v.vendorType ? ` (${v.vendorType})` : '';
      list.push({
        value: id,
        label: `${name}${type}`
      });
    });
    return list;
  }, [vendors]);

  // Quick Date Preset Handler
  const handleDatePreset = (preset: 'thisMonth' | 'lastMonth' | 'last30Days' | 'all') => {
    const now = new Date();
    if (preset === 'all') {
      onDateChange('', '');
      setIsDateOpen(false);
      return;
    }

    if (preset === 'thisMonth') {
      const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
      const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString().slice(0, 10);
      onDateChange(firstDay, lastDay);
      setIsDateOpen(false);
      return;
    }

    if (preset === 'lastMonth') {
      const firstDay = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString().slice(0, 10);
      const lastDay = new Date(now.getFullYear(), now.getMonth(), 0).toISOString().slice(0, 10);
      onDateChange(firstDay, lastDay);
      setIsDateOpen(false);
      return;
    }

    if (preset === 'last30Days') {
      const past = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const today = now.toISOString().slice(0, 10);
      onDateChange(past, today);
      setIsDateOpen(false);
      return;
    }
  };

  // Active Date Filter Label
  const dateFilterLabel = useMemo(() => {
    if (startDate && endDate) {
      return `${startDate.slice(5)} to ${endDate.slice(5)}`;
    }
    if (startDate) return `From ${startDate.slice(5)}`;
    if (endDate) return `Until ${endDate.slice(5)}`;
    return "All Dates";
  }, [startDate, endDate]);

  // Active filter count for mobile badge
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (selectedBillTypes.length > 0) count++;
    if (selectedVendorIds.length > 0) count++;
    if (selectedCategories.length > 0) count++;
    if (selectedStatuses.length > 0) count++;
    if (startDate || endDate) count++;
    return count;
  }, [selectedBillTypes, selectedVendorIds, selectedCategories, selectedStatuses, startDate, endDate]);

  // Local YYYY-MM-DD formatter (avoids UTC timezone off-by-one shift)
  const formatLocalYMD = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  // Explicit Custom Range mode flag so picking "Custom Range..." stays open even if current dates match a preset
  const [isCustomDateMode, setIsCustomDateMode] = useState<boolean>(false);
  const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);

  // Active date preset for dropdown select
  const activeDatePreset = useMemo(() => {
    if (isCustomDateMode) return 'custom';
    if (!startDate && !endDate) return 'all';
    const now = new Date();
    const todayStr = formatLocalYMD(now);
    const yest = formatLocalYMD(new Date(now.getTime() - 24 * 60 * 60 * 1000));
    if (startDate === todayStr && endDate === todayStr) return 'today';
    if (startDate === yest && endDate === yest) return 'yesterday';
    const thisMonthStart = formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
    const thisMonthEnd = formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    if (startDate === thisMonthStart && endDate === thisMonthEnd) return 'thisMonth';
    const lastMonthStart = formatLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const lastMonthEnd = formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0));
    if (startDate === lastMonthStart && endDate === lastMonthEnd) return 'lastMonth';
    const past30 = formatLocalYMD(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
    if (startDate === past30 && endDate === todayStr) return 'last30Days';
    const matchedFy = financialYearOptions.find((opt) => {
      const r = getFinancialYearYmdRange(opt.value);
      return r && r.start === startDate && r.end === endDate;
    });
    if (matchedFy) return matchedFy.value;
    return 'custom';
  }, [isCustomDateMode, startDate, endDate, financialYearOptions]);

  const handleDateDropdownChange = (val: string) => {
    const now = new Date();
    if (val === 'custom') {
      setIsCustomDateMode(true);
      return;
    }
    setIsCustomDateMode(false);
    if (val.startsWith('FY-')) {
      const r = getFinancialYearYmdRange(val);
      if (r) onDateChange(r.start, r.end);
      return;
    }
    if (val === 'all') {
      onDateChange('', '');
    } else if (val === 'today') {
      const todayStr = formatLocalYMD(now);
      onDateChange(todayStr, todayStr);
    } else if (val === 'yesterday') {
      const yest = formatLocalYMD(new Date(now.getTime() - 24 * 60 * 60 * 1000));
      onDateChange(yest, yest);
    } else if (val === 'thisMonth') {
      const firstDay = formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1));
      const lastDay = formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0));
      onDateChange(firstDay, lastDay);
    } else if (val === 'lastMonth') {
      const firstDay = formatLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1));
      const lastDay = formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0));
      onDateChange(firstDay, lastDay);
    } else if (val === 'last30Days') {
      const past = formatLocalYMD(new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
      const today = formatLocalYMD(now);
      onDateChange(past, today);
    }
  };

  // Excel Export (Summary + Detailed Line Items) based on all active filters (displayedBills)
  const handleExportExcel = () => {
    if (!displayedBills || displayedBills.length === 0) {
      showWarningDialog('No Bills to Export', 'There are no Purchase Bills matching the current filters to export.');
      return;
    }

    const summaryRows: Record<string, any>[] = displayedBills.map((bill, idx) => {
      const itemsSummary = (bill.items || [])
        .map((it) => {
          const name = it.serviceName || it.materialName || 'Service / Item';
          const desc = it.description ? ` — ${it.description}` : '';
          return `${name}${desc} (${it.quantity} ${it.unit || 'PCS'} @ ₹${Number(it.rate || 0).toFixed(2)})`;
        })
        .join(' | ');

      const refNumber = [
        bill.grnNumber ? `GRN: ${bill.grnNumber}` : '',
        bill.jobWorkChallanNumber ? `DC: ${bill.jobWorkChallanNumber}` : '',
        bill.jobWorkGrnNumber ? `JW-GRN: ${bill.jobWorkGrnNumber}` : '',
      ]
        .filter(Boolean)
        .join(' / ');

      return {
        'Sr. No.': idx + 1,
        'Bill Number': bill.billNumber || '-',
        'Bill Date': bill.date ? new Date(bill.date).toLocaleDateString('en-IN') : '-',
        'Bill Type': getBillTypeFilterLabel(bill),
        'Supplier / Vendor': bill.vendorName || '-',
        'Vendor GSTIN': bill.vendorGst || '-',
        'Supplier Invoice #': bill.supplierInvoiceNumber || '-',
        'PO Reference': bill.poNumber || bill.poReference || '-',
        'GRN / Challan Ref': refNumber || '-',
        'Items & Descriptions': itemsSummary || '-',
        'Items Count': bill.items?.length || 0,
        'Subtotal (₹)': Number(bill.subtotal || 0),
        'GST Rate (%)': Number(bill.taxRate || 0),
        'GST Amount (₹)': Number(bill.taxAmount || 0),
        'Transportation (₹)': Number(bill.transportationCharges || 0),
        'Packing (₹)': Number(bill.packingCharges || 0),
        'Grand Total (₹)': Number(bill.grandTotal || 0),
        'TDS Section': bill.tdsApplicable ? (bill.tdsSection || '194C') : '-',
        'TDS Amount (₹)': bill.tdsApplicable ? Number(bill.tdsAmount || 0) : 0,
        'Net Payable (₹)': Number(bill.netPayableAmount ?? bill.grandTotal ?? 0),
        'Paid Amount (₹)': Number(bill.paidAmount || 0),
        'Balance Amount (₹)': Number(bill.balanceAmount ?? Math.max(0, Number(bill.grandTotal || 0) - Number(bill.paidAmount || 0))),
        'Payment Terms': bill.paymentTerms || `${bill.creditDays || 30} Days Net`,
        'Credit Days': bill.creditDays ?? 30,
        'Due Date': bill.dueDate ? new Date(bill.dueDate).toLocaleDateString('en-IN') : '-',
        'Payment Status': bill.paymentStatus || 'Unpaid',
        'Approval Status': getApprovalStatusFilterLabel(bill),
        'Approved By': bill.approvedByName || '-',
        'Approved At': bill.approvedAt ? new Date(bill.approvedAt).toLocaleString('en-IN') : '-',
        'Remarks': bill.remarks || '-',
      };
    });

    // Compute totals on-demand for Excel export (independent of KPI panel state)
    const exportMetrics = computeBillMetrics(displayedBills);

    // Append Totals row to Summary sheet
    summaryRows.push({
      'Sr. No.': '',
      'Bill Number': 'TOTAL',
      'Bill Date': `${displayedBills.length} Bills`,
      'Bill Type': '',
      'Supplier / Vendor': '',
      'Vendor GSTIN': '',
      'Supplier Invoice #': '',
      'PO Reference': '',
      'GRN / Challan Ref': '',
      'Items & Descriptions': '',
      'Items Count': displayedBills.reduce((s, b) => s + (b.items?.length || 0), 0),
      'Subtotal (₹)': Number(displayedBills.reduce((s, b) => s + Number(b.subtotal || 0), 0).toFixed(2)),
      'GST Rate (%)': '',
      'GST Amount (₹)': exportMetrics.totalTaxAmount,
      'Transportation (₹)': Number(displayedBills.reduce((s, b) => s + Number(b.transportationCharges || 0), 0).toFixed(2)),
      'Packing (₹)': Number(displayedBills.reduce((s, b) => s + Number(b.packingCharges || 0), 0).toFixed(2)),
      'Grand Total (₹)': exportMetrics.totalBillAmount,
      'TDS Section': '',
      'TDS Amount (₹)': Number(displayedBills.reduce((s, b) => s + (b.tdsApplicable ? Number(b.tdsAmount || 0) : 0), 0).toFixed(2)),
      'Net Payable (₹)': Number(displayedBills.reduce((s, b) => s + Number(b.netPayableAmount ?? b.grandTotal ?? 0), 0).toFixed(2)),
      'Paid Amount (₹)': exportMetrics.totalPaidAmount,
      'Balance Amount (₹)': exportMetrics.totalOutstandingAmount,
      'Payment Terms': '',
      'Credit Days': '',
      'Due Date': '',
      'Payment Status': `Paid: ${exportMetrics.paidCount} | Pending: ${exportMetrics.unpaidCount} | Overdue: ${exportMetrics.overdueCount}`,
      'Approval Status': '',
      'Approved By': '',
      'Approved At': '',
      'Remarks': '',
    });

    // Build Line Items Detail sheet (every item across all filtered bills)
    const lineItemRows: Record<string, any>[] = [];
    displayedBills.forEach((bill) => {
      const items = bill.items && bill.items.length > 0 ? bill.items : [null];
      items.forEach((item, itemIdx) => {
        const isSec = Boolean(item?.secondaryUnit && item?.selectedUnit === item?.secondaryUnit);
        const activeUnit = item ? (isSec ? item.secondaryUnit : (item.selectedUnit || item.unit || 'PCS')) : '-';
        const activeQty = item ? (isSec ? Number(item.secondaryQuantity || 0) : Number(item.quantity || 0)) : 0;

        lineItemRows.push({
          'Bill Number': bill.billNumber || '-',
          'Bill Date': bill.date ? new Date(bill.date).toLocaleDateString('en-IN') : '-',
          'Bill Type': getBillTypeFilterLabel(bill),
          'Supplier / Vendor': bill.vendorName || '-',
          'Supplier Invoice #': bill.supplierInvoiceNumber || '-',
          'PO Reference': bill.poNumber || bill.poReference || '-',
          'GRN / Challan Ref': bill.grnNumber || bill.jobWorkChallanNumber || '-',
          'Line #': item ? itemIdx + 1 : '-',
          'Item / Service Name': item ? (item.serviceName || item.materialName || 'Service / Item') : '-',
          'Technical Description': item?.description || '-',
          'Process Type': item?.processType || '-',
          'HSN / SAC': item?.sacCode || item?.hsnCode || '-',
          'Quantity': activeQty,
          'Unit': activeUnit,
          'Secondary Qty': item?.secondaryQuantity ?? '',
          'Secondary Unit': item?.secondaryUnit || '',
          'Rate (₹)': item ? Number(item.rate || 0) : 0,
          'Line Amount (₹)': item ? Number(item.amount || 0) : 0,
          'Payment Status': bill.paymentStatus || 'Unpaid',
          'Approval Status': getApprovalStatusFilterLabel(bill),
          'Approved By': bill.approvedByName || '-',
        });
      });
    });

    const wb = XLSX.utils.book_new();
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    wsSummary['!cols'] = [
      { wch: 8 }, { wch: 18 }, { wch: 13 }, { wch: 20 }, { wch: 26 },
      { wch: 18 }, { wch: 18 }, { wch: 16 }, { wch: 18 }, { wch: 48 },
      { wch: 11 }, { wch: 14 }, { wch: 11 }, { wch: 14 }, { wch: 15 },
      { wch: 13 }, { wch: 15 }, { wch: 12 }, { wch: 14 }, { wch: 15 },
      { wch: 15 }, { wch: 15 }, { wch: 16 }, { wch: 11 }, { wch: 13 },
      { wch: 16 }, { wch: 18 }, { wch: 20 }, { wch: 22 }, { wch: 28 },
    ];
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Purchase Bills');

    const wsItems = XLSX.utils.json_to_sheet(lineItemRows);
    wsItems['!cols'] = [
      { wch: 18 }, { wch: 13 }, { wch: 20 }, { wch: 26 }, { wch: 18 },
      { wch: 16 }, { wch: 18 }, { wch: 8 }, { wch: 30 }, { wch: 38 },
      { wch: 16 }, { wch: 13 }, { wch: 11 }, { wch: 10 }, { wch: 13 },
      { wch: 13 }, { wch: 13 }, { wch: 15 }, { wch: 15 }, { wch: 17 },
      { wch: 20 },
    ];
    XLSX.utils.book_append_sheet(wb, wsItems, 'Line Items Detail');

    const dateSuffix = startDate && endDate ? `${startDate}_to_${endDate}` : formatLocalYMD(new Date());
    XLSX.writeFile(wb, `Purchase_Bills_${dateSuffix}.xlsx`);
    showSuccessToast(`Exported ${displayedBills.length} Purchase Bill${displayedBills.length === 1 ? '' : 's'} to Excel`);
  };

  const hasColFilters = Object.values(colFilters).some((v) => v && v.length > 0);

  // Check if any filters are actively applied
  const hasActiveFilters = Boolean(
    searchTerm.trim() ||
    selectedBillTypes.length > 0 ||
    selectedVendorIds.length > 0 ||
    selectedCategories.length > 0 ||
    selectedStatuses.length > 0 ||
    hasColFilters ||
    tableSortConfig !== null ||
    startDate ||
    endDate
  );

  const handleResetFilters = () => {
    onSearchChange("");
    onBillTypeChange?.("all");
    onVendorChange("all");
    onCategoryChange("all");
    onStatusChange("all");
    onDateChange("", "");
    setColFilters({});
    setTableSortConfig(null);
  };

  // One-click sync historical GRNs
  const handleSyncFromGRNs = async () => {
    setSyncing(true);
    setSyncMessage("");
    try {
      const res = await fetch(`${API_BASE_URL}/api/purchase/bill/sync-historical`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${token}`
        }
      });
      const data = await res.json();
      if (res.ok) {
        setSyncMessage(data.message || "Historical GRNs synced successfully");
        onRefresh();
        setTimeout(() => setSyncMessage(""), 4000);
      } else {
        setSyncMessage(data.message || "Sync failed");
      }
    } catch (err: any) {
      setSyncMessage(err.message || "Sync error");
    } finally {
      setSyncing(false);
    }
  };

  // Due Date helper
  const getDueDaysText = (dueDateStr?: string, status?: string) => {
    if (!dueDateStr) return null;
    if (status === 'Paid') return null;

    const due = new Date(dueDateStr);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    due.setHours(0, 0, 0, 0);

    const diffDays = Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return (
        <span className="text-[10px] font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 px-1.5 py-0.5 rounded">
          Overdue by {Math.abs(diffDays)}d
        </span>
      );
    } else if (diffDays === 0) {
      return (
        <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded">
          Due today
        </span>
      );
    } else {
      return (
        <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
          Due in {diffDays}d
        </span>
      );
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5 overflow-hidden max-md:overflow-y-auto">
      {/* Sync Status Banner */}
      {syncMessage && (
        <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs text-indigo-700 dark:text-indigo-300 flex items-center justify-between animate-in fade-in">
          <span>⚡ {syncMessage}</span>
          <button onClick={() => setSyncMessage("")} className="text-indigo-500 hover:text-indigo-700 font-bold px-1">✕</button>
        </div>
      )}

      {/* KPI Financial Metric Summary Cards (Lazy: calculated on-demand only when KPIs is clicked) */}
      {showDashboard && dynamicMetrics && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
          {/* 1. Total Bills (Actual on Top + Taxes & With Taxes Below) */}
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                  Total Purchase Bills
                </span>
                <span className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400">
                  <Layers size={14} />
                </span>
              </div>
              <div className="text-lg font-black text-slate-900 dark:text-slate-100 mt-1 font-mono">
                ₹{dynamicMetrics.totalActualAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-medium">
                Actual (Excl. Tax) • {dynamicMetrics.totalBillsCount} Bills
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{dynamicMetrics.totalTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-indigo-50/60 dark:bg-indigo-950/40 px-2 py-1 rounded-lg">
                <span className="text-indigo-500 dark:text-indigo-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                  ₹{dynamicMetrics.totalBillAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* 2. Total Paid (Actual on Top + Taxes & With Taxes Below) */}
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
                  Total Paid
                </span>
                <span className="p-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 size={14} />
                </span>
              </div>
              <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-1 font-mono">
                ₹{dynamicMetrics.paidActualAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-medium">
                Actual (Excl. Tax) • {dynamicMetrics.paidCount} Fully Paid
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{dynamicMetrics.paidTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-emerald-50/60 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                  ₹{dynamicMetrics.totalPaidAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* 3. Outstanding Balance (Actual on Top + Taxes & With Taxes Below) */}
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                  Outstanding Balance
                </span>
                <span className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
                  <Clock size={14} />
                </span>
              </div>
              <div className="text-lg font-black text-amber-600 dark:text-amber-400 mt-1 font-mono">
                ₹{dynamicMetrics.balanceActualAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5 font-medium">
                Actual (Excl. Tax) • {dynamicMetrics.unpaidCount} Pending
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{dynamicMetrics.balanceTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-amber-50/70 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                <span className="text-amber-600 dark:text-amber-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                  ₹{dynamicMetrics.totalOutstandingAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* 4. Overdue Bills (Actual on Top + Taxes & With Taxes Below) */}
          <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider">
                  Overdue Bills
                </span>
                <span className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
                  <AlertCircle size={14} />
                </span>
              </div>
              <div className="text-lg font-black text-rose-600 dark:text-rose-400 mt-1 font-mono">
                ₹{dynamicMetrics.overdueActualAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-rose-500 mt-0.5 font-medium">
                Actual (Excl. Tax) • {dynamicMetrics.overdueCount} Overdue
              </div>
            </div>
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                  ₹{dynamicMetrics.overdueTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="bg-rose-50/70 dark:bg-rose-950/40 px-2 py-1 rounded-lg">
                <span className="text-rose-600 dark:text-rose-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                <span className="font-mono font-bold text-rose-700 dark:text-rose-300">
                  ₹{dynamicMetrics.overdueTotalAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Search, Filter & Action Toolbar - Single-Line Header on Desktop, Cleanly Stacked on Mobile */}
      <div className="bg-white dark:bg-slate-900 p-2.5 sm:p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col gap-2.5">
        {/* ROW 1 (Desktop: Single Line with Sub-Tabs + Search Bar + KPIs + Add New Bill) */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-2 w-full">
          {/* Sub-Tabs Segmented Floating Pill (All Bills | Purchase Bills | Job Work Bills | Service Bills) */}
          <div className="order-2 lg:order-1 flex overflow-x-auto max-w-full no-scrollbar bg-white dark:bg-slate-900 p-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs gap-1 scroll-smooth touch-pan-x shrink-0 w-full lg:w-fit">
            <button
              type="button"
              onClick={() => onBillTypeChange?.('all')}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                selectedBillTypes.length === 0
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Layers size={14} className={selectedBillTypes.length === 0 ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>All Bills</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = selectedBillTypes.includes('material')
                  ? selectedBillTypes.filter((v) => v !== 'material')
                  : [...selectedBillTypes, 'material'];
                onBillTypeChange?.(serializeMultiValues(next));
              }}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                selectedBillTypes.includes('material')
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Package size={14} className={selectedBillTypes.includes('material') ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Purchase Bills</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = selectedBillTypes.includes('job-work-service')
                  ? selectedBillTypes.filter((v) => v !== 'job-work-service')
                  : [...selectedBillTypes, 'job-work-service'];
                onBillTypeChange?.(serializeMultiValues(next));
              }}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                selectedBillTypes.includes('job-work-service')
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Wrench size={14} className={selectedBillTypes.includes('job-work-service') ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Job Work Bills</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = selectedBillTypes.includes('other-service')
                  ? selectedBillTypes.filter((v) => v !== 'other-service')
                  : [...selectedBillTypes, 'other-service'];
                onBillTypeChange?.(serializeMultiValues(next));
              }}
              className={`flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                selectedBillTypes.includes('other-service')
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Briefcase size={14} className={selectedBillTypes.includes('other-service') ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Service Bills</span>
            </button>
          </div>

          {/* Search Bar + Date Filter + KPIs + Refresh + Reset + Add New Bill (All on Single Top Line) */}
          <div className="order-1 lg:order-2 flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:gap-2 flex-1 min-w-0">
            <div className="relative flex-1 min-w-[150px]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder="Search Bill #, GRN #, Inv #, Supplier, Item..."
                className="w-full pl-8 sm:pl-9 pr-7 sm:pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 bg-slate-50/50 dark:bg-slate-800/50 text-slate-900 dark:text-white"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => onSearchChange("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs cursor-pointer p-0.5"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {/* Date Filter Dropdown */}
            <div className="relative w-[135px] sm:w-[150px] shrink-0">
              <select
                value={activeDatePreset}
                onChange={(e) => handleDateDropdownChange(e.target.value)}
                className="w-full appearance-none pl-7 sm:pl-8 pr-6 py-2 text-xs font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 outline-none cursor-pointer focus:ring-2 focus:ring-indigo-500/20 truncate"
                title="Filter by Date Range"
              >
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="thisMonth">This Month</option>
                <option value="lastMonth">Last Month</option>
                <option value="last30Days">Last 30 Days</option>
                <optgroup label="Financial Year (Apr - Mar)">
                  {financialYearOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </optgroup>
                <option value="custom">Custom Range...</option>
              </select>
              <Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 text-indigo-600 dark:text-indigo-400 pointer-events-none" size={13} />
              <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={13} />
            </div>

            {/* Toggle KPI Financial Summary */}
            <button
              type="button"
              onClick={() => setShowDashboard(!showDashboard)}
              className={`px-2.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border shrink-0 active:scale-95 ${
                showDashboard
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800 shadow-2xs'
                  : 'bg-slate-100 text-slate-700 border-gray-200 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
              }`}
              title="Toggle Financial Metrics & Summary"
            >
              <BarChart3 size={14} className={showDashboard ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500"} />
              <span>{showDashboard ? "Hide" : "KPIs"}</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-extrabold">
                {displayedBills.length}
              </span>
            </button>

            {/* Export Filtered Bills to Excel */}
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={loading || displayedBills.length === 0}
              className="p-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0 disabled:opacity-50 active:scale-95"
              title={`Export ${displayedBills.length} filtered bill${displayedBills.length === 1 ? '' : 's'} to Excel (Summary + Line Items)`}
            >
              <FileSpreadsheet size={14} />
              <span className="hidden xl:inline">Excel</span>
            </button>

            {/* Refresh List Button */}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="p-2 bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold flex items-center justify-center transition-all cursor-pointer shrink-0 disabled:opacity-50 active:scale-95"
              title="Refresh bills list"
            >
              <RotateCcw size={14} className={loading ? "animate-spin text-indigo-500" : ""} />
            </button>

            {/* Reset Active Filters */}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-all cursor-pointer shrink-0 active:scale-95"
                title="Reset all active filters"
              >
                <X size={14} />
              </button>
            )}

            {/* Add New Bill Button (Icon on small mobile, labeled on sm+) */}
            <button
              type="button"
              onClick={() => setIsCreateServiceBillOpen(true)}
              className="p-2 sm:px-3.5 sm:py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 active:from-indigo-800 active:to-blue-800 text-white rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95 whitespace-nowrap"
              title="Record New Job Work or Service Bill"
            >
              <Plus size={16} />
              <span className="hidden sm:inline font-bold text-xs">Add New Bill</span>
            </button>
          </div>
        </div>

        {/* Auxiliary Custom Date Range Strip (only when Custom Range is picked) */}
        {activeDatePreset === 'custom' && (
          <div className="w-full p-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-1.5 max-w-full overflow-hidden animate-in fade-in duration-150">
            <span className="text-[10px] text-slate-400 font-bold uppercase shrink-0">From</span>
            <input
              type="date"
              value={startDate}
              onChange={(e) => onDateChange(e.target.value, endDate)}
              className="flex-1 min-w-0 h-7 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <span className="text-[10px] text-slate-400 font-bold uppercase shrink-0">To</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => onDateChange(startDate, e.target.value)}
              className="flex-1 min-w-0 h-7 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-indigo-500"
            />
            <button
              type="button"
              onClick={() => {
                setIsCustomDateMode(false);
                onDateChange('', '');
              }}
              className="p-1 text-slate-400 hover:text-rose-500 cursor-pointer active:scale-95 shrink-0"
              title="Clear date range"
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>

      {/* Mobile Card List View (< md) */}
      <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pb-6 md:hidden">
        {loading ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 border border-slate-200/80 dark:border-slate-800 text-center text-slate-400">
            <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-indigo-500" />
            <span className="text-xs font-semibold">Loading Purchase Bills...</span>
          </div>
        ) : displayedBills.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-8 border border-slate-200/80 dark:border-slate-800 text-center text-slate-400">
            <Package size={32} className="mx-auto mb-2 text-slate-300 dark:text-slate-700" />
            <div className="text-sm font-bold text-slate-600 dark:text-slate-300">No Purchase Bills found</div>
            <div className="text-xs text-slate-400 mt-1">
              Click <strong>"Sync GRNs"</strong> to import commercial GRNs or adjust your filter.
            </div>
          </div>
        ) : (
          paginatedBills.map((bill, index) => {
            const isExpanded = Boolean(expandedCardBillIds[bill._id]);
            const itemsCount = bill.items?.length || 0;
            const firstItem = bill.items?.[0];

            return (
              <div
                key={bill._id || index}
                className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 shadow-2xs space-y-3 transition-all"
              >
                {/* 1. Header Row: Bill # & Type / Payment Status */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 text-xs sm:text-sm">
                        {bill.billNumber}
                      </span>
                      <span className="text-[11px] text-slate-400 font-medium">
                        • {new Date(bill.date).toLocaleDateString()}
                      </span>
                    </div>

                    {/* Reference Chips */}
                    <div className="flex items-center gap-1.5 flex-wrap mt-1">
                      {bill.grnNumber && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                          GRN: {bill.grnNumber}
                        </span>
                      )}
                      {bill.jobWorkChallanNumber && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          DC: {bill.jobWorkChallanNumber}
                        </span>
                      )}
                      {bill.supplierInvoiceNumber && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono text-slate-500 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                          Inv: {bill.supplierInvoiceNumber}
                        </span>
                      )}
                      {bill.poNumber && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800">
                          PO: {bill.poNumber}
                        </span>
                      )}
                      {(() => {
                        const mrpVal = getResolvedBillMrp(bill);
                        const mrpDisplay = getResolvedBillMrpDisplay(bill);
                        return mrpVal ? (
                          <button
                            type="button"
                            onClick={() => handleOpenLinkMrp(bill)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 cursor-pointer max-w-[180px]"
                            title={`Linked to ${mrpDisplay} — click to change or unlink`}
                          >
                            <Link2 size={9} className="shrink-0" />
                            <span className="truncate">{mrpDisplay}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleOpenLinkMrp(bill)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold text-slate-500 hover:text-indigo-700 border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer"
                            title="Link MRP Plan"
                          >
                            <Link2 size={9} />
                            <span>Link MRP</span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Badges on right */}
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {/* Bill Type Badge */}
                    {bill.billType === 'job-work-service' ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        ⚙️ Job Work
                      </span>
                    ) : bill.billType === 'other-service' ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                        🛠️ Service
                      </span>
                    ) : (
                      <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                        📦 {bill.grnCategory?.toUpperCase() || 'RM'}
                      </span>
                    )}

                    {/* Payment Status Pill */}
                    <button
                      type="button"
                      onClick={() => handleRecordPaymentClick(bill)}
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full cursor-pointer hover:opacity-85 transition-opacity ${
                        bill.paymentStatus === 'Paid'
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                          : bill.paymentStatus === 'Partially Paid'
                          ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'
                          : bill.paymentStatus === 'Overdue'
                          ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300'
                          : 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                      title="Update payment status"
                    >
                      {bill.paymentStatus}
                    </button>

                    {/* Approval Badge */}
                    {isBillApproved(bill) ? (
                      <span
                        className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                        title={`Approved by ${bill.approvedByName || 'Authorized Approver'}${bill.approvedAt ? ` on ${new Date(bill.approvedAt).toLocaleString()}` : ''}`}
                      >
                        <ShieldCheck size={10} />
                        <span>Approved</span>
                      </span>
                    ) : isApprovalRequired(getBillApprovalDocType(bill)) ? (
                      <span
                        className="inline-flex items-center gap-0.5 text-[9.5px] font-bold px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                        title={`Pending approval by ${getApproverDisplay(getBillApprovalDocType(bill))}`}
                      >
                        <Clock size={10} />
                        <span>Pending Approval</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* 2. Supplier / Vendor info */}
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block">Supplier</span>
                  <div className="font-bold text-slate-800 dark:text-slate-100 text-xs sm:text-sm">
                    {bill.vendorName}
                  </div>
                  {bill.vendorGst && (
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                      GSTIN: {bill.vendorGst}
                    </div>
                  )}
                </div>

                {/* 3. Items / Services Section (AGENTS.md Rule 1) */}
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-750 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    <span>Item Details ({itemsCount})</span>
                    {itemsCount > 1 && (
                      <button
                        type="button"
                        onClick={() => toggleCardItems(bill._id)}
                        className="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-0.5 cursor-pointer lowercase"
                      >
                        <span>{isExpanded ? "collapse" : `+${itemsCount - 1} more`}</span>
                        {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                      </button>
                    )}
                  </div>

                  {firstItem ? (
                    <div>
                      <div className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200">
                        {firstItem.serviceName || firstItem.materialName || 'Service / Item'}
                      </div>
                      {firstItem.description && (
                        <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                          📝 {firstItem.description}
                        </div>
                      )}
                      <div className="flex items-center justify-between mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                        <span>
                          {firstItem.quantity} {firstItem.unit || 'PCS'} @ ₹{Number(firstItem.rate || 0).toFixed(2)}
                        </span>
                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                          ₹{Number(firstItem.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-xs text-slate-400 italic">No items recorded</div>
                  )}

                  {/* Accordion for additional items */}
                  {isExpanded && itemsCount > 1 && (
                    <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/80 space-y-2 animate-in fade-in duration-150">
                      {bill.items.slice(1).map((item, itmIdx) => (
                        <div key={itmIdx} className="pt-1.5 border-t border-dashed border-slate-200 dark:border-slate-700 first:border-0 first:pt-0">
                          <div className="font-bold text-xs text-slate-800 dark:text-slate-200">
                            {item.serviceName || item.materialName || 'Service / Item'}
                          </div>
                          {item.description && (
                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                              📝 {item.description}
                            </div>
                          )}
                          <div className="flex items-center justify-between mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            <span>
                              {item.quantity} {item.unit || 'PCS'} @ ₹{Number(item.rate || 0).toFixed(2)}
                            </span>
                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                              ₹{Number(item.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 4. Financial Summary Grid */}
                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-750 text-xs">
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Bill Amount</span>
                    <span className="font-mono font-black text-slate-900 dark:text-slate-100 text-xs sm:text-sm">
                      ₹{Number(bill.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Paid</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-xs sm:text-sm">
                      ₹{Number(bill.paidAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Remaining Balance</span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400 text-xs sm:text-sm">
                      ₹{Number(bill.balanceAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 font-bold uppercase block">Due Status</span>
                    <div>{getDueDaysText(bill.dueDate, bill.paymentStatus) || <span className="text-slate-400 text-[10px]">-</span>}</div>
                  </div>
                </div>

                {/* 5. Bottom Action Buttons (View, Approve, Pay, Edit, Delete with Time-Lock) */}
                {(() => {
                  const entityKey = getBillEntityKey(bill);
                  const editLocked = isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'edit');
                  const deleteLocked = isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'delete');
                  const approvalDocType = getBillApprovalDocType(bill);
                  const approvalNeeded = isApprovalRequired(approvalDocType) && !isBillApproved(bill);
                  const userCanApprove = canUserApprove(approvalDocType, currentUser, currentUserType);
                  return (
                    <div className="flex items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() => setSelectedBillForDetail(bill)}
                        className="flex-1 py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-95"
                      >
                        <Eye size={14} className="text-slate-500" />
                        <span>View</span>
                      </button>

                      {approvalNeeded && (
                        <button
                          type="button"
                          disabled={approvingBillId === bill._id}
                          onClick={() => handleApproveBill(bill)}
                          className={`p-2 rounded-xl border transition-all cursor-pointer active:scale-95 shrink-0 disabled:opacity-50 ${
                            userCanApprove
                              ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                          }`}
                          title={
                            userCanApprove
                              ? 'Approve Bill'
                              : `Ask ${getApproverDisplay(approvalDocType)} to approve`
                          }
                        >
                          <ShieldCheck size={14} />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRecordPaymentClick(bill)}
                        className={`flex-1 py-2 px-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95 ${
                          approvalNeeded
                            ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700'
                            : 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white'
                        }`}
                        title={approvalNeeded ? `Approval required by ${getApproverDisplay(approvalDocType)} before payment` : 'Record Payment'}
                      >
                        {approvalNeeded ? <Lock size={13} /> : <CreditCard size={14} />}
                        <span>Pay</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleEditBillClick(bill)}
                        className={`p-2 rounded-xl border transition-all cursor-pointer active:scale-95 shrink-0 ${
                          editLocked
                            ? 'bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-800/60 dark:text-slate-600 dark:border-slate-800'
                            : 'bg-amber-50 hover:bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900'
                        }`}
                        title={
                          editLocked
                            ? 'Edit locked by Master Time-Lock Policy'
                            : `Edit Bill (${formatRemainingTime(bill.createdAt || bill.date, entityKey, 'edit')})`
                        }
                      >
                        {editLocked ? <Lock size={14} /> : <Pencil size={14} />}
                      </button>

                      <button
                        type="button"
                        disabled={deletingBillId === bill._id}
                        onClick={() => handleDeleteBillClick(bill)}
                        className={`p-2 rounded-xl border transition-all cursor-pointer active:scale-95 shrink-0 disabled:opacity-50 ${
                          deleteLocked
                            ? 'bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-800/60 dark:text-slate-600 dark:border-slate-800'
                            : 'bg-rose-50 hover:bg-rose-100 text-rose-600 border-rose-200 dark:bg-rose-950/50 dark:text-rose-400 dark:border-rose-900'
                        }`}
                        title={
                          deleteLocked
                            ? 'Delete locked by Master Time-Lock Policy'
                            : `Delete Bill (${formatRemainingTime(bill.createdAt || bill.date, entityKey, 'delete')})`
                        }
                      >
                        {deleteLocked ? <Lock size={14} /> : <Trash2 size={14} />}
                      </button>
                    </div>
                  );
                })()}
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table Section: Single Scrollable List with Sticky Column & Row Headers (>= md) */}
      <div className="hidden md:flex flex-col flex-1 min-h-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs overflow-hidden">
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 shadow-2xs border-b border-slate-200 dark:border-slate-700">
              <tr className="text-slate-600 dark:text-slate-400 text-[11px] font-bold uppercase tracking-wider">
                <th className="py-3 px-3 w-10 text-center">#</th>
                <th className="py-3 px-3 min-w-[140px] sticky top-0 left-0 z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200/80 dark:border-slate-700/80">
                  <ColumnFilter
                    column="billNumber"
                    title="Bill # & Date"
                    data={bills}
                    currentFilters={colFilters['billNumber'] || []}
                    onFilterChange={(vals) => handleColFilterChange('billNumber', vals)}
                    getValue={(b: PurchaseBill) => b.billNumber || '-'}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 min-w-[180px]">
                  <ColumnFilter
                    column="vendorName"
                    title="Supplier / Vendor"
                    data={bills}
                    currentFilters={colFilters['vendorName'] || []}
                    onFilterChange={(vals) => handleColFilterChange('vendorName', vals)}
                    getValue={(b: PurchaseBill) => b.vendorName || '-'}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-2.5 min-w-[125px] text-center">
                  <ColumnFilter
                    column="billType"
                    title="Bill Type"
                    data={bills}
                    currentFilters={colFilters['billType'] || []}
                    onFilterChange={(vals) => handleColFilterChange('billType', vals)}
                    getValue={(b: PurchaseBill) => getBillTypeFilterLabel(b)}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-2.5 min-w-[140px]">
                  <ColumnFilter
                    column="mrp"
                    title="MRP Plan"
                    data={bills}
                    currentFilters={colFilters['mrp'] || []}
                    onFilterChange={(vals) => handleColFilterChange('mrp', vals)}
                    getValue={(b: PurchaseBill) => getResolvedBillMrpDisplay(b) || 'No MRP'}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 min-w-[220px]">
                  <ColumnFilter
                    column="itemName"
                    title="Item Name & Description"
                    data={bills}
                    currentFilters={colFilters['itemName'] || []}
                    onFilterChange={(vals) => handleColFilterChange('itemName', vals)}
                    getValue={(b: PurchaseBill) => getFirstItemLabel(b)}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 w-36 text-right">
                  <ColumnFilter
                    column="grandTotal"
                    title="Bill Amount (₹)"
                    data={bills}
                    currentFilters={colFilters['grandTotal'] || []}
                    onFilterChange={(vals) => handleColFilterChange('grandTotal', vals)}
                    getValue={(b: PurchaseBill) => `₹${Number(b.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 w-36 text-center">
                  <ColumnFilter
                    column="paymentTerms"
                    title="Terms & Due Date"
                    data={bills}
                    currentFilters={colFilters['paymentTerms'] || []}
                    onFilterChange={(vals) => handleColFilterChange('paymentTerms', vals)}
                    getValue={(b: PurchaseBill) => b.paymentTerms || `${b.creditDays || 30} Days Net`}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 w-32 text-right">Paid / Balance</th>
                <th className="py-3 px-3 w-32 text-center">
                  <ColumnFilter
                    column="paymentStatus"
                    title="Payment Status"
                    data={bills}
                    currentFilters={colFilters['paymentStatus'] || []}
                    onFilterChange={(vals) => handleColFilterChange('paymentStatus', vals)}
                    getValue={(b: PurchaseBill) => b.paymentStatus || 'Unpaid'}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 w-36 text-center">
                  <ColumnFilter
                    column="approvalStatus"
                    title="Approval Status"
                    data={bills}
                    currentFilters={colFilters['approvalStatus'] || []}
                    onFilterChange={(vals) => handleColFilterChange('approvalStatus', vals)}
                    getValue={(b: PurchaseBill) => getApprovalStatusFilterLabel(b)}
                    sortConfig={tableSortConfig}
                    onSortChange={handleTableSortChange}
                  />
                </th>
                <th className="py-3 px-3 w-28 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-slate-400">
                    <RefreshCw size={24} className="animate-spin mx-auto mb-2 text-indigo-500" />
                    <span>Loading Purchase Bills...</span>
                  </td>
                </tr>
              ) : displayedBills.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-slate-400">
                    <Package size={32} className="mx-auto mb-2 text-slate-300 dark:text-slate-700" />
                    <div className="text-sm font-bold text-slate-600 dark:text-slate-300">No Purchase Bills found</div>
                    <div className="text-xs text-slate-400 mt-1">
                      Adjust your column filter, date range, or search term.
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedBills.map((bill, index) => {
                  const itemsCount = bill.items?.length || 0;
                  const firstItem = bill.items?.[0];

                  return (
                    <tr key={bill._id} className="hover:bg-indigo-50/20 dark:hover:bg-indigo-950/20 transition-colors">
                      {/* Index */}
                      <td className="py-3 px-3 text-center text-slate-400 font-bold">{index + 1}</td>

                      {/* Bill # & Date */}
                      <td className="py-3 px-3 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800">
                        <div className="font-mono font-bold text-indigo-600 dark:text-indigo-400 text-xs">
                          {bill.billNumber}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {new Date(bill.date).toLocaleDateString()}
                        </div>
                        {bill.grnNumber && (
                          <div className="text-[10px] font-mono font-medium text-slate-500 mt-0.5 flex items-center gap-1">
                            <span>GRN:</span>
                            <span className="font-bold text-slate-700 dark:text-slate-300">{bill.grnNumber}</span>
                          </div>
                        )}
                        {bill.supplierInvoiceNumber && (
                          <div className="text-[10px] text-slate-400 mt-0.5 font-mono">
                            Inv: {bill.supplierInvoiceNumber}
                          </div>
                        )}
                      </td>

                      {/* Vendor */}
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-800 dark:text-slate-100">
                          {bill.vendorName}
                        </div>
                        {bill.vendorGst && (
                          <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                            GST: {bill.vendorGst}
                          </div>
                        )}
                        {bill.poNumber && (
                          <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium mt-0.5">
                            PO: {bill.poNumber}
                          </div>
                        )}
                      </td>

                      {/* Bill Type (with RM / BO / Consumable badge for Purchase Bills) */}
                      <td className="py-3 px-2.5 text-center">
                        {bill.billType === 'job-work-service' ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
                              Job Work Bill
                            </span>
                            {bill.jobWorkChallanNumber && (
                              <div className="font-mono text-[9px] text-slate-500 truncate max-w-[110px]">
                                {bill.jobWorkChallanNumber}
                              </div>
                            )}
                          </div>
                        ) : bill.billType === 'other-service' ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 whitespace-nowrap">
                              Service Bill
                            </span>
                            {bill.serviceCategory && (
                              <div className="text-[9px] text-slate-500 truncate max-w-[110px]">
                                {bill.serviceCategory}
                              </div>
                            )}
                          </div>
                        ) : (() => {
                          const rawCat = String(bill.grnCategory || 'rm').toLowerCase();
                          const isBo = rawCat === 'bo' || rawCat.includes('bought');
                          const isConsumable = rawCat.includes('consumable');
                          return (
                            <div className="flex flex-col items-center gap-1">
                              <span className="text-[10.5px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                                Purchase Bill
                              </span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap ${
                                isBo
                                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                                  : isConsumable
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                                  : 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
                              }`}>
                                {isBo ? 'BO' : isConsumable ? 'Consumable' : 'RM'}
                              </span>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Dedicated MRP Plan Column with Quick Link Button */}
                      <td className="py-3 px-2.5">
                        {(() => {
                          const currentMrp = getResolvedBillMrp(bill);
                          const currentMrpDisplay = getResolvedBillMrpDisplay(bill);
                          return currentMrp ? (
                            <button
                              type="button"
                              onClick={() => handleOpenLinkMrp(bill)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800 transition-colors cursor-pointer group shadow-2xs max-w-[195px]"
                              title={`Linked to ${currentMrpDisplay} — click to change or unlink`}
                            >
                              <Link2 size={11} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                              <span className="truncate">{currentMrpDisplay}</span>
                              <Pencil size={10} className="opacity-0 group-hover:opacity-100 transition-opacity text-indigo-500 shrink-0" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleOpenLinkMrp(bill)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-300 dark:hover:bg-indigo-950/40 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-300 transition-colors cursor-pointer whitespace-nowrap"
                              title="Link this Purchase Bill to an MRP Plan"
                            >
                              <Link2 size={11} />
                              <span>Link MRP</span>
                            </button>
                          );
                        })()}
                      </td>

                      {/* Item Name & Technical Description per AGENTS.md */}
                      <td className="py-3 px-3">
                        {firstItem ? (
                          <div>
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {firstItem.serviceName || firstItem.materialName || 'Service / Item'}
                            </div>
                            {firstItem.description && (
                              <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                📝 {firstItem.description}
                              </div>
                            )}
                            {firstItem.sacCode && (
                              <div className="text-[9.5px] font-mono text-slate-400 mt-0.5">
                                SAC: {firstItem.sacCode}
                              </div>
                            )}
                            {itemsCount > 1 && (
                              <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1">
                                + {itemsCount - 1} more item{itemsCount > 2 ? 's' : ''}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No items</span>
                        )}
                      </td>

                      {/* Bill Amount */}
                      <td className="py-3 px-3 text-right">
                        <div className="font-mono font-black text-slate-900 dark:text-slate-100 text-xs">
                          ₹{Number(bill.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        {bill.tdsApplicable && Number(bill.tdsAmount || 0) > 0 && (
                          <div className="text-[9.5px] text-rose-500 font-semibold mt-0.5" title={`TDS deducted under ${bill.tdsSection || '194C'}`}>
                            TDS: -₹{Number(bill.tdsAmount).toFixed(2)}
                          </div>
                        )}
                        {bill.netPayableAmount !== undefined && Number(bill.netPayableAmount) > 0 && bill.netPayableAmount !== bill.grandTotal && (
                          <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold font-mono">
                            Net: ₹{Number(bill.netPayableAmount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                        )}
                        {(Number(bill.transportationCharges || 0) > 0 || Number(bill.packingCharges || 0) > 0) && (
                          <div className="text-[9.5px] text-slate-400 mt-0.5" title="Additional charges included">
                            Incl. 🚚₹{bill.transportationCharges || 0} 📦₹{bill.packingCharges || 0}
                          </div>
                        )}
                      </td>

                      {/* Terms & Due Date */}
                      <td className="py-3 px-3 text-center">
                        <div className="font-semibold text-slate-700 dark:text-slate-300 text-xs">
                          {bill.paymentTerms || `${bill.creditDays || 30} Days Net`}
                        </div>
                        {bill.dueDate && (
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {new Date(bill.dueDate).toLocaleDateString()}
                          </div>
                        )}
                        <div className="mt-0.5">
                          {getDueDaysText(bill.dueDate, bill.paymentStatus)}
                        </div>
                      </td>

                      {/* Paid / Balance */}
                      <td className="py-3 px-3 text-right">
                        <div className="text-emerald-600 dark:text-emerald-400 font-bold font-mono">
                          ₹{Number(bill.paidAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                        <div className="text-rose-600 dark:text-rose-400 font-mono text-[11px] mt-0.5 font-bold">
                          Bal: ₹{Number(bill.balanceAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </div>
                      </td>

                      {/* Payment Status */}
                      <td className="py-3 px-3 text-center">
                        <button
                          onClick={() => handleRecordPaymentClick(bill)}
                          className={`text-[10px] font-bold px-2.5 py-1 rounded-full cursor-pointer hover:opacity-85 transition-opacity ${
                            bill.paymentStatus === 'Paid'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300'
                              : bill.paymentStatus === 'Partially Paid'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300'
                              : bill.paymentStatus === 'Overdue'
                              ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300'
                              : 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title={isBillPaymentLockedByApproval(bill) ? `Approval required by ${getApproverDisplay(getBillApprovalDocType(bill))} before recording payment` : 'Click to record payment or update terms'}
                        >
                          {bill.paymentStatus}
                        </button>
                        {bill.comments && bill.comments.length > 0 && (
                          <div
                            onClick={() => setSelectedBillForDetail(bill)}
                            className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold mt-1 flex items-center justify-center gap-1 cursor-pointer hover:underline"
                            title="Notes/Comments available"
                          >
                            <MessageSquare size={10} />
                            <span>{bill.comments.length} note{bill.comments.length > 1 ? 's' : ''}</span>
                          </div>
                        )}
                      </td>

                      {/* Approval Status */}
                      <td className="py-3 px-3 text-center">
                        {(() => {
                          const docType = getBillApprovalDocType(bill);
                          const approved = isBillApproved(bill);
                          const required = isApprovalRequired(docType);
                          if (approved) {
                            return (
                              <div className="flex flex-col items-center gap-0.5">
                                <span
                                  className="inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap"
                                  title={`Approved by ${bill.approvedByName || 'Authorized Approver'}${bill.approvedAt ? ` on ${new Date(bill.approvedAt).toLocaleString()}` : ''}`}
                                >
                                  <ShieldCheck size={11} />
                                  <span>Approved</span>
                                </span>
                                {bill.approvedByName && (
                                  <span className="text-[9.5px] text-slate-500 dark:text-slate-400 truncate max-w-[115px]" title={bill.approvedByName}>
                                    by {bill.approvedByName}
                                  </span>
                                )}
                              </div>
                            );
                          }
                          if (required) {
                            const userCanApprove = canUserApprove(docType, currentUser, currentUserType);
                            return (
                              <div className="flex flex-col items-center gap-0.5">
                                <button
                                  type="button"
                                  disabled={approvingBillId === bill._id}
                                  onClick={() => handleApproveBill(bill)}
                                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2.5 py-0.5 rounded-full border whitespace-nowrap transition-all cursor-pointer disabled:opacity-50 ${
                                    userCanApprove
                                      ? 'bg-amber-50 hover:bg-emerald-50 text-amber-700 hover:text-emerald-700 border-amber-200 hover:border-emerald-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                                      : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                                  }`}
                                  title={
                                    userCanApprove
                                      ? 'Click to approve this bill'
                                      : `Pending approval by ${getApproverDisplay(docType)}`
                                  }
                                >
                                  <Clock size={10} />
                                  <span>Pending Approval</span>
                                </button>
                                <span className="text-[9.5px] text-slate-400 truncate max-w-[115px]" title={`Approver: ${getApproverDisplay(docType)}`}>
                                  {getApproverDisplay(docType)}
                                </span>
                              </div>
                            );
                          }
                          return (
                            <span className="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                              Not Required
                            </span>
                          );
                        })()}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-3 text-center">
                        {(() => {
                          const entityKey = getBillEntityKey(bill);
                          const editLocked = isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'edit');
                          const deleteLocked = isTimeLockExpired(bill.createdAt || bill.date, entityKey, 'delete');
                          const approvalDocType = getBillApprovalDocType(bill);
                          const approvalNeeded = isApprovalRequired(approvalDocType) && !isBillApproved(bill);
                          const userCanApprove = canUserApprove(approvalDocType, currentUser, currentUserType);
                          return (
                            <div className="flex items-center justify-center gap-1">
                              <button
                                onClick={() => setSelectedBillForDetail(bill)}
                                className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 rounded-lg transition-colors cursor-pointer"
                                title="View Full Details"
                              >
                                <Eye size={15} />
                              </button>
                              {approvalNeeded && (
                                <button
                                  disabled={approvingBillId === bill._id}
                                  onClick={() => handleApproveBill(bill)}
                                  className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                                    userCanApprove
                                      ? 'text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/60'
                                      : 'text-amber-500 hover:text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/60'
                                  }`}
                                  title={
                                    userCanApprove
                                      ? 'Approve Bill'
                                      : `Approval required by ${getApproverDisplay(approvalDocType)}`
                                  }
                                >
                                  <ShieldCheck size={15} />
                                </button>
                              )}
                              <button
                                onClick={() => handleRecordPaymentClick(bill)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                  approvalNeeded
                                    ? 'text-slate-300 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    : 'text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60'
                                }`}
                                title={
                                  approvalNeeded
                                    ? `Payment locked until approved by ${getApproverDisplay(approvalDocType)}`
                                    : 'Record Payment / Terms'
                                }
                              >
                                {approvalNeeded ? <Lock size={14} /> : <CreditCard size={15} />}
                              </button>
                              <button
                                onClick={() => handleEditBillClick(bill)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                  editLocked
                                    ? 'text-slate-300 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    : 'text-amber-600 hover:text-amber-800 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/60'
                                }`}
                                title={
                                  editLocked
                                    ? 'Edit locked by Master Time-Lock Policy'
                                    : `Edit Bill (${formatRemainingTime(bill.createdAt || bill.date, entityKey, 'edit')})`
                                }
                              >
                                {editLocked ? <Lock size={14} /> : <Pencil size={14} />}
                              </button>
                              <button
                                disabled={deletingBillId === bill._id}
                                onClick={() => handleDeleteBillClick(bill)}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                                  deleteLocked
                                    ? 'text-slate-300 dark:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800'
                                    : 'text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60'
                                }`}
                                title={
                                  deleteLocked
                                    ? 'Delete locked by Master Time-Lock Policy'
                                    : `Delete Bill (${formatRemainingTime(bill.createdAt || bill.date, entityKey, 'delete')})`
                                }
                              >
                                {deleteLocked ? <Lock size={14} /> : <Trash2 size={14} />}
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 50-Row Default Pagination Bar (Desktop & Mobile) */}
      {!loading && displayedBills.length > 0 && (
        <div className="rounded-2xl overflow-hidden border border-slate-200/80 dark:border-slate-800 shadow-2xs">
          <TablePaginationBar
            currentPage={currentPage}
            pageSize={pageSize}
            totalItems={displayedBills.length}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
            itemLabel="bills"
          />
        </div>
      )}

      {/* Record Payment & Terms Modal */}
      {selectedBillForPayment && (
        <RecordPaymentModal
          bill={selectedBillForPayment}
          isOpen={Boolean(selectedBillForPayment)}
          onClose={() => setSelectedBillForPayment(null)}
          onSuccess={() => {
            setSelectedBillForPayment(null);
            onRefresh();
          }}
        />
      )}

      {/* Bill Detail Modal */}
      {selectedBillForDetail && (
        <PurchaseBillDetailModal
          bill={selectedBillForDetail}
          isOpen={Boolean(selectedBillForDetail)}
          onClose={() => setSelectedBillForDetail(null)}
          onRefresh={onRefresh}
          onOpenRecordPayment={() => {
            const targetBill = selectedBillForDetail;
            setSelectedBillForDetail(null);
            handleRecordPaymentClick(targetBill);
          }}
        />
      )}

      {/* Edit Purchase Bill Modal */}
      {selectedBillForEdit && (
        <EditPurchaseBillModal
          bill={selectedBillForEdit}
          onClose={() => setSelectedBillForEdit(null)}
          onSuccess={() => {
            showSuccessToast(`Purchase Bill ${selectedBillForEdit.billNumber} updated successfully`);
            setSelectedBillForEdit(null);
            onRefresh();
          }}
        />
      )}

      {/* Link MRP Plan Modal */}
      {linkingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="relative w-full max-w-lg flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25">
                  <Link2 size={16} />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Link MRP Plan to Bill
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {linkingBill.billNumber} • {linkingBill.vendorName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLinkingBill(null)}
                className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Select MRP Demand Plan
                </label>
                {isLoadingMrpPlans ? (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
                    <Loader2 size={14} className="animate-spin text-indigo-600" />
                    <span>Loading MRP Plans...</span>
                  </div>
                ) : (
                  <SearchableSelect
                    options={mrpPlanOptions}
                    value={linkingMrpPlanId || linkingMrpNumber}
                    onChange={(val) => {
                      const matched = mrpPlanOptions.find((o) => o.value === val || o.mrpNumber === val);
                      if (matched) {
                        setLinkingMrpPlanId(matched.planId || matched.value);
                        setLinkingMrpNumber(matched.mrpNumber || matched.label.split('•')[0].trim());
                      } else {
                        setLinkingMrpPlanId('');
                        setLinkingMrpNumber(val);
                      }
                    }}
                    placeholder="Search MRP Plan by number or customer..."
                  />
                )}
              </div>

              {getResolvedBillMrp(linkingBill) && (
                <div className="flex items-center justify-between p-3 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs">
                  <span className="font-semibold text-amber-800 dark:text-amber-200">
                    Currently linked: <strong className="font-mono">{getResolvedBillMrp(linkingBill)}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={isSavingLinkMrp}
                    onClick={handleUnlinkMrp}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 font-bold hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Link2Off size={12} />
                    <span>Unlink</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
              <button
                type="button"
                onClick={() => setLinkingBill(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingLinkMrp || !linkingMrpNumber.trim()}
                onClick={handleSaveLinkMrp}
                className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSavingLinkMrp ? <Loader2 size={14} className="animate-spin" /> : <Link2 size={14} />}
                <span>Save MRP Link</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Bill Modal (Purchase / Job Work / Service with PO Linking) */}
      {isCreateServiceBillOpen && (
        <CreateServiceBillModal
          isOpen={isCreateServiceBillOpen}
          onClose={() => setIsCreateServiceBillOpen(false)}
          onSuccess={() => {
            setIsCreateServiceBillOpen(false);
            onRefresh();
          }}
          vendors={vendors}
          defaultBillType={
            selectedBillTypes.length === 1 &&
            (selectedBillTypes[0] === 'material' ||
              selectedBillTypes[0] === 'job-work-service' ||
              selectedBillTypes[0] === 'other-service')
              ? (selectedBillTypes[0] as 'material' | 'job-work-service' | 'other-service')
              : 'material'
          }
        />
      )}
    </div>
  );
}
