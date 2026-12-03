"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import { 
  AlertTriangle, RotateCcw, Truck, Trash2, CheckCircle2, 
  Search, Filter, Clock, ArrowRight, ShieldAlert, 
  FileText, User, Calendar, Plus, RefreshCw, ChevronRight,
  TrendingDown, DollarSign, Wrench, CheckCheck, XCircle, AlertCircle,
  ClipboardCheck, Activity, Settings, CheckSquare, Layers, Lock, Edit3, Download, Printer,
  Package, Boxes, Wrench as ToolIcon, Eye, X, SlidersHorizontal, ChevronDown, ChevronUp,
  LayoutGrid
} from 'lucide-react';
import axios from 'axios';
import { motion, AnimatePresence } from 'framer-motion';
import {
  generateMRBCorrectiveActionPDF,
  generateReturnInvoicePDF,
  generateReplacementDcPDF,
  generateScrapCertificatePDF
} from '@/src/utils/frontendPdfHelper';
import { generateSCNPDF } from '@/src/utils/generateSCNPDF';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

interface RejectionReworkHubProps {
  context?: 'quality' | 'store' | 'wip-jobwork';
}

type QCTypeFilter = 'all' | 'IncomingQC' | 'ProcessQC' | 'JobWorkQC' | 'FGQC';
type StoreCategoryFilter = 'all' | 'rm' | 'bo' | 'consumable' | 'fg' | 'pdi';
type JwTypeFilter = 'all' | 'store-to-wip' | 'wip-to-wip' | 'store-conversion';
type DateFilterMode = 'all' | 'last_2_months' | 'daily' | 'monthly';

