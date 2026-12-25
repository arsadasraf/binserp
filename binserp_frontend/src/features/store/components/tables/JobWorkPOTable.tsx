"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  Search, Plus, Filter, Calendar, Download, Eye, Edit2, Trash2, 
  Truck, CheckCircle2, Clock, AlertCircle, Wrench, RefreshCw, 
  ExternalLink, Layers, ArrowUpRight, IndianRupee, FileText,
  LayoutDashboard, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, RotateCcw,
  MessageSquare, Send, User, X, History, Building2, ShieldCheck
} from 'lucide-react';
import { ItemNameAndDescription } from '@/src/utils/itemDisplayHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { getFinancialYearOptions, getFinancialYearYmdRange } from '@/src/utils/financialYearHelper';
import { generateDocument } from '@/src/utils/documentHelper';
import { API_BASE_URL } from '@/src/utils/config';
import JobWorkPOModal from '../modals/JobWorkPOModal';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import { showDestructiveConfirm, showSuccessToast, showErrorDialog, showWarningDialog } from '@/src/features/store/utils/storeDialogHelper';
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

const formatNoteTime = (d?: string | Date): string => {
  if (!d) return '';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return '';
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
};

type ExcelColKey = 'poNumber' | 'vendor' | 'process' | 'items' | 'progress' | 'total' | 'status';

interface JobWorkPOTableProps {
  data: any[];
  vendors?: any[];
  materials?: any[];
  inHouseItems?: any[];
  rawMaterials?: any[];
  boughtOuts?: any[];
  consumables?: any[];
  inventoryList?: any[];
  mrpPlans?: any[];
  companyInfo?: any;
  loading: boolean;
  onRefresh: () => void;
  initialPoNumber?: string;
  autoOpenEdit?: boolean;
  onClearQueryParams?: () => void;
}

