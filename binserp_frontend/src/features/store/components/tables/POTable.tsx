import { getSessionAuthFlag } from "@/src/lib/session";
/**
 * POTable Component
 * 
 * Displays Purchase Order history in the PO tab
 * Features:
 * - PO list with clickable preview modal & client-side PDF/Excel export
 * - Interactive status update selector
 * - User audit & activity history tracking (createdBy, updatedBy, status logs)
 * - Linked Inventory GRN Receipts & Timeline
 * - 24-hour delete restriction
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Edit2, Trash2, Download, FileSpreadsheet, Eye, X, Printer, Building2, ShoppingCart, Search, Clock, User, ShieldCheck, History, Truck, Plus, Lock, Package, ChevronDown, ChevronUp, Check, Layers, IndianRupee, BarChart3, MessageSquare, Send, Link2, Link2Off, Loader2, Calendar, ArrowUpDown, Filter } from 'lucide-react';
import * as XLSX from 'xlsx';
import { generateDocument } from '@/src/utils/documentHelper';
import { generateFrontendPoPDF } from '@/src/utils/frontendPdfHelper';
import { CompanyInfo } from "@/src/features/store/types/store.types";
import { API_BASE_URL } from '@/src/utils/config';
import { apiGet, apiPut } from '@/src/lib/api';
import MasterExcelImportModal from '../modals/MasterExcelImportModal';
import { downloadMasterExcelTemplate } from '@/src/utils/excelMasterHelper';
import OutwardPOItemWiseView from '../views/OutwardPOItemWiseView';
import ColumnFilter from './ColumnFilter';
import TablePaginationBar from '@/src/components/TablePaginationBar';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import { resolveLineItemDisplay } from '@/src/utils/dualUomHelper';
import { exportOutwardPOsToExcel } from '@/src/utils/outwardPoExcelHelper';
import SearchableSelect, { SearchableOption } from '../SearchableSelect';
import { showDestructiveConfirm, showConfirmDialog, showWarningDialog, showErrorDialog, showSuccessToast, showWarningToast } from '@/src/features/store/utils/storeDialogHelper';

interface POTableProps {
    data: any[];
    vendors?: any[];
    materials?: any[];
    companyInfo?: CompanyInfo;
    onEdit: (item: any) => void;
    onDelete: (id: string) => void;
    onCreatePO?: () => void;
    onStatusChange?: (id: string, newStatus: string) => Promise<void>;
    onRefresh?: () => void;
}

const isWithin24Hours = (createdAt: string | Date): boolean => {
    if (!createdAt) return true;
    const now = new Date().getTime();
    const created = new Date(createdAt).getTime();
    const hoursDiff = (now - created) / (1000 * 60 * 60);
    return hoursDiff <= 24;
};

// Safe helper functions for extracting string values from potential Mongoose populated objects
const getVendorNameStr = (item: any): string => {
    if (!item) return '-';
    if (typeof item.vendorName === 'string' && item.vendorName.trim()) return item.vendorName;
    if (typeof item.vendor === 'object' && item.vendor?.name) return String(item.vendor.name);
    if (typeof item.vendor === 'string') return item.vendor;
    return 'Supplier';
};

const getMaterialNameStr = (item: any): string => {
    if (!item) return '-';
    if (Array.isArray(item.items) && item.items.length > 0) {
        const first = item.items[0];
        if (typeof first?.materialName === 'string') return first.materialName;
        if (typeof first?.material === 'object' && first.material?.name) return String(first.material.name);
        if (typeof first?.material === 'string') return first.material;
    }
    if (typeof item.materialName === 'string') return item.materialName;
    if (typeof item.material === 'object' && item.material?.name) return String(item.material.name);
    if (typeof item.material === 'string') return item.material;
    return 'Material Item';
};

const getMaterialDescStr = (item: any): string => {
    if (!item) return '';
    if (Array.isArray(item.items) && item.items.length > 0) {
        const first = item.items[0];
        if (typeof first?.description === 'string' && first.description.trim()) return first.description;
        if (typeof first?.material === 'object' && first.material) {
            return first.material.descriptions || first.material.description || first.material.specification || '';
        }
    }
    if (typeof item.description === 'string' && item.description.trim()) return item.description;
    if (typeof item.material === 'object' && item.material) {
        return item.material.descriptions || item.material.description || item.material.specification || '';
    }
    return '';
};

const getVendorAddressStr = (vendorObj: any): string => {
    if (!vendorObj || typeof vendorObj !== 'object') return '';
    return vendorObj.address || vendorObj.billingAddress || vendorObj.street || '';
};

const getVendorGstStr = (vendorObj: any): string => {
    if (!vendorObj || typeof vendorObj !== 'object') return '';
    return vendorObj.gst || vendorObj.gstNumber || vendorObj.gstin || '';
};

const ALL_STATUSES = ['Released', 'Approved', 'Partially Received', 'Completed', 'Cancelled'] as const;

const formatNoteTime = (d: string | Date): string => {
    if (!d) return '';
    try {
        const date = new Date(d);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMins / 60);
        const diffDays = Math.floor(diffHours / 24);
        if (diffMins < 1) return 'Just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays === 1) return 'Yesterday';
        if (diffDays < 7) return `${diffDays}d ago`;
        return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    } catch {
        return '';
    }
};

export default function POTable({ data = [], onEdit, onDelete, onCreatePO, vendors = [], materials = [], companyInfo, onStatusChange, onRefresh }: POTableProps) {
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [selectedPoPreview, setSelectedPoPreview] = useState<any | null>(null);
    const [searchTerm, setSearchTerm] = useState('');
    const [viewMode, setViewMode] = useState<'po' | 'items'>('po');
    const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
    const [isExportingExcel, setIsExportingExcel] = useState(false);
    const [fetchedCompanyInfo, setFetchedCompanyInfo] = useState<any>(null);

    // Approval workflow policies
    const { isApprovalRequired, canUserApprove, getApproverNames, getApproverDisplay } = useStoreApprovalSettings();
    const currentUser = useMemo(() => {
        try {
            const raw = typeof window !== 'undefined' ? localStorage.getItem('userInfo') : null;
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }, []);
    const userType = useMemo(() => {
        return typeof window !== 'undefined' ? (localStorage.getItem('userType') || 'user') : 'user';
    }, []);

    const poRequiresApproval = isApprovalRequired('outwardPo');
    const isPoApproved = (po: any) => {
        const s = (po?.status || '').toLowerCase();
        return (
            s === 'approved' ||
            s === 'partially received' ||
            s === 'completed' ||
            Boolean(po?.isApproved || po?.approvedByName || po?.approvedAt)
        );
    };
    const isPoPdfLocked = (po: any) => poRequiresApproval && !isPoApproved(po);

    // Dashboard visibility: Default hidden as requested
    const [showDashboard, setShowDashboard] = useState<boolean>(false);

    // Follow-up comment tracker state for PO preview
    const [newCommentText, setNewCommentText] = useState('');
    const [newCommentCategory, setNewCommentCategory] = useState('General');
    const [isSubmittingComment, setIsSubmittingComment] = useState(false);
    const [localFollowUpsMap, setLocalFollowUpsMap] = useState<Record<string, any[]>>({});

    // Mobile Card expandable line items state
    const [expandedCardPoIds, setExpandedCardPoIds] = useState<Record<string, boolean>>({});
    const toggleCardItemsExpand = (poId: string) => {
        setExpandedCardPoIds(prev => ({ ...prev, [poId]: !prev[poId] }));
    };

    // MRP Quick Linking modal state
    const [linkingPO, setLinkingPO] = useState<any | null>(null);
    const [linkingMrpNumber, setLinkingMrpNumber] = useState<string>('');
    const [linkingMrpPlanId, setLinkingMrpPlanId] = useState<string>('');
    const [isSavingLinkMrp, setIsSavingLinkMrp] = useState(false);
    const [mrpPlanList, setMrpPlanList] = useState<any[]>([]);
    const [isLoadingMrpPlans, setIsLoadingMrpPlans] = useState(false);
    const [localMrpMap, setLocalMrpMap] = useState<Record<string, { mrpNumber?: string; mrpPlanId?: any }>>({});

    // Local YYYY-MM-DD formatter (avoids UTC timezone off-by-one shift)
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

    // Date Filtering & Column Filter State (Default: Last 2 Months)
    type DateMode = 'all' | 'day' | 'month' | 'year' | 'range';
    const [dateMode, setDateMode] = useState<DateMode>('range');
    const [selectedDay, setSelectedDay] = useState<string>('');
    const [selectedMonth, setSelectedMonth] = useState<string>('');
    const [selectedYear, setSelectedYear] = useState<string>(() => {
        const d = new Date();
        const yr = d.getFullYear();
        return d.getMonth() >= 3 ? `FY-${yr}-${yr + 1}` : `FY-${yr - 1}-${yr}`;
    });
    const [startDate, setStartDate] = useState<string>(() => getLastTwoMonthsRange().start);
    const [endDate, setEndDate] = useState<string>(() => getLastTwoMonthsRange().end);
    const [explicitDatePreset, setExplicitDatePreset] = useState<string | null>(null);

    // Column Filters (Excel-style)
    const [poTypeFilter, setPoTypeFilter] = useState<'all' | 'standard' | 'jobwork' | 'service'>('all');
    const [colFilterType, setColFilterType] = useState<string[]>([]);
    const [colFilterVendor, setColFilterVendor] = useState<string[]>([]);
    const [colFilterMrp, setColFilterMrp] = useState<string[]>([]);
    const [colFilterStatus, setColFilterStatus] = useState<string[]>([]);
    const [tableSortConfig, setTableSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

    const isJobWorkPO = (po: any) => String(po?.poType || '').toLowerCase() === 'jobwork';
    const isServicePO = (po: any) => {
        if (String(po?.poType || '').toLowerCase() === 'service') return true;
        const firstType = Array.isArray(po?.items) && po.items.length > 0 ? String(po.items[0]?.itemType || '').toLowerCase() : '';
        return firstType === 'service';
    };

    // Date Presets & Quick Pickers Helper
    const getTodayStr = () => formatLocalYMD(new Date());
    const getYesterdayStr = () => {
        const d = new Date();
        d.setDate(d.getDate() - 1);
        return formatLocalYMD(d);
    };
    const getCurrentMonthStr = () => {
        const d = new Date();
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        return `${d.getFullYear()}-${mo}`;
    };
    const getLastMonthStr = () => {
        const d = new Date();
        d.setMonth(d.getMonth() - 1);
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        return `${d.getFullYear()}-${mo}`;
    };

    const currentYearNum = new Date().getFullYear();
    const currentMonthNum = new Date().getMonth();

    const calendarYearOptions = useMemo(() => {
        const options: { value: string; label: string }[] = [];
        for (let y = currentYearNum + 1; y >= currentYearNum - 4; y--) {
            options.push({ value: `CY-${y}`, label: `Year ${y}` });
        }
        return options;
    }, [currentYearNum]);

    const financialYearOptions = useMemo(() => {
        const currentFyStart = currentMonthNum >= 3 ? currentYearNum : currentYearNum - 1;
        const options: { value: string; label: string }[] = [];
        for (let y = currentFyStart + 1; y >= currentFyStart - 4; y--) {
            const shortEnd = String(y + 1).slice(-2);
            options.push({ value: `FY-${y}-${y + 1}`, label: `FY ${y}-${shortEnd}` });
        }
        return options;
    }, [currentYearNum, currentMonthNum]);

    const getPoDateObj = (item: any): Date | null => {
        if (!item) return null;
        const raw = item.date || item.createdAt;
        if (!raw) return null;
        const d = new Date(raw);
        return isNaN(d.getTime()) ? null : d;
    };

    const matchesDateFilter = (item: any): boolean => {
        if (dateMode === 'all') return true;
        const d = getPoDateObj(item);
        if (!d) return false;

        if (dateMode === 'day') {
            if (!selectedDay) return true;
            const yr = d.getFullYear();
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            const da = String(d.getDate()).padStart(2, '0');
            return `${yr}-${mo}-${da}` === selectedDay;
        }

        if (dateMode === 'month') {
            if (!selectedMonth) return true;
            const yr = d.getFullYear();
            const mo = String(d.getMonth() + 1).padStart(2, '0');
            return `${yr}-${mo}` === selectedMonth;
        }

        if (dateMode === 'year') {
            if (!selectedYear) return true;
            if (selectedYear.startsWith('FY-')) {
                const parts = selectedYear.replace('FY-', '').split('-');
                const startYr = parseInt(parts[0], 10);
                const endYr = parseInt(parts[1], 10);
                const fyStart = new Date(startYr, 3, 1, 0, 0, 0, 0);
                const fyEnd = new Date(endYr, 2, 31, 23, 59, 59, 999);
                return d >= fyStart && d <= fyEnd;
            } else {
                const calYr = parseInt(selectedYear.replace('CY-', ''), 10);
                return d.getFullYear() === calYr;
            }
        }

        if (dateMode === 'range') {
            if (startDate) {
                const [sY, sM, sD] = startDate.split('-').map(Number);
                const start = new Date(sY, sM - 1, sD, 0, 0, 0, 0);
                if (d < start) return false;
            }
            if (endDate) {
                const [eY, eM, eD] = endDate.split('-').map(Number);
                const end = new Date(eY, eM - 1, eD, 23, 59, 59, 999);
                if (d > end) return false;
            }
            return true;
        }

        return true;
    };

    // 1. Date Filtered Dataset (Primary base for date scope)
    const dateFilteredData = useMemo(() => {
        if (!Array.isArray(data)) return [];
        return data.filter(matchesDateFilter);
    }, [data, dateMode, selectedDay, selectedMonth, selectedYear, startDate, endDate]);

    // 1b. PO Type Counts & Filtered Dataset (All / Normal / Job Work)
    const poTypeCounts = useMemo(() => {
        let normal = 0;
        let jobwork = 0;
        let service = 0;
        dateFilteredData.forEach(po => {
            if (isJobWorkPO(po)) jobwork++;
            else if (isServicePO(po)) service++;
            else normal++;
        });
        return { all: dateFilteredData.length, normal, jobwork, service };
    }, [dateFilteredData]);

    const poTypeFilteredData = useMemo(() => {
        if (poTypeFilter === 'all') return dateFilteredData;
        if (poTypeFilter === 'jobwork') return dateFilteredData.filter(isJobWorkPO);
        if (poTypeFilter === 'service') return dateFilteredData.filter(isServicePO);
        return dateFilteredData.filter(po => !isJobWorkPO(po) && !isServicePO(po));
    }, [dateFilteredData, poTypeFilter]);

    const uniqueItemCount = useMemo(() => {
        const itemKeys = new Set<string>();
        poTypeFilteredData.forEach(po => {
            if (po.status === 'Cancelled') return;
            if (Array.isArray(po.items) && po.items.length > 0) {
                po.items.forEach((it: any) => {
                    const matId = it.material && typeof it.material === 'object' ? it.material._id : it.material;
                    const name = (it.materialName || '').trim();
                    const key = matId || (name ? `name_${name.toLowerCase()}` : null);
                    if (key) itemKeys.add(key.toString());
                });
            } else if (po.materialName || po.material) {
                const matId = po.material && typeof po.material === 'object' ? po.material._id : po.material;
                const name = (po.materialName || '').trim();
                const key = matId || (name ? `name_${name.toLowerCase()}` : null);
                if (key) itemKeys.add(key.toString());
            }
        });
        return itemKeys.size;
    }, [poTypeFilteredData]);

    // Fetch company info if not passed
    useEffect(() => {
        if (!companyInfo || !companyInfo.companyName) {
            const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
            if (token) {
                apiGet('/api/store/company-info', token)
                .then(info => {
                    if (info && (info.companyName || info.name)) {
                        setFetchedCompanyInfo(info);
                        try {
                            localStorage.setItem('storeCompanyInfo', JSON.stringify(info));
                        } catch (e) {}
                    }
                })
                .catch(() => {});
            }
        }
    }, [companyInfo]);

    // Periodic 30-second countdown timer (pauses while modals are open to prevent UI lag)
    const [nowTime, setNowTime] = useState(Date.now());
    const isPoModalActive = Boolean(selectedPoPreview || linkingPO || isImportModalOpen);
    useEffect(() => {
        if (isPoModalActive) return;
        setNowTime(Date.now());
        const timer = setInterval(() => setNowTime(Date.now()), 30000);
        return () => clearInterval(timer);
    }, [isPoModalActive]);

    const { getPolicyHours } = useTimeLockPolicy();

    const getRemainingEditSeconds = (createdAt: string | Date | undefined) => {
        if (!createdAt) return 0;
        const policyHours = getPolicyHours('purchasePo');
        if (policyHours === -1) return Infinity;
        if (policyHours <= 0) return 0;
        const created = new Date(createdAt).getTime();
        if (isNaN(created)) return 0;
        const elapsed = Math.floor((nowTime - created) / 1000);
        const limit = policyHours * 3600;
        return Math.max(0, limit - elapsed);
    };

    const isEditAllowed = (createdAt: string | Date | undefined) => {
        const policyHours = getPolicyHours('purchasePo');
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

    // GRN existence verification helper
    const checkPoHasGrn = (po: any): boolean => {
        if (!po) return false;
        if (Array.isArray(po.linkedGrns) && po.linkedGrns.length > 0) return true;
        if (Array.isArray(po.transactions) && po.transactions.length > 0) return true;
        if (Number(po.receivedQuantity || 0) > 0) return true;
        if (Array.isArray(po.items) && po.items.some((it: any) => Number(it.receivedQuantity || 0) > 0)) return true;
        if (['Partially Received', 'Completed'].includes(po.status)) return true;
        return false;
    };

    const handleDeleteSafe = async (item: any) => {
        if (checkPoHasGrn(item)) {
            await showWarningDialog("Action Blocked", "This Purchase Order cannot be deleted because an Inward Goods Receipt Note (GRN) has already been created for it.");
            return;
        }
        if (!isEditAllowed(item.createdAt || item.date)) {
            const hrs = getPolicyHours('purchasePo');
            await showWarningDialog("Time-Lock Expired", hrs <= 0 
                ? "This Purchase Order cannot be deleted because it is locked immediately upon creation by company policy." 
                : `This Purchase Order cannot be deleted because the ${hrs}-hour edit window has expired.`);
            return;
        }
        const confirmed = await showDestructiveConfirm({
            title: "Delete Purchase Order",
            text: `Are you sure you want to delete Outward PO #${item.poNumber || ''}? This action cannot be undone.`,
            confirmButtonText: "Yes, Delete"
        });
        if (confirmed) {
            onDelete(item._id);
        }
    };

    const handleEditSafe = async (item: any) => {
        if (checkPoHasGrn(item)) {
            await showWarningDialog("Action Blocked", "This Purchase Order cannot be edited because an Inward Goods Receipt Note (GRN) has already been created for it.");
            return;
        }
        if (!isEditAllowed(item.createdAt || item.date)) {
            const hrs = getPolicyHours('purchasePo');
            await showWarningDialog("Time-Lock Expired", hrs <= 0 
                ? "This Purchase Order cannot be edited because it is locked immediately upon creation by company policy." 
                : `This Purchase Order cannot be edited because the ${hrs}-hour edit window has expired.`);
            return;
        }
        onEdit(item);
    };

    const handleAddFollowUp = async () => {
        if (!newCommentText.trim() || !selectedPoPreview) return;
        setIsSubmittingComment(true);
        try {
            const token = getSessionAuthFlag();
            const poId = selectedPoPreview._id || selectedPoPreview.id;
            
            // Try dedicated follow-up endpoint first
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

            // Fallback to PUT if 404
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

                setSelectedPoPreview((prev: any) => ({
                    ...prev,
                    followUps: newFollowUpsList
                }));

                setLocalFollowUpsMap(prev => ({
                    ...prev,
                    [poId]: newFollowUpsList
                }));

                setNewCommentText('');
            } else {
                const errJson = await res.json().catch(() => ({}));
                await showErrorDialog("Error", errJson.message || "Failed to add follow-up note.");
            }
        } catch (e) {
            console.error("Failed to add follow-up:", e);
            await showErrorDialog("Error", "Error posting follow-up note.");
        } finally {
            setIsSubmittingComment(false);
        }
    };

    const downloadPOAsPDF = async (po: any, options?: { isApprovalDraft?: boolean }) => {
        const isApprovalDraft = Boolean(options?.isApprovalDraft);
        if (!isApprovalDraft && isPoPdfLocked(po)) {
            await showWarningDialog("Approval Required", "Approval Required: This Outward Purchase Order must be approved before generating or downloading the official Original PO PDF.");
            return;
        }

        const vendorId = typeof po.vendor === 'object' ? (po.vendor?._id || po.vendor?.id) : (po.vendor || po.vendorId);
        const resolvedVendor = vendors?.find((v: any) => (v._id || v.id) === vendorId) || (typeof po.vendor === 'object' ? po.vendor : null);

        let resolvedCompany = companyInfo || fetchedCompanyInfo;
        
        // Ensure fresh company info from API if missing logo or GSTIN
        if (!resolvedCompany || !resolvedCompany.companyName || !resolvedCompany.gstNumber || !resolvedCompany.logo) {
            const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
            if (token) {
                try {
                    const info = await apiGet('/api/store/company-info', token);
                    if (info && (info.companyName || info.name)) {
                        resolvedCompany = { ...(resolvedCompany || {}), ...info };
                        setFetchedCompanyInfo(resolvedCompany);
                        try { localStorage.setItem('storeCompanyInfo', JSON.stringify(resolvedCompany)); } catch (e) {}
                    }
                } catch (e) {
                    console.error("Failed to fetch fresh company-info for PDF:", e);
                }
            }
        }

        if (!resolvedCompany || !resolvedCompany.companyName) {
            try {
                const cached = localStorage.getItem("storeCompanyInfo") || localStorage.getItem("companyInfo");
                if (cached) resolvedCompany = JSON.parse(cached);
                if (!resolvedCompany || !resolvedCompany.companyName) {
                    const userRaw = localStorage.getItem("userInfo");
                    if (userRaw) {
                        const parsedUser = JSON.parse(userRaw);
                        resolvedCompany = parsedUser.company || parsedUser;
                    }
                }
            } catch (e) {}
        }

        generateFrontendPoPDF({ po, vendor: resolvedVendor, companyInfo: resolvedCompany, isApprovalDraft });
    };

    const downloadPOAsExcel = async (po: any) => {
        await generateDocument('excel', 'Invoices', [po]);
    };

    const handleUpdateStatus = async (poId: string, newStatus: string) => {
        if (newStatus === 'Approved' && poRequiresApproval) {
            if (!canUserApprove('outwardPo', currentUser, userType)) {
                const approverListStr = getApproverDisplay('outwardPo');
                if (selectedPoPreview) {
                    setSelectedPoPreview((prev: any) => prev ? ({ ...prev }) : null);
                }
                await showWarningDialog(
                    "Approval Restricted",
                    `Only ${approverListStr} can approve this Outward Purchase Order. Please ask ${approverListStr} to approve it.`
                );
                return;
            }
        }

        setUpdatingStatusId(poId);
        try {
            const token = getSessionAuthFlag();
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
                    setSelectedPoPreview((prev: any) => ({
                        ...prev,
                        status: newStatus,
                        isApproved: updatedPO.isApproved ?? prev?.isApproved ?? (newStatus === 'Approved'),
                        approvedBy: updatedPO.approvedBy ?? prev?.approvedBy,
                        approvedByName: updatedPO.approvedByName || prev?.approvedByName || (newStatus === 'Approved' ? (currentUser?.name || currentUser?.username || 'You') : undefined),
                        approvedAt: updatedPO.approvedAt || prev?.approvedAt || (newStatus === 'Approved' ? new Date().toISOString() : undefined),
                        updatedByName: updatedPO.updatedByName || 'You',
                        updatedAt: new Date().toISOString(),
                        history: updatedPO.history || [
                            ...(prev?.history || []),
                            { status: newStatus, updatedBy: 'You', updatedAt: new Date().toISOString() }
                        ]
                    }));
                }

                if (onStatusChange) {
                    await onStatusChange(poId, newStatus);
                } else {
                    window.location.reload();
                }
            } else {
                await showErrorDialog("Status Update Failed", "Failed to update PO status");
            }
        } catch (e) {
            console.error("Failed to update status:", e);
            await showErrorDialog("Error", "Error updating status");
        } finally {
            setUpdatingStatusId(null);
        }
    };

    const getPoCategory = (item: any): 'RM' | 'BO' | 'Consumable' => {
        if (!item) return 'RM';
        const cat = (item.category || '').toLowerCase();
        if (cat.includes('bo') || cat.includes('bought')) return 'BO';
        if (cat.includes('consumable')) return 'Consumable';
        if (Array.isArray(item.items) && item.items.length > 0) {
            const firstType = (item.items[0].itemType || item.items[0].category || '').toLowerCase();
            if (firstType.includes('bo') || firstType.includes('bought')) return 'BO';
            if (firstType.includes('consumable')) return 'Consumable';
        }
        return 'RM';
    };

    const getPoCategoryLabel = (item: any): string => {
        if (isJobWorkPO(item)) return 'Job Work PO';
        if (isServicePO(item)) return 'Service PO';
        const cat = getPoCategory(item);
        return `Purchase PO (${cat})`;
    };

    const getResolvedMrp = (item: any): string => {
        if (!item) return '';
        const poId = item._id || item.id;
        if (poId && localMrpMap[poId]?.mrpNumber !== undefined) {
            return localMrpMap[poId]?.mrpNumber || '';
        }
        return item.mrpNumber || 
               (typeof item.mrpPlanId === 'object' ? (item.mrpPlanId?.mrpNumber || item.mrpPlanId?.planNumber) : null) || 
               (typeof item.mrpPlan === 'object' ? item.mrpPlan?.mrpNumber : null) || 
               (`${item.notes || ''} ${item.remarks || ''} ${item.description || ''}`).match(/\bMRP[-/A-Za-z0-9_]+\b/i)?.[0] || '';
    };

    const mrpPlanOptions = useMemo<SearchableOption[]>(() => {
        const inactiveStatuses = new Set(['completed', 'cancelled', 'closed']);
        return (mrpPlanList || [])
            .filter((plan: any) => {
                const st = (plan.status || '').trim().toLowerCase();
                if (!inactiveStatuses.has(st)) return true;
                // Keep currently linked MRP visible when editing an existing PO's link
                const num = plan.mrpNumber || plan.planNumber || '';
                const isCurrentLink =
                    (linkingMrpPlanId && String(plan._id || plan.id) === String(linkingMrpPlanId)) ||
                    (linkingMrpNumber && num && String(num).trim().toLowerCase() === String(linkingMrpNumber).trim().toLowerCase());
                return Boolean(isCurrentLink);
            })
            .map((plan: any) => {
                const num = plan.mrpNumber || plan.planNumber || 'MRP';
                const title = plan.planNumber || plan.title || 'MRP Plan';
                const st = plan.status || 'Active';
                const cust = plan.customerName ? ` (${plan.customerName})` : '';
                return {
                    value: num,
                    label: `${num} — ${title}${cust}`,
                    badge: st,
                    description: plan.description || `Target: ${plan.targetMonth || plan.targetDate || 'N/A'}`
                };
            });
    }, [mrpPlanList, linkingMrpPlanId, linkingMrpNumber]);

    const handleOpenLinkMrp = (item: any) => {
        setLinkingPO(item);
        const currentMrp = getResolvedMrp(item);
        setLinkingMrpNumber(currentMrp || '');
        const curPlanId = item.mrpPlanId && typeof item.mrpPlanId === 'object' 
            ? (item.mrpPlanId._id || item.mrpPlanId.id) 
            : (item.mrpPlanId || '');
        setLinkingMrpPlanId(curPlanId || '');

        if (mrpPlanList.length === 0) {
            setIsLoadingMrpPlans(true);
            const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
            apiGet('/api/purchase/mrp/plans', token)
                .then(res => {
                    const plans = Array.isArray(res?.mrpPlans) ? res.mrpPlans : (Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []));
                    setMrpPlanList(plans);
                })
                .catch(err => {
                    console.error("Failed to load MRP plans:", err);
                    setMrpPlanList([]);
                })
                .finally(() => setIsLoadingMrpPlans(false));
        }
    };

    const handleSaveLinkMrp = async () => {
        if (!linkingPO) return;
        setIsSavingLinkMrp(true);
        const poId = linkingPO._id || linkingPO.id;
        const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;

        try {
            await apiPut(`/api/purchase/po/${poId}`, {
                mrpNumber: linkingMrpNumber.trim(),
                mrpPlanId: linkingMrpPlanId || null
            }, token);

            setLocalMrpMap(prev => ({
                ...prev,
                [poId]: {
                    mrpNumber: linkingMrpNumber.trim(),
                    mrpPlanId: linkingMrpPlanId || null
                }
            }));

            if (selectedPoPreview && (selectedPoPreview._id === poId || selectedPoPreview.id === poId)) {
                setSelectedPoPreview((prev: any) => ({
                    ...prev,
                    mrpNumber: linkingMrpNumber.trim(),
                    mrpPlanId: linkingMrpPlanId || null
                }));
            }

            setLinkingPO(null);
            onRefresh?.();
            showSuccessToast("MRP Plan linked successfully");
        } catch (e: any) {
            console.error("Failed to save MRP link:", e);
            await showErrorDialog("Error", e?.message || "Failed to update MRP link.");
        } finally {
            setIsSavingLinkMrp(false);
        }
    };

    const handleUnlinkMrp = async () => {
        if (!linkingPO) return;
        const confirmed = await showConfirmDialog({
            title: "Unlink MRP Plan?",
            text: "Are you sure you want to unlink this PO from the MRP Plan? The committed expense on the plan will be deducted accordingly.",
            confirmButtonText: "Yes, Unlink",
            confirmButtonColor: "#f59e0b"
        });
        if (!confirmed) {
            return;
        }
        setIsSavingLinkMrp(true);
        const poId = linkingPO._id || linkingPO.id;
        const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;

        try {
            await apiPut(`/api/purchase/po/${poId}`, {
                mrpNumber: '',
                mrpPlanId: null
            }, token);

            setLocalMrpMap(prev => ({
                ...prev,
                [poId]: { mrpNumber: '', mrpPlanId: null }
            }));

            if (selectedPoPreview && (selectedPoPreview._id === poId || selectedPoPreview.id === poId)) {
                setSelectedPoPreview((prev: any) => ({
                    ...prev,
                    mrpNumber: '',
                    mrpPlanId: null
                }));
            }

            setLinkingPO(null);
            onRefresh?.();
            showSuccessToast("MRP Plan unlinked successfully");
        } catch (e: any) {
            console.error("Failed to unlink MRP Plan:", e);
            await showErrorDialog("Error", e?.message || "Network error unlinking MRP Plan.");
        } finally {
            setIsSavingLinkMrp(false);
        }
    };

    const periodLabel = useMemo(() => {
        if (dateMode === 'all') return 'All Time';
        if (dateMode === 'day') {
            if (!selectedDay) return 'Day: Today';
            try {
                const [y, m, d] = selectedDay.split('-').map(Number);
                return `Day: ${new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
            } catch {
                return `Day: ${selectedDay}`;
            }
        }
        if (dateMode === 'month') {
            if (!selectedMonth) return 'Month: Current';
            try {
                const [y, m] = selectedMonth.split('-').map(Number);
                return `Month: ${new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}`;
            } catch {
                return `Month: ${selectedMonth}`;
            }
        }
        if (dateMode === 'year') {
            if (!selectedYear) return 'Year';
            if (selectedYear.startsWith('FY-')) {
                const parts = selectedYear.replace('FY-', '').split('-');
                return `Financial Year FY ${parts[0]}-${(parts[1] || '').slice(-2)}`;
            }
            return `Calendar Year ${selectedYear.replace('CY-', '')}`;
        }
        if (dateMode === 'range') {
            const l2m = getLastTwoMonthsRange();
            if (startDate === l2m.start && endDate === l2m.end) return 'Last 2 Months';
            if (startDate && endDate) return `Range: ${startDate} to ${endDate}`;
            if (startDate) return `Since ${startDate}`;
            if (endDate) return `Until ${endDate}`;
            return 'Custom Range';
        }
        return 'All Time';
    }, [dateMode, selectedDay, selectedMonth, selectedYear, startDate, endDate]);

    const handleSelectDateMode = (mode: DateMode) => {
        setDateMode(mode);
        if (mode === 'day' && !selectedDay) {
            setSelectedDay(getTodayStr());
        } else if (mode === 'month' && !selectedMonth) {
            setSelectedMonth(getCurrentMonthStr());
        } else if (mode === 'range' && !startDate && !endDate) {
            setStartDate(getTodayStr());
            setEndDate(getTodayStr());
        }
    };

    const handleResetDateFilter = () => {
        setDateMode('all');
        setExplicitDatePreset(null);
        setSelectedDay('');
        setSelectedMonth('');
        setStartDate('');
        setEndDate('');
    };

    const activeDateDropdownValue = useMemo(() => {
        if (explicitDatePreset === 'range' && dateMode === 'range') return 'range';
        if (explicitDatePreset === 'custom_day' && dateMode === 'day') return 'custom_day';
        if (explicitDatePreset === 'custom_month' && dateMode === 'month') return 'custom_month';
        if (dateMode === 'all') return 'all';
        if (dateMode === 'day') {
            if (selectedDay === getTodayStr()) return 'today';
            if (selectedDay === getYesterdayStr()) return 'yesterday';
            return 'custom_day';
        }
        if (dateMode === 'month') {
            if (selectedMonth === getCurrentMonthStr()) return 'this_month';
            if (selectedMonth === getLastMonthStr()) return 'last_month';
            return 'custom_month';
        }
        if (dateMode === 'year') return 'year';
        if (dateMode === 'range') {
            const l2m = getLastTwoMonthsRange();
            if (startDate === l2m.start && endDate === l2m.end) return 'last_2_months';
            return 'range';
        }
        return 'all';
    }, [explicitDatePreset, dateMode, selectedDay, selectedMonth, startDate, endDate]);

    const handleDateFilterDropdownChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const val = e.target.value;
        if (val === 'all') {
            handleResetDateFilter();
        } else if (val === 'last_2_months') {
            const l2m = getLastTwoMonthsRange();
            setExplicitDatePreset(null);
            setDateMode('range');
            setStartDate(l2m.start);
            setEndDate(l2m.end);
        } else if (val === 'today') {
            setExplicitDatePreset(null);
            setDateMode('day');
            setSelectedDay(getTodayStr());
        } else if (val === 'yesterday') {
            setExplicitDatePreset(null);
            setDateMode('day');
            setSelectedDay(getYesterdayStr());
        } else if (val === 'this_month') {
            setExplicitDatePreset(null);
            setDateMode('month');
            setSelectedMonth(getCurrentMonthStr());
        } else if (val === 'last_month') {
            setExplicitDatePreset(null);
            setDateMode('month');
            setSelectedMonth(getLastMonthStr());
        } else if (val === 'custom_day') {
            setExplicitDatePreset('custom_day');
            setDateMode('day');
            if (!selectedDay) setSelectedDay(getTodayStr());
        } else if (val === 'custom_month') {
            setExplicitDatePreset('custom_month');
            setDateMode('month');
            if (!selectedMonth) setSelectedMonth(getCurrentMonthStr());
        } else if (val === 'year') {
            setExplicitDatePreset(null);
            setDateMode('year');
        } else if (val === 'range') {
            setExplicitDatePreset('range');
            setDateMode('range');
            if (!startDate && !endDate) {
                setStartDate(getTodayStr());
                setEndDate(getTodayStr());
            }
        }
    };

    const handleSortChange = (key: string, direction: 'asc' | 'desc') => {
        setTableSortConfig(prev => {
            if (prev?.key === key && prev?.direction === direction) {
                return null;
            }
            return { key, direction };
        });
    };

    // 2. Fully Filtered Dataset (Search + PO Type + Column Filters)
    const filteredData = useMemo(() => {
        return poTypeFilteredData.filter(item => {
            const vName = getVendorNameStr(item);
            const mName = getMaterialNameStr(item);
            const poNo = item.poNumber || '';
            const mrpNo = getResolvedMrp(item);

            const matchSearch = 
                !searchTerm ||
                poNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                mrpNo.toLowerCase().includes(searchTerm.toLowerCase()) ||
                vName.toLowerCase().includes(searchTerm.toLowerCase()) ||
                mName.toLowerCase().includes(searchTerm.toLowerCase());

            const poStatus = item.status || 'Released';
            const matchStatus = 
                colFilterStatus.length === 0 || 
                colFilterStatus.includes(poStatus);

            let matchVendor = true;
            if (colFilterVendor.length > 0) {
                matchVendor = colFilterVendor.includes(vName);
            }

            let matchType = true;
            if (colFilterType.length > 0) {
                const catLabel = getPoCategoryLabel(item);
                const cat = getPoCategory(item);
                matchType = colFilterType.includes(catLabel) || colFilterType.includes(cat);
            }

            const mrpFilterLabel = mrpNo || 'No MRP';
            const matchMrp = colFilterMrp.length === 0 || colFilterMrp.includes(mrpFilterLabel);

            return matchSearch && matchStatus && matchVendor && matchType && matchMrp;
        });
    }, [poTypeFilteredData, searchTerm, colFilterStatus, colFilterVendor, colFilterType, colFilterMrp, localMrpMap]);

    // 3. Sorted Dataset
    const sortedData = useMemo(() => {
        if (!tableSortConfig) return filteredData;
        const { key, direction } = tableSortConfig;
        return [...filteredData].sort((a, b) => {
            let aVal: any = '';
            let bVal: any = '';
            if (key === 'category' || key === 'materialType') {
                aVal = getPoCategoryLabel(a);
                bVal = getPoCategoryLabel(b);
            } else if (key === 'vendorName') {
                aVal = getVendorNameStr(a).toLowerCase();
                bVal = getVendorNameStr(b).toLowerCase();
            } else if (key === 'mrp') {
                aVal = (getResolvedMrp(a) || 'zzz').toLowerCase();
                bVal = (getResolvedMrp(b) || 'zzz').toLowerCase();
            } else if (key === 'status') {
                aVal = (a.status || 'Released').toLowerCase();
                bVal = (b.status || 'Released').toLowerCase();
            } else if (key === 'amount' || key === 'totalValue') {
                aVal = Number(a.grandTotal || a.totalAmount || a.amount || 0);
                bVal = Number(b.grandTotal || b.totalAmount || b.amount || 0);
                return direction === 'asc' ? aVal - bVal : bVal - aVal;
            } else if (key === 'poNumber') {
                aVal = (a.poNumber || '').toLowerCase();
                bVal = (b.poNumber || '').toLowerCase();
            } else if (key === 'date') {
                aVal = new Date(a.date || a.createdAt || 0).getTime();
                bVal = new Date(b.date || b.createdAt || 0).getTime();
                return direction === 'asc' ? aVal - bVal : bVal - aVal;
            }
            if (typeof aVal === 'string' && typeof bVal === 'string') {
                return direction === 'asc' 
                    ? aVal.localeCompare(bVal, undefined, { numeric: true }) 
                    : bVal.localeCompare(aVal, undefined, { numeric: true });
            }
            return 0;
        });
    }, [filteredData, tableSortConfig]);

    // 50-Row Default Pagination for Outward PO Table
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(50);
    const totalPages = Math.max(1, Math.ceil(sortedData.length / pageSize));
    useEffect(() => {
        setCurrentPage(1);
    }, [searchTerm, poTypeFilter, dateMode, selectedDay, selectedMonth, selectedYear, startDate, endDate, colFilterType, colFilterVendor, colFilterMrp, colFilterStatus, tableSortConfig, pageSize]);
    useEffect(() => {
        if (currentPage > totalPages) setCurrentPage(1);
    }, [sortedData.length, totalPages, currentPage]);
    const paginatedData = useMemo(() => {
        const safePage = Math.min(Math.max(1, currentPage), totalPages);
        const start = (safePage - 1) * pageSize;
        return sortedData.slice(start, start + pageSize);
    }, [sortedData, currentPage, pageSize, totalPages]);

    // Helper to extract Actual (Excl. Tax), Tax (GST), and Total Value for a single PO
    const getPOFinancials = (po: any) => {
        const grandTotal = Number(po.grandTotal || po.totalAmount || po.amount || 0);
        let tax = Number(
            po.taxAmount ??
            po.totalTax ??
            ((Number(po.cgstAmount || 0) + Number(po.sgstAmount || 0) + Number(po.igstAmount || 0)) || 0)
        );
        if (!tax && Array.isArray(po.items) && po.items.length > 0) {
            tax = po.items.reduce((sum: number, it: any) => {
                const itTax = Number(it.taxAmount || 0);
                if (itTax > 0) return sum + itTax;
                const itAmt = Number(it.amount ?? (Number(it.quantity || 0) * Number(it.rate || 0)));
                const itRate = Number(it.taxRate || it.gstRate || 0);
                return sum + (itRate > 0 ? (itAmt * itRate) / 100 : 0);
            }, 0);
        }
        if (tax > grandTotal && grandTotal > 0) {
            tax = 0;
        }
        const actual = Math.max(0, grandTotal - tax);
        return { actual, tax, grandTotal };
    };

    // Reusable PO KPI calculator (Actual / Tax / Total + Pending Value + Pipeline)
    const computePOMetrics = (list: any[]) => {
        let totalItemsCount = 0;
        let totalPiecesCount = 0;
        let totalQuantity = 0;

        let totalActualValue = 0;
        let totalTaxValue = 0;
        let totalPOValue = 0;

        let pendingActualValue = 0;
        let pendingTaxValue = 0;
        let pendingPOValue = 0;
        let pendingPOsCount = 0;

        let releasedCount = 0;
        let approvedCount = 0;
        let partiallyReceivedCount = 0;
        let completedCount = 0;
        let cancelledCount = 0;

        list.forEach((po: any) => {
            const items = Array.isArray(po.items) && po.items.length > 0
                ? po.items
                : [{
                    quantity: po.quantity || 1,
                    pieceCount: po.pieceCount || po.count || 0
                }];

            totalItemsCount += items.length;
            items.forEach((it: any) => {
                totalPiecesCount += Number(it.pieceCount || it.count || 0);
                totalQuantity += Number(it.quantity || 0);
            });

            const { actual, tax, grandTotal } = getPOFinancials(po);
            totalActualValue += actual;
            totalTaxValue += tax;
            totalPOValue += grandTotal;

            const st = po.status || 'Released';
            if (st === 'Released') releasedCount++;
            else if (st === 'Approved') approvedCount++;
            else if (st === 'Partially Received') partiallyReceivedCount++;
            else if (st === 'Completed') completedCount++;
            else if (st === 'Cancelled') cancelledCount++;

            if (st !== 'Completed' && st !== 'Cancelled') {
                pendingPOsCount++;
                pendingActualValue += actual;
                pendingTaxValue += tax;
                pendingPOValue += grandTotal;
            }
        });

        const round2 = (v: number) => Number(v.toFixed(2));
        return {
            totalPOs: dateFilteredData.length,
            filteredCount: list.length,
            totalItemsCount,
            totalPiecesCount,
            totalQuantity,
            totalActualValue: round2(totalActualValue),
            totalTaxValue: round2(totalTaxValue),
            totalPOValue: round2(totalPOValue),
            pendingActualValue: round2(pendingActualValue),
            pendingTaxValue: round2(pendingTaxValue),
            pendingPOValue: round2(pendingPOValue),
            pendingPOsCount,
            releasedCount,
            approvedCount,
            partiallyReceivedCount,
            completedCount,
            cancelledCount
        };
    };

    // Lazy KPI calculation: runs ONLY when KPI panel is opened (showDashboard === true) for fast page loads
    const metrics = useMemo(() => {
        if (!showDashboard) return null;
        return computePOMetrics(filteredData);
    }, [showDashboard, dateFilteredData, filteredData]);

    const isAnyFilterActive = Boolean(
        searchTerm || 
        poTypeFilter !== 'all' ||
        colFilterType.length > 0 || 
        colFilterVendor.length > 0 || 
        colFilterStatus.length > 0 || 
        dateMode !== 'all' ||
        tableSortConfig !== null
    );

    const handleClearAllFilters = () => {
        setSearchTerm('');
        setPoTypeFilter('all');
        setColFilterType([]);
        setColFilterVendor([]);
        setColFilterStatus([]);
        setDateMode('all');
        setSelectedDay('');
        setSelectedMonth('');
        setStartDate('');
        setEndDate('');
        setTableSortConfig(null);
    };

    const exportPOListToExcel = async () => {
        if (!sortedData || sortedData.length === 0) {
            showWarningToast("No Purchase Orders match the current filters to export.");
            return;
        }
        try {
            setIsExportingExcel(true);
            await exportOutwardPOsToExcel({
                pos: sortedData,
                companyInfo: companyInfo || fetchedCompanyInfo,
                vendors,
                localMrpMap,
                filters: {
                    periodLabel,
                    poTypeFilter,
                    statusList: colFilterStatus,
                    vendorNames: colFilterVendor,
                    materialTypes: colFilterType,
                    searchTerm,
                    scopeTag: activeDateDropdownValue || "Filtered",
                },
            });
            showSuccessToast(`Exported ${sortedData.length} Outward PO(s) (Summary + Item-Wise sheets).`);
        } catch (err) {
            console.error("Failed to export Outward POs to Excel:", err);
            await showErrorDialog("Export Failed", "Failed to generate the Outward PO Excel workbook.");
        } finally {
            setIsExportingExcel(false);
        }
    };

    return (
        <div className="w-full flex-1 min-h-0 flex flex-col gap-3 overflow-hidden max-md:overflow-y-auto">
            {/* Top Dashboard: Dynamic KPI & Operations Summary (Lazy: calculated only when KPIs button is clicked) */}
            {showDashboard && metrics && (
                <div className="space-y-2 animate-in fade-in slide-in-from-top-2 duration-200">
                    <div className="flex items-center justify-between px-1">
                        <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                                <BarChart3 size={14} className="text-purple-600" />
                                Dynamic Outward PO Metrics
                            </span>
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                <Calendar size={11} className="text-purple-500" />
                                {periodLabel}
                            </span>
                        </div>
                        <span className="text-[11px] text-slate-400 font-medium">
                            {metrics.filteredCount} of {metrics.totalPOs} PO(s) in scope
                        </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                        {/* Card 1: Total Order Value (Actual on Top + Taxes & With Taxes Below) */}
                        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <span className="text-[10px] sm:text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                        Total Order Value
                                    </span>
                                    <div className="text-lg sm:text-xl font-black text-emerald-600 dark:text-emerald-400 font-mono mt-0.5 truncate">
                                        ₹{metrics.totalActualValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 truncate font-medium">
                                        Actual (Excl. Tax) • {metrics.filteredCount} PO(s)
                                    </span>
                                </div>
                                <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400 border border-emerald-100 dark:border-emerald-900/40 shrink-0">
                                    <IndianRupee size={18} />
                                </div>
                            </div>
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                    <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                                        ₹{metrics.totalTaxValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                                <div className="bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                    <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                        ₹{metrics.totalPOValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Card 2: Pending / Open PO Value (Actual on Top + Taxes & With Taxes Below) */}
                        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <span className="text-[10px] sm:text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider block truncate">
                                        Open / Pending Value
                                    </span>
                                    <div className="text-lg sm:text-xl font-black text-amber-600 dark:text-amber-400 font-mono mt-0.5 truncate">
                                        ₹{metrics.pendingActualValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </div>
                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 truncate font-medium">
                                        Actual (Excl. Tax) • {metrics.pendingPOsCount} Active
                                    </span>
                                </div>
                                <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 flex items-center justify-center text-amber-600 dark:text-amber-400 border border-amber-100 dark:border-amber-900/40 shrink-0">
                                    <ShoppingCart size={18} />
                                </div>
                            </div>
                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                    <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                                        ₹{metrics.pendingTaxValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                                <div className="bg-amber-50/70 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                                    <span className="text-amber-600 dark:text-amber-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                    <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                                        ₹{metrics.pendingPOValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Card 3: Status Pipeline Breakdown */}
                        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-2xs flex items-center justify-between">
                            <div className="min-w-0">
                                <span className="text-[10px] sm:text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                    Status Pipeline
                                </span>
                                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800/60">
                                        Rel: {metrics.releasedCount}
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
                                        Appr: {metrics.approvedCount}
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                                        Part: {metrics.partiallyReceivedCount}
                                    </span>
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] sm:text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                                        Done: {metrics.completedCount}
                                    </span>
                                </div>
                                <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-1.5 truncate font-medium">
                                    Cancelled: {metrics.cancelledCount} • Total: {metrics.filteredCount}
                                </span>
                            </div>
                            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900/40 shrink-0">
                                <Layers size={18} />
                            </div>
                        </div>

                        {/* Card 4: Total Materials & Piece Count */}
                        <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-2xs flex items-center justify-between">
                            <div className="min-w-0">
                                <span className="text-[10px] sm:text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider block truncate">
                                    Materials & Pieces
                                </span>
                                <div className="text-xl sm:text-2xl font-black text-purple-600 dark:text-purple-400 font-mono mt-0.5 truncate">
                                    {metrics.totalPiecesCount > 0 ? `${metrics.totalPiecesCount} Pcs` : `${metrics.totalQuantity} Units`}
                                </div>
                                <span className="text-[10px] text-slate-400 dark:text-slate-500 block mt-0.5 truncate font-medium">
                                    {metrics.totalItemsCount} items across {metrics.filteredCount} PO(s)
                                </span>
                            </div>
                            <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-950/50 flex items-center justify-center text-purple-600 dark:text-purple-400 border border-purple-100 dark:border-purple-900/40 shrink-0">
                                <Package size={18} />
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Search, Filter & Action Toolbar - 3-Row on Mobile, Single-Line on Desktop */}
            <div className="bg-white dark:bg-slate-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-2xs flex flex-col gap-2.5">
                <div className="flex flex-col lg:flex-row lg:items-center gap-2.5 w-full">
                    {/* ROW 1 (Mobile) / Left Section (Desktop): Search Bar & Mobile Create PO Icon */}
                    <div className="flex items-center gap-2 w-full lg:flex-1 lg:min-w-[220px]">
                        <div className="relative flex-1 min-w-0">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                            <input
                                type="text"
                                placeholder={viewMode === 'items' ? "Search Material, Description, PO #..." : "Search PO #, Vendor, or Material..."}
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-8 sm:pl-9 pr-7 sm:pr-8 py-2 rounded-xl border border-gray-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-purple-500/20 bg-slate-50/50 dark:bg-slate-800/50 text-slate-900 dark:text-white"
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    onClick={() => setSearchTerm('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs cursor-pointer p-0.5"
                                    title="Clear search"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {/* Create Outward PO Button (Mobile only in Row 1) */}
                        {onCreatePO && (
                            <button
                                type="button"
                                onClick={onCreatePO}
                                className="lg:hidden p-2 sm:px-4 sm:py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 active:from-cyan-800 active:to-blue-800 text-white rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95"
                                title="Create Outward PO"
                            >
                                <Plus size={16} />
                                <span className="hidden sm:inline font-bold text-xs">Create Outward PO</span>
                            </button>
                        )}
                    </div>

                    {/* ROW 2 (Mobile) / Middle Section (Desktop): POs and Items View Mode Toggle */}
                    <div className="w-full flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/80 dark:border-slate-700/80 sm:w-fit shrink-0">
                        <button
                            type="button"
                            onClick={() => setViewMode('po')}
                            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                                viewMode === 'po'
                                    ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-300 shadow-2xs'
                                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                            }`}
                            title="View Outward Purchase Orders"
                        >
                            <ShoppingCart size={13} />
                            <span>POs ({poTypeFilteredData.length})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('items')}
                            className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 py-1.5 px-3 sm:px-3.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                                viewMode === 'items'
                                    ? 'bg-white dark:bg-slate-900 text-purple-600 dark:text-purple-300 shadow-2xs'
                                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                            }`}
                            title="View All Materials & Linked Outward POs"
                        >
                            <Package size={13} />
                            <span>Items ({uniqueItemCount})</span>
                        </button>
                    </div>

                    {/* ROW 3 (Mobile) / Right Section (Desktop): KPI Toggle, PO Type, Date Filter, Export (Desktop) & Desktop Create Button */}
                    <div className="flex items-center gap-2 w-full lg:w-auto max-w-full shrink-0">
                        {/* Toggle Top Dashboard / KPI cards */}
                        <button
                            type="button"
                            onClick={() => setShowDashboard(prev => !prev)}
                            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer border shrink-0 active:scale-95 ${
                                showDashboard
                                    ? 'bg-purple-50 text-purple-700 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800 shadow-2xs'
                                    : 'bg-slate-100 text-slate-700 border-gray-200 hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                            }`}
                            title={showDashboard ? "Hide KPI Dashboard" : "Show dynamic KPI metrics"}
                        >
                            <BarChart3 size={14} className={showDashboard ? "text-purple-600 dark:text-purple-400" : "text-slate-500"} />
                            <span>{showDashboard ? "Hide" : "KPIs"}</span>
                            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 font-extrabold">
                                {filteredData.length}
                            </span>
                        </button>

                        {/* PO Type Filter Dropdown (All POs / Normal PO / Job Work PO) */}
                        <div className="relative flex-1 lg:flex-initial lg:w-44 min-w-0">
                            <select
                                value={poTypeFilter}
                                onChange={(e) => setPoTypeFilter(e.target.value as 'all' | 'standard' | 'jobwork' | 'service')}
                                className="w-full appearance-none pl-8 pr-7 py-2 text-xs font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 outline-none cursor-pointer focus:ring-2 focus:ring-indigo-500/20 truncate"
                                title="Filter by PO Type (All, Purchase PO, Job Work PO, Service PO)"
                            >
                                <option value="all">All POs ({poTypeCounts.all})</option>
                                <option value="standard">Purchase PO ({poTypeCounts.normal})</option>
                                <option value="jobwork">Job Work PO ({poTypeCounts.jobwork})</option>
                                <option value="service">Service PO ({poTypeCounts.service})</option>
                            </select>
                            <Layers className="absolute left-2.5 top-1/2 -translate-y-1/2 text-indigo-600 dark:text-indigo-400 pointer-events-none" size={13} />
                            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={13} />
                        </div>

                        {/* Date Filter Mode Dropdown (Day, Month, Year, Range, All Time) */}
                        <div className="relative flex-1 lg:flex-initial lg:w-44 min-w-0">
                            <select
                                value={activeDateDropdownValue}
                                onChange={handleDateFilterDropdownChange}
                                className="w-full appearance-none pl-8 pr-7 py-2 text-xs font-bold bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-800 dark:text-slate-200 outline-none cursor-pointer focus:ring-2 focus:ring-purple-500/20 truncate"
                            >
                                <option value="last_2_months">📅 Last 2 Months</option>
                                <option value="all">📅 All Time</option>
                                <option value="today">📅 Today</option>
                                <option value="yesterday">📅 Yesterday</option>
                                <option value="this_month">📅 This Month</option>
                                <option value="last_month">📅 Last Month</option>
                                <option value="custom_day">📅 Custom Day...</option>
                                <option value="custom_month">📅 Custom Month...</option>
                                <option value="year">📅 Filter by Year...</option>
                                <option value="range">📅 Custom Range...</option>
                            </select>
                            <Calendar className="absolute left-2.5 top-1/2 -translate-y-1/2 text-purple-600 dark:text-purple-400 pointer-events-none" size={13} />
                            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" size={13} />
                        </div>

                        {/* Export to Excel (2-sheet: PO Summary + Item-Wise Details based on active filters) */}
                        <button
                            type="button"
                            onClick={exportPOListToExcel}
                            disabled={isExportingExcel || sortedData.length === 0}
                            className="hidden md:flex px-2.5 sm:px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition-all items-center justify-center gap-1.5 cursor-pointer shadow-2xs shrink-0 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                            title={`Export ${sortedData.length} filtered Outward PO(s) to Excel (2 sheets: PO Summary + Item-Wise Details)`}
                        >
                            {isExportingExcel ? (
                                <Loader2 size={14} className="animate-spin text-emerald-600 dark:text-emerald-400" />
                            ) : (
                                <FileSpreadsheet size={14} className="text-emerald-600 dark:text-emerald-400" />
                            )}
                            <span>{isExportingExcel ? "Exporting..." : `Export (${sortedData.length})`}</span>
                        </button>

                        {/* Reset date filter button */}
                        {dateMode !== 'all' && (
                            <button
                                type="button"
                                onClick={handleResetDateFilter}
                                className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-all cursor-pointer shrink-0 active:scale-95"
                                title="Reset Date Filter"
                            >
                                <X size={14} />
                            </button>
                        )}

                        {/* Create Outward PO Button (Desktop inline on right end) */}
                        {onCreatePO && (
                            <button
                                type="button"
                                onClick={onCreatePO}
                                className="hidden lg:flex px-4 py-2 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-700 hover:to-blue-700 active:from-cyan-800 active:to-blue-800 text-white rounded-xl shadow-xs transition-all items-center justify-center gap-1.5 cursor-pointer shrink-0 active:scale-95 whitespace-nowrap"
                                title="Create Outward PO"
                            >
                                <Plus size={16} />
                                <span className="font-bold text-xs">Create Outward PO</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Auxiliary Date Controls (When day, month, year, or custom range is selected) */}
                {dateMode !== 'all' && activeDateDropdownValue !== 'last_2_months' && (
                    <div className="w-full p-2 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-1.5 max-w-full overflow-hidden animate-in fade-in duration-150">
                        {dateMode === 'day' && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setSelectedDay(getTodayStr())}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all active:scale-95 shrink-0 ${
                                        selectedDay === getTodayStr()
                                            ? 'bg-purple-600 text-white shadow-2xs'
                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-300'
                                    }`}
                                >
                                    Today
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedDay(getYesterdayStr())}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all active:scale-95 shrink-0 ${
                                        selectedDay === getYesterdayStr()
                                            ? 'bg-purple-600 text-white shadow-2xs'
                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-300'
                                    }`}
                                >
                                    Yesterday
                                </button>
                                <input
                                    type="date"
                                    value={selectedDay}
                                    onChange={(e) => setSelectedDay(e.target.value)}
                                    className="flex-1 min-w-0 h-7 px-2 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-purple-500"
                                />
                            </>
                        )}

                        {dateMode === 'month' && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setSelectedMonth(getCurrentMonthStr())}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all active:scale-95 shrink-0 ${
                                        selectedMonth === getCurrentMonthStr()
                                            ? 'bg-purple-600 text-white shadow-2xs'
                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-300'
                                    }`}
                                >
                                    This Month
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedMonth(getLastMonthStr())}
                                    className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-all active:scale-95 shrink-0 ${
                                        selectedMonth === getLastMonthStr()
                                            ? 'bg-purple-600 text-white shadow-2xs'
                                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-purple-300'
                                    }`}
                                >
                                    Last Month
                                </button>
                                <input
                                    type="month"
                                    value={selectedMonth}
                                    onChange={(e) => setSelectedMonth(e.target.value)}
                                    className="flex-1 min-w-0 h-7 px-2 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-purple-500"
                                />
                            </>
                        )}

                        {dateMode === 'year' && (
                            <div className="flex items-center gap-1.5 w-full">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 shrink-0">Year:</span>
                                <select
                                    value={selectedYear}
                                    onChange={(e) => setSelectedYear(e.target.value)}
                                    className="flex-1 min-w-0 h-7 px-2 text-[11px] font-bold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 outline-none cursor-pointer focus:ring-1 focus:ring-purple-500"
                                >
                                    <optgroup label="Financial Years (Apr - Mar)">
                                        {financialYearOptions.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </optgroup>
                                    <optgroup label="Calendar Years (Jan - Dec)">
                                        {calendarYearOptions.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </optgroup>
                                </select>
                            </div>
                        )}

                        {dateMode === 'range' && (
                            <div className="flex items-center gap-1.5 w-full">
                                <span className="text-[10px] text-slate-400 font-bold uppercase shrink-0">From</span>
                                <input
                                    type="date"
                                    value={startDate}
                                    onChange={(e) => setStartDate(e.target.value)}
                                    className="flex-1 min-w-0 h-7 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-purple-500"
                                />
                                <span className="text-[10px] text-slate-400 font-bold uppercase shrink-0">To</span>
                                <input
                                    type="date"
                                    value={endDate}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    className="flex-1 min-w-0 h-7 px-1.5 text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 font-mono outline-none focus:ring-1 focus:ring-purple-500"
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {viewMode === 'items' ? (
                <OutwardPOItemWiseView
                    data={poTypeFilteredData}
                    materials={materials}
                    vendors={vendors}
                    onViewPo={(po) => setSelectedPoPreview(po)}
                    searchTerm={searchTerm}
                    filterVendor={colFilterVendor.length > 0 ? colFilterVendor : 'All'}
                    filterType={colFilterType.length === 1 ? (colFilterType[0].includes('RM') ? 'RM' : colFilterType[0].includes('BO') ? 'BO' : colFilterType[0].includes('Consumable') ? 'Consumable' : 'All') : 'All'}
                />
            ) : (
                <>
            {/* Filter and Search Match Count Bar */}
            <div className="flex items-center justify-between text-xs px-1 text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2 flex-wrap">
                    <span>
                        Showing <strong className="text-slate-900 dark:text-white font-bold">{sortedData.length}</strong> of <strong className="text-slate-900 dark:text-white font-bold">{data.length}</strong> Purchase Orders
                    </span>
                    {dateMode !== 'all' && (
                        <span className="text-[11px] text-purple-700 dark:text-purple-300 font-bold bg-purple-50 dark:bg-purple-950/60 px-2 py-0.5 rounded-md border border-purple-200 dark:border-purple-800/60">
                            {periodLabel} ({dateFilteredData.length} in period)
                        </span>
                    )}
                    {(searchTerm || colFilterType.length > 0 || colFilterVendor.length > 0 || colFilterStatus.length > 0) && (
                        <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">
                            (Filtered by Column / Search)
                        </span>
                    )}
                </div>
                {isAnyFilterActive && (
                    <button
                        onClick={handleClearAllFilters}
                        className="text-purple-600 dark:text-purple-400 hover:underline font-bold text-[11px] cursor-pointer"
                    >
                        Clear All Filters
                    </button>
                )}
            </div>

            {sortedData.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 p-12 text-center rounded-2xl border border-gray-200 dark:border-slate-800 text-gray-500">
                    <ShoppingCart className="mx-auto mb-3 text-slate-300" size={32} />
                    <p className="font-medium text-sm">No Purchase Orders found matching current date period or filters.</p>
                    {isAnyFilterActive && (
                        <button
                            type="button"
                            onClick={handleClearAllFilters}
                            className="mt-3 px-3 py-1.5 text-xs font-bold text-purple-600 bg-purple-50 dark:bg-purple-950/60 rounded-lg hover:underline cursor-pointer"
                        >
                            Reset All Filters
                        </button>
                    )}
                </div>
            ) : (
                <>
                    {/* Desktop Table View - Single Scrollable List with Sticky Column & Row Headers */}
                    <div className="hidden md:block flex-1 min-h-0 overflow-auto bg-white dark:bg-slate-900 rounded-2xl border border-gray-200 dark:border-slate-800 shadow-sm">
                        <table className="w-full text-left border-collapse relative">
                            <thead className="sticky top-0 z-20 bg-slate-50 dark:bg-slate-800 shadow-2xs">
                                <tr className="border-b border-gray-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800 text-[11px] uppercase font-bold text-gray-500 dark:text-slate-400 tracking-wider">
                                    <th className="px-6 py-3.5 sticky top-0 left-0 z-30 bg-slate-50 dark:bg-slate-800 border-r border-slate-200/80 dark:border-slate-700/80">
                                        <div className="flex items-center gap-1.5">
                                            <span>PO Details</span>
                                            <button
                                                type="button"
                                                onClick={() => handleSortChange('date', tableSortConfig?.direction === 'asc' ? 'desc' : 'asc')}
                                                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                                title="Sort by Date"
                                            >
                                                <ArrowUpDown size={12} className={tableSortConfig?.key === 'date' ? 'text-purple-600 font-bold' : ''} />
                                            </button>
                                        </div>
                                    </th>
                                    <th className="px-4 py-3.5 w-48 bg-slate-50 dark:bg-slate-800">
                                        <ColumnFilter
                                            column="category"
                                            title="PO Type"
                                            data={dateFilteredData}
                                            currentFilters={colFilterType}
                                            onFilterChange={setColFilterType}
                                            getValue={(item) => getPoCategoryLabel(item)}
                                            sortConfig={tableSortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-3.5 w-44 bg-slate-50 dark:bg-slate-800">
                                        <ColumnFilter
                                            column="mrp"
                                            title="MRP Plan"
                                            data={dateFilteredData}
                                            currentFilters={colFilterMrp}
                                            onFilterChange={setColFilterMrp}
                                            getValue={(item) => getResolvedMrp(item) || 'No MRP'}
                                            sortConfig={tableSortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800">
                                        <ColumnFilter
                                            column="vendorName"
                                            title="Vendor / Supplier"
                                            data={dateFilteredData}
                                            currentFilters={colFilterVendor}
                                            onFilterChange={setColFilterVendor}
                                            getValue={(item) => getVendorNameStr(item)}
                                            sortConfig={tableSortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800">Items & Piece Count</th>
                                    <th className="px-5 py-3.5 w-72 bg-slate-50 dark:bg-slate-800">Follow-Up / Remarks</th>
                                    <th className="px-6 py-3.5 text-right bg-slate-50 dark:bg-slate-800">
                                        <div className="flex items-center justify-end gap-1.5">
                                            <span>Total Value</span>
                                            <button
                                                type="button"
                                                onClick={() => handleSortChange('amount', tableSortConfig?.direction === 'asc' ? 'desc' : 'asc')}
                                                className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                                                title="Sort by Total Amount"
                                            >
                                                <ArrowUpDown size={12} className={tableSortConfig?.key === 'amount' ? 'text-purple-600 font-bold' : ''} />
                                            </button>
                                        </div>
                                    </th>
                                    <th className="px-6 py-3.5 text-center bg-slate-50 dark:bg-slate-800">
                                        <ColumnFilter
                                            column="status"
                                            title="Status"
                                            data={dateFilteredData}
                                            currentFilters={colFilterStatus}
                                            onFilterChange={setColFilterStatus}
                                            getValue={(item) => item.status || 'Released'}
                                            sortConfig={tableSortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-6 py-3.5 text-right bg-slate-50 dark:bg-slate-800">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-slate-800 text-sm">
                                {paginatedData.map((item) => {
                                    const vendorName = getVendorNameStr(item);
                                    const materialName = getMaterialNameStr(item);
                                    const materialDesc = getMaterialDescStr(item);
                                    const amount = Number(item.grandTotal || item.totalAmount || item.amount || 0);
                                    const poDate = new Date(item.date || item.createdAt || Date.now()).toLocaleDateString('en-GB');
                                    const category = getPoCategory(item);

                                    const itemsList = Array.isArray(item.items) && item.items.length > 0 ? item.items : [];
                                    let rowPieceCount = 0;
                                    let rowQuantity = 0;
                                    itemsList.forEach((it: any) => {
                                        rowPieceCount += Number(it.pieceCount || it.count || 0);
                                        rowQuantity += Number(it.quantity || 0);
                                    });

                                    return (
                                        <tr key={item._id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors">
                                            <td className="px-6 py-4 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800">
                                                <div className="flex flex-col">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span 
                                                            onClick={() => setSelectedPoPreview(item)}
                                                            className="font-mono font-extrabold text-purple-600 dark:text-purple-400 cursor-pointer hover:underline text-sm"
                                                            title="Click to preview PO details"
                                                        >
                                                            PO #{item.poNumber || '-'}
                                                        </span>
                                                        {isJobWorkPO(item) && (
                                                            <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold uppercase tracking-wide bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                                                Job Work
                                                            </span>
                                                        )}
                                                        {isServicePO(item) && (
                                                            <span className="px-1.5 py-0.5 rounded-md text-[9.5px] font-extrabold uppercase tracking-wide bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800">
                                                                Service
                                                            </span>
                                                        )}
                                                    </div>
                                                    <span className="text-xs text-gray-500 font-medium mt-0.5">{poDate}</span>
                                                    {(item.createdByName || item.createdBy?.name) && (
                                                        <span className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                                                            <User size={10} className="shrink-0" />
                                                            <span>By: <strong className="font-semibold text-slate-700 dark:text-slate-300">{item.createdByName || item.createdBy?.name}</strong></span>
                                                            {item.createdAt && (
                                                                <span className="text-slate-400 font-mono text-[9px]">
                                                                    ({new Date(item.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})
                                                                </span>
                                                            )}
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* Dedicated PO Type Column (with Material Type badge for Purchase POs) */}
                                            <td className="px-4 py-4">
                                                {isJobWorkPO(item) ? (
                                                    <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 shadow-2xs">
                                                        Job Work PO
                                                    </span>
                                                ) : isServicePO(item) ? (
                                                    <span className="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold bg-violet-50 text-violet-700 border border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800 shadow-2xs">
                                                        Service PO
                                                    </span>
                                                ) : (
                                                    <div className="flex flex-col items-start gap-1">
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700">
                                                            Purchase PO
                                                        </span>
                                                        {category === 'BO' ? (
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800 shadow-2xs">
                                                                BO
                                                            </span>
                                                        ) : category === 'Consumable' ? (
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 shadow-2xs">
                                                                Consumable
                                                            </span>
                                                        ) : (
                                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-cyan-50 text-cyan-700 border border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800 shadow-2xs">
                                                                RM
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </td>

                                            {/* Dedicated MRP Plan Column with Quick Link Button */}
                                            <td className="px-4 py-4">
                                                {(() => {
                                                    const currentMrp = getResolvedMrp(item);
                                                    return currentMrp ? (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); handleOpenLinkMrp(item); }}
                                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800 transition-colors cursor-pointer group shadow-2xs max-w-[165px]"
                                                            title={`Linked to ${currentMrp} — click to change or unlink`}
                                                        >
                                                            <Link2 size={11} className="text-indigo-600 dark:text-indigo-400 shrink-0" />
                                                            <span className="truncate">{currentMrp}</span>
                                                            <Edit2 size={10} className="opacity-0 group-hover:opacity-100 transition-opacity text-indigo-500 shrink-0" />
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); handleOpenLinkMrp(item); }}
                                                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 dark:text-slate-400 dark:hover:text-indigo-300 dark:hover:bg-indigo-950/40 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-300 transition-colors cursor-pointer whitespace-nowrap"
                                                            title="Link this Purchase Order to an MRP Plan"
                                                        >
                                                            <Link2 size={11} />
                                                            <span>Link MRP</span>
                                                        </button>
                                                    );
                                                })()}
                                            </td>

                                            <td className="px-6 py-4 font-bold text-gray-900 dark:text-white">
                                                {vendorName}
                                            </td>

                                            <td className="px-6 py-4 text-gray-600 dark:text-slate-300 font-medium">
                                                <div className="font-bold text-slate-900 dark:text-white">{materialName}</div>
                                                {materialDesc && <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">{materialDesc}</div>}
                                                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 mt-0.5">
                                                    {rowPieceCount > 0 && (
                                                        <span className="font-mono font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.2 rounded">
                                                            {rowPieceCount} Pcs
                                                        </span>
                                                    )}
                                                    {rowQuantity > 0 && <span>Qty: {rowQuantity.toLocaleString()}</span>}
                                                    {itemsList.length > 1 && (
                                                        <span className="text-xs text-purple-600 dark:text-purple-400 font-bold">({itemsList.length} items)</span>
                                                    )}
                                                </div>
                                            </td>

                                            {/* Follow-Up / Remarks (Top 2 Messages) */}
                                            <td className="px-5 py-4">
                                                {(() => {
                                                    const rawFollowUps = localFollowUpsMap[item._id || item.id] || item.followUps || [];
                                                    const sortedFollowUps = [...rawFollowUps].sort((a: any, b: any) => 
                                                        new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
                                                    );
                                                    const topTwo = sortedFollowUps.slice(0, 2);
                                                    const extraCount = Math.max(0, sortedFollowUps.length - 2);

                                                    if (topTwo.length === 0) {
                                                        return (
                                                            <button
                                                                type="button"
                                                                onClick={() => setSelectedPoPreview({ ...item, followUps: [] })}
                                                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-slate-800 rounded-lg text-xs font-medium border border-dashed border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                                                                title="Add follow-up note"
                                                            >
                                                                <MessageSquare size={12} className="text-slate-400" />
                                                                <span>Add Note</span>
                                                            </button>
                                                        );
                                                    }

                                                    return (
                                                        <div className="space-y-1.5 max-w-[270px]">
                                                            {topTwo.map((fu: any, fIdx: number) => {
                                                                const authorName = fu.author || fu.authorId?.name || fu.authorId?.username || 'User';
                                                                const cat = fu.category || 'General';
                                                                return (
                                                                    <div key={fIdx} className="bg-slate-50/90 dark:bg-slate-800/80 p-2 rounded-xl border border-slate-200/80 dark:border-slate-800 text-xs space-y-0.5 shadow-2xs">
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
                                                            {extraCount > 0 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSelectedPoPreview({ ...item, followUps: sortedFollowUps })}
                                                                    className="text-[10.5px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer pl-0.5"
                                                                >
                                                                    <MessageSquare size={11} /> +{extraCount} more note{extraCount !== 1 ? 's' : ''}
                                                                </button>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                            </td>

                                            <td className="px-6 py-4 text-right text-gray-900 dark:text-white font-extrabold font-mono text-sm">
                                                ₹ {amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                            </td>

                                            <td className="px-6 py-4 text-center">
                                                <div className="flex flex-col items-center gap-1">
                                                    <select
                                                        disabled={updatingStatusId === item._id}
                                                        value={item.status || 'Released'}
                                                        onChange={(e) => handleUpdateStatus(item._id, e.target.value)}
                                                        className={`px-2.5 py-1 rounded-full text-xs font-bold border outline-none cursor-pointer shadow-sm transition-all ${
                                                            item.status === 'Released' || item.status === 'Approved' ? 'bg-purple-100 text-purple-800 border-purple-200 dark:bg-purple-950 dark:text-purple-300' :
                                                            item.status === 'Completed' ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300' :
                                                            item.status === 'Partially Received' ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950 dark:text-blue-300' :
                                                            item.status === 'Cancelled' ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950 dark:text-rose-300' :
                                                            'bg-gray-100 text-gray-800 border-gray-200'
                                                        }`}
                                                    >
                                                        <option value="Released">Released</option>
                                                        <option value="Approved">Approved</option>
                                                        <option value="Partially Received">Partially Received</option>
                                                        <option value="Completed">Completed</option>
                                                        <option value="Cancelled">Cancelled</option>
                                                    </select>
                                                    <span className="text-[10px] text-slate-400 font-medium">
                                                        Updated {new Date(item.updatedAt || item.date || Date.now()).toLocaleDateString('en-GB')}
                                                    </span>
                                                    {isJobWorkPO(item) && item.billingStatus === 'Fully Billed' && (
                                                        <span
                                                            className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                                                            title={item.serviceBillReference ? `Billed via: ${item.serviceBillReference}` : 'Fully Billed'}
                                                        >
                                                            Fully Billed
                                                        </span>
                                                    )}
                                                    {isJobWorkPO(item) && item.billingStatus === 'Partially Billed' && (
                                                        <span
                                                            className="inline-flex items-center px-2 py-0.5 rounded-full text-[9.5px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                                                            title={item.serviceBillReference ? `Partially Billed via: ${item.serviceBillReference}` : 'Partially Billed'}
                                                        >
                                                            Part. Billed
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            <td className="px-6 py-4 text-right">
                                                <div className="flex justify-end gap-1.5 items-center">
                                                    <button 
                                                        onClick={() => setSelectedPoPreview({ ...item, followUps: localFollowUpsMap[item._id || item.id] || item.followUps || [] })} 
                                                        className="p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer" 
                                                        title="Preview PO Details"
                                                    >
                                                        <Eye size={16} />
                                                    </button>

                                                    {isPoPdfLocked(item) ? (
                                                        <button 
                                                            type="button"
                                                            onClick={() => showWarningDialog("Approval Required", "Outward PO must be approved by authorized personnel before generating PDF.")}
                                                            className="p-1.5 text-amber-500 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-lg transition-colors cursor-pointer" 
                                                            title="PDF Locked: Outward PO requires approval before PDF generation"
                                                        >
                                                            <Lock size={15} />
                                                        </button>
                                                    ) : (
                                                        <button 
                                                            onClick={() => downloadPOAsPDF(item)} 
                                                            className="p-1.5 text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-950/40 rounded-lg transition-colors cursor-pointer" 
                                                            title="Download Frontend PDF"
                                                        >
                                                            <Download size={16} />
                                                        </button>
                                                    )}

                                                    {(() => {
                                                        const hasGrn = checkPoHasGrn(item);
                                                        if (hasGrn) {
                                                            return (
                                                                <span 
                                                                    title="Action locked: Inward Goods Receipt Note (GRN) already created for this PO"
                                                                    className="px-2 py-1 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded-xl text-[10px] font-bold border border-amber-300 dark:border-amber-700/60 inline-flex items-center gap-1 shrink-0 shadow-2xs"
                                                                >
                                                                    <Lock size={11} className="text-amber-600 dark:text-amber-400" />
                                                                    GRN Created
                                                                </span>
                                                            );
                                                        }

                                                        const remainingSecs = getRemainingEditSeconds(item.createdAt || item.date);
                                                        const isWithinLimit = isEditAllowed(item.createdAt || item.date);

                                                        return isWithinLimit ? (
                                                            <>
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
                                                                    onClick={() => handleEditSafe(item)} 
                                                                    className="p-1.5 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors cursor-pointer" 
                                                                    title={`Edit PO (${formatRemainingTime(remainingSecs)} left)`}
                                                                >
                                                                    <Edit2 size={16} />
                                                                </button>

                                                                <button 
                                                                    onClick={() => handleDeleteSafe(item)} 
                                                                    className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer" 
                                                                    title={`Delete PO (${formatRemainingTime(remainingSecs)} left)`}
                                                                >
                                                                    <Trash2 size={16} />
                                                                </button>
                                                            </>
                                                        ) : (
                                                            <span 
                                                                title={`Editing and deleting window expired (${getPolicyHours('purchasePo')}h limit)`} 
                                                                className="px-2 py-1 bg-slate-100 dark:bg-slate-800 text-slate-400 text-[10px] font-semibold rounded-xl inline-flex items-center gap-1 opacity-70"
                                                            >
                                                                <Lock size={11} /> Locked
                                                            </span>
                                                        );
                                                    })()}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                            {/* Sticky Table Footer Summary Row (Lazy: totals appear when KPIs are opened) */}
                            <tfoot className="border-t-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-xs text-slate-700 dark:text-slate-200 sticky bottom-0 z-10 shadow-2xs">
                                <tr className="bg-slate-50 dark:bg-slate-800">
                                    <td className="px-6 py-3.5 text-slate-900 dark:text-white bg-slate-50 dark:bg-slate-800" colSpan={3}>
                                        <div className="flex items-center gap-2">
                                            <span>Summary Total:</span>
                                            <span className="font-mono bg-purple-100 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 px-2 py-0.5 rounded-full text-[11px]">
                                                {filteredData.length} / {dateFilteredData.length} PO(s)
                                            </span>
                                        </div>
                                    </td>
                                    <td className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800">
                                        {metrics ? (
                                            <div className="flex items-center gap-2">
                                                {metrics.totalPiecesCount > 0 && (
                                                    <span className="font-mono text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 px-2 py-0.5 rounded font-bold">
                                                        {metrics.totalPiecesCount} Pcs
                                                    </span>
                                                )}
                                                <span>• {metrics.totalQuantity.toLocaleString()} Total Qty ({metrics.totalItemsCount} items)</span>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setShowDashboard(true)}
                                                className="text-[11px] font-bold text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                                            >
                                                Click KPIs to calculate totals &amp; tax breakdown
                                            </button>
                                        )}
                                    </td>
                                    <td className="px-6 py-3.5 text-right font-black font-mono text-purple-700 dark:text-purple-300 text-sm bg-slate-50 dark:bg-slate-800">
                                        {metrics ? (
                                            <div>
                                                <div>₹{metrics.totalPOValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                                <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                                    Act: ₹{metrics.totalActualValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })} + Tax: ₹{metrics.totalTaxValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                                </div>
                                            </div>
                                        ) : (
                                            <span className="text-xs font-medium text-slate-400">—</span>
                                        )}
                                    </td>
                                    <td className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800" colSpan={2}></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    {/* Mobile Card View */}
                    <div className="block md:hidden flex-1 min-h-0 overflow-y-auto space-y-3 pb-24 sm:pb-20">
                        {paginatedData.map((item) => {
                            const vendorName = getVendorNameStr(item);
                            const materialName = getMaterialNameStr(item);
                            const materialDesc = getMaterialDescStr(item);
                            const amount = Number(item.grandTotal || item.totalAmount || item.amount || 0);
                            const poDate = new Date(item.date || item.createdAt || Date.now()).toLocaleDateString('en-GB');
                            const remainingSecs = getRemainingEditSeconds(item.createdAt || item.date);
                            const isWithinLimit = isEditAllowed(item.createdAt || item.date);
                            const category = getPoCategory(item);

                            const itemsList = Array.isArray(item.items) && item.items.length > 0 ? item.items : [];
                            let rowPieceCount = 0;
                            let rowQuantity = 0;
                            itemsList.forEach((it: any) => {
                                rowPieceCount += Number(it.pieceCount || it.count || 0);
                                rowQuantity += Number(it.quantity || 0);
                            });

                            const isCardExpanded = Boolean(expandedCardPoIds[item._id]);
                            const currentMrp = getResolvedMrp(item);
                            const hasGrn = checkPoHasGrn(item);
                            const creatorName = item.createdByName || item.createdBy?.name || '';

                            return (
                                <div key={item._id} className="bg-white dark:bg-slate-900 p-3.5 sm:p-4 rounded-2xl shadow-xs border border-slate-200/90 dark:border-slate-800 flex flex-col gap-3 hover:border-purple-300 dark:hover:border-purple-800/60 transition-all">
                                    {/* Top Bar: Identity & Status */}
                                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800/80 pb-2.5">
                                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                            <span 
                                                onClick={() => setSelectedPoPreview(item)} 
                                                className="text-xs sm:text-sm font-mono font-black text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                                            >
                                                PO #{item.poNumber || '-'}
                                            </span>
                                            <span className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wide border ${
                                                category === 'BO' ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' :
                                                category === 'Consumable' ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800' :
                                                'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
                                            }`}>
                                                {category === 'BO' ? 'Bought Out' : category === 'Consumable' ? 'Consumable' : 'Raw Material'}
                                            </span>
                                            {currentMrp ? (
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); handleOpenLinkMrp(item); }}
                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800 cursor-pointer"
                                                    title="Edit or unlink MRP Plan"
                                                >
                                                    <Link2 size={10} className="text-purple-600" />
                                                    <span>MRP: {currentMrp}</span>
                                                    <Edit2 size={8} className="text-purple-500" />
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={(e) => { e.stopPropagation(); handleOpenLinkMrp(item); }}
                                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold text-slate-400 hover:text-purple-600 rounded border border-dashed border-slate-200 dark:border-slate-700 cursor-pointer"
                                                >
                                                    <Plus size={10} /> Link MRP
                                                </button>
                                            )}
                                        </div>
                                        
                                        {/* Status Selector Pill */}
                                        <div className="shrink-0">
                                            <select
                                                disabled={updatingStatusId === item._id}
                                                value={item.status || 'Released'}
                                                onChange={(e) => handleUpdateStatus(item._id, e.target.value)}
                                                className={`px-2.5 py-1 rounded-full text-[11px] font-bold border outline-none cursor-pointer shadow-2xs transition-all ${
                                                    item.status === 'Released' || item.status === 'Approved' ? 'bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/70 dark:text-purple-300 dark:border-purple-800' :
                                                    item.status === 'Completed' ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800' :
                                                    item.status === 'Partially Received' ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/70 dark:text-blue-300 dark:border-blue-800' :
                                                    item.status === 'Cancelled' ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800' :
                                                    'bg-gray-50 text-gray-800 border-gray-200 dark:bg-slate-800 dark:text-slate-200'
                                                }`}
                                            >
                                                <option value="Released">Released</option>
                                                <option value="Approved">Approved</option>
                                                <option value="Partially Received">Partially Received</option>
                                                <option value="Completed">Completed</option>
                                                <option value="Cancelled">Cancelled</option>
                                            </select>
                                        </div>
                                    </div>

                                    {/* Vendor & Metadata Row */}
                                    <div className="space-y-0.5">
                                        <h4 className="font-extrabold text-slate-900 dark:text-white text-sm line-clamp-1">{vendorName}</h4>
                                        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-medium flex-wrap">
                                            <span>{poDate}</span>
                                            {creatorName && (
                                                <span className="flex items-center gap-1">
                                                    • By: <strong className="font-semibold text-slate-700 dark:text-slate-300">{creatorName}</strong>
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Items & Amount Summary Box (AGENTS.md Compliant) */}
                                    <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-100 dark:border-slate-800/80 space-y-2">
                                        {/* Primary Item */}
                                        <div className="flex justify-between items-start gap-2">
                                            <div className="min-w-0 flex-1">
                                                <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                                                    {materialName}
                                                </div>
                                                {materialDesc && (
                                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 italic mt-0.5 line-clamp-2">
                                                        {materialDesc}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="text-right shrink-0">
                                                <div className="font-mono font-bold text-xs text-slate-800 dark:text-slate-200">
                                                    {rowPieceCount > 0 ? (
                                                        <span className="text-amber-700 dark:text-amber-400 font-bold">{rowPieceCount} Pcs</span>
                                                    ) : (
                                                        <span>{rowQuantity > 0 ? `Qty: ${rowQuantity}` : ''}</span>
                                                    )}
                                                </div>
                                                {rowPieceCount > 0 && rowQuantity > 0 && (
                                                    <div className="text-[10px] text-slate-400 font-medium">Qty: {rowQuantity}</div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Inline Expansion for multiple line items */}
                                        {itemsList.length > 1 && (
                                            <div className="pt-1">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleCardItemsExpand(item._id)}
                                                    className="text-[11px] font-bold text-purple-600 dark:text-purple-400 hover:text-purple-700 flex items-center gap-1 cursor-pointer transition-colors"
                                                >
                                                    {isCardExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                                                    <span>{isCardExpanded ? 'Hide additional items' : `+${itemsList.length - 1} more items in this PO`}</span>
                                                </button>

                                                {isCardExpanded && (
                                                    <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/60 space-y-2 animate-in fade-in duration-150">
                                                        {itemsList.slice(1).map((subIt: any, subIdx: number) => {
                                                            const subName = subIt.materialName || (typeof subIt.material === 'object' ? subIt.material?.name : '') || 'Item';
                                                            const subDesc = subIt.description || (typeof subIt.material === 'object' ? (subIt.material?.descriptions || subIt.material?.description) : '') || '';
                                                            const subDisp = resolveLineItemDisplay(subIt);
                                                            const subPcs = Number(subIt.pieceCount || subIt.count || 0);

                                                            return (
                                                                <div key={subIdx} className="flex justify-between items-start gap-2 text-xs py-1 border-b border-slate-200/40 dark:border-slate-800 last:border-b-0">
                                                                    <div className="min-w-0 flex-1">
                                                                        <div className="font-semibold text-slate-800 dark:text-slate-200">{subName}</div>
                                                                        {subDesc && <div className="text-[10px] text-slate-500 italic line-clamp-1">{subDesc}</div>}
                                                                    </div>
                                                                    <div className="text-right shrink-0 font-mono text-[11px] text-slate-700 dark:text-slate-300 font-bold">
                                                                        {subPcs > 0 ? `${subPcs} Pcs • ` : ''}{subDisp.displayQty} {subDisp.displayUnit}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {/* Total Value */}
                                        <div className="pt-2 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between">
                                            <span className="font-bold text-slate-600 dark:text-slate-300 text-xs">Total Order Value:</span>
                                            <span className="font-extrabold text-purple-700 dark:text-purple-300 font-mono text-sm sm:text-base">
                                                ₹{amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Mobile Follow-Up Top 2 Notes */}
                                    {(() => {
                                        const rawFollowUps = localFollowUpsMap[item._id || item.id] || item.followUps || [];
                                        const sortedFollowUps = [...rawFollowUps].sort((a: any, b: any) => 
                                            new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
                                        );
                                        const topTwo = sortedFollowUps.slice(0, 2);
                                        const extraCount = Math.max(0, sortedFollowUps.length - 2);

                                        if (topTwo.length === 0) return null;

                                        return (
                                            <div className="bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-200/70 dark:border-slate-800 space-y-1.5">
                                                <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                                    <span className="flex items-center gap-1">
                                                        <MessageSquare size={12} className="text-indigo-500" />
                                                        Follow-Up Notes ({sortedFollowUps.length})
                                                    </span>
                                                    {extraCount > 0 && (
                                                        <button 
                                                            type="button"
                                                            onClick={() => setSelectedPoPreview({ ...item, followUps: sortedFollowUps })}
                                                            className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold hover:underline cursor-pointer"
                                                        >
                                                            +{extraCount} more
                                                        </button>
                                                    )}
                                                </div>
                                                <div className="space-y-1">
                                                    {topTwo.map((fu: any, fIdx: number) => {
                                                        const authorName = fu.author || fu.authorId?.name || fu.authorId?.username || 'User';
                                                        return (
                                                            <div key={fIdx} className="text-xs border-b border-slate-100 dark:border-slate-800/80 pb-1 last:border-b-0 last:pb-0">
                                                                <div className="flex items-center justify-between text-[10px]">
                                                                    <span className="font-bold text-indigo-600 dark:text-indigo-400">[{fu.category || 'General'}]</span>
                                                                    <span className="text-slate-400 font-mono text-[9px]">{formatNoteTime(fu.createdAt)}</span>
                                                                </div>
                                                                <p className="text-[11px] text-slate-800 dark:text-slate-200 line-clamp-1">{fu.comment}</p>
                                                                <span className="text-[9.5px] text-slate-400">By: <strong>{authorName}</strong></span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        );
                                    })()}

                                    {/* Action Buttons & Timelock: Two-Tier Layout */}
                                    <div className="space-y-2 pt-1 border-t border-slate-100 dark:border-slate-800">
                                        {/* Tier A: Timelock / Status badge + Edit/Delete Buttons */}
                                        <div className="flex items-center justify-between gap-2">
                                            <div>
                                                {hasGrn ? (
                                                    <span 
                                                        title="Action locked: Inward Goods Receipt Note (GRN) already created for this PO"
                                                        className="px-2 py-1 bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded-xl text-[10px] font-bold border border-amber-300 dark:border-amber-700/60 inline-flex items-center gap-1 shadow-2xs"
                                                    >
                                                        <Lock size={11} className="text-amber-600 dark:text-amber-400" />
                                                        GRN Created
                                                    </span>
                                                ) : isWithinLimit ? (
                                                    remainingSecs === Infinity ? (
                                                        <span 
                                                            className="px-2 py-1 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-xl font-mono text-[10px] font-bold border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1"
                                                        >
                                                            <ShieldCheck size={11} className="text-emerald-600" />
                                                            Unlimited
                                                        </span>
                                                    ) : (
                                                        <span 
                                                            className="px-2 py-1 bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 rounded-xl font-mono text-[10px] font-bold border border-amber-200 dark:border-amber-800 inline-flex items-center gap-1"
                                                        >
                                                            <Clock size={11} className="text-amber-600 animate-pulse" />
                                                            {formatRemainingTime(remainingSecs)}
                                                        </span>
                                                    )
                                                ) : (
                                                    <span 
                                                        title={`Editing and deleting window expired (${getPolicyHours('purchasePo')}h limit)`} 
                                                        className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-400 text-[10px] font-semibold rounded-xl inline-flex items-center gap-1 opacity-70"
                                                    >
                                                        <Lock size={11} /> Locked
                                                    </span>
                                                )}
                                            </div>

                                            {!hasGrn && isWithinLimit && (
                                                <div className="flex items-center gap-1.5">
                                                    <button 
                                                        onClick={() => handleEditSafe(item)} 
                                                        className="p-2 text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300 rounded-xl flex items-center justify-center cursor-pointer active:scale-95 transition-all shadow-2xs" 
                                                        title="Edit Outward PO"
                                                    >
                                                        <Edit2 size={14} />
                                                    </button>
                                                    <button 
                                                        onClick={() => handleDeleteSafe(item)} 
                                                        className="p-2 text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400 rounded-xl flex items-center justify-center cursor-pointer active:scale-95 transition-all shadow-2xs" 
                                                        title="Delete Outward PO"
                                                    >
                                                        <Trash2 size={14} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {/* Tier B: Primary Touch Targets (40px min height, 50/50 Grid) */}
                                        <div className="grid grid-cols-2 gap-2">
                                            <button 
                                                onClick={() => setSelectedPoPreview({ ...item, followUps: localFollowUpsMap[item._id || item.id] || item.followUps || [] })} 
                                                className="h-10 text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
                                            >
                                                <Eye size={14} /> <span>View Details</span>
                                            </button>
                                            {isPoPdfLocked(item) ? (
                                                <button 
                                                    type="button"
                                                    onClick={() => showWarningDialog("Approval Required", "Outward PO must be approved before generating PDF.")}
                                                    className="h-10 text-xs font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all"
                                                    title="Approval Required before PDF download"
                                                >
                                                    <Lock size={13} /> <span>PDF Locked</span>
                                                </button>
                                            ) : (
                                                <button 
                                                    onClick={() => downloadPOAsPDF(item)} 
                                                    className="h-10 text-xs font-bold bg-purple-600 hover:bg-purple-700 text-white rounded-xl flex items-center justify-center gap-1.5 shadow-sm cursor-pointer active:scale-95 transition-all"
                                                >
                                                    <Download size={14} /> <span>Download PDF</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* 50-Row Default Pagination Bar */}
                    <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 shadow-2xs shrink-0">
                        <TablePaginationBar
                            currentPage={currentPage}
                            pageSize={pageSize}
                            totalItems={sortedData.length}
                            onPageChange={setCurrentPage}
                            onPageSizeChange={(size) => {
                                setPageSize(size);
                                setCurrentPage(1);
                            }}
                            itemLabel="POs"
                        />
                    </div>
                </>
            )}
                </>
            )}

            {/* Clickable Outward PO Preview Modal with User History & Audit */}
            {selectedPoPreview && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-full sm:max-w-5xl lg:max-w-6xl xl:max-w-7xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[94vh]">
                        
                        {/* Modal Header */}
                        <div className="px-4 py-3.5 sm:p-6 bg-purple-950 text-white flex justify-between items-center flex-shrink-0 border-b border-purple-900">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 sm:w-10 sm:h-10 bg-purple-900 rounded-xl flex items-center justify-center border border-purple-700 shrink-0">
                                    <ShoppingCart size={18} className="text-purple-300 sm:w-5 sm:h-5" />
                                </div>
                                <div>
                                    <h2 className="text-lg sm:text-xl font-mono font-extrabold tracking-tight text-purple-200 truncate">{selectedPoPreview.poNumber || 'PO Preview'}</h2>
                                    <p className="text-[11px] sm:text-xs text-purple-300/80 mt-0.5">Purchase Order Details & Audit Trail</p>
                                </div>
                            </div>
                            <button onClick={() => setSelectedPoPreview(null)} className="w-8 h-8 rounded-full bg-purple-900 hover:bg-purple-800 flex items-center justify-center text-white transition-colors cursor-pointer active:scale-95 shrink-0">
                                <X size={18} />
                            </button>
                        </div>

                        {/* Modal Content */}
                        <div className="p-3.5 sm:p-6 overflow-y-auto space-y-5">
                            
                            {/* Approval Status Banner if approval workflow is active */}
                            {poRequiresApproval && (
                                <div className={`p-4 rounded-2xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                                    isPoApproved(selectedPoPreview)
                                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                        : canUserApprove('outwardPo', currentUser, userType)
                                            ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-300'
                                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                }`}>
                                    <div className="flex items-center gap-2.5 text-xs">
                                        <ShieldCheck size={18} className={isPoApproved(selectedPoPreview) ? 'text-emerald-600' : 'text-amber-600'} />
                                        <div>
                                            <div className="font-bold text-sm">
                                                {isPoApproved(selectedPoPreview) ? 'Outward PO Approved' : 'Approval Workflow Active'}
                                            </div>
                                            <div className="text-[11px] opacity-90 mt-0.5">
                                                {isPoApproved(selectedPoPreview) ? (
                                                    <span>Approved by <strong>{selectedPoPreview.approvedByName || 'Authorized Approver'}</strong></span>
                                                ) : (
                                                    <span>Designated Approver: <strong className="underline">{getApproverDisplay('outwardPo')}</strong>. Only this user is authorized to approve this PO.</span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    {!isPoApproved(selectedPoPreview) && (
                                        <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                                            canUserApprove('outwardPo', currentUser, userType)
                                                ? 'bg-indigo-200/70 dark:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200'
                                                : 'bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200'
                                        }`}>
                                            {canUserApprove('outwardPo', currentUser, userType) ? 'You can approve this PO' : `Pending: ${getApproverDisplay('outwardPo')}`}
                                        </span>
                                    )}
                                </div>
                            )}

                            {/* Company (Buyer) & Vendor Cards */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="bg-gradient-to-br from-purple-50/70 to-slate-50 dark:from-slate-800/80 dark:to-slate-900 p-4 rounded-2xl border border-purple-200/70 dark:border-slate-700 text-xs space-y-1.5 shadow-sm">
                                    <div className="flex justify-between items-center">
                                        <span className="text-purple-700 dark:text-purple-300 font-extrabold uppercase block text-[10px] tracking-wider">
                                            BUYER / ISSUING COMPANY
                                        </span>
                                        <span className="text-[9.5px] bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-300 px-2 py-0.5 rounded font-mono font-bold">
                                            ISSUER
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 pt-0.5">
                                        <div className="text-sm font-black text-slate-900 dark:text-white">
                                            {(companyInfo || fetchedCompanyInfo)?.companyName || 'BINSERP ENTERPRISE'}
                                        </div>
                                        {((companyInfo || fetchedCompanyInfo)?.logo) && (
                                            <div className="p-1 bg-white dark:bg-slate-800 rounded-lg border border-purple-100 dark:border-slate-700 shrink-0">
                                                <img 
                                                    src={((companyInfo || fetchedCompanyInfo)?.logo?.startsWith('http') || (companyInfo || fetchedCompanyInfo)?.logo?.startsWith('data:')) 
                                                        ? (companyInfo || fetchedCompanyInfo)?.logo 
                                                        : `${API_BASE_URL}${(companyInfo || fetchedCompanyInfo)?.logo?.startsWith('/') ? '' : '/'}${(companyInfo || fetchedCompanyInfo)?.logo}`}
                                                    alt="Company Logo"
                                                    className="h-7 max-w-[90px] object-contain"
                                                />
                                            </div>
                                        )}
                                    </div>
                                    {((companyInfo || fetchedCompanyInfo)?.billingAddress || (companyInfo || fetchedCompanyInfo)?.address) && (
                                        <div className="text-slate-500 dark:text-slate-400 text-[11px]">
                                            {(companyInfo || fetchedCompanyInfo)?.billingAddress || (companyInfo || fetchedCompanyInfo)?.address}
                                        </div>
                                    )}
                                    <div className="flex flex-wrap gap-2 pt-1 font-mono text-[10px] text-slate-600 dark:text-slate-300 bg-white/70 dark:bg-slate-950/40 p-2 rounded-lg border border-purple-100 dark:border-slate-800">
                                        <span><b>GSTIN:</b> {(companyInfo || fetchedCompanyInfo)?.gstNumber || (companyInfo || fetchedCompanyInfo)?.gstin || 'N/A'}</span>
                                        <span>• <b>PAN:</b> {(companyInfo || fetchedCompanyInfo)?.panNumber || (companyInfo || fetchedCompanyInfo)?.pan || 'N/A'}</span>
                                        {((companyInfo || fetchedCompanyInfo)?.contactPerson) && <span>• <b>Contact:</b> {(companyInfo || fetchedCompanyInfo)?.contactPerson}</span>}
                                    </div>
                                </div>

                                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-1.5">
                                    <div className="flex justify-between items-center">
                                        <span className="text-purple-600 dark:text-purple-400 font-bold uppercase block text-[10px] tracking-wider">
                                            TARGET VENDOR / SUPPLIER
                                        </span>
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-slate-400">Status:</span>
                                            <select
                                                value={selectedPoPreview.status || 'Released'}
                                                onChange={(e) => handleUpdateStatus(selectedPoPreview._id, e.target.value)}
                                                className="px-2 py-0.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md font-bold text-[11px] text-purple-700 dark:text-purple-300 outline-none cursor-pointer"
                                            >
                                                <option value="Released">Released</option>
                                                <option value="Approved">Approved</option>
                                                <option value="Partially Received">Partially Received</option>
                                                <option value="Completed">Completed</option>
                                                <option value="Cancelled">Cancelled</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">{getVendorNameStr(selectedPoPreview)}</div>
                                    {getVendorAddressStr(selectedPoPreview.vendor) && <div className="text-slate-500 dark:text-slate-400 text-[11px]">{getVendorAddressStr(selectedPoPreview.vendor)}</div>}
                                    <div className="flex flex-wrap gap-2 pt-1 font-mono text-[10px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200/80 dark:border-slate-800">
                                        <span><b>GSTIN:</b> {getVendorGstStr(selectedPoPreview.vendor) || 'N/A'}</span>
                                        {selectedPoPreview.vendor?.pan && <span>• <b>PAN:</b> {selectedPoPreview.vendor.pan}</span>}
                                        {selectedPoPreview.vendor?.contactPerson && <span>• <b>Contact:</b> {selectedPoPreview.vendor.contactPerson}</span>}
                                    </div>
                                    <div className="flex flex-col gap-1 pt-1 text-[11px] text-slate-500">
                                        <div className="flex items-center gap-3">
                                            <span><b>PO Date:</b> {new Date(selectedPoPreview.date || Date.now()).toLocaleDateString('en-GB')}</span>
                                            {selectedPoPreview.quotationNumber && <span>• <b>Ref Quote:</b> {selectedPoPreview.quotationNumber}</span>}
                                        </div>
                                        {(() => {
                                            const previewMrp = getResolvedMrp(selectedPoPreview);
                                            return (
                                                <div className="flex items-center gap-2 mt-1">
                                                    <span className="font-bold text-slate-600 dark:text-slate-400">MRP Plan:</span>
                                                    {previewMrp ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenLinkMrp(selectedPoPreview)}
                                                            className="bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300 px-2 py-0.5 rounded font-mono font-extrabold text-[11px] border border-purple-300 dark:border-purple-800 flex items-center gap-1.5 cursor-pointer shadow-2xs group"
                                                            title="Click to edit or unlink MRP Plan"
                                                        >
                                                            <Link2 size={11} className="text-purple-600" />
                                                            <span>{previewMrp}</span>
                                                            <Edit2 size={10} className="text-purple-600 opacity-60 group-hover:opacity-100" />
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenLinkMrp(selectedPoPreview)}
                                                            className="px-2 py-0.5 bg-slate-100 hover:bg-purple-50 text-slate-600 hover:text-purple-600 dark:bg-slate-800 dark:text-slate-300 rounded font-bold text-[11px] border border-dashed border-slate-300 dark:border-slate-700 flex items-center gap-1 cursor-pointer transition-colors"
                                                        >
                                                            <Plus size={11} /> Link to MRP Plan
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>
                            </div>

                            {/* User Audit & Activity Log Card */}
                            <div className="bg-slate-50 dark:bg-slate-800/60 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-3">
                                <div className="flex justify-between items-center border-b border-slate-200 dark:border-slate-700 pb-2">
                                    <span className="font-extrabold text-purple-600 uppercase text-[10px] tracking-wider flex items-center gap-1.5">
                                        <ShieldCheck size={14} /> USER AUDIT & CREATION HISTORY
                                    </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                                    <div className="flex items-start gap-2.5">
                                        <div className="w-7 h-7 rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300 flex items-center justify-center font-bold text-xs flex-shrink-0 mt-0.5">
                                            <User size={14} />
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block text-[10px]">Created By:</span>
                                            <strong className="text-slate-800 dark:text-slate-200 text-xs">
                                                {selectedPoPreview.createdByName || selectedPoPreview.createdBy?.name || selectedPoPreview.createdBy?.username || selectedPoPreview.createdBy?.email || 'Admin User'}
                                            </strong>
                                            <span className="text-[10px] text-slate-400 block mt-0.5 font-mono">
                                                {new Date(selectedPoPreview.createdAt || selectedPoPreview.date || Date.now()).toLocaleString('en-GB')}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-2.5">
                                        <div className="w-7 h-7 rounded-full bg-cyan-100 text-cyan-700 dark:bg-cyan-900/50 dark:text-cyan-300 flex items-center justify-center font-bold text-xs flex-shrink-0 mt-0.5">
                                            <Clock size={14} />
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block text-[10px]">Last Updated By:</span>
                                            <strong className="text-slate-800 dark:text-slate-200 text-xs">
                                                {selectedPoPreview.updatedByName || selectedPoPreview.updatedBy?.name || selectedPoPreview.updatedBy?.username || selectedPoPreview.updatedBy?.email || 'Admin User'}
                                            </strong>
                                            <span className="text-[10px] text-slate-400 block mt-0.5 font-mono">
                                                {new Date(selectedPoPreview.updatedAt || Date.now()).toLocaleString('en-GB')}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex items-start gap-2.5">
                                        <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 flex items-center justify-center font-bold text-xs flex-shrink-0 mt-0.5">
                                            <ShieldCheck size={14} />
                                        </div>
                                        <div>
                                            <span className="text-slate-400 block text-[10px]">Approved By:</span>
                                            <strong className="text-slate-800 dark:text-slate-200 text-xs">
                                                {selectedPoPreview.approvedByName || (isPoApproved(selectedPoPreview) ? 'Authorized User' : 'Pending Approval')}
                                            </strong>
                                            <span className="text-[10px] text-slate-400 block mt-0.5 font-mono">
                                                {selectedPoPreview.approvedAt ? new Date(selectedPoPreview.approvedAt).toLocaleString('en-GB') : (isPoApproved(selectedPoPreview) ? 'Approved' : 'Pending')}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                {/* Status Audit History Log Timeline */}
                                {Array.isArray(selectedPoPreview.history) && selectedPoPreview.history.length > 0 && (
                                    <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                                        <span className="text-[10px] font-bold text-slate-500 uppercase flex items-center gap-1">
                                            <History size={12} /> Status Change Audit Trail ({selectedPoPreview.history.length})
                                        </span>
                                        <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                                            {selectedPoPreview.history.map((hist: any, hIdx: number) => (
                                                <div key={hIdx} className="flex justify-between items-center bg-white dark:bg-slate-900 p-2 rounded-xl border border-slate-200/80 dark:border-slate-800 text-[11px]">
                                                    <div className="flex items-center gap-2">
                                                        <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                                            hist.status === 'Released' || hist.status === 'Approved' ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300' :
                                                            hist.status === 'Completed' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                                            hist.status === 'Partially Received' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' :
                                                            hist.status === 'Cancelled' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300' :
                                                            'bg-gray-100 text-gray-800'
                                                        }`}>
                                                            {hist.status}
                                                        </span>
                                                        <span className="text-slate-600 dark:text-slate-300 font-medium">Changed by <b>{hist.updatedBy || 'User'}</b></span>
                                                    </div>
                                                    <span className="text-slate-400 font-mono text-[10px]">{new Date(hist.updatedAt || Date.now()).toLocaleString('en-GB')}</span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* PO Follow-Up & Comment Tracker */}
                            <div className="bg-gradient-to-br from-indigo-50/70 to-slate-50 dark:from-slate-800/80 dark:to-slate-900 p-4 rounded-2xl border border-indigo-200/80 dark:border-slate-700 text-xs space-y-3 shadow-sm">
                                <div className="flex justify-between items-center border-b border-indigo-200 dark:border-slate-700 pb-2.5">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-indigo-600 text-white rounded-lg">
                                            <MessageSquare size={14} />
                                        </div>
                                        <div>
                                            <h5 className="font-extrabold text-slate-900 dark:text-white text-xs uppercase tracking-wider">
                                                PO FOLLOW-UP & COMMENT TRACKER
                                            </h5>
                                            <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                                Track vendor communications, delivery reminders & internal notes
                                            </p>
                                        </div>
                                    </div>
                                    <span className="px-2.5 py-1 bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 font-extrabold text-[10px] rounded-full">
                                        {(selectedPoPreview.followUps || []).length} Follow-Up Note(s)
                                    </span>
                                </div>

                                {/* Existing Notes Timeline */}
                                <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                                    {(!selectedPoPreview.followUps || selectedPoPreview.followUps.length === 0) ? (
                                        <div className="p-4 text-center bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-slate-400 text-xs space-y-1">
                                            <MessageSquare size={20} className="mx-auto text-slate-300 mb-1" />
                                            <p className="font-bold text-slate-600 dark:text-slate-400">No follow-up notes recorded yet.</p>
                                            <span className="text-[11px]">Add your first follow-up note below to track vendor communications or dispatch status.</span>
                                        </div>
                                    ) : (
                                        [...selectedPoPreview.followUps]
                                            .sort((a: any, b: any) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())
                                            .map((fu: any, fIdx: number) => {
                                                const noteDate = new Date(fu.createdAt || Date.now()).toLocaleString('en-GB', {
                                                    day: '2-digit', month: 'short', year: 'numeric',
                                                    hour: '2-digit', minute: '2-digit'
                                                });
                                                const tag = fu.category || 'General';
                                                const authorName = fu.author || fu.authorId?.name || fu.authorId?.username || 'User';
                                                const authorInitials = authorName.slice(0, 2).toUpperCase();

                                                return (
                                                    <div key={fIdx} className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200/90 dark:border-slate-800 space-y-2 shadow-2xs">
                                                        <div className="flex items-center justify-between text-xs gap-2">
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-6 h-6 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-bold text-[10px] flex items-center justify-center shrink-0">
                                                                    {authorInitials}
                                                                </div>
                                                                <div>
                                                                    <div className="font-bold text-slate-800 dark:text-slate-200 text-xs flex items-center gap-1.5">
                                                                        <span>{authorName}</span>
                                                                        {fu.authorId?.email && (
                                                                            <span className="text-[10px] text-slate-400 font-normal hidden sm:inline">
                                                                                ({fu.authorId.email})
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <div className="flex items-center gap-2 shrink-0">
                                                                <span className={`px-2 py-0.5 rounded-full font-bold uppercase tracking-wide text-[9px] ${
                                                                    tag === 'Vendor Follow-up' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' :
                                                                    tag === 'Dispatch Update' ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' :
                                                                    tag === 'Payment Note' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                                                    tag === 'Urgent' ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300' :
                                                                    'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300'
                                                                }`}>
                                                                    {tag}
                                                                </span>
                                                                <span className="text-slate-400 font-mono text-[10px]">{noteDate}</span>
                                                            </div>
                                                        </div>
                                                        <p className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap pl-8">
                                                            {fu.comment}
                                                        </p>
                                                    </div>
                                                );
                                            })
                                    )}
                                </div>

                                {/* Add New Follow-Up Comment Form */}
                                <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-indigo-100 dark:border-slate-800 space-y-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Category:</span>
                                        {['General', 'Vendor Follow-up', 'Dispatch Update', 'Payment Note', 'Urgent'].map((cat) => (
                                            <button
                                                key={cat}
                                                type="button"
                                                onClick={() => setNewCommentCategory(cat)}
                                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold transition-all cursor-pointer ${
                                                    newCommentCategory === cat
                                                        ? 'bg-indigo-600 text-white shadow-2xs'
                                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200'
                                                }`}
                                            >
                                                {cat}
                                            </button>
                                        ))}
                                    </div>

                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            placeholder="Type follow-up update, dispatch note, vendor remarks..."
                                            value={newCommentText}
                                            onChange={(e) => setNewCommentText(e.target.value)}
                                            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleAddFollowUp(); } }}
                                            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs bg-slate-50/50 dark:bg-slate-800/50 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 text-slate-900 dark:text-white"
                                        />
                                        <button
                                            type="button"
                                            disabled={!newCommentText.trim() || isSubmittingComment}
                                            onClick={handleAddFollowUp}
                                            className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shrink-0 shadow-xs"
                                        >
                                            <Send size={13} />
                                            <span>{isSubmittingComment ? 'Posting...' : 'Add Note'}</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Linked Inventory GRN Receipts & Timeline */}
                            <div className="bg-gradient-to-br from-purple-50/70 to-slate-50 dark:from-slate-800/80 dark:to-slate-900 p-4 rounded-2xl border border-purple-200/80 dark:border-slate-700 text-xs space-y-4 shadow-sm">
                                <div className="flex justify-between items-center border-b border-purple-200 dark:border-slate-700 pb-2.5">
                                    <div className="flex items-center gap-2">
                                        <div className="p-1.5 bg-purple-600 text-white rounded-lg">
                                            <Truck size={14} />
                                        </div>
                                        <div>
                                            <h5 className="font-extrabold text-slate-900 dark:text-white text-xs uppercase tracking-wider">LINKED INVENTORY GRN RECEIPTS & TIMELINE</h5>
                                            <p className="text-[10px] text-slate-500 dark:text-slate-400">Stock entries linked to PO #{selectedPoPreview.poNumber}</p>
                                        </div>
                                    </div>
                                    <span className="px-2.5 py-1 bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-300 font-extrabold text-[10px] rounded-full">
                                        {(selectedPoPreview.linkedGrns || selectedPoPreview.transactions || []).length} GRN Record(s)
                                    </span>
                                </div>

                                {/* GRN Summary Metrics */}
                                {(() => {
                                    const linkedGrnList = selectedPoPreview.linkedGrns || selectedPoPreview.transactions || [];
                                    let totalOrderedQty = 0;
                                    (selectedPoPreview.items || []).forEach((it: any) => totalOrderedQty += Number(it.quantity || 0));
                                    
                                    let totalReceivedQty = 0;
                                    linkedGrnList.forEach((grn: any) => {
                                        (grn.items || []).forEach((it: any) => {
                                            totalReceivedQty += Number(it.receivedQuantity || it.quantity || 0);
                                        });
                                    });
                                    const pendingQty = Math.max(0, totalOrderedQty - totalReceivedQty);
                                    const primaryUnit = (selectedPoPreview.items?.[0]?.unit) || selectedPoPreview.unit || (selectedPoPreview.category === 'Raw Material' ? 'KG' : 'PCS');

                                    return (
                                        <div className="grid grid-cols-3 gap-3 text-center bg-white dark:bg-slate-900 p-3 rounded-xl border border-purple-100 dark:border-slate-800 font-mono">
                                            <div>
                                                <span className="text-[10px] text-slate-400 font-sans block uppercase">Total Ordered</span>
                                                <strong className="text-slate-900 dark:text-white text-sm font-extrabold">{totalOrderedQty} {primaryUnit}</strong>
                                            </div>
                                            <div>
                                                <span className="text-[10px] text-slate-400 font-sans block uppercase">Received via GRN</span>
                                                <strong className="text-emerald-600 dark:text-emerald-400 text-sm font-extrabold">{totalReceivedQty} {primaryUnit}</strong>
                                            </div>
                                            <div>
                                                <span className="text-[10px] text-slate-400 font-sans block uppercase">Pending Balance</span>
                                                <strong className={`text-sm font-extrabold ${pendingQty > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>{pendingQty} {primaryUnit}</strong>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* Chronological Timeline List */}
                                {(() => {
                                    const linkedGrnList = selectedPoPreview.linkedGrns || selectedPoPreview.transactions || [];
                                    if (linkedGrnList.length === 0) {
                                        return (
                                            <div className="p-4 text-center bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-slate-400 text-xs">
                                                <Clock className="mx-auto mb-1 opacity-50" size={18} />
                                                <p className="font-semibold">No Goods Receipts (GRN) logged yet for this PO.</p>
                                                <span className="text-[10px] text-slate-400">Stock entries will automatically show here once created under Store GRN.</span>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div className="space-y-3 relative pl-4 border-l-2 border-purple-300 dark:border-purple-800/80 my-2">
                                            {linkedGrnList.map((grn: any, gIdx: number) => {
                                                const grnDateStr = new Date(grn.date || grn.createdAt || Date.now()).toLocaleString('en-GB');
                                                const receiverName = grn.receivedBy?.name || grn.receivedBy?.username || grn.receivedBy || 'Store Admin';
                                                const itemsReceived = Array.isArray(grn.items) ? grn.items : [];

                                                return (
                                                    <div key={gIdx} className="relative group">
                                                        {/* Timeline Dot */}
                                                        <div className="absolute -left-[23px] top-1.5 w-3 h-3 rounded-full bg-purple-600 border-2 border-white dark:border-slate-900 shadow-sm" />

                                                        <div className="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 shadow-sm">
                                                            <div className="flex justify-between items-center border-b border-slate-100 dark:border-slate-800 pb-1.5">
                                                                <div className="flex items-center gap-2">
                                                                    <span className="px-2 py-0.5 bg-purple-600 text-white font-mono font-extrabold text-[11px] rounded-md">
                                                                        {grn.grnNumber || 'GRN-Doc'}
                                                                    </span>
                                                                    <span className="text-[10px] text-slate-400 font-mono">{grnDateStr}</span>
                                                                </div>

                                                                <div className="flex items-center gap-2">
                                                                    <span className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                                                        grn.qcStatus === 'Completed' || grn.qcStatus === 'Accepted' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                                                        grn.qcStatus === 'Skipped' ? 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' :
                                                                        'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                                                    }`}>
                                                                        QC: {grn.qcStatus || 'Skipped'}
                                                                    </span>
                                                                    <span className="text-[10px] text-slate-500 font-medium">Logged by <b>{receiverName}</b></span>
                                                                </div>
                                                            </div>

                                                            {/* Items Breakdown */}
                                                            {itemsReceived.length > 0 && (
                                                                <div className="space-y-1 pt-1">
                                                                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Received Items:</span>
                                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                                        {itemsReceived.map((it: any, itIdx: number) => (
                                                                            <div key={itIdx} className="bg-slate-50 dark:bg-slate-800/60 p-2 rounded-lg text-[11px] flex justify-between items-center">
                                                                                <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">{it.materialName || 'Material'}</span>
                                                                                <div className="text-right font-mono font-extrabold text-emerald-600 dark:text-emerald-400 ml-2 whitespace-nowrap">
                                                                                    +{it.receivedQuantity || it.quantity || 0} {it.unit || 'PCS'}
                                                                                    {Number(it.rejectedQuantity || 0) > 0 && (
                                                                                        <span className="text-rose-500 text-[10px] block font-normal">({it.rejectedQuantity} rej)</span>
                                                                                    )}
                                                                                </div>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    );
                                })()}
                            </div>

                            {/* Materials Table & Mobile Cards */}
                            <div className="space-y-2.5">
                                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Purchase Order Line Items</h4>

                                {/* Mobile Card List for Preview Modal Line Items */}
                                <div className="block md:hidden space-y-2.5">
                                    {(Array.isArray(selectedPoPreview.items) && selectedPoPreview.items.length > 0 
                                        ? selectedPoPreview.items 
                                        : [{
                                            materialName: getMaterialNameStr(selectedPoPreview),
                                            description: selectedPoPreview.description || selectedPoPreview.remarks || selectedPoPreview.specifications || '',
                                            hsnCode: selectedPoPreview.hsnCode || '',
                                            pieceCount: selectedPoPreview.pieceCount || 0,
                                            quantity: selectedPoPreview.quantity || 1,
                                            unit: selectedPoPreview.unit || 'PCS',
                                            rate: selectedPoPreview.rate || selectedPoPreview.amount || 0,
                                            taxRate: selectedPoPreview.taxRate != null ? selectedPoPreview.taxRate : 18,
                                            amount: selectedPoPreview.amount || 0
                                        }]
                                    ).map((it: any, idx: number) => {
                                        const itemName = getMaterialNameStr(it);
                                        const disp = resolveLineItemDisplay(it);
                                        const activeUnit = disp.displayUnit;
                                        const activeQty = disp.displayQty;
                                        const pieceCount = Number(it.pieceCount || it.count || 0);
                                        const rawItemDesc = it.description || it.itemDescription || it.remarks || it.specifications || it.material?.description || (idx === 0 ? (selectedPoPreview.description || selectedPoPreview.remarks) : '') || '';
                                        let itemDesc = rawItemDesc;
                                        const previewMrp = selectedPoPreview.mrpNumber || 
                                                            (typeof selectedPoPreview.mrpPlanId === 'object' ? (selectedPoPreview.mrpPlanId?.mrpNumber || selectedPoPreview.mrpPlanId?.planNumber) : null) || 
                                                            (typeof selectedPoPreview.mrpPlan === 'object' ? selectedPoPreview.mrpPlan?.mrpNumber : null) || 
                                                            (`${selectedPoPreview.notes || ''} ${selectedPoPreview.remarks || ''} ${selectedPoPreview.description || ''}`).match(/\bMRP[-/A-Za-z0-9_]+\b/i)?.[0];
                                        if (itemDesc && previewMrp) {
                                            itemDesc = itemDesc.replace(new RegExp(`(?:Generated from\\s+)?MRP\\s*(?:Requirement for|Consolidated:|Plan:?)?\\s*${previewMrp}`, 'gi'), '').trim();
                                            itemDesc = itemDesc.replace(/(?:Generated from\\s+)?MRP\s*(?:Requirement for|Consolidated:|Plan:?)\s*MRP[-A-Za-z0-9_/]*/gi, '').trim();
                                            itemDesc = itemDesc.replace(/^[|,\s-]+|[|,\s-]+$/g, '');
                                        }

                                        const rate = disp.displayRate;
                                        const lineNet = disp.lineAmount;

                                        return (
                                            <div key={idx} className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 space-y-2 shadow-2xs">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex items-center gap-1.5 mb-0.5">
                                                            <span className="w-5 h-5 rounded-md bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300 font-bold text-[10px] flex items-center justify-center shrink-0">
                                                                {idx + 1}
                                                            </span>
                                                            <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                                                                {itemName}
                                                            </span>
                                                        </div>
                                                        {itemDesc && (
                                                            <div className="text-[11px] text-slate-500 dark:text-slate-400 italic line-clamp-2 mt-0.5">
                                                                {itemDesc}
                                                            </div>
                                                        )}
                                                    </div>
                                                    {it.hsnCode && (
                                                        <span className="font-mono text-[10px] bg-white dark:bg-slate-900 px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 shrink-0 text-slate-600 dark:text-slate-300">
                                                            HSN: {it.hsnCode}
                                                        </span>
                                                    )}
                                                </div>

                                                <div className="grid grid-cols-3 gap-2 text-center text-xs py-1.5 bg-white dark:bg-slate-900/60 rounded-xl border border-slate-200/70 dark:border-slate-800">
                                                    <div>
                                                        <div className="text-[9px] uppercase font-bold text-slate-400">Qty</div>
                                                        <div className="font-bold text-slate-800 dark:text-slate-200">{activeQty} {activeUnit}</div>
                                                    </div>
                                                    <div>
                                                        <div className="text-[9px] uppercase font-bold text-amber-500">Count</div>
                                                        <div className="font-bold text-amber-700 dark:text-amber-400">{pieceCount > 0 ? `${pieceCount} Pcs` : '-'}</div>
                                                    </div>
                                                    <div>
                                                        <div className="text-[9px] uppercase font-bold text-slate-400">Unit Rate</div>
                                                        <div className="font-mono text-slate-700 dark:text-slate-300">₹{rate.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</div>
                                                    </div>
                                                </div>

                                                <div className="flex justify-between items-center pt-1.5 border-t border-slate-200/60 dark:border-slate-700/60">
                                                    <span className="text-[11px] font-bold text-slate-500">Line Amount:</span>
                                                    <span className="font-mono font-extrabold text-xs sm:text-sm text-purple-700 dark:text-purple-300">
                                                        ₹{lineNet.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Desktop Table View */}
                                <div className="hidden md:block border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto shadow-sm">
                                    <table className="w-full text-xs text-left min-w-[620px]">
                                        <thead className="bg-purple-50 dark:bg-slate-800 font-bold text-purple-900 dark:text-purple-300 uppercase">
                                            <tr>
                                                <th className="p-3 text-center w-10">S.No</th>
                                                <th className="p-3">Item & Specifications</th>
                                                <th className="p-3 text-center">HSN</th>
                                                <th className="p-3 text-center">Count</th>
                                                <th className="p-3 text-center">Qty</th>
                                                <th className="p-3 text-right">Unit Rate (₹)</th>
                                                <th className="p-3 text-right">Amount (₹)</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                            {(Array.isArray(selectedPoPreview.items) && selectedPoPreview.items.length > 0 
                                                ? selectedPoPreview.items 
                                                : [{
                                                    materialName: getMaterialNameStr(selectedPoPreview),
                                                    description: selectedPoPreview.description || selectedPoPreview.remarks || selectedPoPreview.specifications || '',
                                                    hsnCode: selectedPoPreview.hsnCode || '',
                                                    pieceCount: selectedPoPreview.pieceCount || 0,
                                                    quantity: selectedPoPreview.quantity || 1,
                                                    unit: selectedPoPreview.unit || 'PCS',
                                                    rate: selectedPoPreview.rate || selectedPoPreview.amount || 0,
                                                    taxRate: selectedPoPreview.taxRate != null ? selectedPoPreview.taxRate : 18,
                                                    amount: selectedPoPreview.amount || 0
                                                }]
                                            ).map((it: any, idx: number) => {
                                                const itemName = getMaterialNameStr(it);
                                                const disp = resolveLineItemDisplay(it);
                                                const activeUnit = disp.displayUnit;
                                                const activeQty = disp.displayQty;
                                                const pieceCount = Number(it.pieceCount || it.count || 0);
                                                const rawItemDesc = it.description || it.itemDescription || it.remarks || it.specifications || it.material?.description || (idx === 0 ? (selectedPoPreview.description || selectedPoPreview.remarks) : '') || '';
                                                let itemDesc = rawItemDesc;
                                                const previewMrp = selectedPoPreview.mrpNumber || 
                                                                   (typeof selectedPoPreview.mrpPlanId === 'object' ? (selectedPoPreview.mrpPlanId?.mrpNumber || selectedPoPreview.mrpPlanId?.planNumber) : null) || 
                                                                   (typeof selectedPoPreview.mrpPlan === 'object' ? selectedPoPreview.mrpPlan?.mrpNumber : null) || 
                                                                   (`${selectedPoPreview.notes || ''} ${selectedPoPreview.remarks || ''} ${selectedPoPreview.description || ''}`).match(/\bMRP[-/A-Za-z0-9_]+\b/i)?.[0];
                                                if (itemDesc && previewMrp) {
                                                    itemDesc = itemDesc.replace(new RegExp(`(?:Generated from\\s+)?MRP\\s*(?:Requirement for|Consolidated:|Plan:?)?\\s*${previewMrp}`, 'gi'), '').trim();
                                                    itemDesc = itemDesc.replace(/(?:Generated from\\s+)?MRP\s*(?:Requirement for|Consolidated:|Plan:?)\s*MRP[-A-Za-z0-9_/]*/gi, '').trim();
                                                    itemDesc = itemDesc.replace(/^[|,\s-]+|[|,\s-]+$/g, '');
                                                }

                                                const rate = disp.displayRate;
                                                const lineNet = disp.lineAmount;

                                                return (
                                                    <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                        <td className="p-3 text-center text-slate-500 font-bold">{idx + 1}</td>
                                                        <td className="p-3">
                                                            <div className="font-bold text-slate-900 dark:text-white">{itemName}</div>
                                                            {itemDesc && <div className="text-[11px] text-slate-500 dark:text-slate-400 italic mt-0.5">{itemDesc}</div>}
                                                        </td>
                                                        <td className="p-3 text-center font-mono font-semibold text-slate-600 dark:text-slate-300">{it.hsnCode || '-'}</td>
                                                        <td className="p-3 text-center font-bold text-amber-700 dark:text-amber-300">{pieceCount > 0 ? `${pieceCount} Pcs` : '-'}</td>
                                                        <td className="p-3 text-center font-bold text-slate-700 dark:text-slate-300">{activeQty} {activeUnit}</td>
                                                        <td className="p-3 text-right font-semibold">₹{rate.toLocaleString('en-IN', { minimumFractionDigits: 2 })} / {activeUnit}</td>
                                                        <td className="p-3 text-right font-extrabold text-purple-600 dark:text-purple-400 font-mono">
                                                            ₹{lineNet.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Logistics & Summary Card */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div className="bg-slate-50 dark:bg-slate-800/40 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                                    <h5 className="font-extrabold text-purple-600 uppercase text-[10px]">LOGISTICS & FREIGHT</h5>
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                        <span>Transport Type:</span>
                                        <strong className="text-slate-900 dark:text-white">{selectedPoPreview.transportType || 'Road Freight'}</strong>
                                    </div>
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                        <span>Freight Charges:</span>
                                        <div className="text-right">
                                            <strong className="text-cyan-600 font-mono">₹{Number(selectedPoPreview.transportCharge || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                                            {Number(selectedPoPreview.transportCharge || 0) > 0 && (
                                                <span className={`text-[10px] ml-1.5 font-bold ${(selectedPoPreview.isTransportationTaxable !== false && String(selectedPoPreview.isTransportationTaxable) !== 'false') ? 'text-cyan-600' : 'text-slate-500'}`}>
                                                    {(selectedPoPreview.isTransportationTaxable !== false && String(selectedPoPreview.isTransportationTaxable) !== 'false') ? '(Taxable)' : '(Exempt)'}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700">
                                        <span>Packing Type:</span>
                                        <strong className="text-slate-900 dark:text-white">{selectedPoPreview.packingType || 'Standard Packaging'}</strong>
                                    </div>
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                        <span>Packing Charges:</span>
                                        <div className="text-right">
                                            <strong className="text-indigo-600 font-mono">₹{Number(selectedPoPreview.packingCharge || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
                                            {Number(selectedPoPreview.packingCharge || 0) > 0 && (
                                                <span className={`text-[10px] ml-1.5 font-bold ${(selectedPoPreview.isPackingTaxable !== false && String(selectedPoPreview.isPackingTaxable) !== 'false') ? 'text-indigo-600' : 'text-slate-500'}`}>
                                                    {(selectedPoPreview.isPackingTaxable !== false && String(selectedPoPreview.isPackingTaxable) !== 'false') ? '(Taxable)' : '(Exempt)'}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-purple-50/60 dark:bg-purple-950/40 p-4 rounded-2xl border border-purple-200 dark:border-purple-800/50 space-y-2 text-xs">
                                    <h5 className="font-extrabold text-purple-700 dark:text-purple-300 uppercase text-[10px]">PAYABLE BREAKDOWN</h5>
                                    
                                    {(() => {
                                        const subtotalVal = Number(selectedPoPreview.subtotal || 0) || (selectedPoPreview.items || []).reduce((s: number, it: any) => s + (Number(it.amount != null ? it.amount : (Number(it.quantity || 0) * Number(it.rate || 0)))), 0);
                                        const transportVal = Number(selectedPoPreview.transportCharge || 0);
                                        const packingVal = Number(selectedPoPreview.packingCharge || 0);
                                        const isTransTax = selectedPoPreview.isTransportationTaxable !== false && String(selectedPoPreview.isTransportationTaxable) !== 'false';
                                        const isPackTax = selectedPoPreview.isPackingTaxable !== false && String(selectedPoPreview.isPackingTaxable) !== 'false';
                                        const taxableLogistics = (isTransTax ? transportVal : 0) + (isPackTax ? packingVal : 0);
                                        const nonTaxableLogistics = (isTransTax ? 0 : transportVal) + (isPackTax ? 0 : packingVal);
                                        const logisticsVal = transportVal + packingVal;
                                        const taxableVal = subtotalVal + taxableLogistics;
                                        const prevTaxRate = selectedPoPreview.taxRate != null ? Number(selectedPoPreview.taxRate) : 18;
                                        const isInterState = selectedPoPreview.gstType === 'inter_state';
                                        const prevCgstRate = selectedPoPreview.cgstRate != null ? Number(selectedPoPreview.cgstRate) : (prevTaxRate / 2);
                                        const prevSgstRate = selectedPoPreview.sgstRate != null ? Number(selectedPoPreview.sgstRate) : (prevTaxRate / 2);
                                        const prevIgstRate = selectedPoPreview.igstRate != null ? Number(selectedPoPreview.igstRate) : prevTaxRate;

                                        const calculatedTax = taxableVal * (prevTaxRate / 100);
                                        const totalTaxVal = selectedPoPreview.totalTax != null ? Number(selectedPoPreview.totalTax) : calculatedTax;
                                        const grandTotalVal = Number(selectedPoPreview.grandTotal || selectedPoPreview.totalAmount || (taxableVal + totalTaxVal + nonTaxableLogistics));

                                        return (
                                            <>
                                                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                                    <span>Items Subtotal:</span>
                                                    <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                        ₹{subtotalVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>

                                                {logisticsVal > 0 && (
                                                    <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                                        <span>Freight & Packaging:</span>
                                                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                            + ₹{logisticsVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                )}

                                                {logisticsVal > 0 && (
                                                    <div className="flex justify-between text-purple-700 dark:text-purple-300 font-bold border-t border-purple-200/50 dark:border-purple-800/40 pt-1 text-[11px]">
                                                        <span>Taxable Base Amount:</span>
                                                        <span className="font-mono">
                                                            ₹{taxableVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                )}

                                                {isInterState ? (
                                                    <div className="flex justify-between text-cyan-700 dark:text-cyan-300 font-bold bg-cyan-100/50 dark:bg-cyan-950/40 px-2.5 py-1 rounded-lg">
                                                        <span>Integrated GST (IGST @ {prevIgstRate}%):</span>
                                                        <span className="font-mono">
                                                            ₹{(Number(selectedPoPreview.igstAmount) || totalTaxVal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div className="flex justify-between text-cyan-700 dark:text-cyan-300 font-bold bg-cyan-100/50 dark:bg-cyan-950/40 px-2.5 py-1 rounded-lg">
                                                            <span>Central GST (CGST @ {prevCgstRate}%):</span>
                                                            <span className="font-mono">
                                                                ₹{(Number(selectedPoPreview.cgstAmount) || (totalTaxVal / 2)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                            </span>
                                                        </div>
                                                        <div className="flex justify-between text-indigo-700 dark:text-indigo-300 font-bold bg-indigo-100/50 dark:bg-indigo-950/40 px-2.5 py-1 rounded-lg">
                                                            <span>State GST (SGST @ {prevSgstRate}%):</span>
                                                            <span className="font-mono">
                                                                ₹{(Number(selectedPoPreview.sgstAmount) || (totalTaxVal / 2)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                            </span>
                                                        </div>
                                                    </>
                                                )}

                                                <div className="flex justify-between text-slate-600 dark:text-slate-400 pt-1 border-t border-purple-200/60 dark:border-purple-800/60">
                                                    <span>Total GST Tax ({prevTaxRate}%):</span>
                                                    <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                        ₹{totalTaxVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>

                                                <div className="flex justify-between text-purple-900 dark:text-purple-200 pt-2 border-t border-purple-200 dark:border-purple-800 font-black text-sm">
                                                    <span>Grand Total PO Value:</span>
                                                    <span className="font-mono text-purple-700 dark:text-purple-300">
                                                        ₹{grandTotalVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </div>
                                            </>
                                        );
                                    })()}
                                </div>
                            </div>

                        </div>

                        {/* Modal Footer */}
                        <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-800 flex flex-col-reverse sm:flex-row justify-between items-stretch sm:items-center gap-2 border-t border-slate-200 dark:border-slate-700">
                            <button onClick={() => setSelectedPoPreview(null)} className="w-full sm:w-auto px-4 py-2.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 font-bold text-xs rounded-xl cursor-pointer active:scale-95 transition-all text-center">
                                Close
                            </button>

                            {isPoPdfLocked(selectedPoPreview) ? (
                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                    {canUserApprove('outwardPo', currentUser, userType) ? (
                                        <button 
                                            onClick={() => handleUpdateStatus(selectedPoPreview._id || selectedPoPreview.id, 'Approved')}
                                            disabled={updatingStatusId === (selectedPoPreview._id || selectedPoPreview.id)}
                                            className="w-full sm:w-auto px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                                        >
                                            <ShieldCheck size={15} /> Approve PO
                                        </button>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const approverListStr = getApproverDisplay('outwardPo');
                                                showWarningDialog(
                                                    "Approval Restricted",
                                                    `Only ${approverListStr} can approve this Outward Purchase Order. Please ask ${approverListStr} to approve it.`
                                                );
                                            }}
                                            className="w-full sm:w-auto px-4 py-2.5 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-xs rounded-xl transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 text-center"
                                            title={`Only ${getApproverDisplay('outwardPo')} can approve. Click to view instructions.`}
                                        >
                                            <Lock size={14} className="text-amber-600 dark:text-amber-400" />
                                            <span>Ask {getApproverDisplay('outwardPo')} to Approve</span>
                                        </button>
                                    )}
                                    <button 
                                        type="button"
                                        onClick={() => downloadPOAsPDF(selectedPoPreview, { isApprovalDraft: true })}
                                        className="w-full sm:w-auto px-4 py-2.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/50 dark:hover:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-xs"
                                        title="Download internal draft PDF clearly marked ONLY FOR APPROVAL. Original PO PDF unlocks after approval."
                                    >
                                        <Download size={14} className="text-amber-600 dark:text-amber-400" />
                                        <span>Download PDF (Only For Approval)</span>
                                    </button>
                                </div>
                            ) : (
                                <button 
                                    type="button"
                                    onClick={() => downloadPOAsPDF(selectedPoPreview, { isApprovalDraft: false })} 
                                    className="w-full sm:w-auto px-5 py-2.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-purple-600/20 flex items-center justify-center gap-2 cursor-pointer active:scale-95"
                                >
                                    <Printer size={15} /> Download Original PO PDF
                                </button>
                            )}
                        </div>

                    </div>
                </div>
            )}

            {/* Link PO to MRP Plan Quick Modal */}
            {linkingPO && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg overflow-hidden flex flex-col">
                        {/* Header */}
                        <div className="p-4 bg-gradient-to-r from-purple-500/10 via-purple-500/5 to-transparent border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 rounded-xl">
                                    <Link2 size={18} />
                                </div>
                                <div>
                                    <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                                        Link PO to MRP Plan
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Assign this Outward PO to an active Material Requirement Plan
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setLinkingPO(null)}
                                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        {/* Content */}
                        <div className="p-5 space-y-4">
                            {/* Target PO Summary Pill */}
                            <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200/80 dark:border-slate-700 space-y-1.5 text-xs">
                                <div className="flex justify-between items-center">
                                    <span className="font-mono font-black text-purple-600 dark:text-purple-400 text-sm">
                                        PO #{linkingPO.poNumber || '-'}
                                    </span>
                                    <span className="font-extrabold font-mono text-slate-900 dark:text-white">
                                        ₹ {Number(linkingPO.grandTotal || linkingPO.totalAmount || linkingPO.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                    </span>
                                </div>
                                <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                                    <span>Vendor: <strong className="text-slate-700 dark:text-slate-300">{getVendorNameStr(linkingPO)}</strong></span>
                                    <span>Date: {new Date(linkingPO.date || linkingPO.createdAt || Date.now()).toLocaleDateString('en-GB')}</span>
                                </div>
                            </div>

                            {/* Help Box */}
                            <div className="bg-purple-50/70 dark:bg-purple-950/30 p-3 rounded-xl border border-purple-200 dark:border-purple-800/60 text-xs text-purple-900 dark:text-purple-200 space-y-1">
                                <div className="font-bold flex items-center gap-1.5 text-[11.5px]">
                                    <span>Financial & Procurement Impact</span>
                                </div>
                                <p className="text-[11px] text-purple-800/90 dark:text-purple-300/90 leading-relaxed">
                                    Linking commits this PO's total expense directly into the selected MRP Plan's committed financials and displays this PO # on child materials in the Procurement Workbench.
                                </p>
                            </div>

                            {/* Select MRP Plan */}
                            <div className="space-y-1.5">
                                <div className="flex justify-between items-center">
                                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                        Select MRP Plan or Type MRP Number
                                    </label>
                                    {linkingMrpNumber && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setLinkingMrpNumber('');
                                                setLinkingMrpPlanId('');
                                            }}
                                            className="text-[10.5px] font-semibold text-rose-600 hover:underline cursor-pointer"
                                        >
                                            Clear Selection
                                        </button>
                                    )}
                                </div>
                                <SearchableSelect
                                    options={mrpPlanOptions}
                                    value={linkingMrpNumber}
                                    displayLabel={linkingMrpNumber ? `${linkingMrpNumber}${mrpPlanList.find(p => p.mrpNumber === linkingMrpNumber)?.customerName ? ` — ${mrpPlanList.find(p => p.mrpNumber === linkingMrpNumber)?.customerName}` : ''}` : undefined}
                                    allowCustom={true}
                                    onCreateCustom={(typedQuery) => {
                                        setLinkingMrpNumber(typedQuery);
                                        const matched = mrpPlanList.find(p => p.mrpNumber?.toLowerCase() === typedQuery.toLowerCase());
                                        setLinkingMrpPlanId(matched ? (matched._id || matched.id) : '');
                                    }}
                                    onChange={(val: any) => {
                                        setLinkingMrpNumber(val);
                                        const matched = mrpPlanList.find(p => p.mrpNumber === val || p._id === val);
                                        setLinkingMrpPlanId(matched ? (matched._id || matched.id) : '');
                                    }}
                                    placeholder={isLoadingMrpPlans ? "Loading active MRP Plans..." : "Select active MRP Plan or type MRP Number..."}
                                    disabled={isLoadingMrpPlans || isSavingLinkMrp}
                                />
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center gap-2">
                            <div>
                                {getResolvedMrp(linkingPO) && (
                                    <button
                                        type="button"
                                        onClick={handleUnlinkMrp}
                                        disabled={isSavingLinkMrp}
                                        className="px-3 py-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl text-xs font-bold border border-rose-200 dark:border-rose-800/60 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                        title="Unlink this PO from its current MRP Plan"
                                    >
                                        <Link2Off size={13} />
                                        <span>Unlink MRP</span>
                                    </button>
                                )}
                            </div>

                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setLinkingPO(null)}
                                    disabled={isSavingLinkMrp}
                                    className="px-4 py-2 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSaveLinkMrp}
                                    disabled={isSavingLinkMrp || !linkingMrpNumber.trim()}
                                    className="px-4 py-2 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white rounded-xl text-xs font-bold shadow-md shadow-purple-600/20 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {isSavingLinkMrp ? (
                                        <>
                                            <Loader2 size={13} className="animate-spin" />
                                            <span>Saving...</span>
                                        </>
                                    ) : (
                                        <>
                                            <Check size={14} />
                                            <span>Save & Link MRP</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
}