export default function RejectionReworkHub({ context = 'quality' }: RejectionReworkHubProps) {
  const [showDashboard, setShowDashboard] = useState<boolean>(false);
  const initialQcType: QCTypeFilter = context === 'store' ? 'IncomingQC' : (context === 'wip-jobwork' ? 'JobWorkQC' : 'all');
  const [activeQcType, setActiveQcType] = useState<QCTypeFilter>(initialQcType);
  const [storeCategory, setStoreCategory] = useState<StoreCategoryFilter>('all');
  const [jwCategory, setJwCategory] = useState<JwTypeFilter>('all');
  const [loading, setLoading] = useState<boolean>(true);
  
  // Filters: Search, Supplier, Date/Month, Status, Defect
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>(context === 'wip-jobwork' ? 'last_2_months' : 'all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [defectFilter, setDefectFilter] = useState<string>('all');
  const [showMobileFilters, setShowMobileFilters] = useState<boolean>(false);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (supplierFilter !== 'all') count++;
    if (statusFilter !== 'all') count++;
    if (defectFilter !== 'all') count++;
    if (dateFilterMode !== 'all') count++;
    return count;
  }, [supplierFilter, statusFilter, defectFilter, dateFilterMode]);

  const clearAllFilters = () => {
    setSearchTerm('');
    setSupplierFilter('all');
    setStatusFilter('all');
    setDefectFilter('all');
    setDateFilterMode('all');
    setDateFilter('');
    setMonthFilter('');
  };
  
  // Data States
  const [queue, setQueue] = useState<any[]>([]);
  const [historyList, setHistoryList] = useState<any[]>([]);
  const [scrapData, setScrapData] = useState<any>({ scrapTickets: [], summary: {} });

  // Disposition Action Modal State
  const [selectedTicket, setSelectedTicket] = useState<any | null>(null);
  const [actionType, setActionType] = useState<
    'Return to Vendor' | 'Vendor Replacement' | 'Internal Rework' | 'External Rework' | 'Scrap & Write-Off' | 'Accept on Deviation' | 'Added to Main Stock'
  >('Return to Vendor');
  const [actionNotes, setActionNotes] = useState<string>('');
  const [submittingAction, setSubmittingAction] = useState<boolean>(false);

  // Streamlined Rejection Bin States (Store Context)
  const [resolutionReasonCategory, setResolutionReasonCategory] = useState<string>('Deviation');
  const [resolutionReason, setResolutionReason] = useState<string>('');
  const [returnDocType, setReturnDocType] = useState<'Delivery Challan' | 'Invoice'>('Delivery Challan');
  const [returnDocNumber, setReturnDocNumber] = useState<string>('');
  const [vendorDocs, setVendorDocs] = useState<{ dcs: any[]; invoices: any[] }>({ dcs: [], invoices: [] });
  const [loadingVendorDocs, setLoadingVendorDocs] = useState<boolean>(false);

  // Edit Action Modal State (24-Hour Edit Window)
  const [editTicket, setEditTicket] = useState<any | null>(null);

  // Sub-payload form fields
  const [rtvPayload, setRtvPayload] = useState<any>({ challanNumber: '', debitNoteNumber: '', vehicleNumber: '', taxRate: 18 });
  const [replacementPayload, setReplacementPayload] = useState<any>({ expectedDate: '', vehicleNumber: '' });
  const [reworkPayload, setReworkPayload] = useState<any>({ assignedWorkstation: 'Shop Floor Bench 1', assignedToUser: '', reworkInstructions: '' });
  const [scrapPayload, setScrapPayload] = useState<any>({ scrapLocation: 'Scrap Yard Bay A', salvageRatePerKg: 0 });
  const [concessionPayload, setConcessionPayload] = useState<any>({ deviationRefNumber: '', concessionReason: '', usageConditions: 'Use As Is' });

  // Receive Replacement Modal State (Adding vendor replacement delivery to main stock)
  const [receiveReplacementTicket, setReceiveReplacementTicket] = useState<any | null>(null);
  const [receiveReplacementForm, setReceiveReplacementForm] = useState({
    vendorDcNumber: '',
    vendorDcDate: new Date().toISOString().slice(0, 10),
    receivedQuantity: 0,
    vehicleNumber: '',
    remarks: '',
  });

  // Rework Complete Modal State
  const [reworkModalTicket, setReworkModalTicket] = useState<any | null>(null);
  const [reworkCompleteForm, setReworkCompleteForm] = useState<any>({
    reworkQcStatus: 'Passed',
    passedQuantity: 0,
    scrappedQuantity: 0,
    hoursSpent: 1,
    consumablesCost: 0,
    remarks: '',
  });

  const [token, setToken] = useState<string | null>(null);
  const [notification, setNotification] = useState<{ type: 'success' | 'error'; message: string; title?: string } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setToken(getSessionAuthFlag());
    }
  }, []);

  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(() => setNotification(null), 6000);
    return () => clearTimeout(timer);
  }, [notification]);

  const fetchVendorDocs = async (vendorName: string) => {
    if (!vendorName || !token) return;
    setLoadingVendorDocs(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const [dcRes, invRes] = await Promise.allSettled([
        axios.get(`${API_BASE_URL}/api/sales/dc`, config),
        axios.get(`${API_BASE_URL}/api/sales/invoice`, config),
      ]);
      const norm = (s: string) => s.toLowerCase().trim();
      const vKey = norm(vendorName);

      let dcs: any[] = [];
      if (dcRes.status === 'fulfilled') {
        const allDcs = Array.isArray(dcRes.value.data?.data) ? dcRes.value.data.data : [];
        dcs = allDcs.filter((d: any) => {
          const cName = norm(d.customerName || d.customer?.name || d.vendor?.name || d.vendorName || '');
          return cName && (cName.includes(vKey) || vKey.includes(cName));
        });
        if (dcs.length === 0) dcs = allDcs.slice(0, 15);
      }

      let invoices: any[] = [];
      if (invRes.status === 'fulfilled') {
        const allInvs = Array.isArray(invRes.value.data?.data)
          ? invRes.value.data.data
          : (Array.isArray(invRes.value.data?.data?.invoices) ? invRes.value.data.data.invoices : []);
        invoices = allInvs.filter((i: any) => {
          const cName = norm(i.customerName || i.customer?.name || i.vendor?.name || i.vendorName || '');
          return cName && (cName.includes(vKey) || vKey.includes(cName));
        });
        if (invoices.length === 0) invoices = allInvs.slice(0, 15);
      }

      setVendorDocs({ dcs, invoices });
    } catch (e) {
      console.error("Error fetching vendor documents:", e);
    } finally {
      setLoadingVendorDocs(false);
    }
  };

  const fetchHubData = async () => {
    setLoading(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const binParam = context === 'store' ? '?bin=store' : (context === 'wip-jobwork' ? '?bin=wip-jobwork' : '');
      
      const [pendingRes, historyRes, scrapRes] = await Promise.allSettled([
        axios.get(`${API_BASE_URL}/api/store/mrb/pending${binParam}`, config),
        axios.get(`${API_BASE_URL}/api/store/mrb/history${binParam}`, config),
        axios.get(`${API_BASE_URL}/api/store/mrb/scrap-ledger${binParam}`, config),
      ]);

      if (pendingRes.status === 'fulfilled' && pendingRes.value.data?.data) {
        setQueue(pendingRes.value.data.data.queue || []);
      }
      if (historyRes.status === 'fulfilled' && historyRes.value.data?.data) {
        setHistoryList(historyRes.value.data.data.tickets || []);
      }
      if (scrapRes.status === 'fulfilled' && scrapRes.value.data?.data) {
        setScrapData(scrapRes.value.data.data || { scrapTickets: [], summary: {} });
      }
    } catch (err) {
      console.error('Failed to load MRB Hub data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHubData();
  }, [context]);

  // Merge all tickets (pending, history, scrap) into a unified dataset with status
  const allTickets = useMemo(() => {
    const map = new Map<string, any>();

    // 1. Add queue items (Pending action)
    queue.forEach(item => {
      const key = item._id || item.ticketNumber || String(item.sourceDocId);
      const partNo = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode || '';
      map.set(key, { ...item, partNumber: partNo, status: item.status || 'Pending Disposition' });
    });

    // 2. Add history items (Actioned / In Progress / Completed)
    historyList.forEach(item => {
      const key = item._id || item.ticketNumber || String(item.sourceDocId);
      const partNo = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode || '';
      map.set(key, { ...item, partNumber: partNo });
    });

    // 3. Add scrap ledger items if not already tracked
    (scrapData.scrapTickets || []).forEach((item: any) => {
      const key = item._id || item.ticketNumber || String(item.sourceDocId);
      const partNo = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode || '';
      if (!map.has(key)) {
        map.set(key, { ...item, partNumber: partNo, dispositionAction: item.dispositionAction || 'Scrap & Write-Off', status: 'Completed' });
      }
    });

    return Array.from(map.values()).sort((a, b) => {
      const dateA = new Date(a.createdAt || a.date || a.dispositionDate || 0).getTime();
      const dateB = new Date(b.createdAt || b.date || b.dispositionDate || 0).getTime();
      return dateB - dateA;
    });
  }, [queue, historyList, scrapData]);

  // Context-Scoped Tickets (Store: IncomingQC + FGQC, WIP: JobWorkQC, Quality: All)
  const contextScopedTickets = useMemo(() => {
    if (context === 'store') {
      return allTickets.filter(t => t.sourceType === 'IncomingQC' || t.sourceType === 'FGQC');
    } else if (context === 'wip-jobwork') {
      return allTickets.filter(t => t.sourceType === 'JobWorkQC');
    }
    return allTickets;
  }, [allTickets, context]);

  // Dynamic counts for category tabs
  const categoryCounts = useMemo(() => {
    if (context === 'store') {
      return {
        all: contextScopedTickets.length,
        rm: contextScopedTickets.filter(t => t.grnCategory === 'rm').length,
        bo: contextScopedTickets.filter(t => t.grnCategory === 'bo').length,
        consumable: contextScopedTickets.filter(t => t.grnCategory === 'consumable').length,
        fg: contextScopedTickets.filter(t => t.grnCategory === 'fg').length,
        pdi: contextScopedTickets.filter(t => t.grnCategory === 'pdi').length,
      };
    } else if (context === 'wip-jobwork') {
      return {
        all: contextScopedTickets.length,
        storeToWip: contextScopedTickets.filter(t => t.jobWorkType === 'store-to-wip').length,
        wipToWip: contextScopedTickets.filter(t => t.jobWorkType === 'wip-to-wip').length,
        conversion: contextScopedTickets.filter(t => t.jobWorkType === 'store-conversion').length,
      };
    }
    return { all: contextScopedTickets.length };
  }, [contextScopedTickets, context]);

  // Extract unique suppliers / vendors for the dropdown
  const uniqueSuppliers = useMemo(() => {
    const set = new Set<string>();
    contextScopedTickets.forEach(item => {
      const name = item.vendorName || item.supplierName;
      if (name && name !== 'Internal Facility' && name !== 'Shop Floor') {
        set.add(name);
      }
    });
    return Array.from(set).sort();
  }, [contextScopedTickets]);

  // Helper: check if ticket is within 24 hours of disposition
  const get24HourEditInfo = (ticket: any) => {
    if (!ticket.dispositionDate) return { isEditable: false, remainingHours: 0 };
    const elapsedMs = Date.now() - new Date(ticket.dispositionDate).getTime();
    const elapsedHours = elapsedMs / (1000 * 60 * 60);
    const isEditable = elapsedHours <= 24 && !ticket.isLocked;
    const remainingHours = Math.max(0, 24 - elapsedHours);
    return { isEditable, remainingHours };
  };

  // Filtered List based on Category, Supplier, Date/Month, Status, Defect & Search
  const currentList = useMemo(() => {
    let list = contextScopedTickets;

    // 1. Category Filter
    if (context === 'store') {
      if (storeCategory !== 'all') {
        list = list.filter(item => item.grnCategory === storeCategory);
      }
    } else if (context === 'wip-jobwork') {
      if (jwCategory !== 'all') {
        list = list.filter(item => item.jobWorkType === jwCategory);
      }
    } else {
      if (activeQcType !== 'all') {
        list = list.filter(item => item.sourceType === activeQcType);
      }
    }

    // 2. Supplier / Vendor Filter
    if (supplierFilter !== 'all') {
      list = list.filter(item => (item.vendorName || item.supplierName) === supplierFilter);
    }

    // 3. Date / Month Filter
    if (dateFilterMode === 'last_2_months') {
      const now = new Date();
      const rangeStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      rangeStart.setHours(0, 0, 0, 0);
      const rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      rangeEnd.setHours(23, 59, 59, 999);
      list = list.filter(item => {
        const raw = item.createdAt || item.date || item.dispositionDate;
        if (!raw) return false;
        const d = new Date(raw);
        return !isNaN(d.getTime()) && d >= rangeStart && d <= rangeEnd;
      });
    } else if (dateFilterMode === 'daily' && dateFilter) {
      list = list.filter(item => {
        const itemDate = item.createdAt || item.date || item.dispositionDate;
        return itemDate && String(itemDate).slice(0, 10) === dateFilter;
      });
    } else if (dateFilterMode === 'monthly' && monthFilter) {
      list = list.filter(item => {
        const itemDate = item.createdAt || item.date || item.dispositionDate;
        return itemDate && String(itemDate).slice(0, 7) === monthFilter;
      });
    }

    // 4. Status Filter
    if (statusFilter !== 'all') {
      if (statusFilter === 'pending') {
        list = list.filter(item => item.status === 'Pending Disposition' || (!item.dispositionAction || item.dispositionAction === 'Pending'));
      } else if (statusFilter === 'rtv') {
        list = list.filter(item => item.dispositionAction === 'Return to Vendor');
      } else if (statusFilter === 'replacement') {
        list = list.filter(item => item.dispositionAction === 'Vendor Replacement');
      } else if (statusFilter === 'rework') {
        list = list.filter(item => item.dispositionAction?.includes('Rework'));
      } else if (statusFilter === 'scrap') {
        list = list.filter(item => item.dispositionAction === 'Scrap & Write-Off' || item.reworkDetails?.reworkScrappedQuantity > 0);
      } else if (statusFilter === 'deviation') {
        list = list.filter(item => item.dispositionAction === 'Accept on Deviation');
      }
    }

    // 5. Defect Category Filter
    if (defectFilter !== 'all') {
      list = list.filter(item => item.defectCategory === defectFilter);
    }

    // 6. Search Filter (Bidirectional Space-Free & Multi-Keyword)
    if (searchTerm.trim()) {
      list = list.filter(item => {
        const matName = item.materialName || '';
        const techDesc = item.technicalDescription || item.description || item.descriptions || item.materialDescription || '';
        const code = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode || '';
        const tick = item.ticketNumber || '';
        const docNum = item.documentNumber || item.sourceDocNumber || '';
        const vendor = item.vendorName || item.supplierName || '';
        const combined = `${matName} ${techDesc} ${vendor}`;
        return (
          isSpaceFreeMatch(matName, searchTerm) ||
          isSpaceFreeMatch(techDesc, searchTerm) ||
          isSpaceFreeMatch(code, searchTerm) ||
          isSpaceFreeMatch(tick, searchTerm) ||
          isSpaceFreeMatch(docNum, searchTerm) ||
          isSpaceFreeMatch(vendor, searchTerm) ||
          isSpaceFreeMatch(combined, searchTerm)
        );
      });
    }

    return list;
  }, [contextScopedTickets, context, storeCategory, jwCategory, activeQcType, supplierFilter, dateFilterMode, dateFilter, monthFilter, statusFilter, defectFilter, searchTerm]);

  const rejectionKpis = useMemo(() => {
    let totalRejectedTickets = currentList.length;
    let pendingActionCount = 0;
    let rtvAndReplacementCount = 0;
    let scrapAndWriteOffCount = 0;
    let deviationCount = 0;
    let addedToMainStockCount = 0;

    currentList.forEach((item: any) => {
      const isPending = !item.dispositionAction || item.dispositionAction === 'Pending' || item.status === 'Pending Disposition';
      if (isPending) {
        pendingActionCount++;
      } else if (item.dispositionAction === 'Added to Main Stock' || item.isAddedToMainStock) {
        addedToMainStockCount++;
      } else if (item.dispositionAction === 'Return to Vendor' || item.dispositionAction === 'Vendor Replacement') {
        rtvAndReplacementCount++;
      } else if (item.dispositionAction === 'Accept on Deviation') {
        deviationCount++;
      } else if (item.dispositionAction === 'Scrap & Write-Off' || (item.reworkDetails?.reworkScrappedQuantity || 0) > 0) {
        scrapAndWriteOffCount++;
      }
    });

    return {
      totalRejectedTickets,
      pendingActionCount,
      rtvAndReplacementCount,
      scrapAndWriteOffCount,
      deviationCount,
      addedToMainStockCount
    };
  }, [currentList]);

  // Open Disposition Modal with presets based on QC type
  const handleOpenActionModal = (ticket: any) => {
    setSelectedTicket(ticket);
    const defaultAction = context === 'store' 
      ? 'Added to Main Stock' 
      : (ticket.sourceType === 'IncomingQC' 
          ? 'Return to Vendor' 
          : (ticket.sourceType === 'JobWorkQC' ? 'External Rework' : 'Internal Rework'));
    
    setActionType(defaultAction as any);
    setActionNotes('');
    setResolutionReasonCategory('Deviation');
    setResolutionReason(ticket.rejectionReason || '');
    setReturnDocType('Delivery Challan');
    setReturnDocNumber('');

    const vName = ticket.vendorName || ticket.supplierName || '';
    if (context === 'store' && vName) {
      fetchVendorDocs(vName);
    }

    setRtvPayload({
      challanNumber: `RET-INV-${Date.now().toString().slice(-4)}`,
      debitNoteNumber: `DN-${Date.now().toString().slice(-4)}`,
      vehicleNumber: '',
      taxRate: 18,
    });
    setReplacementPayload({
      expectedDate: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
      vehicleNumber: '',
    });
    setReworkPayload({
      assignedWorkstation: ticket.workstation || 'Shop Floor Bench 1',
      assignedToUser: ticket.operatorName || '',
      reworkInstructions: `Rework defect: ${ticket.rejectionReason || 'Correct dimension / burr'}`,
    });
    setScrapPayload({
      scrapLocation: 'Scrap Yard Bay A',
      salvageRatePerKg: 0,
    });
    setConcessionPayload({
      deviationRefNumber: `DEV-${Date.now().toString().slice(-4)}`,
      concessionReason: 'Approved as deviation for non-critical application',
      usageConditions: 'Use As Is',
    });
  };

  // Open 24-Hour Edit Modal
  const handleOpenEditModal = (ticket: any) => {
    setEditTicket(ticket);
    setActionType(ticket.dispositionAction || 'Return to Vendor');
    setActionNotes(ticket.history?.[ticket.history.length - 1]?.notes || '');
    setResolutionReasonCategory(ticket.resolutionReasonCategory || 'Deviation');
    setResolutionReason(ticket.resolutionReason || '');
    setReturnDocType((ticket.returnDocType as any) || 'Delivery Challan');
    setReturnDocNumber(ticket.returnDocNumber || '');

    const vName = ticket.vendorName || ticket.supplierName || '';
    if (context === 'store' && vName) {
      fetchVendorDocs(vName);
    }

    setRtvPayload({
      vehicleNumber: ticket.rtvDetails?.vehicleNumber || '',
      debitNoteNumber: ticket.rtvDetails?.debitNoteNumber || '',
      taxRate: ticket.taxDetails?.taxRate || 18,
    });
    setReworkPayload({
      assignedWorkstation: ticket.reworkDetails?.assignedWorkstation || 'Shop Floor Bench 1',
      assignedToUser: ticket.reworkDetails?.assignedToUser || '',
      reworkInstructions: ticket.reworkDetails?.reworkInstructions || '',
    });
    setScrapPayload({
      scrapLocation: ticket.scrapDetails?.scrapLocation || 'Scrap Yard Bay A',
      salvageRatePerKg: ticket.scrapDetails?.salvageRatePerKg || 0,
    });
    setConcessionPayload({
      deviationRefNumber: ticket.concessionDetails?.deviationRefNumber || '',
      concessionReason: ticket.concessionDetails?.concessionReason || '',
      usageConditions: ticket.concessionDetails?.usageConditions || 'Use As Is',
    });
  };

  // Submit Disposition Action
  const handleSubmitAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;

    if (context === 'store') {
      if (actionType === 'Added to Main Stock' && !resolutionReason.trim()) {
        setNotification({
          type: 'error',
          title: 'Reason Required',
          message: 'Please provide the resolution reason before adding item to main stock.'
        });
        return;
      }
      if (actionType === 'Return to Vendor' && !resolutionReason.trim()) {
        setNotification({
          type: 'error',
          title: 'Return Reason Required',
          message: 'Please provide the return reason before processing return to vendor.'
        });
        return;
      }
    }

    setSubmittingAction(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const payload: any = {
        ticketId: selectedTicket._id,
        sourceType: selectedTicket.sourceType,
        sourceDocId: selectedTicket.sourceDocId,
        sourceDocModel: selectedTicket.sourceDocModel,
        sourceDocNumber: selectedTicket.sourceDocNumber,
        materialId: selectedTicket.materialId,
        materialName: selectedTicket.materialName,
        materialCode: selectedTicket.materialCode,
        technicalDescription: selectedTicket.technicalDescription || selectedTicket.materialDescription || selectedTicket.description || "",
        itemType: selectedTicket.itemType,
        unit: selectedTicket.unit,
        rejectedQuantity: selectedTicket.rejectedQuantity,
        unitRate: selectedTicket.unitRate,
        rejectionReason: selectedTicket.rejectionReason,
        defectCategory: selectedTicket.defectCategory,
        vendorName: selectedTicket.vendorName,
        dispositionAction: actionType,
        actionNotes: actionNotes || resolutionReason,
      };

      if (context === 'store') {
        if (actionType === 'Added to Main Stock') {
          payload.resolutionType = 'ADD_TO_INVENTORY';
          payload.resolutionReasonCategory = resolutionReasonCategory;
          payload.resolutionReason = resolutionReason;
        } else if (actionType === 'Return to Vendor') {
          payload.resolutionType = 'RETURN_TO_VENDOR';
          payload.resolutionReason = resolutionReason;
          payload.returnDocType = returnDocType;
          payload.returnDocNumber = returnDocNumber;
          payload.rtvPayload = {
            ...rtvPayload,
            returnDocType,
            returnDocNumber,
            vehicleNumber: rtvPayload.vehicleNumber || '',
          };
        }
      } else {
        payload.rtvPayload = rtvPayload;
        payload.replacementPayload = replacementPayload;
        payload.reworkPayload = reworkPayload;
        payload.scrapPayload = scrapPayload;
        payload.concessionPayload = concessionPayload;
      }

      const res = await axios.post(`${API_BASE_URL}/api/store/mrb/disposition`, payload, config);
      setSelectedTicket(null);
      setNotification({
        type: 'success',
        title: 'Action Processed Successfully',
        message: res.data?.message || (actionType === 'Added to Main Stock'
          ? `Item successfully credited to Main Inventory (${resolutionReasonCategory}).`
          : `Return to Vendor processed and linked to ${returnDocType} ${returnDocNumber || ''}.`)
      });
      await fetchHubData();
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Failed to submit disposition action. Please check the inputs.';
      setNotification({
        type: 'error',
        title: 'Action Could Not Be Completed',
        message: errMsg
      });
    } finally {
      setSubmittingAction(false);
    }
  };

  // Submit 24-Hour Edit Action
  const handleSubmitEditAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTicket) return;

    setSubmittingAction(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const payload: any = {
        dispositionAction: actionType,
        actionNotes,
        resolutionReasonCategory,
        resolutionReason,
        returnDocType,
        returnDocNumber,
        rtvPayload,
        reworkPayload,
        scrapPayload,
        concessionPayload,
      };

      const res = await axios.put(`${API_BASE_URL}/api/store/mrb/disposition/${editTicket._id}`, payload, config);
      setEditTicket(null);
      setNotification({
        type: 'success',
        title: 'Updated Successfully',
        message: res.data?.message || 'Disposition parameters updated successfully.'
      });
      await fetchHubData();
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Failed to update disposition';
      setNotification({
        type: 'error',
        title: 'Update Failed',
        message: errMsg
      });
    } finally {
      setSubmittingAction(false);
    }
  };

  // Open Rework Complete Modal
  const handleOpenReworkComplete = (ticket: any) => {
    setReworkModalTicket(ticket);
    setReworkCompleteForm({
      reworkQcStatus: 'Passed',
      passedQuantity: ticket.rejectedQuantity || 1,
      scrappedQuantity: 0,
      hoursSpent: 1,
      consumablesCost: 0,
      remarks: 'Rework successfully corrected dimensions and verified by QC',
    });
  };

  // Submit Rework Complete
  const handleSubmitReworkComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reworkModalTicket) return;

    setSubmittingAction(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const payload = {
        ticketId: reworkModalTicket._id,
        reworkQcStatus: reworkCompleteForm.reworkQcStatus,
        passedQuantity: Number(reworkCompleteForm.passedQuantity),
        scrappedQuantity: Number(reworkCompleteForm.scrappedQuantity),
        hoursSpent: Number(reworkCompleteForm.hoursSpent),
        consumablesCost: Number(reworkCompleteForm.consumablesCost),
        remarks: reworkCompleteForm.remarks,
      };

      const res = await axios.post(`${API_BASE_URL}/api/store/mrb/complete-rework`, payload, config);
      setReworkModalTicket(null);
      setNotification({
        type: 'success',
        title: 'Rework Completed',
        message: res.data?.message || 'Rework inspection and stock clearance completed successfully.'
      });
      await fetchHubData();
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Failed to complete rework';
      setNotification({
        type: 'error',
        title: 'Rework Completion Failed',
        message: errMsg
      });
    } finally {
      setSubmittingAction(false);
    }
  };

  // Open Receive Replacement Modal (When vendor delivers replacement with DC)
  const handleOpenReceiveReplacement = (ticket: any) => {
    setReceiveReplacementTicket(ticket);
    const alreadyRec = Number(ticket.replacementDetails?.replacementQuantityReceived || 0);
    const remQty = Math.max(0, Number(ticket.rejectedQuantity || 1) - alreadyRec);
    setReceiveReplacementForm({
      vendorDcNumber: '',
      vendorDcDate: new Date().toISOString().slice(0, 10),
      receivedQuantity: remQty,
      vehicleNumber: '',
      remarks: `Replacement received against RPL-DC #${ticket.documentNumber || ticket.ticketNumber}`,
    });
  };

  // Submit Receive Replacement Goods (Adds directly to main inventory stock)
  const handleSubmitReceiveReplacement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveReplacementTicket) return;

    setSubmittingAction(true);
    try {
      const config = { headers: { Authorization: `Bearer ${token}` } };
      const payload = {
        ticketId: receiveReplacementTicket._id,
        vendorDcNumber: receiveReplacementForm.vendorDcNumber,
        vendorDcDate: receiveReplacementForm.vendorDcDate,
        receivedQuantity: Number(receiveReplacementForm.receivedQuantity),
        vehicleNumber: receiveReplacementForm.vehicleNumber,
        remarks: receiveReplacementForm.remarks,
      };

      const res = await axios.post(`${API_BASE_URL}/api/store/mrb/receive-replacement`, payload, config);
      setReceiveReplacementTicket(null);
      setNotification({
        type: 'success',
        title: 'Replacement Restocked into Main Inventory',
        message: res.data?.message || `Successfully received ${payload.receivedQuantity} ${receiveReplacementTicket.unit} and added to main inventory stock!`
      });
      await fetchHubData();
    } catch (err: any) {
      const errMsg = err.response?.data?.message || err.message || 'Failed to record replacement delivery';
      setNotification({
        type: 'error',
        title: 'Replacement Intake Failed',
        message: errMsg
      });
    } finally {
      setSubmittingAction(false);
    }
  };

  const getSourceTypeBadge = (sourceType: string) => {
    switch (sourceType) {
      case 'IncomingQC':
        return { label: 'GRN Incoming QC', bg: 'bg-blue-50 text-blue-800 border-blue-200', icon: ClipboardCheck };
      case 'JobWorkQC':
        return { label: 'Job Work Return QC', bg: 'bg-amber-50 text-amber-800 border-amber-200', icon: Wrench };
      case 'FGQC':
        return { label: 'FG & PDI QC', bg: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: CheckSquare };
      case 'ProcessQC':
        return { label: 'Shopfloor Process QC', bg: 'bg-purple-50 text-purple-800 border-purple-200', icon: Activity };
      default:
        return { label: 'QC Inspection', bg: 'bg-slate-50 text-slate-800 border-slate-200', icon: ShieldAlert };
    }
  };

  // Helper for Status Badge Display
  const renderStatusBadge = (item: any) => {
    const isPending = !item.dispositionAction || item.dispositionAction === 'Pending' || item.status === 'Pending Disposition';

    if (isPending) {
      return (
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-amber-50 text-amber-800 border border-amber-200 block w-fit">
          🟡 Pending Action
        </span>
      );
    }

    if (item.isAddedToMainStock || item.dispositionAction === 'Added to Main Stock') {
      return (
        <div className="flex flex-col gap-0.5">
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-emerald-50 text-emerald-800 border border-emerald-200 block w-fit shadow-2xs">
            🟢 Added to Main Stock
          </span>
          {(item.resolutionReasonCategory || item.resolutionReason) && (
            <span className="text-[10px] text-emerald-700 italic font-medium line-clamp-1" title={item.resolutionReason}>
              {item.resolutionReasonCategory ? `[${item.resolutionReasonCategory}] ` : ''}
              {item.resolutionReason || 'Cleared to main inventory'}
            </span>
          )}
        </div>
      );
    }

    switch (item.dispositionAction) {
      case 'Return to Vendor':
        return (
          <div className="flex flex-col gap-0.5">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-rose-50 text-rose-800 border border-rose-200 block w-fit shadow-2xs">
              🔵 Returned to Vendor
            </span>
            {item.returnDocNumber ? (
              <span className="text-[10px] font-mono text-indigo-700 font-bold">
                {item.returnDocType || 'Doc'}: #{item.returnDocNumber}
              </span>
            ) : (
              <span className="text-[10px] font-mono text-slate-500">
                {item.rtvDetails?.debitNoteNumber || item.documentNumber || 'Issued'}
              </span>
            )}
            {item.resolutionReason && (
              <span className="text-[10px] text-slate-500 italic line-clamp-1" title={item.resolutionReason}>
                {item.resolutionReason}
              </span>
            )}
          </div>
        );
      case 'Vendor Replacement':
        const isFullyReplaced = item.replacementDetails?.isFullyReplaced || item.status === 'Completed';
        return (
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border block w-fit ${
            isFullyReplaced ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-blue-50 text-blue-800 border-blue-200'
          }`}>
            🟣 {isFullyReplaced ? `Replacement Restocked (DC #${item.replacementDetails?.replacementGRNNumber || 'Received'})` : `Replacement DC (${item.documentNumber || 'Dispatched'})`}
          </span>
        );
      case 'External Rework':
      case 'Internal Rework':
        return (
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border block w-fit ${
            item.status === 'Completed' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-indigo-50 text-indigo-800 border-indigo-200'
          }`}>
            🟠 {item.dispositionAction} ({item.status})
          </span>
        );
      case 'Scrap & Write-Off':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-slate-100 text-slate-800 border border-slate-300 block w-fit">
            🔴 Scrapped & Written Off
          </span>
        );
      case 'Accept on Deviation':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-emerald-50 text-emerald-800 border border-emerald-200 block w-fit">
            🟢 Approved on Deviation & Restocked
          </span>
        );
      default:
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-slate-50 text-slate-700 border border-slate-200 block w-fit">
            {item.dispositionAction || item.status}
          </span>
        );
    }
  };

  const handleDownloadSCNPDF = (item: any) => {
    const rejectedQty = Number(item.rejectedQuantity || 0);
    const acceptedQty = Number(item.acceptedQuantity || 0);
    const receivedQty = Number(item.receivedQuantity || (rejectedQty + acceptedQty) || 1);

    generateSCNPDF({
      scnNumber: item.ticketNumber || `SCN-${item.documentNumber || item.sourceDocNumber || 'QC'}`,
      inspectionDate: item.date || item.createdAt || new Date(),
      grnNumber: item.grnNumber || item.sourceDocNumber || item.documentNumber,
      grnDate: item.grnDate || item.date || item.createdAt,
      poReference: item.poReference || '',
      invoiceNumber: item.invoiceNumber || '',
      challanNumber: item.challanNumber || '',
      supplierName: item.vendorName || item.supplierName || 'Supplier / Vendor',
      items: [
        {
          materialName: item.materialName || 'Material Item',
          unit: item.unit || 'PCS',
          receivedQuantity: receivedQty,
          inspectedQuantity: receivedQty,
          acceptedQuantity: acceptedQty,
          rejectedQuantity: rejectedQty,
          rejectionReason: item.rejectionReason || 'Quality Defect',
          defectCategory: item.defectCategory || 'Dimensional Deviation',
          disposition: item.dispositionAction && item.dispositionAction !== 'Pending' ? item.dispositionAction : 'Rejected - Sent to MRB',
          overallStatus: 'Rejected',
          remarks: item.dispositionNotes || item.rejectionReason || ''
        }
      ],
      overallRemarks: `Store Clearance Note (SCN) Rejection Certificate. ${item.rejectionReason ? `Reason: ${item.rejectionReason}` : ''}`
    });
  };

  return (
    <div className="space-y-2.5 font-sans relative">
      {/* Toast Feedback Notification Banner */}
      <AnimatePresence>
        {notification && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-6 left-1/2 -translate-x-1/2 z-[9999] max-w-lg w-full px-4"
          >
            <div
              className={`p-4 rounded-2xl shadow-2xl border backdrop-blur-md flex items-start gap-3.5 ${
                notification.type === 'error'
                  ? 'bg-rose-50/95 dark:bg-rose-950/95 border-rose-300 dark:border-rose-800 text-rose-950 dark:text-rose-100'
                  : 'bg-emerald-50/95 dark:bg-emerald-950/95 border-emerald-300 dark:border-emerald-800 text-emerald-950 dark:text-emerald-100'
              }`}
            >
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  notification.type === 'error'
                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
                }`}
              >
                {notification.type === 'error' ? <AlertCircle size={20} /> : <CheckCircle2 size={20} />}
              </div>
              <div className="flex-1 min-w-0 pt-0.5">
                {notification.title && (
                  <h4 className="text-xs font-black uppercase tracking-wider mb-0.5">
                    {notification.title}
                  </h4>
                )}
                <p className="text-xs leading-relaxed font-medium">
                  {notification.message}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNotification(null)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Executive KPI Dashboard (Shown only on demand) */}
      {showDashboard && (
        <div className="space-y-2.5">
          {/* Filter Status Bar in Dashboard */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-900/60 rounded-xl border border-slate-200/80 dark:border-slate-800 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              {(statusFilter !== 'all' || defectFilter !== 'all' || searchTerm.trim() !== '' || storeCategory !== 'all' || supplierFilter !== 'all' || (dateFilterMode !== 'all' && (dateFilter || monthFilter))) ? (
                <>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-300 dark:border-amber-800 flex items-center gap-1">
                    <Filter size={11} />
                    <span>Filtered Scope</span>
                  </span>
                  <span className="font-bold text-slate-800 dark:text-slate-200">
                    Showing {rejectionKpis.totalRejectedTickets} of {contextScopedTickets.length} records matching filters
                  </span>
                  {statusFilter !== 'all' && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-purple-50 text-purple-700 border border-purple-200">
                      Status: {statusFilter.toUpperCase()}
                    </span>
                  )}
                  {storeCategory !== 'all' && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                      Category: {storeCategory.toUpperCase()}
                    </span>
                  )}
                  {defectFilter !== 'all' && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-rose-50 text-rose-700 border border-rose-200">
                      Defect: {defectFilter}
                    </span>
                  )}
                  {searchTerm.trim() && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200">
                      Search: &quot;{searchTerm}&quot;
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-700 flex items-center gap-1 ml-1 cursor-pointer"
                    title="Clear all rejection bin filters"
                  >
                    <RotateCcw size={11} />
                    <span>Clear Filters</span>
                  </button>
                </>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 uppercase tracking-wide">
                    <LayoutGrid size={14} className="text-rose-600 dark:text-rose-400" />
                    <span>{context === 'store' ? 'GRN Rejection Bin' : 'MRB Quality Hub'} Executive Overview</span>
                  </span>
                  <span className="text-[11px] text-slate-500 font-mono">
                    (All {contextScopedTickets.length} Records)
                  </span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowDashboard(false)}
              className="text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 flex items-center gap-1 text-[11px] font-bold cursor-pointer shrink-0"
              title="Hide Dashboard"
            >
              <span>Hide</span>
              <ChevronUp size={12} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* Card 1: Total Rejections */}
            <div className="bg-gradient-to-br from-rose-50/90 via-white to-slate-50 p-3.5 rounded-2xl border border-rose-100 shadow-2xs relative overflow-hidden">
              <div className="flex items-center justify-between text-rose-600 mb-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Total Rejected Records</span>
                <div className="w-7 h-7 rounded-xl bg-rose-100 flex items-center justify-center">
                  <ShieldAlert size={15} />
                </div>
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tracking-tight">
                {rejectionKpis.totalRejectedTickets} <span className="text-xs font-semibold text-slate-500 font-sans">Tickets</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>MRB Store Queue</span>
                <span className="font-bold text-rose-600 font-mono">Defect Items</span>
              </div>
            </div>

            {/* Card 2: Pending Disposition */}
            <div className="bg-gradient-to-br from-amber-50/90 via-white to-slate-50 p-3.5 rounded-2xl border border-amber-100 shadow-2xs relative overflow-hidden">
              <div className="flex items-center justify-between text-amber-600 mb-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Pending Action</span>
                <div className="w-7 h-7 rounded-xl bg-amber-100 flex items-center justify-center">
                  <Clock size={15} />
                </div>
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tracking-tight">
                {rejectionKpis.pendingActionCount} <span className="text-xs font-semibold text-slate-500 font-sans">Awaiting</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>Awaiting Disposition</span>
                <span className="font-bold text-amber-600 font-mono">
                  {rejectionKpis.pendingActionCount > 0 ? "Action Required" : "Queue Clear"}
                </span>
              </div>
            </div>

            {/* Card 3: RTV & Replacement */}
            <div className="bg-gradient-to-br from-blue-50/90 via-white to-slate-50 p-3.5 rounded-2xl border border-blue-100 shadow-2xs relative overflow-hidden">
              <div className="flex items-center justify-between text-blue-600 mb-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">RTV & Replacement</span>
                <div className="w-7 h-7 rounded-xl bg-blue-100 flex items-center justify-center">
                  <Truck size={15} />
                </div>
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tracking-tight">
                {rejectionKpis.rtvAndReplacementCount} <span className="text-xs font-semibold text-slate-500 font-sans">Vendor Returns</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span>Debit Notes / Replacement DCs</span>
                <span className="font-bold text-blue-600 font-mono">Dispatched</span>
              </div>
            </div>

            {/* Card 4: Scrapped / Deviation Restocked */}
            <div className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 p-3.5 rounded-2xl border border-emerald-100 shadow-2xs relative overflow-hidden">
              <div className="flex items-center justify-between text-emerald-700 mb-1.5">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  {context === 'store' ? 'Restocked to Main Stock' : 'Scrap & Write-Off'}
                </span>
                <div className="w-7 h-7 rounded-xl bg-emerald-100 flex items-center justify-center">
                  {context === 'store' ? <CheckCircle2 size={15} /> : <Trash2 size={15} />}
                </div>
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tracking-tight">
                {context === 'store' ? (rejectionKpis.addedToMainStockCount + rejectionKpis.deviationCount) : rejectionKpis.scrapAndWriteOffCount} <span className="text-xs font-semibold text-slate-500 font-sans">Tickets</span>
              </div>
              <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-bold text-emerald-700 font-mono">
                  {context === 'store' ? 'Restocked to Main Inv' : 'Written Off'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowDashboard(false)}
                  className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md text-[10px] font-semibold transition-all flex items-center gap-1 cursor-pointer"
                  title="Hide Dashboard"
                >
                  <span>Hide</span>
                  <ChevronUp size={11} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 1. Category Switcher Tabs with Refresh Button at Last Position */}
      {context === 'store' ? (
        /* Store Inventory: Strictly 5 GRN & Inward Types */
        <div className="bg-white p-1.5 rounded-xl border border-slate-200/90 shadow-2xs flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x py-0.5">
            {[
              { id: 'all', label: 'All GRN Rejections', count: categoryCounts.all },
              { id: 'rm', label: 'Raw Materials (RM)', count: categoryCounts.rm },
              { id: 'bo', label: 'Bought-Out (BO)', count: categoryCounts.bo },
              { id: 'consumable', label: 'Consumables', count: categoryCounts.consumable },
              { id: 'fg', label: 'Finished Goods (FG)', count: categoryCounts.fg },
              { id: 'pdi', label: 'PDI Inspection', count: categoryCounts.pdi },
            ].map(tab => {
              const isSel = storeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setStoreCategory(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
                    isSel
                      ? 'bg-blue-50 border-blue-500 text-blue-900 shadow-2xs'
                      : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100 text-slate-700 font-medium'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono font-bold ${
                    isSel ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {/* Dashboard Show/Hide Toggle */}
            <button
              type="button"
              onClick={() => setShowDashboard(!showDashboard)}
              className="px-2.5 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs shrink-0"
              title={showDashboard ? "Hide executive dashboard" : "Show executive dashboard"}
            >
              {showDashboard ? <LayoutGrid size={13} className="text-indigo-600" /> : <Eye size={13} className="text-slate-500" />}
              <span className="hidden sm:inline">{showDashboard ? "Hide Dashboard" : "Show Dashboard"}</span>
            </button>

            {/* Refresh Button at Tab Last Position */}
            <button
              onClick={fetchHubData}
              disabled={loading}
              className="px-2.5 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs shrink-0"
              title="Refresh Rejection Records"
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>
      ) : context === 'wip-jobwork' ? (
        /* WIP Job Work: Strictly 3 Returnable DC Types */
        <div className="bg-white p-1.5 rounded-xl border border-slate-200/90 shadow-2xs flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x py-0.5">
            {[
              { id: 'all', label: 'All Returnable DCs', count: categoryCounts.all },
              { id: 'store-to-wip', label: 'Store to WIP DC', count: categoryCounts.storeToWip },
              { id: 'wip-to-wip', label: 'WIP to WIP DC', count: categoryCounts.wipToWip },
              { id: 'store-conversion', label: 'Standard & Assembly DC', count: categoryCounts.conversion },
            ].map(tab => {
              const isSel = jwCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setJwCategory(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
                    isSel
                      ? 'bg-amber-50 border-amber-500 text-amber-900 font-bold shadow-2xs'
                      : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100 text-slate-700 font-medium'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono font-bold ${
                    isSel ? 'bg-amber-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Refresh Button at Tab Last Position */}
          <button
            onClick={fetchHubData}
            disabled={loading}
            className="px-2.5 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs shrink-0"
            title="Refresh Rejection Records"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      ) : (
        /* Quality Master Context */
        <div className="bg-white p-1.5 rounded-xl border border-slate-200/90 shadow-2xs flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x py-0.5">
            {[
              { id: 'all', label: 'All QC Sources', icon: Layers, count: allTickets.length },
              { id: 'IncomingQC', label: 'Incoming QC', icon: ClipboardCheck, count: allTickets.filter(t => t.sourceType === 'IncomingQC').length },
              { id: 'ProcessQC', label: 'Process QC', icon: Activity, count: allTickets.filter(t => t.sourceType === 'ProcessQC').length },
              { id: 'JobWorkQC', label: 'Job Work QC', icon: Wrench, count: allTickets.filter(t => t.sourceType === 'JobWorkQC').length },
              { id: 'FGQC', label: 'FG & PDI QC', icon: CheckSquare, count: allTickets.filter(t => t.sourceType === 'FGQC').length },
            ].map(tab => {
              const Icon = tab.icon;
              const isSel = activeQcType === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveQcType(tab.id as any)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap ${
                    isSel
                      ? 'bg-blue-50 border-blue-500 text-blue-900 font-bold shadow-2xs'
                      : 'bg-slate-50/70 border-slate-200/80 hover:bg-slate-100 text-slate-700 font-medium'
                  }`}
                >
                  <Icon size={13} className={isSel ? 'text-blue-600' : 'text-slate-400'} />
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono font-bold ${
                    isSel ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            onClick={fetchHubData}
            disabled={loading}
            className="px-2.5 sm:px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs shrink-0"
            title="Refresh Rejection Records"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      )}

      {/* 2. Responsive Filter Toolbar: Desktop inline + Mobile Collapsible */}
      <div className="bg-white p-2 sm:p-2.5 rounded-xl border border-slate-200/90 shadow-2xs">
        {/* Desktop View (md:flex) */}
        <div className="hidden md:flex flex-wrap items-center justify-between gap-2">
          {/* Left Side Controls: Search, Supplier, Status, Defect */}
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
            {/* Search Input */}
            <div className="relative flex-1 min-w-[170px] max-w-xs">
              <Search className="absolute left-2.5 top-2 text-slate-400" size={13} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search material or doc #..."
                className="w-full pl-7 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none text-slate-800 focus:bg-white focus:border-blue-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {/* Supplier-wise Filter */}
            <select
              value={supplierFilter}
              onChange={(e) => setSupplierFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-medium text-slate-700 outline-none cursor-pointer focus:bg-white focus:border-blue-500 max-w-[200px]"
            >
              <option value="all">All Suppliers / Vendors</option>
              {uniqueSuppliers.map(sup => (
                <option key={sup} value={sup}>{sup}</option>
              ))}
            </select>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-medium text-slate-700 outline-none cursor-pointer focus:bg-white focus:border-blue-500"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Action</option>
              <option value="main-stock">Added to Main Stock</option>
              <option value="rtv">Return to Vendor (Debit Note / DC)</option>
              <option value="replacement">Vendor Replacement</option>
              <option value="rework">Rework</option>
              <option value="scrap">Scrapped & Written Off</option>
              <option value="deviation">Approved on Deviation</option>
            </select>

            {/* Defect Category Filter */}
            <select
              value={defectFilter}
              onChange={(e) => setDefectFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-medium text-slate-700 outline-none cursor-pointer focus:bg-white focus:border-blue-500"
            >
              <option value="all">All Defects</option>
              <option value="Dimensional Deviation">Dimensional</option>
              <option value="Visual / Surface Defect">Visual / Surface</option>
              <option value="Material Chemical / Hardness Failure">Chemical / Hardness</option>
              <option value="Machining Defect / Burr">Machining / Burr</option>
              <option value="Subcontractor Flaw">Subcontractor Flaw</option>
            </select>

            {activeFilterCount > 0 && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold cursor-pointer underline px-1"
              >
                Clear Filters
              </button>
            )}
          </div>

          {/* Right Side: Date-wise and Month-wise Filter Controls */}
          <div className="flex items-center gap-1.5 bg-slate-50 p-1 rounded-lg border border-slate-200">
            <div className="flex items-center gap-0.5 text-xs font-semibold">
              <button
                onClick={() => { setDateFilterMode('last_2_months'); setDateFilter(''); setMonthFilter(''); }}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer transition-all ${
                  dateFilterMode === 'last_2_months' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Last 2M
              </button>
              <button
                onClick={() => { setDateFilterMode('all'); setDateFilter(''); setMonthFilter(''); }}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer transition-all ${
                  dateFilterMode === 'all' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                All Dates
              </button>
              <button
                onClick={() => setDateFilterMode('daily')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer transition-all ${
                  dateFilterMode === 'daily' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Day
              </button>
              <button
                onClick={() => setDateFilterMode('monthly')}
                className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer transition-all ${
                  dateFilterMode === 'monthly' ? 'bg-white text-slate-800 shadow-2xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                Month
              </button>
            </div>

            {dateFilterMode === 'daily' && (
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="h-7 px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-800 font-mono outline-none"
              />
            )}

            {dateFilterMode === 'monthly' && (
              <input
                type="month"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="h-7 px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-800 font-mono outline-none"
              />
            )}
          </div>
        </div>

        {/* Mobile View (md:hidden) */}
        <div className="md:hidden flex flex-col gap-2">
          {/* Top Row: Search Input + Filters Toggle Button */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-2.5 top-2 text-slate-400" size={13} />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search material or doc #..."
                className="w-full pl-7 pr-7 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg outline-none text-slate-800 focus:bg-white focus:border-blue-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowMobileFilters(prev => !prev)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer shrink-0 ${
                showMobileFilters || activeFilterCount > 0
                  ? 'bg-blue-50 border-blue-500 text-blue-800 shadow-2xs'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <SlidersHorizontal size={13} />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="w-4 h-4 rounded-full bg-blue-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
              {showMobileFilters ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>

          {/* Active Filter Chips (if any active filter) */}
          {(activeFilterCount > 0 || searchTerm) && (
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar scroll-smooth touch-pan-x py-0.5">
              {supplierFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-blue-50 text-blue-800 border border-blue-200 shrink-0">
                  <span>Vendor: {supplierFilter}</span>
                  <button onClick={() => setSupplierFilter('all')} className="hover:text-blue-900 cursor-pointer">
                    <X size={11} />
                  </button>
                </span>
              )}
              {statusFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-indigo-50 text-indigo-800 border border-indigo-200 shrink-0">
                  <span>Status: {statusFilter}</span>
                  <button onClick={() => setStatusFilter('all')} className="hover:text-indigo-900 cursor-pointer">
                    <X size={11} />
                  </button>
                </span>
              )}
              {defectFilter !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-rose-50 text-rose-800 border border-rose-200 shrink-0">
                  <span>Defect: {defectFilter}</span>
                  <button onClick={() => setDefectFilter('all')} className="hover:text-rose-900 cursor-pointer">
                    <X size={11} />
                  </button>
                </span>
              )}
              {dateFilterMode !== 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                  <span>Date: {dateFilterMode === 'last_2_months' ? 'Last 2 Months' : (dateFilter || monthFilter || dateFilterMode)}</span>
                  <button onClick={() => { setDateFilterMode('all'); setDateFilter(''); setMonthFilter(''); }} className="hover:text-amber-900 cursor-pointer">
                    <X size={11} />
                  </button>
                </span>
              )}
              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[10px] text-rose-600 hover:text-rose-800 font-bold underline cursor-pointer shrink-0 ml-1"
              >
                Clear all
              </button>
            </div>
          )}

          {/* Expandable Mobile Filters Panel */}
          {showMobileFilters && (
            <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 space-y-2.5 mt-1 animate-in fade-in duration-150">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Supplier / Vendor
                  </label>
                  <select
                    value={supplierFilter}
                    onChange={(e) => setSupplierFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-medium text-slate-700 outline-none"
                  >
                    <option value="all">All Suppliers / Vendors</option>
                    {uniqueSuppliers.map(sup => (
                      <option key={sup} value={sup}>{sup}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Disposition Status
                  </label>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-medium text-slate-700 outline-none"
                  >
                    <option value="all">All Statuses</option>
                    <option value="pending">Pending Action</option>
                    <option value="main-stock">Added to Main Stock</option>
                    <option value="rtv">Return to Vendor (Debit Note / DC)</option>
                    <option value="replacement">Vendor Replacement</option>
                    <option value="rework">Rework</option>
                    <option value="scrap">Scrapped & Written Off</option>
                    <option value="deviation">Approved on Deviation</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Defect Classification
                  </label>
                  <select
                    value={defectFilter}
                    onChange={(e) => setDefectFilter(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-medium text-slate-700 outline-none"
                  >
                    <option value="all">All Defects</option>
                    <option value="Dimensional Deviation">Dimensional</option>
                    <option value="Visual / Surface Defect">Visual / Surface</option>
                    <option value="Material Chemical / Hardness Failure">Chemical / Hardness</option>
                    <option value="Machining Defect / Burr">Machining / Burr</option>
                    <option value="Subcontractor Flaw">Subcontractor Flaw</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-wide mb-1">
                    Date Range Filter
                  </label>
                  <div className="flex items-center gap-1">
                    <div className="flex items-center gap-0.5 bg-white p-0.5 rounded border border-slate-200">
                      <button
                        type="button"
                        onClick={() => { setDateFilterMode('all'); setDateFilter(''); setMonthFilter(''); }}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                          dateFilterMode === 'all' ? 'bg-blue-50 text-blue-800' : 'text-slate-500'
                        }`}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        onClick={() => setDateFilterMode('daily')}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                          dateFilterMode === 'daily' ? 'bg-blue-50 text-blue-800' : 'text-slate-500'
                        }`}
                      >
                        Day
                      </button>
                      <button
                        type="button"
                        onClick={() => setDateFilterMode('monthly')}
                        className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                          dateFilterMode === 'monthly' ? 'bg-blue-50 text-blue-800' : 'text-slate-500'
                        }`}
                      >
                        Month
                      </button>
                    </div>

                    {dateFilterMode === 'daily' && (
                      <input
                        type="date"
                        value={dateFilter}
                        onChange={(e) => setDateFilter(e.target.value)}
                        className="flex-1 h-7 px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-800 font-mono outline-none"
                      />
                    )}

                    {dateFilterMode === 'monthly' && (
                      <input
                        type="month"
                        value={monthFilter}
                        onChange={(e) => setMonthFilter(e.target.value)}
                        className="flex-1 h-7 px-2 text-[11px] bg-white border border-slate-200 rounded text-slate-800 font-mono outline-none"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="flex justify-between items-center pt-2 border-t border-slate-200/70">
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="text-xs text-rose-600 font-semibold cursor-pointer hover:underline"
                >
                  Reset All Filters
                </button>
                <button
                  type="button"
                  onClick={() => setShowMobileFilters(false)}
                  className="px-3 py-1 bg-blue-600 text-white rounded-md text-xs font-bold cursor-pointer"
                >
                  Apply & Close
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Pure Light Unified Table */}
      <div className="bg-white border border-slate-200/90 rounded-xl shadow-2xs overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-slate-400">
            <RefreshCw className="animate-spin mx-auto mb-2 opacity-50" size={20} />
            <p className="text-xs font-semibold">Loading rejection records...</p>
          </div>
        ) : currentList.length === 0 ? (
          <div className="p-10 text-center text-slate-400 space-y-1.5">
            <CheckCircle2 className="mx-auto text-emerald-500 opacity-60" size={28} />
            <h4 className="text-sm font-bold text-slate-700">
              No rejection records match this filter
            </h4>
            <p className="text-xs text-slate-500">Try changing the category, supplier, date, or clear your search term.</p>
          </div>
        ) : (
          <>
            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[350px]">
              <table className="w-full text-xs text-left">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs text-slate-600 font-bold border-b border-slate-200 uppercase tracking-wider text-[11px] shadow-2xs">
                  <tr>
                    <th className="px-3.5 py-2.5">QC Phase / Doc #</th>
                    <th className="px-3.5 py-2.5">Material & Technical Description</th>
                    <th className="px-3.5 py-2.5 text-center">Defect Qty</th>
                    <th className="px-3.5 py-2.5">Defect Reason & Root Cause</th>
                    <th className="px-3.5 py-2.5">Supplier / Origin</th>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5 text-right">Actions & Documents</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-800">
                  {currentList.map((item, idx) => {
                    const qty = Number(item.rejectedQuantity || item.reworkDetails?.reworkScrappedQuantity || 0);
                    const badge = getSourceTypeBadge(item.sourceType);
                    const BadgeIcon = badge.icon;
                    const { isEditable, remainingHours } = get24HourEditInfo(item);
                    const techDesc = item.technicalDescription || item.description || item.descriptions || item.materialDescription;
                    const isPending = !item.dispositionAction || item.dispositionAction === 'Pending' || item.status === 'Pending Disposition';
                    const partNo = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode;

                    return (
                      <tr key={item._id || idx} className="hover:bg-slate-50/70 transition-colors">
                        {/* QC Phase & Document */}
                        <td className="px-3.5 py-2.5 align-top">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border flex items-center gap-1 w-fit ${badge.bg}`}>
                            <BadgeIcon size={11} />
                            {badge.label}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-slate-700 block mt-1">
                            {item.documentNumber || item.sourceDocNumber || item.ticketNumber}
                          </span>
                          {item.jobWorkType && (
                            <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200 block w-fit mt-0.5">
                              {item.jobWorkType}
                            </span>
                          )}
                        </td>

                        {/* Material & Description (Strict AGENTS.md with prominent Part Number) */}
                        <td className="px-3.5 py-2.5 align-top max-w-[280px]">
                          <div className="font-bold text-slate-900 text-xs sm:text-sm">
                            {item.materialName || "Material Item"}
                          </div>
                          {techDesc ? (
                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                              {techDesc}
                            </div>
                          ) : (
                            <div className="text-[10px] text-slate-400 mt-0.5 italic">
                              No technical description recorded
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {partNo && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200/80 shadow-2xs" title="Item Part Number">
                                <span className="text-[9px] font-sans font-semibold text-indigo-500 uppercase tracking-wide">Part No:</span>
                                <span>{partNo}</span>
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400 font-medium">
                              Category: {item.itemType || item.grnCategory?.toUpperCase() || 'Material'}
                            </span>
                          </div>
                        </td>

                        {/* Defect Qty */}
                        <td className="px-3.5 py-2.5 align-top text-center">
                          <span className="px-2 py-0.5 bg-rose-50 text-rose-700 font-mono font-bold text-xs rounded-md border border-rose-200 block w-fit mx-auto">
                            {qty} {item.unit || 'KG'}
                          </span>
                          {item.unitRate > 0 && (
                            <span className="text-[10px] text-slate-400 block mt-0.5 font-mono">
                              ₹{(qty * item.unitRate).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                            </span>
                          )}
                        </td>

                        {/* Defect Reason */}
                        <td className="px-3.5 py-2.5 align-top max-w-[200px]">
                          <span className="px-1.5 py-0.5 bg-slate-100 text-slate-700 rounded font-semibold text-[10px] block w-fit mb-0.5">
                            {item.defectCategory || 'Inspection Defect'}
                          </span>
                          <p className="text-[11px] text-slate-600 line-clamp-2" title={item.rejectionReason}>
                            {item.rejectionReason || 'Quality non-conformance'}
                          </p>
                        </td>

                        {/* Origin / Supplier */}
                        <td className="px-3.5 py-2.5 align-top">
                          <div className="font-semibold text-slate-800 text-xs">
                            {item.vendorName || item.supplierName || item.workstation || 'Internal Facility'}
                          </div>
                          {item.scrapDetails?.scrapLocation && (
                            <span className="text-[10px] font-mono text-rose-600 block">Bay: {item.scrapDetails.scrapLocation}</span>
                          )}
                          <span className="text-[10px] text-slate-400 font-mono block mt-0.5">
                            {new Date(item.createdAt || item.date || item.dispositionDate || Date.now()).toLocaleDateString('en-GB')}
                          </span>
                        </td>

                        {/* Prominent Status Display */}
                        <td className="px-3.5 py-2.5 align-top">
                          {renderStatusBadge(item)}

                          {/* 24-Hour Edit Window Indicator */}
                          {item.dispositionDate && (
                            <div className="mt-1">
                              {isEditable ? (
                                <span className="text-[9.5px] font-mono text-amber-700 flex items-center gap-1 font-semibold">
                                  <Clock size={10} /> {remainingHours.toFixed(1)}h edit window
                                </span>
                              ) : (
                                <span className="text-[9.5px] font-mono text-slate-400 flex items-center gap-1">
                                  <Lock size={10} /> Locked
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* Actions & Documents */}
                        <td className="px-3.5 py-2.5 align-top text-right space-y-1">
                          {isPending ? (
                            <button
                              onClick={() => handleOpenActionModal(item)}
                              className={`px-2.5 py-1.5 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-[11px] flex items-center gap-1 ml-auto ${
                                context === 'store'
                                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700'
                                  : 'bg-blue-600 hover:bg-blue-700'
                              }`}
                            >
                              <span>{context === 'store' ? 'Take Action' : 'Action'}</span>
                              <ArrowRight size={12} />
                            </button>
                          ) : item.dispositionAction === 'Vendor Replacement' && !item.replacementDetails?.isFullyReplaced && item.status !== 'Completed' ? (
                            <button
                              onClick={() => handleOpenReceiveReplacement(item)}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-[11px] flex items-center gap-1 ml-auto"
                              title="Receive replacement goods delivered with Vendor DC and add to main inventory stock"
                            >
                              <Truck size={12} />
                              <span>Receive Replacement</span>
                            </button>
                          ) : item.dispositionAction?.includes('Rework') && item.status === 'In Progress' ? (
                            <button
                              onClick={() => handleOpenReworkComplete(item)}
                              className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-[11px] flex items-center gap-1 ml-auto"
                            >
                              <CheckCheck size={12} />
                              <span>Complete QC</span>
                            </button>
                          ) : null}

                          {/* 24-Hour Edit Action */}
                          {isEditable && (
                            <button
                              onClick={() => handleOpenEditModal(item)}
                              className="px-2 py-1 bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-300 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer ml-auto"
                            >
                              <Edit3 size={10} />
                              <span>Edit ({remainingHours.toFixed(0)}h)</span>
                            </button>
                          )}

                          {/* Download Document Passes */}
                          <div className="flex items-center justify-end gap-1 flex-wrap pt-0.5">
                            {/* SCN Inspection PDF Certificate */}
                            {(item.sourceType === 'IncomingQC' || item.sourceType === 'FGQC' || item.grnNumber || context === 'store') && (
                              <button
                                onClick={() => handleDownloadSCNPDF(item)}
                                className="px-1.5 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                                title="Download Store Clearance Note (SCN) PDF"
                              >
                                <FileText size={10} />
                                <span>SCN PDF</span>
                              </button>
                            )}

                            {/* Original Scanned Invoice / Delivery Challan Document */}
                            {item.originalScannedPdf && (
                              <a
                                href={item.originalScannedPdf}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                                title="View Original Scanned Vendor Bill / Delivery Challan PDF"
                              >
                                <Eye size={10} />
                                <span>Scanned Doc</span>
                              </a>
                            )}

                            {item.dispositionAction === 'Return to Vendor' && (
                              <button
                                onClick={() => generateReturnInvoicePDF(item)}
                                className="px-1.5 py-0.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Download GST Debit Note / Return Bill"
                              >
                                <Download size={10} />
                                <span>Debit Note</span>
                              </button>
                            )}

                            {item.dispositionAction === 'Vendor Replacement' && (
                              <button
                                onClick={() => generateReplacementDcPDF(item)}
                                className="px-1.5 py-0.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Download Replacement Delivery Challan"
                              >
                                <Download size={10} />
                                <span>DC Pass</span>
                              </button>
                            )}

                            {(item.dispositionAction === 'Scrap & Write-Off' || item.reworkDetails?.reworkScrappedQuantity > 0) && (
                              <button
                                onClick={() => generateScrapCertificatePDF(item)}
                                className="px-1.5 py-0.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Download Scrap Certificate"
                              >
                                <Download size={10} />
                                <span>Scrap Cert</span>
                              </button>
                            )}

                            {item.dispositionAction && item.dispositionAction !== 'Pending' && (
                              <button
                                onClick={() => generateMRBCorrectiveActionPDF(item)}
                                className="px-1.5 py-0.5 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                                title="Download Action Sheet"
                              >
                                <Printer size={10} />
                                <span>Report</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card View (Strict AGENTS.md Compliance with pb-28 for bottom bar) */}
            <div className="block md:hidden max-h-[calc(100vh-270px)] overflow-y-auto p-2.5 sm:p-3 space-y-3 pb-28 sm:pb-20 bg-slate-50/50">
              {currentList.map((item, idx) => {
                const qty = Number(item.rejectedQuantity || item.reworkDetails?.reworkScrappedQuantity || 0);
                const badge = getSourceTypeBadge(item.sourceType);
                const BadgeIcon = badge.icon;
                const { isEditable, remainingHours } = get24HourEditInfo(item);
                const techDesc = item.technicalDescription || item.description || item.descriptions || item.materialDescription;
                const isPending = !item.dispositionAction || item.dispositionAction === 'Pending' || item.status === 'Pending Disposition';
                const partNo = item.partNumber || item.partNo || item.itemCode || item.materialCode || item.componentCode;

                return (
                  <div
                    key={item._id || idx}
                    className="bg-white p-3.5 rounded-xl border border-slate-200/90 shadow-2xs flex flex-col gap-2.5 transition-all hover:border-slate-300"
                  >
                    {/* Card Header: Doc #, QC Phase badge, Status */}
                    <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border flex items-center gap-1 shrink-0 ${badge.bg}`}>
                            <BadgeIcon size={11} />
                            {badge.label}
                          </span>
                          <span className="font-mono text-xs font-bold text-slate-800 truncate">
                            {item.documentNumber || item.sourceDocNumber || item.ticketNumber}
                          </span>
                        </div>
                        {item.jobWorkType && (
                          <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-200 block w-fit mt-1">
                            {item.jobWorkType}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-col items-end shrink-0 gap-1">
                        {renderStatusBadge(item)}
                        {item.dispositionDate && (
                          isEditable ? (
                            <span className="text-[9.5px] font-mono text-amber-700 flex items-center gap-1 font-semibold">
                              <Clock size={10} /> {remainingHours.toFixed(1)}h edit
                            </span>
                          ) : (
                            <span className="text-[9.5px] font-mono text-slate-400 flex items-center gap-1">
                              <Lock size={10} /> Locked
                            </span>
                          )
                        )}
                      </div>
                    </div>

                    {/* Material & Description - Strictly AGENTS.md compliant */}
                    <div>
                      <div className="font-bold text-slate-900 text-sm">
                        {item.materialName || "Material Item"}
                      </div>
                      {techDesc ? (
                        <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                          {techDesc}
                        </div>
                      ) : (
                        <div className="text-[10px] text-slate-400 mt-0.5 italic">
                          No technical description recorded
                        </div>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        {partNo && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-mono font-bold bg-indigo-50 text-indigo-800 border border-indigo-200/80 shadow-2xs" title="Item Part Number">
                            <span className="text-[9px] font-sans font-semibold text-indigo-500 uppercase tracking-wide">Part No:</span>
                            <span>{partNo}</span>
                          </span>
                        )}
                        <span className="text-[10px] text-slate-400 font-medium">
                          Category: {item.itemType || item.grnCategory?.toUpperCase() || 'Material'}
                        </span>
                      </div>
                    </div>

                    {/* Key Details Grid: Defect Qty, Origin, Defect Reason */}
                    <div className="grid grid-cols-2 gap-2 bg-slate-50/80 p-2.5 rounded-lg border border-slate-100 text-xs">
                      <div>
                        <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wide block">Defect Quantity</span>
                        <div className="flex items-baseline gap-1 mt-0.5">
                          <span className="font-bold text-rose-700 font-mono text-sm">
                            {qty} {item.unit || 'KG'}
                          </span>
                          {item.unitRate > 0 && (
                            <span className="text-[10px] text-slate-400 font-mono">
                              (₹{(qty * item.unitRate).toLocaleString('en-IN', { maximumFractionDigits: 0 })})
                            </span>
                          )}
                        </div>
                      </div>

                      <div>
                        <span className="text-[10px] font-medium text-slate-400 uppercase tracking-wide block">Origin / Vendor</span>
                        <span className="font-semibold text-slate-800 text-xs truncate block mt-0.5" title={item.vendorName || item.supplierName}>
                          {item.vendorName || item.supplierName || item.workstation || 'Internal Facility'}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono block">
                          {new Date(item.createdAt || item.date || item.dispositionDate || Date.now()).toLocaleDateString('en-GB')}
                        </span>
                      </div>

                      <div className="col-span-2 pt-1.5 border-t border-slate-200/60">
                        <div className="flex items-center gap-1.5 mb-0.5">
                          <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.2 bg-slate-200/80 text-slate-700 rounded">
                            {item.defectCategory || 'Inspection Defect'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2">
                          {item.rejectionReason || 'Quality non-conformance'}
                        </p>
                      </div>
                    </div>

                    {/* Action Buttons & Documents */}
                    <div className="pt-2 border-t border-slate-100 flex flex-col gap-2">
                      {/* Primary Action Button */}
                      {isPending ? (
                        <button
                          onClick={() => handleOpenActionModal(item)}
                          className={`w-full py-2 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-xs flex items-center justify-center gap-1.5 ${
                            context === 'store'
                              ? 'bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700'
                              : 'bg-blue-600 hover:bg-blue-700'
                          }`}
                        >
                          <span>{context === 'store' ? 'Take Action' : 'Action Pathway'}</span>
                          <ArrowRight size={13} />
                        </button>
                      ) : item.dispositionAction === 'Vendor Replacement' && !item.replacementDetails?.isFullyReplaced && item.status !== 'Completed' ? (
                        <button
                          onClick={() => handleOpenReceiveReplacement(item)}
                          className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-xs flex items-center justify-center gap-1.5"
                        >
                          <Truck size={13} />
                          <span>Receive Replacement (Vendor DC)</span>
                        </button>
                      ) : item.dispositionAction?.includes('Rework') && item.status === 'In Progress' ? (
                        <button
                          onClick={() => handleOpenReworkComplete(item)}
                          className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-2xs transition-all cursor-pointer text-xs flex items-center justify-center gap-1.5"
                        >
                          <CheckCheck size={14} />
                          <span>Complete QC Clearance</span>
                        </button>
                      ) : null}

                      {/* Edit button if within 24h */}
                      {isEditable && (
                        <button
                          onClick={() => handleOpenEditModal(item)}
                          className="w-full py-1.5 bg-amber-50 text-amber-800 hover:bg-amber-100 border border-amber-300 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Edit3 size={12} />
                          <span>Edit Action ({remainingHours.toFixed(0)}h remaining)</span>
                        </button>
                      )}

                      {/* Download Document Passes */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {(item.sourceType === 'IncomingQC' || item.sourceType === 'FGQC' || item.grnNumber || context === 'store') && (
                          <button
                            onClick={() => handleDownloadSCNPDF(item)}
                            className="px-2 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                            title="Download Store Clearance Note (SCN) PDF"
                          >
                            <FileText size={11} />
                            <span>SCN PDF</span>
                          </button>
                        )}

                        {item.originalScannedPdf && (
                          <a
                            href={item.originalScannedPdf}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                            title="View Original Scanned Vendor Bill / Delivery Challan PDF"
                          >
                            <Eye size={11} />
                            <span>Scanned Doc</span>
                          </a>
                        )}

                        {item.dispositionAction === 'Return to Vendor' && (
                          <button
                            onClick={() => generateReturnInvoicePDF(item)}
                            className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Download GST Debit Note / Return Bill"
                          >
                            <Download size={11} />
                            <span>Debit Note</span>
                          </button>
                        )}

                        {item.dispositionAction === 'Vendor Replacement' && (
                          <button
                            onClick={() => generateReplacementDcPDF(item)}
                            className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Download Replacement Delivery Challan"
                          >
                            <Download size={11} />
                            <span>DC Pass</span>
                          </button>
                        )}

                        {(item.dispositionAction === 'Scrap & Write-Off' || item.reworkDetails?.reworkScrappedQuantity > 0) && (
                          <button
                            onClick={() => generateScrapCertificatePDF(item)}
                            className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Download Scrap Certificate"
                          >
                            <Download size={11} />
                            <span>Scrap Cert</span>
                          </button>
                        )}

                        {item.dispositionAction && item.dispositionAction !== 'Pending' && (
                          <button
                            onClick={() => generateMRBCorrectiveActionPDF(item)}
                            className="px-2 py-1 bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Download Action Sheet"
                          >
                            <Printer size={11} />
                            <span>Report</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 4. Action Disposition Modal */}
      <AnimatePresence>
        {selectedTicket && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-2xs z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white w-full max-w-2xl rounded-xl shadow-xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            >
              <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center shrink-0">
                <div>
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {selectedTicket.sourceType === 'JobWorkQC' ? 'Job Work QC Action' : 'Store GRN QC Action'}
                  </span>
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 mt-1">
                    Disposition: {selectedTicket.materialName} ({selectedTicket.rejectedQuantity} {selectedTicket.unit})
                  </h3>
                  {(selectedTicket.partNumber || selectedTicket.partNo || selectedTicket.materialCode || selectedTicket.itemCode) && (
                    <div className="text-[11px] font-mono font-bold text-indigo-700 mt-0.5 flex items-center gap-1">
                      <span className="text-[9px] font-sans text-slate-500 uppercase font-semibold">Part No:</span>
                      <span>{selectedTicket.partNumber || selectedTicket.partNo || selectedTicket.materialCode || selectedTicket.itemCode}</span>
                    </div>
                  )}
                </div>
                <button
                  onClick={() => setSelectedTicket(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <XCircle size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitAction} className="p-3.5 sm:p-4 space-y-3.5 text-xs overflow-y-auto flex-1">
                {context === 'store' ? (
                  /* STREAMLINED STORE GRN REJECTION RESOLUTION */
                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
                        Select Rejection Resolution:
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {/* Pathway 1: Add to Main Stock */}
                        <div
                          onClick={() => setActionType('Added to Main Stock')}
                          className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                            actionType === 'Added to Main Stock'
                              ? 'border-emerald-600 bg-emerald-50/70 shadow-sm'
                              : 'border-slate-200 hover:border-emerald-300 bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div className={`p-2 rounded-lg ${actionType === 'Added to Main Stock' ? 'bg-emerald-600 text-white' : 'bg-emerald-100 text-emerald-700'}`}>
                              <CheckCircle2 size={16} />
                            </div>
                            <div>
                              <span className="text-xs font-extrabold text-slate-900 block">
                                1. Add to Main Stock
                              </span>
                              <span className="text-[11px] text-slate-500">
                                Restock to usable store inventory
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-semibold text-emerald-800 mt-2 bg-emerald-100/70 px-2 py-0.5 rounded w-fit">
                            Requires verified reason (Deviation / Rework)
                          </span>
                        </div>

                        {/* Pathway 2: Return to Vendor */}
                        <div
                          onClick={() => setActionType('Return to Vendor')}
                          className={`p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col justify-between ${
                            actionType === 'Return to Vendor'
                              ? 'border-rose-600 bg-rose-50/70 shadow-sm'
                              : 'border-slate-200 hover:border-rose-300 bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div className={`p-2 rounded-lg ${actionType === 'Return to Vendor' ? 'bg-rose-600 text-white' : 'bg-rose-100 text-rose-700'}`}>
                              <Truck size={16} />
                            </div>
                            <div>
                              <span className="text-xs font-extrabold text-slate-900 block">
                                2. Return to Vendor (RTV)
                              </span>
                              <span className="text-[11px] text-slate-500">
                                Deduct & attach Return DC / Invoice
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-semibold text-rose-800 mt-2 bg-rose-100/70 px-2 py-0.5 rounded w-fit">
                            Links Delivery Challan or Invoice #
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Subform: Add to Main Stock */}
                    {actionType === 'Added to Main Stock' && (
                      <div className="p-3 bg-emerald-50/50 rounded-xl border border-emerald-200 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                            <CheckCircle2 size={14} className="text-emerald-700" />
                            Main Inventory Stock Credit
                          </span>
                          <span className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded">
                            +{selectedTicket.rejectedQuantity} {selectedTicket.unit} to Main Stock
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Reason Category <span className="text-rose-500">*</span>
                          </label>
                          <select
                            value={resolutionReasonCategory}
                            onChange={e => setResolutionReasonCategory(e.target.value)}
                            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          >
                            <option value="Deviation">Deviation (Approved Deviation / Use As Is)</option>
                            <option value="Rework Done & Cleared">Rework Done & Cleared (Defect Corrected)</option>
                            <option value="QC Concession">QC Concession (Minor Non-Critical Variation)</option>
                            <option value="Packaging / Transit Issue Resolved">Packaging / Transit Issue Resolved</option>
                            <option value="Other">Other Operational Clearance</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Reason & Detailed Remarks <span className="text-rose-500">*</span>
                          </label>
                          <textarea
                            rows={2}
                            value={resolutionReason}
                            onChange={e => setResolutionReason(e.target.value)}
                            placeholder="State justification: e.g. Rework done and verified, approved on deviation by QC Lead..."
                            className="w-full p-2 border border-slate-300 rounded-lg bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-emerald-500"
                            required
                          />
                        </div>

                        <div className="p-2 bg-emerald-100/70 rounded-lg text-[11px] text-emerald-900 font-medium flex items-center gap-1.5">
                          <CheckCircle2 size={14} className="text-emerald-700 shrink-0" />
                          <span>
                            Submitting will remove this item from the rejection bin and immediately credit <strong>{selectedTicket.rejectedQuantity} {selectedTicket.unit}</strong> into <strong>Main Inventory Available Stock</strong>.
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Subform: Return to Vendor */}
                    {actionType === 'Return to Vendor' && (
                      <div className="p-3 bg-rose-50/50 rounded-xl border border-rose-200 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-rose-900 flex items-center gap-1.5">
                            <Truck size={14} className="text-rose-700" />
                            Vendor Return Details
                          </span>
                          <span className="text-[11px] font-mono font-bold text-rose-800 bg-rose-100 px-2 py-0.5 rounded">
                            Vendor: {selectedTicket.vendorName || selectedTicket.supplierName || 'Supplier'}
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Return Reason / Defect Justification <span className="text-rose-500">*</span>
                          </label>
                          <textarea
                            rows={2}
                            value={resolutionReason}
                            onChange={e => setResolutionReason(e.target.value)}
                            placeholder="State return reason: e.g. Defect beyond rework tolerance, vendor material specification mismatch..."
                            className="w-full p-2 border border-slate-300 rounded-lg bg-white text-xs text-slate-800 outline-none focus:ring-2 focus:ring-rose-500"
                            required
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              Return Document Type
                            </label>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => { setReturnDocType('Delivery Challan'); setReturnDocNumber(''); }}
                                className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold border transition-all ${
                                  returnDocType === 'Delivery Challan'
                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                Delivery Challan (DC)
                              </button>
                              <button
                                type="button"
                                onClick={() => { setReturnDocType('Invoice'); setReturnDocNumber(''); }}
                                className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold border transition-all ${
                                  returnDocType === 'Invoice'
                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                                }`}
                              >
                                Invoice / Debit Note
                              </button>
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">
                              Attached {returnDocType === 'Delivery Challan' ? 'DC #' : 'Invoice #'}:
                            </label>
                            {loadingVendorDocs ? (
                              <div className="text-[11px] text-slate-400 py-1.5 italic">Loading existing vendor documents...</div>
                            ) : (
                              <div className="space-y-1.5">
                                {(returnDocType === 'Delivery Challan' ? vendorDocs.dcs : vendorDocs.invoices).length > 0 && (
                                  <select
                                    value={returnDocNumber}
                                    onChange={e => setReturnDocNumber(e.target.value)}
                                    className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold text-slate-800"
                                  >
                                    <option value="">-- Select Existing {returnDocType} --</option>
                                    {(returnDocType === 'Delivery Challan' ? vendorDocs.dcs : vendorDocs.invoices).map((doc: any, dIdx: number) => {
                                      const num = doc.dcNumber || doc.invoiceNumber || doc._id;
                                      const dt = new Date(doc.date || doc.invoiceDate || doc.createdAt || Date.now()).toLocaleDateString('en-GB');
                                      const amt = doc.totalAmount || doc.grandTotal || 0;
                                      return (
                                        <option key={doc._id || dIdx} value={num}>
                                          {num} ({dt}) - ₹{Number(amt).toLocaleString('en-IN')}
                                        </option>
                                      );
                                    })}
                                  </select>
                                )}
                                <input
                                  type="text"
                                  value={returnDocNumber}
                                  onChange={e => setReturnDocNumber(e.target.value)}
                                  placeholder={`Or enter custom ${returnDocType === 'Delivery Challan' ? 'DC' : 'Invoice'} # (e.g. DC-2026-001)`}
                                  className="w-full px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono text-xs text-slate-800 placeholder:font-sans"
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="p-2 bg-rose-100/70 rounded-lg text-[11px] text-rose-900 font-medium flex items-center gap-1.5">
                          <Truck size={14} className="text-rose-700 shrink-0" />
                          <span>
                            Submitting will remove <strong>{selectedTicket.rejectedQuantity} {selectedTicket.unit}</strong> from the rejection bin and link it to return document <strong>{returnDocNumber || '(Auto-Generated RET-INV)'}</strong>.
                          </span>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* ORIGINAL 6-PATHWAY UI FOR NON-STORE CONTEXT (QUALITY / WIP) */
                  <>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                        Select Action Pathway:
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {[
                          { id: 'Return to Vendor', label: '1. Return Bill (RTV)', desc: 'Tax Return Bill + Debit Note', icon: Truck },
                          { id: 'Vendor Replacement', label: '2. Replacement DC', desc: 'Warranty Replacement Challan', icon: RotateCcw },
                          { id: 'External Rework', label: '3. Subcontractor Rework', desc: 'FOC Rework Delivery Challan', icon: Wrench },
                          { id: 'Internal Rework', label: '4. Internal Rework', desc: 'Shopfloor Correction Routing', icon: ToolIcon },
                          { id: 'Scrap & Write-Off', label: '5. Scrap Bin', desc: 'Scrap Yard Disposal & Write-Off', icon: Trash2 },
                          { id: 'Accept on Deviation', label: '6. Deviation', desc: 'Quality Concession / Use As Is', icon: CheckCircle2 },
                        ].map(act => {
                          const Icon = act.icon;
                          const isSel = actionType === act.id;
                          return (
                            <div
                              key={act.id}
                              onClick={() => setActionType(act.id as any)}
                              className={`p-2.5 rounded-lg border transition-all cursor-pointer flex flex-col justify-between ${
                                isSel
                                  ? 'border-blue-600 bg-blue-50/60 shadow-2xs font-semibold'
                                  : 'border-slate-200 hover:border-slate-300 bg-slate-50/50'
                              }`}
                            >
                              <div className="flex items-center gap-1.5 text-slate-900 font-bold">
                                <Icon size={14} className={isSel ? 'text-blue-600' : 'text-slate-400'} />
                                <span className="text-xs">{act.label}</span>
                              </div>
                              <span className="text-[10px] text-slate-500 mt-1">{act.desc}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Return to Vendor Subform */}
                    {actionType === 'Return to Vendor' && (
                      <div className="p-3 bg-rose-50/40 rounded-lg border border-rose-200 space-y-2">
                        <h4 className="font-bold text-rose-900 text-xs">Tax Return Bill & Debit Note Parameters</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vehicle / Carrier #</label>
                            <input
                              type="text"
                              placeholder="e.g. MH-12-AB-1234"
                              value={rtvPayload.vehicleNumber}
                              onChange={e => setRtvPayload({ ...rtvPayload, vehicleNumber: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">GST Tax Rate (%)</label>
                            <select
                              value={rtvPayload.taxRate}
                              onChange={e => setRtvPayload({ ...rtvPayload, taxRate: Number(e.target.value) })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                            >
                              <option value={18}>18% GST (Standard)</option>
                              <option value={12}>12% GST</option>
                              <option value={5}>5% GST</option>
                              <option value={28}>28% GST</option>
                              <option value={0}>0% (Exempt)</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Debit Note Ref #</label>
                            <input
                              type="text"
                              value={rtvPayload.debitNoteNumber}
                              onChange={e => setRtvPayload({ ...rtvPayload, debitNoteNumber: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                            />
                          </div>
                        </div>
                        <div className="p-2 bg-rose-100/70 rounded text-[11px] text-rose-900 font-medium">
                          Submitting RTV will deduct {selectedTicket.rejectedQuantity} {selectedTicket.unit} from this rejection bin and generate an official Gate Pass Delivery Challan and GST Debit Note.
                        </div>
                      </div>
                    )}

                    {/* Vendor Replacement Subform */}
                    {actionType === 'Vendor Replacement' && (
                      <div className="p-3 bg-blue-50/40 rounded-lg border border-blue-200 space-y-2">
                        <h4 className="font-bold text-blue-900 text-xs">Warranty Replacement Delivery Challan Parameters</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Vehicle / Carrier #</label>
                            <input
                              type="text"
                              placeholder="e.g. MH-12-AB-1234"
                              value={replacementPayload.vehicleNumber}
                              onChange={e => setReplacementPayload({ ...replacementPayload, vehicleNumber: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Expected Delivery Date</label>
                            <input
                              type="date"
                              value={replacementPayload.expectedDate}
                              onChange={e => setReplacementPayload({ ...replacementPayload, expectedDate: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                            />
                          </div>
                        </div>
                        <div className="p-2 bg-blue-100/70 rounded text-[11px] text-blue-900 font-medium">
                          Generating this Replacement DC will reduce the rejected stock in this bin by {selectedTicket.rejectedQuantity} {selectedTicket.unit}. When the vendor delivers the replacement with their DC, you can click &quot;Receive Replacement&quot; to restock it directly into main inventory.
                        </div>
                      </div>
                    )}

                    {/* Scrap Bin Subform */}
                    {actionType === 'Scrap & Write-Off' && (
                      <div className="p-3 bg-slate-50 rounded-lg border border-slate-200 space-y-2">
                        <h4 className="font-bold text-slate-800 text-xs">Scrap Bin Allocation & Salvage Rate</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Scrap Bin Location / Bay</label>
                            <input
                              type="text"
                              value={scrapPayload.scrapLocation}
                              onChange={e => setScrapPayload({ ...scrapPayload, scrapLocation: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Expected Salvage Rate (₹/KG)</label>
                            <input
                              type="number"
                              value={scrapPayload.salvageRatePerKg}
                              onChange={e => setScrapPayload({ ...scrapPayload, salvageRatePerKg: Number(e.target.value) })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Rework Subform */}
                    {(actionType === 'Internal Rework' || actionType === 'External Rework') && (
                      <div className="p-3 bg-blue-50/40 rounded-lg border border-blue-200 space-y-2">
                        <h4 className="font-bold text-blue-900 text-xs">Rework Routing & Instructions</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Assigned Station / Operator</label>
                            <input
                              type="text"
                              value={reworkPayload.assignedWorkstation}
                              onChange={e => setReworkPayload({ ...reworkPayload, assignedWorkstation: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Rework Instructions</label>
                            <input
                              type="text"
                              value={reworkPayload.reworkInstructions}
                              onChange={e => setReworkPayload({ ...reworkPayload, reworkInstructions: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Deviation Subform */}
                    {actionType === 'Accept on Deviation' && (
                      <div className="p-3 bg-emerald-50/40 rounded-lg border border-emerald-200 space-y-2">
                        <h4 className="font-bold text-emerald-900 text-xs">Quality Concession Approval</h4>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Deviation Ref #</label>
                            <input
                              type="text"
                              value={concessionPayload.deviationRefNumber}
                              onChange={e => setConcessionPayload({ ...concessionPayload, deviationRefNumber: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Concession Reason</label>
                            <input
                              type="text"
                              value={concessionPayload.concessionReason}
                              onChange={e => setConcessionPayload({ ...concessionPayload, concessionReason: e.target.value })}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-slate-800"
                            />
                          </div>
                        </div>
                        <div className="p-2 bg-emerald-100/70 rounded text-[11px] text-emerald-900 font-medium flex items-center gap-1.5">
                          <CheckCircle2 size={15} className="text-emerald-700 shrink-0" />
                          <span>Approving this deviation will deduct {selectedTicket.rejectedQuantity} {selectedTicket.unit} from this rejection bin and add it directly into <strong>Main Inventory Available Stock</strong>.</span>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {context !== 'store' && (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Action Notes & Auditor Remarks:
                    </label>
                    <textarea
                      rows={2}
                      value={actionNotes}
                      onChange={e => setActionNotes(e.target.value)}
                      placeholder="Enter root cause notes or operational instructions..."
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white outline-none text-xs text-slate-800"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedTicket(null)}
                    className="px-3.5 py-1.5 border border-slate-200 rounded-lg text-slate-700 font-semibold cursor-pointer hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingAction}
                    className={`px-4 py-1.5 text-white font-bold rounded-lg shadow-2xs cursor-pointer disabled:opacity-50 flex items-center gap-1.5 ${
                      context === 'store'
                        ? actionType === 'Added to Main Stock'
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {submittingAction ? (
                      <span>Executing...</span>
                    ) : context === 'store' ? (
                      actionType === 'Added to Main Stock' ? (
                        <>
                          <CheckCircle2 size={14} />
                          <span>Add to Main Stock</span>
                        </>
                      ) : (
                        <>
                          <Truck size={14} />
                          <span>Confirm Return to Vendor</span>
                        </>
                      )
                    ) : (
                      <span>Execute Disposition</span>
                    )}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 5. 24-Hour Edit Action Modal */}
      <AnimatePresence>
        {editTicket && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-2xs z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white w-full max-w-xl rounded-xl shadow-xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            >
              <div className="p-3.5 sm:p-4 bg-amber-50 border-b border-amber-200 text-amber-900 flex justify-between items-center shrink-0">
                <div>
                  <span className="text-[10px] font-mono uppercase bg-amber-200/70 text-amber-900 px-2 py-0.5 rounded font-bold">
                    24-Hour Edit Window
                  </span>
                  <h3 className="text-sm sm:text-base font-bold mt-0.5 text-slate-900">
                    Edit Action: {editTicket.materialName} ({editTicket.documentNumber || editTicket.ticketNumber})
                  </h3>
                  {(editTicket.partNumber || editTicket.partNo || editTicket.materialCode || editTicket.itemCode) && (
                    <div className="text-[11px] font-mono font-bold text-indigo-700 mt-0.5 flex items-center gap-1">
                      <span className="text-[9px] font-sans text-slate-500 uppercase font-semibold">Part No:</span>
                      <span>{editTicket.partNumber || editTicket.partNo || editTicket.materialCode || editTicket.itemCode}</span>
                    </div>
                  )}
                </div>
                <button onClick={() => setEditTicket(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                  <XCircle size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitEditAction} className="p-3.5 sm:p-4 space-y-3.5 text-xs overflow-y-auto flex-1">
                {context === 'store' ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Resolution Pathway:
                      </label>
                      <select
                        value={actionType}
                        onChange={e => setActionType(e.target.value as any)}
                        className="w-full p-2 border border-slate-200 rounded-lg bg-white font-bold text-xs text-slate-800"
                      >
                        <option value="Added to Main Stock">1. Add to Main Stock (Restock Available Inventory)</option>
                        <option value="Return to Vendor">2. Return to Vendor (RTV)</option>
                      </select>
                    </div>

                    {actionType === 'Added to Main Stock' && (
                      <div className="space-y-2 p-3 bg-emerald-50/50 rounded-xl border border-emerald-200">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Reason Category</label>
                          <select
                            value={resolutionReasonCategory}
                            onChange={e => setResolutionReasonCategory(e.target.value)}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs font-semibold text-slate-800"
                          >
                            <option value="Deviation">Deviation (Approved Deviation / Use As Is)</option>
                            <option value="Rework Done & Cleared">Rework Done & Cleared (Defect Corrected)</option>
                            <option value="QC Concession">QC Concession (Minor Non-Critical Variation)</option>
                            <option value="Packaging / Transit Issue Resolved">Packaging / Transit Issue Resolved</option>
                            <option value="Other">Other Operational Clearance</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Resolution Reason & Justification</label>
                          <textarea
                            rows={2}
                            value={resolutionReason}
                            onChange={e => setResolutionReason(e.target.value)}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs text-slate-800"
                            placeholder="State reason..."
                          />
                        </div>
                      </div>
                    )}

                    {actionType === 'Return to Vendor' && (
                      <div className="space-y-2 p-3 bg-rose-50/50 rounded-xl border border-rose-200">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">Return Reason</label>
                          <textarea
                            rows={2}
                            value={resolutionReason}
                            onChange={e => setResolutionReason(e.target.value)}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs text-slate-800"
                            placeholder="State return reason..."
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Document Type</label>
                            <select
                              value={returnDocType}
                              onChange={e => setReturnDocType(e.target.value as any)}
                              className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs font-semibold text-slate-800"
                            >
                              <option value="Delivery Challan">Delivery Challan</option>
                              <option value="Invoice">Invoice / Debit Note</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-700 mb-1">Attached Doc #</label>
                            <input
                              type="text"
                              value={returnDocNumber}
                              onChange={e => setReturnDocNumber(e.target.value)}
                              placeholder="e.g. DC-2026-001"
                              className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-xs text-slate-800"
                            />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        Corrective Action Pathway:
                      </label>
                      <select
                        value={actionType}
                        onChange={e => setActionType(e.target.value as any)}
                        className="w-full p-2 border border-slate-200 rounded-lg bg-white font-bold text-xs text-slate-800"
                      >
                        <option value="Return to Vendor">Return to Vendor (Return Bill)</option>
                        <option value="Vendor Replacement">Vendor Replacement (Replacement DC)</option>
                        <option value="External Rework">Subcontractor Rework (FOC Rework DC)</option>
                        <option value="Internal Rework">Internal Rework</option>
                        <option value="Scrap & Write-Off">Scrap & Write-Off (Scrap Bin)</option>
                        <option value="Accept on Deviation">Accept on Deviation (Concession)</option>
                      </select>
                    </div>

                    {actionType === 'Return to Vendor' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Vehicle #</label>
                          <input
                            type="text"
                            value={rtvPayload.vehicleNumber}
                            onChange={e => setRtvPayload({ ...rtvPayload, vehicleNumber: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white text-slate-800"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Debit Note #</label>
                          <input
                            type="text"
                            value={rtvPayload.debitNoteNumber}
                            onChange={e => setRtvPayload({ ...rtvPayload, debitNoteNumber: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                          />
                        </div>
                      </div>
                    )}

                    {actionType === 'Scrap & Write-Off' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Scrap Bin Location</label>
                          <input
                            type="text"
                            value={scrapPayload.scrapLocation}
                            onChange={e => setScrapPayload({ ...scrapPayload, scrapLocation: e.target.value })}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white text-slate-800"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">Salvage Rate (₹/KG)</label>
                          <input
                            type="number"
                            value={scrapPayload.salvageRatePerKg}
                            onChange={e => setScrapPayload({ ...scrapPayload, salvageRatePerKg: Number(e.target.value) })}
                            className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Modification Reason:
                  </label>
                  <textarea
                    rows={2}
                    value={actionNotes}
                    onChange={e => setActionNotes(e.target.value)}
                    placeholder="Reason for modifying disposition..."
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white text-xs text-slate-800"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 shrink-0">
                  <button type="button" onClick={() => setEditTicket(null)} className="px-3.5 py-1.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 font-semibold">
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingAction} className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg cursor-pointer">
                    {submittingAction ? 'Saving...' : 'Update Action'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 6. Rework Re-Inspection Completion Modal */}
      <AnimatePresence>
        {reworkModalTicket && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-2xs z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white w-full max-w-lg rounded-xl shadow-xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            >
              <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center shrink-0">
                <h3 className="text-sm font-bold text-slate-900">
                  Log Rework Re-Inspection: {reworkModalTicket.materialName}
                </h3>
                <button onClick={() => setReworkModalTicket(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                  <XCircle size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitReworkComplete} className="p-3.5 sm:p-4 space-y-3 text-xs overflow-y-auto flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Passed Quantity</label>
                    <input
                      type="number"
                      value={reworkCompleteForm.passedQuantity}
                      onChange={e => setReworkCompleteForm({ ...reworkCompleteForm, passedQuantity: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono font-bold text-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Scrapped Portion (Scrap Bin)</label>
                    <input
                      type="number"
                      value={reworkCompleteForm.scrappedQuantity}
                      onChange={e => setReworkCompleteForm({ ...reworkCompleteForm, scrappedQuantity: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono font-bold text-rose-600"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Rework Hours Spent</label>
                    <input
                      type="number"
                      value={reworkCompleteForm.hoursSpent}
                      onChange={e => setReworkCompleteForm({ ...reworkCompleteForm, hoursSpent: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Consumables Cost (₹)</label>
                    <input
                      type="number"
                      value={reworkCompleteForm.consumablesCost}
                      onChange={e => setReworkCompleteForm({ ...reworkCompleteForm, consumablesCost: Number(e.target.value) })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">QC Re-Inspection Remarks</label>
                  <input
                    type="text"
                    value={reworkCompleteForm.remarks}
                    onChange={e => setReworkCompleteForm({ ...reworkCompleteForm, remarks: e.target.value })}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white text-slate-800"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 shrink-0">
                  <button type="button" onClick={() => setReworkModalTicket(null)} className="px-3.5 py-1.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 font-semibold">
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingAction} className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer">
                    {submittingAction ? 'Saving...' : 'Confirm Clearance'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
      {/* 7. Receive Replacement Delivery Modal */}
      <AnimatePresence>
        {receiveReplacementTicket && (
          <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-2xs z-50 flex items-center justify-center p-2 sm:p-4 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white w-full max-w-lg rounded-xl shadow-xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col"
            >
              <div className="p-3.5 sm:p-4 bg-slate-50 border-b border-slate-200 flex justify-between items-center shrink-0">
                <div>
                  <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    Vendor Warranty Replacement Intake
                  </span>
                  <h3 className="text-sm font-bold text-slate-900 mt-1">
                    Receive Replacement: {receiveReplacementTicket.materialName}
                  </h3>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                    Against Outward Pass: <span className="font-bold text-blue-700">{receiveReplacementTicket.documentNumber}</span> | Vendor: {receiveReplacementTicket.vendorName || 'Supplier'}
                  </div>
                </div>
                <button onClick={() => setReceiveReplacementTicket(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                  <XCircle size={18} />
                </button>
              </div>

              <form onSubmit={handleSubmitReceiveReplacement} className="p-3.5 sm:p-4 space-y-3.5 text-xs overflow-y-auto flex-1">
                <div className="p-3 bg-blue-50/60 rounded-xl border border-blue-200/80 flex items-center justify-between text-xs">
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Total Dispatched on DC</span>
                    <span className="font-mono font-bold text-slate-800 text-sm">
                      {receiveReplacementTicket.rejectedQuantity} {receiveReplacementTicket.unit}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Previously Received</span>
                    <span className="font-mono font-bold text-emerald-700 text-sm">
                      {receiveReplacementTicket.replacementDetails?.replacementQuantityReceived || 0} {receiveReplacementTicket.unit}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold uppercase text-slate-500 block">Balance Pending</span>
                    <span className="font-mono font-bold text-amber-700 text-sm">
                      {Math.max(0, (receiveReplacementTicket.rejectedQuantity || 0) - (receiveReplacementTicket.replacementDetails?.replacementQuantityReceived || 0))} {receiveReplacementTicket.unit}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Vendor DC / Invoice # <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. DC-2026-908"
                      value={receiveReplacementForm.vendorDcNumber}
                      onChange={e => setReceiveReplacementForm({ ...receiveReplacementForm, vendorDcNumber: e.target.value })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono font-bold text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Vendor DC Date
                    </label>
                    <input
                      type="date"
                      value={receiveReplacementForm.vendorDcDate}
                      onChange={e => setReceiveReplacementForm({ ...receiveReplacementForm, vendorDcDate: e.target.value })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono text-slate-800"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Replacement Qty Received <span className="text-rose-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min="0.001"
                        max={Math.max(0, (receiveReplacementTicket.rejectedQuantity || 0) - (receiveReplacementTicket.replacementDetails?.replacementQuantityReceived || 0))}
                        step="any"
                        required
                        value={receiveReplacementForm.receivedQuantity}
                        onChange={e => setReceiveReplacementForm({ ...receiveReplacementForm, receivedQuantity: Number(e.target.value) })}
                        className="w-full p-2 pr-12 border border-slate-200 rounded-lg bg-white font-mono font-bold text-emerald-700 text-sm"
                      />
                      <span className="absolute right-3 top-2 text-slate-400 font-bold text-xs pointer-events-none">
                        {receiveReplacementTicket.unit || 'PCS'}
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Vehicle / Courier Tracking #
                    </label>
                    <input
                      type="text"
                      placeholder="Optional"
                      value={receiveReplacementForm.vehicleNumber}
                      onChange={e => setReceiveReplacementForm({ ...receiveReplacementForm, vehicleNumber: e.target.value })}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white text-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Inspection Remarks & Notes
                  </label>
                  <textarea
                    rows={2}
                    value={receiveReplacementForm.remarks}
                    onChange={e => setReceiveReplacementForm({ ...receiveReplacementForm, remarks: e.target.value })}
                    placeholder="Physical condition verified, items restocked into store..."
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white text-slate-800"
                  />
                </div>

                <div className="p-2.5 bg-emerald-50 rounded-lg border border-emerald-200 text-[11px] text-emerald-800 font-medium flex items-center gap-2">
                  <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                  <span>Submitting will automatically credit this quantity directly into <strong>Main Inventory Available Stock</strong> and update the audit ledger.</span>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 shrink-0">
                  <button type="button" onClick={() => setReceiveReplacementTicket(null)} className="px-3.5 py-1.5 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50 font-semibold">
                    Cancel
                  </button>
                  <button type="submit" disabled={submittingAction} className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer flex items-center gap-1.5 shadow-2xs">
                    <Truck size={14} />
                    <span>{submittingAction ? 'Restocking...' : 'Receive & Add to Stock'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