export default function JobWorkPOTable({
  data = [],
  vendors = [],
  materials = [],
  inHouseItems = [],
  rawMaterials = [],
  boughtOuts = [],
  consumables = [],
  companyInfo,
  loading,
  onRefresh,
  initialPoNumber = '',
  autoOpenEdit = false,
  onClearQueryParams
}: JobWorkPOTableProps) {
  const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';
  const { isTimeLockExpired, formatRemainingTime } = useTimeLockPolicy(token);
  const { isApprovalRequired, canUserApprove, getApproverDisplay } = useStoreApprovalSettings(token);

  const currentUser = useMemo(() => {
    try {
      const raw = typeof window !== 'undefined' ? localStorage.getItem('userInfo') : null;
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);
  const userType = useMemo(() => {
    return typeof window !== 'undefined' ? (localStorage.getItem('userType') || 'user') : 'user';
  }, []);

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

  // Excel Column Filter States (one per column)
  const [tableDropdownCol, setTableDropdownCol] = useState<ExcelColKey | null>(null);
  const [tableDropdownSearch, setTableDropdownSearch] = useState<string>('');
  const tableDropdownRef = useRef<HTMLDivElement | null>(null);

  const [selectedPoNumbers, setSelectedPoNumbers] = useState<string[]>([]);
  const [selectedExcelVendors, setSelectedExcelVendors] = useState<string[]>([]);
  const [selectedProcesses, setSelectedProcesses] = useState<string[]>([]);
  const [selectedItems, setSelectedItems] = useState<string[]>([]);
  const [selectedProgress, setSelectedProgress] = useState<string[]>([]);
  const [selectedTotals, setSelectedTotals] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);

  // Modal & Follow-Up / Status States
  const [isPOModalOpen, setIsPOModalOpen] = useState<boolean>(false);
  const [editingPO, setEditingPO] = useState<any | null>(null);
  const [selectedPoPreview, setSelectedPoPreview] = useState<any | null>(null);
  const [localFollowUpsMap, setLocalFollowUpsMap] = useState<Record<string, any[]>>({});
  const [newCommentText, setNewCommentText] = useState<string>('');
  const [newCommentCategory, setNewCommentCategory] = useState<string>('General');
  const [isSubmittingComment, setIsSubmittingComment] = useState<boolean>(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const autoOpenedPoRef = useRef<string>('');

  // When routed from Job Work Challan with ?poNumber=...&edit=true, filter to that PO and open Edit modal
  useEffect(() => {
    const targetPo = (initialPoNumber || '').trim();
    if (!targetPo) return;
    setSearchTerm(targetPo);
    if (autoOpenEdit && autoOpenedPoRef.current !== targetPo && Array.isArray(data) && data.length > 0) {
      const matched = data.find(
        (po) => String(po.poNumber || '').trim().toLowerCase() === targetPo.toLowerCase()
      );
      if (matched) {
        autoOpenedPoRef.current = targetPo;
        setEditingPO(matched);
        setIsPOModalOpen(true);
        if (onClearQueryParams) onClearQueryParams();
      }
    }
  }, [initialPoNumber, autoOpenEdit, data, onClearQueryParams]);

  // Close Excel filter dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (tableDropdownRef.current && !tableDropdownRef.current.contains(e.target as Node)) {
        setTableDropdownCol(null);
        setTableDropdownSearch('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Helper to extract display values per column for a PO row
  const getPoColValues = (po: any, colKey: ExcelColKey): string[] => {
    switch (colKey) {
      case 'poNumber': {
        const vals = [po.poNumber || '-'];
        if (po.challanNumber) vals.push(`DC: ${po.challanNumber}`);
        return vals;
      }
      case 'vendor':
        return [po.vendorName || po.vendor?.name || 'Subcontractor'];
      case 'process':
        return [`${po.processType || 'Standard Job Work'} (SAC: ${po.sacCode || '9988'})`];
      case 'items': {
        const poItems = Array.isArray(po.items) ? po.items : [];
        if (poItems.length === 0) return ['No Items'];
        return poItems.map((it: any) => it.materialName || it.material?.name || 'Process Item');
      }
      case 'progress': {
        const poItems = Array.isArray(po.items) ? po.items : [];
        const totalOrd = poItems.reduce((acc: number, it: any) => acc + (Number(it.quantity) || 0), 0);
        const totalRec = poItems.reduce((acc: number, it: any) => acc + (Number(it.receivedQuantity) || 0), 0);
        return [`${totalRec} / ${totalOrd}`];
      }
      case 'total': {
        const amt = Number(po.grandTotal) || Number(po.totalAmount) || 0;
        return [`₹${amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`];
      }
      case 'status':
        return [po.status || 'Released'];
    }
  };

  // Unique values per column for Excel Filter
  const uniqueColValues = useMemo(() => {
    const map: Record<ExcelColKey, string[]> = {
      poNumber: [],
      vendor: [],
      process: [],
      items: [],
      progress: [],
      total: [],
      status: []
    };
    const sets: Record<ExcelColKey, Set<string>> = {
      poNumber: new Set(),
      vendor: new Set(),
      process: new Set(),
      items: new Set(),
      progress: new Set(),
      total: new Set(),
      status: new Set()
    };

    data.forEach(po => {
      (Object.keys(sets) as ExcelColKey[]).forEach(col => {
        getPoColValues(po, col).forEach(v => {
          if (v) sets[col].add(v);
        });
      });
    });

    (Object.keys(sets) as ExcelColKey[]).forEach(col => {
      map[col] = Array.from(sets[col]).sort((a, b) => a.localeCompare(b));
    });
    return map;
  }, [data]);

  const getSelectedForCol = (colKey: ExcelColKey): string[] => {
    switch (colKey) {
      case 'poNumber': return selectedPoNumbers;
      case 'vendor': return selectedExcelVendors;
      case 'process': return selectedProcesses;
      case 'items': return selectedItems;
      case 'progress': return selectedProgress;
      case 'total': return selectedTotals;
      case 'status': return selectedStatuses;
    }
  };

  const setSelectedForCol = (colKey: ExcelColKey, next: string[]) => {
    switch (colKey) {
      case 'poNumber': setSelectedPoNumbers(next); break;
      case 'vendor': setSelectedExcelVendors(next); break;
      case 'process': setSelectedProcesses(next); break;
      case 'items': setSelectedItems(next); break;
      case 'progress': setSelectedProgress(next); break;
      case 'total': setSelectedTotals(next); break;
      case 'status': setSelectedStatuses(next); break;
    }
  };

  const getValueCount = (colKey: ExcelColKey, val: string): number => {
    return data.filter(po => getPoColValues(po, colKey).includes(val)).length;
  };

  const handleToggleExcelValue = (colKey: ExcelColKey, val: string) => {
    const curr = getSelectedForCol(colKey);
    const next = curr.includes(val) ? curr.filter(v => v !== val) : [...curr, val];
    setSelectedForCol(colKey, next);
  };

  const handleSelectAllExcel = (colKey: ExcelColKey, allValues: string[]) => {
    const curr = getSelectedForCol(colKey);
    if (curr.length === allValues.length) {
      setSelectedForCol(colKey, []);
    } else {
      setSelectedForCol(colKey, [...allValues]);
    }
  };

  const handleClearAllExcelFilters = () => {
    setSelectedPoNumbers([]);
    setSelectedExcelVendors([]);
    setSelectedProcesses([]);
    setSelectedItems([]);
    setSelectedProgress([]);
    setSelectedTotals([]);
    setSelectedStatuses([]);
  };

  const hasAnyExcelFilter =
    selectedPoNumbers.length > 0 ||
    selectedExcelVendors.length > 0 ||
    selectedProcesses.length > 0 ||
    selectedItems.length > 0 ||
    selectedProgress.length > 0 ||
    selectedTotals.length > 0 ||
    selectedStatuses.length > 0;

  // Filtered Data
  const filteredData = useMemo(() => {
    return data.filter(po => {
      // Top-bar Status Filter
      if (statusFilter !== 'all' && (po.status || 'Released').toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }

      // Top-bar Vendor Filter
      if (vendorFilter !== 'all') {
        const vId = po.vendor?._id || po.vendor;
        if (vId !== vendorFilter) return false;
      }

      // Top-bar Date Range Filter (Default: Last 2 Months)
      if (startDate || endDate) {
        const rawDate = po.date || po.createdAt;
        if (!rawDate) return false;
        const poYmd = formatLocalYMD(new Date(rawDate));
        if (startDate && poYmd < startDate) return false;
        if (endDate && poYmd > endDate) return false;
      }

      // Excel Column Filters
      if (selectedPoNumbers.length > 0 && !getPoColValues(po, 'poNumber').some(v => selectedPoNumbers.includes(v))) {
        return false;
      }
      if (selectedExcelVendors.length > 0 && !getPoColValues(po, 'vendor').some(v => selectedExcelVendors.includes(v))) {
        return false;
      }
      if (selectedProcesses.length > 0 && !getPoColValues(po, 'process').some(v => selectedProcesses.includes(v))) {
        return false;
      }
      if (selectedItems.length > 0 && !getPoColValues(po, 'items').some(v => selectedItems.includes(v))) {
        return false;
      }
      if (selectedProgress.length > 0 && !getPoColValues(po, 'progress').some(v => selectedProgress.includes(v))) {
        return false;
      }
      if (selectedTotals.length > 0 && !getPoColValues(po, 'total').some(v => selectedTotals.includes(v))) {
        return false;
      }
      if (selectedStatuses.length > 0 && !getPoColValues(po, 'status').some(v => selectedStatuses.includes(v))) {
        return false;
      }

      // Search Term (Debounced, Space-free across poNumber, challanNumber, vendorName, processType, and items)
      if (debouncedSearch.trim()) {
        const vendorName = po.vendorName || po.vendor?.name || '';
        const itemNames = (po.items || []).map((it: any) => `${it.materialName || ''} ${it.description || ''}`).join(' ');
        const combined = `${po.poNumber || ''} ${po.challanNumber || ''} ${vendorName} ${po.processType || ''} ${po.sacCode || ''} ${itemNames}`;
        if (!isSpaceFreeMatch(combined, debouncedSearch)) {
          return false;
        }
      }

      return true;
    });
  }, [
    data,
    statusFilter,
    vendorFilter,
    startDate,
    endDate,
    debouncedSearch,
    selectedPoNumbers,
    selectedExcelVendors,
    selectedProcesses,
    selectedItems,
    selectedProgress,
    selectedTotals,
    selectedStatuses
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter, vendorFilter, startDate, endDate, debouncedSearch, selectedPoNumbers, selectedExcelVendors, selectedProcesses, selectedItems, selectedProgress, selectedTotals, selectedStatuses, pageSize]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredData.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedData = useMemo(() => {
    if (pageSize === 0) return filteredData;
    const start = (safePage - 1) * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, safePage, pageSize]);

  // Lazy Operational Metrics (calculated ONLY when Dashboard is opened, with Actual / Tax / Total breakdown over filteredData)
  const metrics = useMemo(() => {
    if (!showDashboard) return null;
    const totalPOs = filteredData.length;
    let releasedPOs = 0;
    let partiallyReceived = 0;
    let completedPOs = 0;
    let totalActualValue = 0;
    let totalTaxValue = 0;
    let totalOrderedValue = 0;
    let pendingActualValue = 0;
    let pendingTaxValue = 0;
    let totalPendingValue = 0;

    filteredData.forEach(po => {
      const st = (po.status || 'Released').toLowerCase();
      if (st === 'completed') completedPOs++;
      else if (st === 'partially received') partiallyReceived++;
      else releasedPOs++;

      const poTotal = Number(po.grandTotal || po.totalAmount || 0);
      const poTax = Number(po.taxAmount ?? po.totalTax ?? ((Number(po.cgstAmount || 0) + Number(po.sgstAmount || 0) + Number(po.igstAmount || 0)) || 0));
      const poActual = Math.max(0, poTotal - poTax);

      totalActualValue += poActual;
      totalTaxValue += poTax;
      totalOrderedValue += poTotal;

      // Item level pending ratio
      let pendingRatio = st === 'completed' || st === 'cancelled' ? 0 : 1;
      if (Array.isArray(po.items) && po.items.length > 0 && pendingRatio > 0) {
        let totalQtyVal = 0;
        let pendingQtyVal = 0;
        po.items.forEach((it: any) => {
          const qty = Number(it.quantity || 0);
          const recQty = Number(it.receivedQuantity || 0);
          const rate = Number(it.rate || 0) || 1;
          totalQtyVal += qty * rate;
          pendingQtyVal += Math.max(0, qty - recQty) * rate;
        });
        if (totalQtyVal > 0) {
          pendingRatio = Math.min(1, Math.max(0, pendingQtyVal / totalQtyVal));
        }
      }

      pendingActualValue += poActual * pendingRatio;
      pendingTaxValue += poTax * pendingRatio;
      totalPendingValue += poTotal * pendingRatio;
    });

    const round2 = (v: number) => Number(v.toFixed(2));
    return {
      totalPOs,
      releasedPOs,
      partiallyReceived,
      completedPOs,
      totalActualValue: round2(totalActualValue),
      totalTaxValue: round2(totalTaxValue),
      totalOrderedValue: round2(totalOrderedValue),
      pendingActualValue: round2(pendingActualValue),
      pendingTaxValue: round2(pendingTaxValue),
      totalPendingValue: round2(totalPendingValue),
    };
  }, [showDashboard, filteredData]);

    // Handle Edit PO with Time-Lock Guard
  const handleEdit = (po: any) => {
    if (isTimeLockExpired(po.createdAt, 'jobWorkPo')) {
      showErrorDialog('Time-Lock Expired', `The allowed edit window for Job Work PO ${po.poNumber} has expired.`);
      return;
    }
    setEditingPO(po);
    setIsPOModalOpen(true);
  };

  // Handle Delete PO with Time-Lock Guard
  const handleDelete = async (po: any) => {
    if (isTimeLockExpired(po.createdAt, 'jobWorkPo')) {
      showErrorDialog('Time-Lock Expired', `The allowed deletion window for Job Work PO ${po.poNumber} has expired.`);
      return;
    }
    const confirmed = await showDestructiveConfirm({
      title: `Delete Job Work PO ${po.poNumber}?`,
      text: "Are you sure you want to delete this Job Work Purchase Order? This action cannot be undone.",
      confirmButtonText: "Yes, Delete PO"
    });
    if (!confirmed) return;
    try {
      await apiDelete(`/api/purchase/po/${po._id}`, token);
      showSuccessToast("Job Work PO deleted successfully");
      onRefresh();
    } catch (err: any) {
      showErrorDialog("Error", err.message || "Failed to delete PO");
    }
  };

  // Open PO Preview Modal with latest local follow-ups merged
  const openPoPreview = (po: any) => {
    const poId = po._id || po.id;
    const mergedFollowUps = localFollowUpsMap[poId] || po.followUps || [];
    setSelectedPoPreview({ ...po, followUps: mergedFollowUps });
  };

  // Add Follow-Up Note (identical API & behavior to Outward PO)
  const handleAddFollowUp = async () => {
    if (!newCommentText.trim() || !selectedPoPreview) return;
    setIsSubmittingComment(true);
    try {
      const poId = selectedPoPreview._id || selectedPoPreview.id;
      let res = await fetch(`${API_BASE_URL}/api/purchase/po/${poId}/follow-up`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          comment: newCommentText.trim(),
          category: newCommentCategory
        })
      });

      if (!res.ok && res.status === 404) {
        res = await fetch(`${API_BASE_URL}/api/purchase/po/${poId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`
          },
          body: JSON.stringify({
            newFollowUp: {
              comment: newCommentText.trim(),
              category: newCommentCategory
            }
          })
        });
      }

      if (res.ok) {
        const json = await res.json();
        const payload = json.data || json;
        const authorName = currentUser?.name || currentUser?.username || 'You';
        const newEntry = payload?.newFollowUp || {
          comment: newCommentText.trim(),
          category: newCommentCategory,
          author: authorName,
          createdAt: new Date().toISOString()
        };
        const newFollowUpsList = payload?.followUps || [...(selectedPoPreview?.followUps || []), newEntry];

        setSelectedPoPreview((prev: any) => prev ? ({ ...prev, followUps: newFollowUpsList }) : null);
        setLocalFollowUpsMap(prev => ({ ...prev, [poId]: newFollowUpsList }));
        setNewCommentText('');
        showSuccessToast('Follow-up note added');
      } else {
        const errJson = await res.json().catch(() => ({}));
        await showErrorDialog('Error', errJson.message || 'Failed to add follow-up note.');
      }
    } catch (e) {
      console.error('Failed to add follow-up:', e);
      await showErrorDialog('Error', 'Error posting follow-up note.');
    } finally {
      setIsSubmittingComment(false);
    }
  };

  // Manual Inline Status Change (identical to Outward PO)
  const handleUpdateStatus = async (poId: string, newStatus: string) => {
    if (newStatus === 'Approved' && isApprovalRequired('jobWorkPo')) {
      if (!canUserApprove('jobWorkPo', currentUser, userType)) {
        const approverListStr = getApproverDisplay('jobWorkPo');
        await showWarningDialog(
          'Approval Restricted',
          `Only ${approverListStr} can approve this Job Work Purchase Order. Please ask ${approverListStr} to approve it.`
        );
        return;
      }
    }

    setUpdatingStatusId(poId);
    try {
      const res = await fetch(`${API_BASE_URL}/api/purchase/po/${poId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ status: newStatus })
      });

      if (res.ok) {
        const json = await res.json();
        const updatedPO = json.data || json;

        if (selectedPoPreview && (selectedPoPreview._id === poId || selectedPoPreview.id === poId)) {
          setSelectedPoPreview((prev: any) => prev ? ({
            ...prev,
            status: newStatus,
            isApproved: updatedPO.isApproved ?? prev?.isApproved ?? (newStatus === 'Approved'),
            approvedBy: updatedPO.approvedBy ?? prev?.approvedBy,
            approvedByName: updatedPO.approvedByName || prev?.approvedByName || (newStatus === 'Approved' ? (currentUser?.name || currentUser?.username || 'You') : undefined),
            approvedAt: updatedPO.approvedAt || prev?.approvedAt || (newStatus === 'Approved' ? new Date().toISOString() : undefined),
            updatedAt: new Date().toISOString(),
            history: updatedPO.history || [
              ...(prev?.history || []),
              { status: newStatus, updatedBy: currentUser?.name || currentUser?.username || 'You', updatedAt: new Date().toISOString() }
            ]
          }) : null);
        }

        showSuccessToast(`Job Work PO status updated to ${newStatus}`);
        onRefresh();
      } else {
        const errJson = await res.json().catch(() => ({}));
        await showErrorDialog('Status Update Failed', errJson.message || 'Failed to update Job Work PO status');
      }
    } catch (e) {
      console.error('Failed to update Job Work PO status:', e);
      await showErrorDialog('Error', 'Error updating status');
    } finally {
      setUpdatingStatusId(null);
    }
  };

  // Handle Download PDF with Approval Guard
  const handleDownloadPDF = (po: any) => {
    const alreadyApproved = Boolean(
      po.isApproved ||
      po.approvedByName ||
      po.approvedAt ||
      po.approvalStatus === 'Approved' ||
      ['Approved', 'Partially Received', 'Completed'].includes(po.status)
    );
    if (isApprovalRequired('jobWorkPo') && !alreadyApproved) {
      showErrorDialog('Approval Required', `Job Work PO ${po.poNumber} requires approval before PDF can be generated.`);
      return;
    }
    generateDocument('pdf', 'po', { po, companyInfo });
  };

  // Excel-Style Column Header Renderer
  const renderExcelHeader = (
    colKey: ExcelColKey,
    title: string,
    align: 'left' | 'center' | 'right' = 'left',
    extraClass: string = ''
  ) => {
    const selectedValues = getSelectedForCol(colKey);
    const isFiltered = selectedValues.length > 0;
    const isOpen = tableDropdownCol === colKey;
    const allValues = uniqueColValues[colKey] || [];
    const filteredDropdownValues = allValues.filter(v =>
      v.toLowerCase().includes(tableDropdownSearch.toLowerCase().trim())
    );
    const isAllSelected = selectedValues.length === allValues.length && allValues.length > 0;

    const justifyClass =
      align === 'right' ? 'justify-end' : align === 'center' ? 'justify-center' : 'justify-between';

    return (
      <th className={`py-3 px-3.5 text-${align} relative select-none ${extraClass}`}>
        <div className={`flex items-center gap-1.5 ${justifyClass} group`}>
          <span>{title}</span>
          <button
            type="button"
            onClick={e => {
              e.stopPropagation();
              if (isOpen) {
                setTableDropdownCol(null);
                setTableDropdownSearch('');
              } else {
                setTableDropdownCol(colKey);
                setTableDropdownSearch('');
              }
            }}
            className={`p-1 rounded-md transition-all cursor-pointer shrink-0 ${
              isFiltered
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
            title={`Filter by ${title} (Excel Filter)`}
          >
            <Filter size={11} className={isFiltered ? 'fill-current' : ''} />
          </button>
        </div>

        {/* Excel Filter Dropdown Popover */}
        {isOpen && (
          <div
            ref={tableDropdownRef}
            onClick={e => e.stopPropagation()}
            className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-full mt-1.5 w-64 bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-2.5 z-50 normal-case font-normal text-left animate-in fade-in zoom-in-95 duration-100`}
          >
            {/* Search inside Dropdown */}
            <div className="relative mb-2">
              <Search size={12} className="absolute left-2.5 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder={`Search ${title}...`}
                value={tableDropdownSearch}
                onChange={e => setTableDropdownSearch(e.target.value)}
                className="w-full pl-7 pr-2 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-indigo-500 text-slate-800 dark:text-slate-200 font-medium"
                autoFocus
              />
            </div>

            {/* Select All Toggle */}
            <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800 text-xs font-semibold">
              <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={() => handleSelectAllExcel(colKey, allValues)}
                  className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                />
                <span>(Select All)</span>
              </label>
              {isFiltered && (
                <button
                  type="button"
                  onClick={() => setSelectedForCol(colKey, [])}
                  className="text-[10px] text-rose-600 dark:text-rose-400 font-bold hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Value List */}
            <div className="max-h-48 overflow-y-auto space-y-0.5 pr-1 text-xs">
              {filteredDropdownValues.length === 0 ? (
                <div className="p-3 text-center text-slate-400 text-xs font-medium">No matching values</div>
              ) : (
                filteredDropdownValues.map(val => {
                  const isChecked = selectedValues.includes(val);
                  const count = getValueCount(colKey, val);
                  return (
                    <label
                      key={val}
                      className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer text-slate-800 dark:text-slate-200 text-xs"
                      title={val}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => handleToggleExcelValue(colKey, val)}
                          className="rounded text-indigo-600 focus:ring-0 shrink-0 cursor-pointer"
                        />
                        <span className="truncate">{val}</span>
                      </div>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                        {count}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}
      </th>
    );
  };

  return (
    <div className="space-y-4">
      
      {/* KPI Cards Row (Lazy: calculated only when Dashboard is opened) */}
      {showDashboard && metrics && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 animate-in fade-in slide-in-from-top-2 duration-200">
          
          {/* Total POs */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xs">
            <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400">Total JW POs</div>
            <div className="text-xl font-black text-slate-900 dark:text-white mt-1">{metrics.totalPOs}</div>
            <div className="text-[10px] text-slate-400 mt-0.5">Filtered orders</div>
          </div>

          {/* Released / Active */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-blue-100 dark:border-blue-950/60 shadow-2xs">
            <div className="text-[11px] font-bold text-blue-600 dark:text-blue-400">Released / Active</div>
            <div className="text-xl font-black text-blue-700 dark:text-blue-300 mt-1">{metrics.releasedPOs}</div>
            <div className="text-[10px] text-blue-500/70 mt-0.5">Awaiting processing</div>
          </div>

          {/* Partially Received */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-amber-100 dark:border-amber-950/60 shadow-2xs">
            <div className="text-[11px] font-bold text-amber-600 dark:text-amber-400">Partially Received</div>
            <div className="text-xl font-black text-amber-700 dark:text-amber-300 mt-1">{metrics.partiallyReceived}</div>
            <div className="text-[10px] text-amber-500/70 mt-0.5">Inward in progress</div>
          </div>

          {/* Completed */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-emerald-100 dark:border-emerald-950/60 shadow-2xs">
            <div className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">Completed</div>
            <div className="text-xl font-black text-emerald-700 dark:text-emerald-300 mt-1">{metrics.completedPOs}</div>
            <div className="text-[10px] text-emerald-500/70 mt-0.5">Fully returned</div>
          </div>

          {/* Total Ordered Value (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-indigo-100 dark:border-indigo-950/60 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">Total Value</div>
              <div className="text-lg font-black text-indigo-700 dark:text-indigo-300 mt-1 font-mono">
                ₹{metrics.totalActualValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
              <div className="text-[9.5px] text-slate-400 mt-0.5">Actual (Excl. Tax)</div>
            </div>
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1 text-[9.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-1.5 py-0.5 rounded-md">
                <span className="text-slate-400 font-semibold block text-[8.5px] uppercase">Taxes</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">₹{metrics.totalTaxValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              </div>
              <div className="bg-indigo-50/70 dark:bg-indigo-950/40 px-1.5 py-0.5 rounded-md">
                <span className="text-indigo-500 dark:text-indigo-400 font-semibold block text-[8.5px] uppercase">With Tax</span>
                <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">₹{metrics.totalOrderedValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              </div>
            </div>
          </div>

          {/* Pending Process Value (Actual on Top + Taxes & With Taxes Below) */}
          <div className="p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-purple-100 dark:border-purple-950/60 shadow-2xs flex flex-col justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-purple-600 dark:text-purple-400">Pending Value</div>
              <div className="text-lg font-black text-purple-700 dark:text-purple-300 mt-1 font-mono">
                ₹{metrics.pendingActualValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </div>
              <div className="text-[9.5px] text-slate-400 mt-0.5">Actual (Excl. Tax)</div>
            </div>
            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1 text-[9.5px]">
              <div className="bg-slate-50 dark:bg-slate-800/60 px-1.5 py-0.5 rounded-md">
                <span className="text-slate-400 font-semibold block text-[8.5px] uppercase">Taxes</span>
                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">₹{metrics.pendingTaxValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              </div>
              <div className="bg-purple-50/70 dark:bg-purple-950/40 px-1.5 py-0.5 rounded-md">
                <span className="text-purple-500 dark:text-purple-400 font-semibold block text-[8.5px] uppercase">With Tax</span>
                <span className="font-mono font-bold text-purple-700 dark:text-purple-300">₹{metrics.totalPendingValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
              </div>
            </div>
          </div>

        </div>
      )}

      {/* Action Toolbar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs">
        
        {/* Left: Search & Filters */}
        <div className="flex flex-wrap items-center gap-2 flex-1">
          
          {/* Search Input */}
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder="Search PO #, DC #, vendor, process..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Status Filter */}
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
          >
            <option value="all">All Statuses</option>
            <option value="released">Released</option>
            <option value="approved">Approved</option>
            <option value="partially received">Partially Received</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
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
                ? 'bg-indigo-50 border-indigo-200 text-indigo-700 dark:bg-indigo-950/60 dark:border-indigo-800 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
            }`}
            title={showDashboard ? "Hide Metrics Dashboard" : "Show Metrics Dashboard"}
          >
            <LayoutDashboard size={14} className={showDashboard ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500"} />
            <span className="hidden sm:inline">{showDashboard ? "Hide Dashboard" : "Dashboard"}</span>
            {showDashboard ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>

          {/* Refresh Button */}
          <button
            onClick={onRefresh}
            className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400 cursor-pointer"
            title="Refresh POs"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* Right: Primary Action Button */}
        <button
          onClick={() => {
            setEditingPO(null);
            setIsPOModalOpen(true);
          }}
          className="flex items-center justify-center gap-2 px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white text-xs font-bold rounded-xl shadow-md shadow-indigo-500/25 transition-all active:scale-95 cursor-pointer shrink-0"
        >
          <Plus size={15} />
          <span>New Job Work PO</span>
        </button>
      </div>

      {/* Active Excel Column Filters Banner */}
      {hasAnyExcelFilter && (
        <div className="px-3.5 py-2 bg-indigo-50/80 dark:bg-indigo-950/40 rounded-xl border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between text-xs animate-in fade-in flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
              <Filter size={12} className="text-indigo-600 dark:text-indigo-400" />
              Active Column Filters:
            </span>
            {selectedPoNumbers.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200 font-semibold text-[11px]">
                <span>PO/DC: {selectedPoNumbers.length}</span>
                <button type="button" onClick={() => setSelectedPoNumbers([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedExcelVendors.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 font-semibold text-[11px]">
                <span>Vendor: {selectedExcelVendors.length}</span>
                <button type="button" onClick={() => setSelectedExcelVendors([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedProcesses.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 font-semibold text-[11px]">
                <span>Process: {selectedProcesses.length}</span>
                <button type="button" onClick={() => setSelectedProcesses([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedItems.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900 text-amber-800 dark:text-amber-200 font-semibold text-[11px]">
                <span>Items: {selectedItems.length}</span>
                <button type="button" onClick={() => setSelectedItems([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedProgress.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-100 dark:bg-cyan-900 text-cyan-800 dark:text-cyan-200 font-semibold text-[11px]">
                <span>Progress: {selectedProgress.length}</span>
                <button type="button" onClick={() => setSelectedProgress([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedTotals.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-100 dark:bg-teal-900 text-teal-800 dark:text-teal-200 font-semibold text-[11px]">
                <span>Total: {selectedTotals.length}</span>
                <button type="button" onClick={() => setSelectedTotals([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
            {selectedStatuses.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-semibold text-[11px]">
                <span>Status: {selectedStatuses.length}</span>
                <button type="button" onClick={() => setSelectedStatuses([])} className="hover:text-rose-500 cursor-pointer ml-0.5 font-bold">✕</button>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleClearAllExcelFilters}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
          >
            <RotateCcw size={11} /> Clear Filters
          </button>
        </div>
      )}

      {/* Main Table */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto min-h-[260px]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
              <tr>
                {renderExcelHeader('poNumber', 'PO Number & Date', 'left')}
                {renderExcelHeader('vendor', 'Subcontractor / Vendor', 'left')}
                {renderExcelHeader('process', 'Process / SAC', 'left')}
                {renderExcelHeader('items', 'Items & Specifications', 'left', 'min-w-[220px]')}
                <th className="py-3 px-3.5 text-left min-w-[200px]">Follow-Up / Notes</th>
                {renderExcelHeader('progress', 'Progress (Rec / Ord)', 'center')}
                {renderExcelHeader('total', 'Grand Total (₹)', 'right')}
                {renderExcelHeader('status', 'Status', 'center')}
                <th className="py-3 px-3.5 text-right min-w-[130px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {filteredData.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Wrench size={32} className="text-slate-300 dark:text-slate-700" />
                      <p className="font-semibold text-xs">No Job Work Outward POs found</p>
                      <button
                        onClick={() => { setEditingPO(null); setIsPOModalOpen(true); }}
                        className="mt-1 text-xs text-indigo-600 font-bold hover:underline cursor-pointer"
                      >
                        Create your first Job Work PO
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedData.map(po => {
                  const status = po.status || 'Released';
                  const isCompleted = status.toLowerCase() === 'completed';
                  const isPartially = status.toLowerCase() === 'partially received';

                  const badgeClass = isCompleted
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900'
                    : isPartially
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-900'
                    : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-900';

                  const poItems = po.items || [];
                  const totalOrderedQty = poItems.reduce((acc: number, it: any) => acc + (Number(it.quantity) || 0), 0);
                  const totalReceivedQty = poItems.reduce((acc: number, it: any) => acc + (Number(it.receivedQuantity) || 0), 0);

                  return (
                    <tr key={po._id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 transition-colors">
                      
                      {/* PO Number & Date (Clickable Preview) */}
                      <td className="py-3 px-3.5">
                        <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openPoPreview(po)}
                            className="font-mono font-extrabold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer text-left"
                            title="Click to preview Job Work PO details"
                          >
                            {po.poNumber}
                          </button>
                        </div>
                        {po.challanNumber && (
                          <div className="mt-1">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                              <span>DC: {po.challanNumber}</span>
                            </span>
                          </div>
                        )}
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {formatDateTime(po.date)}
                        </div>
                        {po.expectedDeliveryDate && (
                          <div className="text-[10px] text-amber-600 dark:text-amber-400 font-medium mt-0.5 flex items-center gap-1">
                            <Clock size={10} />
                            <span>Exp: {formatDateTime(po.expectedDeliveryDate)}</span>
                          </div>
                        )}
                      </td>

                      {/* Subcontractor / Vendor */}
                      <td className="py-3 px-3.5">
                        <div className="font-bold text-slate-800 dark:text-slate-200">
                          {po.vendorName || po.vendor?.name || 'Subcontractor'}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {po.vendor?.address?.city || po.vendor?.city || po.vendor?.gst || ''}
                        </div>
                      </td>

                      {/* Process & SAC */}
                      <td className="py-3 px-3.5">
                        <div className="font-semibold text-indigo-700 dark:text-indigo-300">
                          {po.processType || 'Standard Job Work'}
                        </div>
                        <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                          SAC: {po.sacCode || '9988'}
                        </div>
                      </td>

                      {/* Items Display (AGENTS.md Item Name & Description) */}
                      <td className="py-3 px-3.5">
                        <div className="space-y-1.5 max-w-sm">
                          {poItems.slice(0, 2).map((it: any, idx: number) => {
                            const desc = it.description || it.descriptions || it.material?.descriptions || it.material?.description || '';
                            const activeUnit = it.selectedUnit || it.unit || 'PCS';
                            const activeQty = it.rateUnit === 'secondary' && it.secondaryQuantity ? it.secondaryQuantity : it.quantity;
                            return (
                              <div key={idx} className="text-[11px]">
                                <ItemNameAndDescription
                                  name={it.materialName || it.material?.name || 'Process Item'}
                                  description={desc}
                                />
                                <div className="flex flex-wrap items-center gap-2 mt-0.5">
                                  <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300">
                                    Qty: {activeQty} {activeUnit}
                                  </span>
                                  {it.processType && (
                                    <span className="text-[10.5px] font-semibold text-indigo-700 dark:text-indigo-300">
                                      • {it.processType}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                          {poItems.length > 2 && (
                            <span className="text-[10px] font-bold text-slate-400">
                              +{poItems.length - 2} more items
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Follow-Up / Notes (Top 2 Notes + Add Note) */}
                      <td className="py-3 px-3.5">
                        {(() => {
                          const rawFollowUps = localFollowUpsMap[po._id || po.id] || po.followUps || [];
                          const sortedFollowUps = [...rawFollowUps].sort(
                            (a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
                          );
                          const topTwo = sortedFollowUps.slice(0, 2);
                          const extraCount = Math.max(0, sortedFollowUps.length - 2);

                          if (topTwo.length === 0) {
                            return (
                              <button
                                type="button"
                                onClick={() => openPoPreview(po)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-800 rounded-lg text-xs font-medium border border-dashed border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                                title="Add follow-up note"
                              >
                                <MessageSquare size={12} className="text-slate-400" />
                                <span>Add Note</span>
                              </button>
                            );
                          }

                          return (
                            <div className="space-y-1.5 max-w-[250px]">
                              {topTwo.map((fu: any, fIdx: number) => {
                                const authorName = fu.author || fu.authorId?.name || fu.authorId?.username || 'User';
                                const cat = fu.category || 'General';
                                return (
                                  <div
                                    key={fIdx}
                                    onClick={() => openPoPreview(po)}
                                    className="bg-slate-50/90 dark:bg-slate-800/80 p-2 rounded-xl border border-slate-200/80 dark:border-slate-800 text-xs space-y-0.5 shadow-2xs cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                                  >
                                    <div className="flex items-center justify-between text-[10px]">
                                      <span className={`px-1.5 py-0.2 rounded font-bold uppercase tracking-wide text-[9px] ${
                                        cat === 'Vendor Follow-up' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' :
                                        cat === 'Dispatch Update' ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' :
                                        cat === 'Payment Note' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                        cat === 'Urgent' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300' :
                                        'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                                      }`}>
                                        {cat}
                                      </span>
                                      <span className="text-slate-400 font-mono text-[9px]">{formatNoteTime(fu.createdAt)}</span>
                                    </div>
                                    <p className="text-[11px] text-slate-800 dark:text-slate-200 line-clamp-1 font-medium" title={fu.comment}>
                                      {fu.comment}
                                    </p>
                                    <div className="text-[10px] text-slate-400 flex items-center gap-1 truncate">
                                      <User size={10} className="shrink-0 text-slate-400" />
                                      <span>By: <strong className="text-slate-600 dark:text-slate-300 font-semibold">{authorName}</strong></span>
                                    </div>
                                  </div>
                                );
                              })}
                              <div className="flex items-center gap-2 pl-0.5">
                                {extraCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => openPoPreview(po)}
                                    className="text-[10.5px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
                                  >
                                    <MessageSquare size={11} /> +{extraCount} more
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openPoPreview(po)}
                                  className="text-[10.5px] font-bold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline cursor-pointer"
                                >
                                  + Add Note
                                </button>
                              </div>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Progress (Received / Ordered) */}
                      <td className="py-3 px-3.5 text-center">
                        <div className="font-bold text-slate-700 dark:text-slate-300">
                          {totalReceivedQty} / {totalOrderedQty}
                        </div>
                        <div className="w-20 bg-slate-100 dark:bg-slate-700 rounded-full h-1.5 mx-auto mt-1 overflow-hidden">
                          <div 
                            className={`h-full rounded-full ${isCompleted ? 'bg-emerald-500' : 'bg-indigo-600'}`}
                            style={{ width: `${totalOrderedQty > 0 ? Math.min(100, (totalReceivedQty / totalOrderedQty) * 100) : 0}%` }}
                          />
                        </div>
                      </td>

                      {/* Grand Total */}
                      <td className="py-3 px-3.5 text-right">
                        <div className="font-black text-slate-900 dark:text-white">
                          ₹{(Number(po.grandTotal) || Number(po.totalAmount) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Incl. GST
                        </div>
                      </td>

                      {/* Status Dropdown (Identical to Outward PO) & Billing Badge */}
                      <td className="py-3 px-3.5 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <select
                            disabled={updatingStatusId === po._id}
                            value={status}
                            onChange={(e) => handleUpdateStatus(po._id, e.target.value)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border outline-none cursor-pointer shadow-xs transition-all disabled:opacity-60 ${
                              status === 'Released' || status === 'Approved'
                                ? 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-800'
                                : status === 'Completed'
                                ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                                : status === 'Partially Received'
                                ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-800'
                                : status === 'Cancelled'
                                ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:border-rose-800'
                                : 'bg-gray-100 text-gray-800 border-gray-200'
                            }`}
                          >
                            <option value="Released">Released</option>
                            <option value="Approved">Approved</option>
                            <option value="Partially Received">Partially Received</option>
                            <option value="Completed">Completed</option>
                            <option value="Cancelled">Cancelled</option>
                          </select>
                          <span className="text-[10px] text-slate-400 font-medium">
                            Updated {new Date(po.updatedAt || po.date || Date.now()).toLocaleDateString('en-GB')}
                          </span>
                          {po.billingStatus === 'Fully Billed' && (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                              title={po.serviceBillReference ? `Billed via: ${po.serviceBillReference}` : 'Fully Billed'}
                            >
                              Fully Billed
                            </span>
                          )}
                          {po.billingStatus === 'Partially Billed' && (
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                              title={po.serviceBillReference ? `Partially Billed via: ${po.serviceBillReference}` : 'Partially Billed'}
                            >
                              Part. Billed
                            </span>
                          )}
                        </div>
                      </td>

                                            {/* Actions (Download PDF, Edit, Delete) */}
                      <td className="py-3 px-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Time lock countdown */}
                          {(() => {
                            const isExpired = isTimeLockExpired(po.createdAt, 'jobWorkPo');
                            const rem = formatRemainingTime(po.createdAt, 'jobWorkPo');
                            if (rem === 'Unlimited') return null;
                            return (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-mono font-bold mr-1 flex items-center gap-0.5 ${
                                  isExpired
                                    ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400 border border-rose-200 dark:border-rose-800'
                                    : 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800'
                                }`}
                                title={isExpired ? 'Time lock expired (locked from edits/deletions)' : `Remaining edit/delete window: ${rem}`}
                              >
                                <Clock size={10} />
                                <span>{rem}</span>
                              </span>
                            );
                          })()}

                          {/* Preview PO Details */}
                          <button
                            onClick={() => openPoPreview(po)}
                            title="Preview PO Details & Notes"
                            className="p-1.5 text-slate-600 hover:text-indigo-600 hover:bg-indigo-50 dark:text-slate-300 dark:hover:bg-indigo-950/40 rounded-lg transition-colors cursor-pointer border border-slate-200 dark:border-slate-700"
                          >
                            <Eye size={14} />
                          </button>

                          {/* Download PDF */}
                          <button
                            onClick={() => handleDownloadPDF(po)}
                            title="Download PDF"
                            className="p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer border border-blue-200 dark:border-blue-800"
                          >
                            <FileText size={14} />
                          </button>

                          {/* Edit PO */}
                          <button
                            onClick={() => handleEdit(po)}
                            disabled={isTimeLockExpired(po.createdAt, 'jobWorkPo')}
                            title={isTimeLockExpired(po.createdAt, 'jobWorkPo') ? "Time lock expired" : "Edit PO"}
                            className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Edit2 size={14} />
                          </button>

                          {/* Delete PO */}
                          <button
                            onClick={() => handleDelete(po)}
                            disabled={isTimeLockExpired(po.createdAt, 'jobWorkPo')}
                            title={isTimeLockExpired(po.createdAt, 'jobWorkPo') ? "Time lock expired" : "Delete PO"}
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
        {filteredData.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="text-slate-500 dark:text-slate-400 font-medium">
              Showing <span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1}</span>–<span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? filteredData.length : Math.min(safePage * pageSize, filteredData.length)}</span> of <span className="font-bold text-slate-900 dark:text-white">{filteredData.length}</span> POs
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
                <option value={0}>All ({filteredData.length})</option>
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

      {/* PO Preview & Follow-Up Notes Modal */}
      {selectedPoPreview && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setSelectedPoPreview(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative w-full max-w-5xl max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
                  <Wrench size={18} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-lg font-black text-slate-900 dark:text-white font-mono">
                      PO #{selectedPoPreview.poNumber}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                      Job Work PO
                    </span>
                    {selectedPoPreview.challanNumber && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                        DC: {selectedPoPreview.challanNumber}
                      </span>
                    )}
                    {selectedPoPreview.billingStatus === 'Fully Billed' && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                        Fully Billed
                      </span>
                    )}
                    {selectedPoPreview.billingStatus === 'Partially Billed' && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800">
                        Part. Billed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Date: {formatDateTime(selectedPoPreview.date)}
                    {selectedPoPreview.expectedDeliveryDate ? ` • Expected: ${formatDateTime(selectedPoPreview.expectedDeliveryDate)}` : ''}
                    {selectedPoPreview.serviceBillReference ? ` • Bill Ref: ${selectedPoPreview.serviceBillReference}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <select
                  disabled={updatingStatusId === selectedPoPreview._id}
                  value={selectedPoPreview.status || 'Released'}
                  onChange={e => handleUpdateStatus(selectedPoPreview._id, e.target.value)}
                  className="px-3 py-1.5 rounded-xl text-xs font-bold border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 outline-none cursor-pointer"
                >
                  <option value="Released">Released</option>
                  <option value="Approved">Approved</option>
                  <option value="Partially Received">Partially Received</option>
                  <option value="Completed">Completed</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleDownloadPDF(selectedPoPreview)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs cursor-pointer"
                >
                  <FileText size={13} />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPoPreview(null)}
                  className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Vendor & Process Summary Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div className="bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                    <Building2 size={13} className="text-indigo-500" />
                    <span>Subcontractor / Vendor</span>
                  </div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    {selectedPoPreview.vendorName || selectedPoPreview.vendor?.name || 'Subcontractor'}
                  </div>
                  {(selectedPoPreview.vendor?.gst || selectedPoPreview.vendor?.gstin) && (
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      GST: {selectedPoPreview.vendor?.gst || selectedPoPreview.vendor?.gstin}
                    </div>
                  )}
                </div>

                <div className="bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                    <Wrench size={13} className="text-indigo-500" />
                    <span>Process & SAC</span>
                  </div>
                  <div className="font-bold text-sm text-indigo-700 dark:text-indigo-300">
                    {selectedPoPreview.processType || 'Standard Job Work'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    SAC Code: <strong className="font-mono">{selectedPoPreview.sacCode || '9988'}</strong>
                  </div>
                </div>

                <div className="bg-slate-50/70 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800">
                  <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1.5">
                    <ShieldCheck size={13} className="text-emerald-500" />
                    <span>Audit & Approval</span>
                  </div>
                  <div className="text-xs text-slate-700 dark:text-slate-300">
                    Created By: <strong>{selectedPoPreview.createdByName || selectedPoPreview.createdBy?.name || 'User'}</strong>
                  </div>
                  {selectedPoPreview.approvedByName && (
                    <div className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                      Approved By: <strong>{selectedPoPreview.approvedByName}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* Line Items Table */}
              <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                  <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                    Job Work Line Items ({(selectedPoPreview.items || []).length})
                  </span>
                </div>
                <div className="overflow-x-auto bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2.5 px-3 w-10 text-center">#</th>
                        <th className="py-2.5 px-3 min-w-[240px]">Item Name & Description</th>
                        <th className="py-2.5 px-3">Process</th>
                        <th className="py-2.5 px-3 text-right">Qty</th>
                        <th className="py-2.5 px-3 text-right">Rate (₹)</th>
                        <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(selectedPoPreview.items || []).map((it: any, idx: number) => {
                        const desc = it.description || it.descriptions || it.material?.descriptions || it.material?.description || '';
                        const activeUnit = it.selectedUnit || it.unit || 'PCS';
                        const activeQty = it.rateUnit === 'secondary' && it.secondaryQuantity ? it.secondaryQuantity : it.quantity;
                        const amt = Number(it.amount ?? ((Number(activeQty) || 0) * (Number(it.rate) || 0)));
                        return (
                          <tr key={idx}>
                            <td className="py-2.5 px-3 text-center text-slate-400 font-bold">{idx + 1}</td>
                            <td className="py-2.5 px-3">
                              <ItemNameAndDescription
                                name={it.materialName || it.material?.name || 'Process Item'}
                                description={desc}
                              />
                            </td>
                            <td className="py-2.5 px-3 text-indigo-700 dark:text-indigo-300 font-semibold">
                              {it.processType || selectedPoPreview.processType || '-'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold">
                              {activeQty} {activeUnit}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">
                              ₹{Number(it.rate || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                              ₹{amt.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-5 pt-1 text-xs">
                  <div className="text-slate-500">
                    Subtotal: <strong className="text-slate-800 dark:text-slate-200 font-mono">₹{Number(selectedPoPreview.subtotal || selectedPoPreview.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="text-slate-500">
                    Tax: <strong className="text-slate-800 dark:text-slate-200 font-mono">₹{Number(selectedPoPreview.taxAmount ?? selectedPoPreview.totalTax ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                  </div>
                  <div className="text-sm font-black text-indigo-700 dark:text-indigo-300 font-mono">
                    Grand Total: ₹{Number(selectedPoPreview.grandTotal || selectedPoPreview.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </div>
                </div>
              </div>

              {/* Follow-Up Notes Tracker (Identical to Outward PO) */}
              <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                    <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                      Follow-Up Notes ({(selectedPoPreview.followUps || []).length})
                    </span>
                  </div>
                </div>

                {/* Add Note Composer */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <select
                    value={newCommentCategory}
                    onChange={e => setNewCommentCategory(e.target.value)}
                    className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none shrink-0"
                  >
                    <option value="General">General</option>
                    <option value="Vendor Follow-up">Vendor Follow-up</option>
                    <option value="Dispatch Update">Dispatch Update</option>
                    <option value="Payment Note">Payment Note</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                  <input
                    type="text"
                    value={newCommentText}
                    onChange={e => setNewCommentText(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleAddFollowUp();
                      }
                    }}
                    placeholder="Type a follow-up note or vendor update and press Enter..."
                    className="flex-1 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={isSubmittingComment || !newCommentText.trim()}
                    onClick={handleAddFollowUp}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-xs disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    <Send size={13} />
                    <span>{isSubmittingComment ? 'Posting...' : 'Post Note'}</span>
                  </button>
                </div>

                {/* Notes List */}
                {(!selectedPoPreview.followUps || selectedPoPreview.followUps.length === 0) ? (
                  <p className="text-xs text-slate-400 italic py-2">No follow-up notes recorded yet.</p>
                ) : (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {[...(selectedPoPreview.followUps || [])]
                      .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
                      .map((fu: any, idx: number) => {
                        const cat = fu.category || 'General';
                        const authorName = fu.author || fu.authorId?.name || fu.authorId?.username || 'User';
                        return (
                          <div key={idx} className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 space-y-1">
                            <div className="flex items-center justify-between text-[10px]">
                              <span className={`px-2 py-0.5 rounded font-bold uppercase tracking-wide ${
                                cat === 'Vendor Follow-up' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' :
                                cat === 'Dispatch Update' ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' :
                                cat === 'Payment Note' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                cat === 'Urgent' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300' :
                                'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                              }`}>
                                {cat}
                              </span>
                              <span className="text-slate-400 font-mono">{formatNoteTime(fu.createdAt)}</span>
                            </div>
                            <p className="text-xs text-slate-800 dark:text-slate-200 font-medium whitespace-pre-wrap">{fu.comment}</p>
                            <div className="text-[10px] text-slate-400 flex items-center gap-1">
                              <User size={10} />
                              <span>By <strong className="text-slate-600 dark:text-slate-300">{authorName}</strong></span>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Status History */}
              {Array.isArray(selectedPoPreview.history) && selectedPoPreview.history.length > 0 && (
                <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-800 space-y-2">
                  <div className="flex items-center gap-2">
                    <History size={14} className="text-indigo-500" />
                    <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                      Status History
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {selectedPoPreview.history.map((h: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between text-xs bg-white dark:bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-200/70 dark:border-slate-800">
                        <span className="font-bold text-slate-800 dark:text-slate-200">{h.status}</span>
                        <span className="text-[11px] text-slate-500">
                          {h.updatedBy || 'System'} • {formatNoteTime(h.updatedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PO Modal */}
      {isPOModalOpen && (
        <JobWorkPOModal
          isOpen={isPOModalOpen}
          onClose={() => {
            setIsPOModalOpen(false);
            setEditingPO(null);
          }}
          onSuccess={() => {
            showSuccessToast(editingPO ? "Job Work PO updated successfully" : "Job Work PO released successfully");
            onRefresh();
          }}
          vendors={vendors}
          materials={materials}
          rawMaterials={rawMaterials}
          boughtOuts={boughtOuts}
          consumables={consumables}
          inHouseItems={inHouseItems}
          initialData={editingPO}
          isEditing={Boolean(editingPO)}
        />
      )}

    </div>
  );
}
