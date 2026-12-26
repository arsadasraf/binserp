import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
    Plus, Search, Eye, Factory, Calendar, Truck, CheckCircle2,
    FileText, FileSpreadsheet, Clock, Edit2, Trash2, Lock,
    AlertTriangle, ArrowRight, Layers, RefreshCw, X, ShieldAlert, ShieldCheck,
    Check, ChevronDown, SlidersHorizontal, Boxes, Building2, Download, Filter,
    RotateCcw, User, ExternalLink
} from 'lucide-react';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { JobWorkChallan, Vendor, JobWorkSupplier, JOB_WORK_PURPOSES } from "@/src/features/store/types/store.types";
import JobWorkForm from '../forms/JobWorkForm';
import JobWorkReceiveModal from '../modals/JobWorkReceiveModal';
import JobWorkPreviewModal from '../modals/JobWorkPreviewModal';
import JobWorkPOModal from '../modals/JobWorkPOModal';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import RejectionReworkHub from './RejectionReworkHub';
import { formatMrpDisplay } from '@/src/utils/mrpDisplayHelper';

import { apiGet, apiDelete } from '@/src/lib/api';
import { generateDocument } from '@/src/utils/documentHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { getFinancialYearOptions, getFinancialYearYmdRange, isDateInFinancialYear } from '@/src/utils/financialYearHelper';
import ColumnFilter from '../tables/ColumnFilter';
import { showDestructiveConfirm, showWarningDialog, showErrorDialog, showSuccessToast } from '@/src/features/store/utils/storeDialogHelper';
import { exportVendorItemStockToExcel, VendorItemStockRow, VendorExpectedReturnSummary } from '../../utils/jobWorkItemStockExcelHelper';

export type ChallanStatusType = 'active' | 'overdue' | 'received';

export const STATUS_OPTIONS: { id: ChallanStatusType; label: string; dotColor: string; badgeBg: string; badgeText: string }[] = [
    { id: 'active', label: 'Active / In-Process', dotColor: 'bg-blue-500', badgeBg: 'bg-blue-100 dark:bg-blue-900/60', badgeText: 'text-blue-700 dark:text-blue-300' },
    { id: 'overdue', label: 'Overdue Return', dotColor: 'bg-red-500', badgeBg: 'bg-red-100 dark:bg-red-900/60', badgeText: 'text-red-700 dark:text-red-300' },
    { id: 'received', label: 'History / Received', dotColor: 'bg-emerald-500', badgeBg: 'bg-emerald-100 dark:bg-emerald-900/60', badgeText: 'text-emerald-700 dark:text-emerald-300' },
];

interface JobWorkStoreProps {
    vendors: Vendor[];
    jobWorkSuppliers?: JobWorkSupplier[];
    rawMaterials?: any[];
    boughtOuts?: any[];
    materials?: any[];
    consumables?: any[];
    inventoryList?: any[];
    inHouseItems?: any[];
    mrpPlans?: any[];
    activeTab: string;
    token: string | null;
    companyInfo?: any;
    onError: (msg: string) => void;
    onSuccess: (msg: string) => void;
}

const getItemDescription = (item: any): string => {
    if (!item) return '';
    if (typeof item.description === 'string' && item.description.trim()) return item.description.trim();
    if (typeof item.descriptions === 'string' && item.descriptions.trim()) return item.descriptions.trim();
    if (typeof item.specification === 'string' && item.specification.trim()) return item.specification.trim();
    return '';
};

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

const getCreatorName = (challan: JobWorkChallan): string => {
    if (!challan) return '-';
    if (typeof challan.createdBy === 'object' && challan.createdBy) {
        return challan.createdBy.name || challan.createdBy.username || challan.createdBy.email || 'Admin User';
    }
    if (typeof challan.createdBy === 'string' && challan.createdBy.trim()) {
        return challan.createdBy.trim();
    }
    return 'Admin User';
};

export default function JobWorkStore({
    vendors,
    jobWorkSuppliers = [],
    rawMaterials = [],
    boughtOuts = [],
    materials = [],
    consumables = [],
    inventoryList = [],
    inHouseItems = [],
    mrpPlans = [],
    token,
    companyInfo,
    onError,
    onSuccess
}: JobWorkStoreProps) {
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

    const [challans, setChallans] = useState<JobWorkChallan[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [datePreset, setDatePreset] = useState<string>('last_2_months');
    const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
    const [rangeStartDate, setRangeStartDate] = useState<string>(() => getLastTwoMonthsRange().start);
    const [rangeEndDate, setRangeEndDate] = useState<string>(() => getLastTwoMonthsRange().end);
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
                setRangeStartDate(r.start);
                setRangeEndDate(r.end);
            }
            return;
        }
        if (preset === 'all') {
            setRangeStartDate('');
            setRangeEndDate('');
        } else if (preset === 'last_2_months') {
            const r = getLastTwoMonthsRange();
            setRangeStartDate(r.start);
            setRangeEndDate(r.end);
        } else if (preset === 'this_month') {
            setRangeStartDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1)));
            setRangeEndDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
        } else if (preset === 'last_month') {
            setRangeStartDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
            setRangeEndDate(formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 0)));
        } else if (preset === 'custom' && !rangeStartDate && !rangeEndDate) {
            const today = formatLocalYMD(now);
            setRangeStartDate(today);
            setRangeEndDate(today);
        }
    };

    // Two Main Tabs: 'challans' and 'rejections'
    const [mainTab, setMainTab] = useState<'challans' | 'rejections'>('challans');

    // View Mode inside Challans: 'challans' (Challans Register) or 'item-stock' (Item-Wise Vendor Stock)
    const [challanViewMode, setChallanViewMode] = useState<'challans' | 'item-stock'>('challans');
    const router = useRouter();
    const [isJobWorkPOModalOpen, setIsJobWorkPOModalOpen] = useState(false);
    const [jobWorkPOInitialChallan, setJobWorkPOInitialChallan] = useState<any | null>(null);
    const [downloadingPoId, setDownloadingPoId] = useState<string | null>(null);

    const handleOpenOrCreatePO = (challan: any) => {
        const linkedPoNum = String(challan?.poNumber || '').trim();
        if (linkedPoNum) {
            setIsPreviewOpen(false);
            router.push(`/dashboard/store/wip/job-work/outward-po?poNumber=${encodeURIComponent(linkedPoNum)}&edit=true`);
            return;
        }
        setJobWorkPOInitialChallan(challan);
        setIsJobWorkPOModalOpen(true);
    };

    const handleDownloadLinkedPO = async (challan: any) => {
        const linkedPoNum = String(challan?.poNumber || '').trim();
        if (!linkedPoNum) return;
        const rowId = String(challan._id || challan.id || linkedPoNum);
        setDownloadingPoId(rowId);
        try {
            const res = await apiGet('/api/purchase/po?poType=jobwork', token || '');
            const list = res?.pos || res?.data || (Array.isArray(res) ? res : []);
            const matchedPO = Array.isArray(list)
                ? list.find(
                    (p: any) =>
                        String(p.poNumber || '').trim().toLowerCase() === linkedPoNum.toLowerCase() ||
                        (challan._id && String(p.jobWorkChallan?._id || p.jobWorkChallan || '') === String(challan._id))
                )
                : null;
            if (!matchedPO) {
                await showErrorDialog('PO Not Found', `Linked Job Work PO (${linkedPoNum}) could not be found. It may have been deleted.`);
                return;
            }
            showSuccessToast(`Downloading PO: ${matchedPO.poNumber || linkedPoNum}`);
            generateDocument('pdf', 'po', { po: matchedPO, companyInfo });
        } catch (err: any) {
            await showErrorDialog('Download Failed', err?.message || `Failed to download PO ${linkedPoNum}`);
        } finally {
            setDownloadingPoId(null);
        }
    };
    const { isApprovalRequired } = useStoreApprovalSettings(token);

    // Item-Wise View Filter: Only items with pending balance (> 0)
    const [onlyPendingBalance, setOnlyPendingBalance] = useState(true);

    // Excel-Style Table Column Filters (Vendor, Purpose & Created By)
    const [selectedVendors, setSelectedVendors] = useState<string[]>([]);
    const [selectedPurposes, setSelectedPurposes] = useState<string[]>([]);
    const [selectedCreators, setSelectedCreators] = useState<string[]>([]);

    // Excel-Style All-Column Filters & Sorting for Item-Wise Vendor Stock Table
    const [itemStockColFilters, setItemStockColFilters] = useState<Record<string, string[]>>({});
    const [itemStockNumericConds, setItemStockNumericConds] = useState<Record<string, 'all' | 'gt0' | 'eq0'>>({});
    const [itemStockSortConfig, setItemStockSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

    const handleItemStockFilterChange = (colKey: string, vals: string[]) => {
        setItemStockColFilters(prev => {
            const next = { ...prev };
            if (!vals || vals.length === 0) delete next[colKey];
            else next[colKey] = vals;
            return next;
        });
    };

    const handleItemStockNumericChange = (colKey: string, cond: 'all' | 'gt0' | 'eq0') => {
        setItemStockNumericConds(prev => {
            const next = { ...prev };
            if (cond === 'all') delete next[colKey];
            else next[colKey] = cond;
            return next;
        });
    };

    const handleItemStockSortChange = (key: string, direction: 'asc' | 'desc') => {
        setItemStockSortConfig(prev => (prev?.key === key && prev?.direction === direction ? null : { key, direction }));
    };

    const activeItemStockColFilterCount =
        Object.keys(itemStockColFilters).length +
        Object.keys(itemStockNumericConds).length +
        (itemStockSortConfig ? 1 : 0);

    const clearAllItemStockColFilters = () => {
        setItemStockColFilters({});
        setItemStockNumericConds({});
        setItemStockSortConfig(null);
        setSelectedVendors([]);
    };
    const [tableDropdownCol, setTableDropdownCol] = useState<'vendor' | 'purpose' | 'createdBy' | null>(null);
    const [tableDropdownSearch, setTableDropdownSearch] = useState('');
    const tableDropdownRef = useRef<HTMLDivElement>(null);
    const [vendorSearchQuery, setVendorSearchQuery] = useState('');

    // Multi-Select Status Filter (Default: ['active'])
    const [selectedStatuses, setSelectedStatuses] = useState<ChallanStatusType[]>(['active']);
    const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false);
    const statusDropdownRef = useRef<HTMLDivElement>(null);

    // Mobile Filter Bottom-Sheet Drawer
    const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);

    // Click outside handler for Status & Table Column Dropdowns
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (statusDropdownRef.current && !statusDropdownRef.current.contains(e.target as Node)) {
                setIsStatusDropdownOpen(false);
            }
            if (tableDropdownRef.current && !tableDropdownRef.current.contains(e.target as Node)) {
                setTableDropdownCol(null);
                setTableDropdownSearch('');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const toggleStatus = (id: ChallanStatusType) => {
        setSelectedStatuses(prev => {
            if (prev.includes(id)) {
                const next = prev.filter(s => s !== id);
                return next.length === 0 ? ['active'] : next;
            } else {
                return [...prev, id];
            }
        });
    };

    // Filter States
    const [filterMode, setFilterMode] = useState<'daily' | 'monthly' | 'yearly'>('daily');
    const [filterDate, setFilterDate] = useState('');
    const [workflowFilter, setWorkflowFilter] = useState<'all' | 'store-conversion' | 'store-to-wip' | 'wip-to-wip' | 'route-card'>('all');

    // Prefill data for editing
    const [prefillData, setPrefillData] = useState<any>(null);

    // Modal States
    const [isFormOpen, setIsFormOpen] = useState(false);
    const [isReceiveModalOpen, setIsReceiveModalOpen] = useState(false);
    const [selectedChallan, setSelectedChallan] = useState<JobWorkChallan | null>(null);

    // Preview Modal State
    const [isPreviewOpen, setIsPreviewOpen] = useState(false);
    const [previewChallan, setPreviewChallan] = useState<JobWorkChallan | null>(null);

    // Periodic countdown timer (pauses completely when any modal is open so typing/scrolling never lags)
    const [nowTime, setNowTime] = useState(Date.now());
    const anyModalOpen = isFormOpen || isReceiveModalOpen || isPreviewOpen || isJobWorkPOModalOpen;
    useEffect(() => {
        if (anyModalOpen) return;
        setNowTime(Date.now());
        const timer = setInterval(() => setNowTime(Date.now()), 30000);
        return () => clearInterval(timer);
    }, [anyModalOpen]);

    const { getPolicyHours } = useTimeLockPolicy(token);

    const getRemainingEditSeconds = (createdAt?: string | Date) => {
        if (!createdAt) return 0;
        const policyHours = getPolicyHours('jobWorkChallan');
        if (policyHours === -1) return Infinity;
        if (policyHours <= 0) return 0;
        const created = new Date(createdAt).getTime();
        if (isNaN(created)) return 0;
        const elapsed = Math.floor((nowTime - created) / 1000);
        const limit = policyHours * 3600;
        return Math.max(0, limit - elapsed);
    };

    const isEditAllowed = (createdAt?: string | Date) => {
        const policyHours = getPolicyHours('jobWorkChallan');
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

    const getPurposeBadgeStyle = (purposeStr?: string) => {
        const p = (purposeStr || 'Machining').toLowerCase();
        if (p.includes('cut')) return 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800';
        if (p.includes('machin')) return 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border-blue-200 dark:border-blue-800';
        if (p.includes('weld')) return 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800';
        if (p.includes('sand')) return 'bg-lime-50 text-lime-700 dark:bg-lime-950 dark:text-lime-300 border-lime-200 dark:border-lime-800';
        if (p.includes('heat')) return 'bg-rose-50 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border-rose-200 dark:border-rose-800';
        if (p.includes('surface') || p.includes('finish') || p.includes('polish')) return 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300 border-teal-200 dark:border-teal-800';
        if (p.includes('coat') || p.includes('paint')) return 'bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 border-purple-200 dark:border-purple-800';
        return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700';
    };

    const openPreview = (challan: JobWorkChallan) => {
        setPreviewChallan(challan);
        setIsPreviewOpen(true);
    };

    const fetchChallans = async () => {
        if (!token) return;
        try {
            setLoading(true);
            const params = new URLSearchParams();
            if (rangeStartDate) params.set('startDate', rangeStartDate);
            if (rangeEndDate) params.set('endDate', rangeEndDate);
            const qs = params.toString();
            const data = await apiGet(`/api/store/jobwork/all${qs ? `?${qs}` : ''}`, token);
            setChallans(data.challans || []);
        } catch (error: any) {
            console.error(error);
            onError(error.message || 'Failed to load job work data');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (mainTab === 'challans') {
            fetchChallans();
        }
    }, [token, mainTab, rangeStartDate, rangeEndDate]);

    const handleCreateSuccess = () => {
        setIsFormOpen(false);
        setPrefillData(null);
        fetchChallans();
        onSuccess('Job Work Challan saved successfully');
    };

    const handleReceiveSuccess = () => {
        setIsReceiveModalOpen(false);
        setSelectedChallan(null);
        fetchChallans();
        onSuccess('Items received successfully');
    };

    const openReceiveModal = (challan: JobWorkChallan) => {
        setSelectedChallan(challan);
        setIsReceiveModalOpen(true);
    };

    const handleCreateChallan = () => {
        setPrefillData(null);
        setIsFormOpen(true);
    };

    const handleDelete = async (id: string, challanNumber?: string, createdAt?: string | Date) => {
        if (createdAt && !isEditAllowed(createdAt)) {
            const hrs = getPolicyHours('jobWorkChallan');
            const lockMsg = hrs <= 0 ? 'This Job Work Challan is locked immediately upon creation by company policy.' : `This Job Work Challan can only be deleted within ${hrs} hours of creation.`;
            await showWarningDialog("Time-Lock Expired", lockMsg);
            onError(lockMsg);
            return;
        }
        const confirmMsg = challanNumber
            ? `Are you sure you want to delete Returnable DC #${challanNumber}? Outward stock will be safely restored.`
            : 'Are you sure you want to delete this challan? Outward stock will be restored.';
        const confirmed = await showDestructiveConfirm({
            title: "Delete Job Work Challan",
            text: confirmMsg,
            confirmButtonText: "Yes, Delete"
        });
        if (!confirmed) return;

        try {
            await apiDelete(`/api/store/jobwork/delete/${id}`, token!);
            showSuccessToast('Challan deleted and inventory restored successfully');
            onSuccess('Challan deleted and inventory restored successfully');
            fetchChallans();
        } catch (error: any) {
            const errMsg = error.message || 'Failed to delete challan';
            await showErrorDialog("Delete Failed", errMsg);
            onError(errMsg);
        }
    };

    const exportChallanToPDF = async (challan: JobWorkChallan) => {
        try {
            await generateDocument('pdf', 'returnable_dc', { doc: challan, companyInfo, vendors: [...jobWorkSuppliers, ...vendors] });
        } catch (error) {
            onError('Failed to generate PDF');
        }
    };

    const exportChallanToExcel = async (challan: JobWorkChallan) => {
        try {
            await generateDocument('excel', 'Returnable DC', [challan]);
        } catch (error) {
            onError('Failed to generate Excel');
        }
    };

    // Tab counts calculation
    const tabCounts = useMemo(() => {
        const now = new Date();
        let active = 0;
        let received = 0;
        let overdue = 0;

        challans.forEach(c => {
            const isClosed = c.status === 'Closed';
            if (!isClosed) active++;
            if (isClosed) received++;
            if (!isClosed && c.expectedReturnDate && new Date(c.expectedReturnDate) < now) {
                overdue++;
            }
        });

        return {
            all: challans.length,
            active,
            received,
            overdue
        };
    }, [challans]);

    // Available years from challan dates
    const availableYears = useMemo(() => {
        const currentYear = new Date().getFullYear();
        const years = new Set<number>([currentYear]);
        challans.forEach(c => {
            if (c.date) {
                const yr = new Date(c.date).getFullYear();
                if (!isNaN(yr)) years.add(yr);
            }
        });
        return Array.from(years).sort((a, b) => b - a);
    }, [challans]);

    // Filter Logic
    const filteredChallans = useMemo(() => {
        return challans.filter(c => {
            const term = debouncedSearch?.trim() || "";
            const matchesSearch =
                !term ||
                isSpaceFreeMatch(c.challanNumber, term) ||
                isSpaceFreeMatch((c as any).poNumber, term) ||
                isSpaceFreeMatch(c.vendor?.name, term) ||
                isSpaceFreeMatch(c.mrpNumber, term) ||
                isSpaceFreeMatch((c as any).mrpPlanName, term) ||
                (c.items || []).some((it: any) =>
                    isSpaceFreeMatch(it.itemName, term) ||
                    isSpaceFreeMatch(it.description, term) ||
                    isSpaceFreeMatch(it.itemDescription, term)
                );

            if (!matchesSearch) return false;

            if (workflowFilter !== 'all') {
                const type = c.jobWorkType || 'store-conversion';
                if (type !== workflowFilter) return false;
            }

            // Excel Column Filter: Vendor
            if (selectedVendors.length > 0) {
                const vName = c.vendor?.name || '';
                if (!selectedVendors.includes(vName)) return false;
            }

            // Excel Column Filter: Purpose
            if (selectedPurposes.length > 0) {
                const chalPurpose = c.purpose || c.items?.[0]?.processType || 'Machining';
                if (!selectedPurposes.includes(chalPurpose)) return false;
            }

            // Excel Column Filter: Created By
            if (selectedCreators.length > 0) {
                const creator = getCreatorName(c);
                if (!selectedCreators.includes(creator)) return false;
            }

            // Date Filter Logic (Day / Month / Year)
            if (filterDate) {
                const challanDateObj = new Date(c.date);
                if (!isNaN(challanDateObj.getTime())) {
                    if (filterMode === 'daily') {
                        const challanDay = challanDateObj.toISOString().slice(0, 10);
                        if (challanDay !== filterDate) return false;
                    } else if (filterMode === 'monthly') {
                        const challanMonth = challanDateObj.toISOString().slice(0, 7);
                        if (challanMonth !== filterDate) return false;
                    } else if (filterMode === 'yearly') {
                        if (!isDateInFinancialYear(challanDateObj, filterDate)) return false;
                    }
                }
            }

            // Multi-Select Status Filtering
            if (selectedStatuses.length > 0) {
                const now = new Date();
                const isClosed = c.status === 'Closed';
                const isOverdue = !isClosed && Boolean(c.expectedReturnDate && new Date(c.expectedReturnDate) < now);
                const isActive = !isClosed;

                const matchesStatus = selectedStatuses.some(st => {
                    if (st === 'active') return isActive;
                    if (st === 'overdue') return isOverdue;
                    if (st === 'received') return isClosed;
                    return false;
                });

                if (!matchesStatus) return false;
            }

            return true;
        });
    }, [challans, debouncedSearch, workflowFilter, selectedVendors, selectedPurposes, selectedCreators, filterDate, filterMode, selectedStatuses]);

    useEffect(() => {
        setCurrentPage(1);
    }, [debouncedSearch, workflowFilter, selectedVendors, selectedPurposes, selectedCreators, filterDate, filterMode, selectedStatuses, rangeStartDate, rangeEndDate, pageSize]);

    const totalChallanPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(filteredChallans.length / pageSize));
    const safeChallanPage = Math.min(currentPage, totalChallanPages);
    const paginatedChallans = useMemo(() => {
        if (pageSize === 0) return filteredChallans;
        const start = (safeChallanPage - 1) * pageSize;
        return filteredChallans.slice(start, start + pageSize);
    }, [filteredChallans, safeChallanPage, pageSize]);

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (workflowFilter !== 'all') count++;
        if (selectedVendors.length > 0) count++;
        if (selectedPurposes.length > 0) count++;
        if (selectedCreators.length > 0) count++;
        if (filterDate) count++;
        if (selectedStatuses.length !== 1 || selectedStatuses[0] !== 'active') count++;
        return count;
    }, [workflowFilter, selectedVendors, selectedPurposes, filterDate, selectedStatuses]);

    const getStatusDropdownLabel = () => {
        if (selectedStatuses.length === 3) return `All Statuses (${tabCounts.all})`;
        if (selectedStatuses.length === 1) {
            const st = STATUS_OPTIONS.find(o => o.id === selectedStatuses[0]);
            return `${st?.label || 'Active'} (${tabCounts[selectedStatuses[0]]})`;
        }
        const names = selectedStatuses.map(s => s === 'active' ? 'Active' : s === 'overdue' ? 'Overdue' : 'Received');
        return `${names.join(', ')}`;
    };

    // Unique Vendors for Excel Column Filter & Mobile Drawer
    const uniqueVendorNames = useMemo(() => {
        const names = new Set<string>();
        challans.forEach(c => {
            if (c.vendor?.name) names.add(c.vendor.name);
        });
        const combinedProps = [...(jobWorkSuppliers || []), ...(vendors || [])];
        combinedProps.forEach(v => {
            if (v?.name) names.add(v.name);
        });
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [challans, jobWorkSuppliers, vendors]);

    // Unique Purposes for Excel Column Filter & Mobile Drawer
    const uniquePurposeNames = useMemo(() => {
        const names = new Set<string>();
        challans.forEach(c => {
            const p = c.purpose || c.items?.[0]?.processType || 'Machining';
            if (p) names.add(p);
        });
        JOB_WORK_PURPOSES.forEach(p => names.add(p));
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [challans]);

    // Unique Creators for Excel Column Filter & Mobile Drawer
    const uniqueCreatorNames = useMemo(() => {
        const names = new Set<string>();
        challans.forEach(c => {
            const name = getCreatorName(c);
            if (name) names.add(name);
        });
        return Array.from(names).sort((a, b) => a.localeCompare(b));
    }, [challans]);

    // Excel Column Header Helpers
    const getValueCount = (colKey: 'vendor' | 'purpose' | 'createdBy', val: string) => {
        if (colKey === 'vendor') {
            if (challanViewMode === 'item-stock') {
                return itemWiseVendorStock.filter(r => r.vendorName === val).length;
            }
            return challans.filter(c => c.vendor?.name === val).length;
        } else if (colKey === 'purpose') {
            return challans.filter(c => (c.purpose || c.items?.[0]?.processType || 'Machining') === val).length;
        } else {
            return challans.filter(c => getCreatorName(c) === val).length;
        }
    };

    const handleSelectAllExcel = (colKey: 'vendor' | 'purpose' | 'createdBy', allValues: string[]) => {
        if (colKey === 'vendor') {
            if (selectedVendors.length === allValues.length) {
                setSelectedVendors([]);
            } else {
                setSelectedVendors([...allValues]);
            }
        } else if (colKey === 'purpose') {
            if (selectedPurposes.length === allValues.length) {
                setSelectedPurposes([]);
            } else {
                setSelectedPurposes([...allValues]);
            }
        } else {
            if (selectedCreators.length === allValues.length) {
                setSelectedCreators([]);
            } else {
                setSelectedCreators([...allValues]);
            }
        }
    };

    const handleToggleExcelValue = (colKey: 'vendor' | 'purpose' | 'createdBy', val: string) => {
        if (colKey === 'vendor') {
            setSelectedVendors(prev =>
                prev.includes(val) ? prev.filter(v => v !== val) : [...prev, val]
            );
        } else if (colKey === 'purpose') {
            setSelectedPurposes(prev =>
                prev.includes(val) ? prev.filter(p => p !== val) : [...prev, val]
            );
        } else {
            setSelectedCreators(prev =>
                prev.includes(val) ? prev.filter(c => c !== val) : [...prev, val]
            );
        }
    };

    const handleClearExcelFilter = (colKey: 'vendor' | 'purpose' | 'createdBy') => {
        if (colKey === 'vendor') {
            setSelectedVendors([]);
        } else if (colKey === 'purpose') {
            setSelectedPurposes([]);
        } else {
            setSelectedCreators([]);
        }
    };

    // Excel-Type Column Header Renderer
    const renderExcelHeader = (
        colKey: 'vendor' | 'purpose' | 'createdBy',
        title: string,
        align: 'left' | 'center' | 'right' = 'left'
    ) => {
        const isFiltered = colKey === 'vendor'
            ? selectedVendors.length > 0
            : colKey === 'purpose'
                ? selectedPurposes.length > 0
                : selectedCreators.length > 0;
        const isOpen = tableDropdownCol === colKey;
        const allValues = colKey === 'vendor'
            ? uniqueVendorNames
            : colKey === 'purpose'
                ? uniquePurposeNames
                : uniqueCreatorNames;
        const filteredDropdownValues = allValues.filter((v) =>
            v.toLowerCase().includes(tableDropdownSearch.toLowerCase().trim())
        );
        const selectedValues = colKey === 'vendor'
            ? selectedVendors
            : colKey === 'purpose'
                ? selectedPurposes
                : selectedCreators;
        const isAllSelected = selectedValues.length === allValues.length && allValues.length > 0;

        return (
            <th className={`px-4 py-3 text-${align} text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider relative select-none`}>
                <div className="flex items-center gap-1.5 justify-between group">
                    <span className="font-bold">{title}</span>
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            if (isOpen) {
                                setTableDropdownCol(null);
                                setTableDropdownSearch('');
                            } else {
                                setTableDropdownCol(colKey);
                                setTableDropdownSearch('');
                            }
                        }}
                        className={`p-1 rounded-md transition-all cursor-pointer ${isFiltered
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
                        onClick={(e) => e.stopPropagation()}
                        className="absolute left-0 top-full mt-1.5 w-64 bg-white dark:bg-slate-900 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-800 p-2.5 z-50 normal-case font-normal text-left animate-in fade-in zoom-in-95 duration-100"
                    >
                        {/* Search inside Dropdown */}
                        <div className="relative mb-2">
                            <Search size={12} className="absolute left-2.5 top-2.5 text-slate-400" />
                            <input
                                type="text"
                                placeholder={`Search ${title}...`}
                                value={tableDropdownSearch}
                                onChange={(e) => setTableDropdownSearch(e.target.value)}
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
                                    onClick={() => handleClearExcelFilter(colKey)}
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
                                filteredDropdownValues.map((val) => {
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
                                                    className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span className="truncate">{val}</span>
                                            </div>
                                            <span className="text-[10px] font-bold text-slate-400 shrink-0">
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

    // Format numeric quantity cleanly without trailing zeroes
    const fmtStockQty = (val?: number): string => {
        const n = Number(val) || 0;
        return Number.isInteger(n)
            ? n.toLocaleString('en-IN')
            : parseFloat(n.toFixed(4)).toLocaleString('en-IN', { maximumFractionDigits: 4 });
    };

    const formatRowUnitLabel = (r: VendorItemStockRow): string => {
        const primary = (r.unit || 'PCS').trim();
        return r.hasSecondaryUnit && r.secondaryUnit ? `${primary} / ${r.secondaryUnit}` : primary;
    };

    // Item-Wise Vendor Stock Aggregation (Full Sent & Expected Return Dual-UOM Support)
    const itemWiseVendorStock = useMemo<VendorItemStockRow[]>(() => {
        const map = new Map<string, VendorItemStockRow>();

        const buildExpectedReturnSummary = (retObj: any, fallbackName: string, fallbackUnit: string, fallbackSentQty: number): VendorExpectedReturnSummary | null => {
            if (!retObj && !fallbackName) return null;
            const retName = (retObj?.receivedItemName || retObj?.itemName || fallbackName || '').trim();
            if (!retName) return null;
            const retDesc = getItemDescription(retObj);
            const retUnit = (retObj?.receivingUnit || retObj?.unit || fallbackUnit || 'PCS').trim();
            const retHasSec = Boolean(retObj?.hasSecondaryUnit && retObj?.secondaryUnit);
            const retSecUnit = retHasSec ? String(retObj.secondaryUnit).trim() : '';
            const retConv = Number(retObj?.conversionFactor) || 1;
            const retSelUnit = (retObj?.selectedUnit || retUnit || '').trim();

            const expPri = Number(retObj?.quantityToBeReceived ?? fallbackSentQty) || 0;
            const recvPri = Number(retObj?.quantityReceived) || 0;
            const pendPri = Math.max(0, expPri - recvPri);

            let expSec = 0;
            let recvSec = 0;
            let pendSec = 0;
            if (retHasSec && retSecUnit) {
                expSec = Number(retObj?.secondaryQuantityToBeReceived) || parseFloat((expPri * retConv).toFixed(4));
                const rawRecvSec = Number(retObj?.secondaryQuantityReceived) || 0;
                recvSec = rawRecvSec > 0
                    ? rawRecvSec
                    : (recvPri > 0 ? Math.min(expSec, parseFloat((recvPri * retConv).toFixed(4))) : 0);
                pendSec = pendPri <= 0 ? 0 : Math.max(0, parseFloat((expSec - recvSec).toFixed(4)));
            }

            return {
                itemName: retName,
                itemDesc: retDesc,
                unit: retUnit,
                selectedUnit: retSelUnit,
                hasSecondaryUnit: retHasSec,
                secondaryUnit: retSecUnit,
                expectedQty: expPri,
                receivedQty: recvPri,
                pendingQty: pendPri,
                secondaryExpectedQty: retHasSec ? expSec : undefined,
                secondaryReceivedQty: retHasSec ? recvSec : undefined,
                secondaryPendingQty: retHasSec ? pendSec : undefined,
            };
        };

        const mergeExpectedReturns = (target: VendorExpectedReturnSummary[], incoming: VendorExpectedReturnSummary[]) => {
            incoming.forEach((inc) => {
                const rKey = `${inc.itemName.toLowerCase()}_${inc.unit.toLowerCase()}_${(inc.secondaryUnit || '').toLowerCase()}`;
                const existing = target.find(
                    (e) => `${e.itemName.toLowerCase()}_${e.unit.toLowerCase()}_${(e.secondaryUnit || '').toLowerCase()}` === rKey
                );
                if (existing) {
                    existing.expectedQty += inc.expectedQty;
                    existing.receivedQty += inc.receivedQty;
                    existing.pendingQty = Math.max(0, existing.expectedQty - existing.receivedQty);
                    if (existing.hasSecondaryUnit && inc.hasSecondaryUnit) {
                        existing.secondaryExpectedQty = parseFloat(((existing.secondaryExpectedQty || 0) + (inc.secondaryExpectedQty || 0)).toFixed(4));
                        existing.secondaryReceivedQty = parseFloat(((existing.secondaryReceivedQty || 0) + (inc.secondaryReceivedQty || 0)).toFixed(4));
                        existing.secondaryPendingQty = existing.pendingQty <= 0
                            ? 0
                            : Math.max(0, parseFloat(((existing.secondaryExpectedQty || 0) - (existing.secondaryReceivedQty || 0)).toFixed(4)));
                    }
                    if (!existing.itemDesc && inc.itemDesc) existing.itemDesc = inc.itemDesc;
                } else {
                    target.push({ ...inc });
                }
            });
        };

        challans.forEach(challan => {
            const vId = challan.vendor?._id || 'unknown';
            const vName = challan.vendor?.name || 'Unknown Vendor';
            const vCity = challan.vendor?.city || '';
            const chalNum = challan.challanNumber;
            const chalDate = challan.date;
            const isAssembly = challan.operationMode === 'assembly';

            const processRow = (
                it: any,
                fallbackName: string,
                incomingReturns: VendorExpectedReturnSummary[]
            ) => {
                const cleanName = (it?.itemName || fallbackName || '').trim();
                if (!cleanName) return;

                const unit = (it?.unit || 'PCS').trim();
                const hasSec = Boolean(it?.hasSecondaryUnit && it?.secondaryUnit);
                const secUnit = hasSec ? String(it.secondaryUnit).trim() : '';
                const convFactor = Number(it?.conversionFactor) || 1;
                const selectedUnit = (it?.selectedUnit || unit).trim();

                const sentQty = Number(it?.quantitySent) || 0;
                const recvQty = Number(it?.quantityReceived) || 0;

                let secSentQty = 0;
                let secRecvQty = 0;
                if (hasSec && secUnit) {
                    secSentQty = Number(it?.secondaryQuantitySent) || parseFloat((sentQty * convFactor).toFixed(4));
                    const rawSecRecv = Number(it?.secondaryQuantityReceived) || 0;
                    secRecvQty = rawSecRecv > 0
                        ? rawSecRecv
                        : (recvQty > 0 ? Math.min(secSentQty, parseFloat((recvQty * convFactor).toFixed(4))) : 0);
                }

                // Group by vendor + item + primaryUnit + secondaryUnit so distinct UOM configurations never collide
                const key = `${vId}_${cleanName.toLowerCase()}_${unit.toLowerCase()}_${secUnit.toLowerCase()}`;
                const existing = map.get(key);

                if (existing) {
                    existing.totalSentQty += sentQty;
                    existing.totalReceivedQty += recvQty;
                    existing.balanceQty = Math.max(0, existing.totalSentQty - existing.totalReceivedQty);
                    if (hasSec && secUnit) {
                        existing.hasSecondaryUnit = true;
                        existing.secondaryUnit = secUnit;
                        existing.totalSecondarySentQty = parseFloat(((existing.totalSecondarySentQty || 0) + secSentQty).toFixed(4));
                        existing.totalSecondaryReceivedQty = parseFloat(((existing.totalSecondaryReceivedQty || 0) + secRecvQty).toFixed(4));
                        existing.balanceSecondaryQty = existing.balanceQty <= 0
                            ? 0
                            : Math.max(0, parseFloat(((existing.totalSecondarySentQty || 0) - (existing.totalSecondaryReceivedQty || 0)).toFixed(4)));
                    }
                    if (selectedUnit && selectedUnit !== unit) {
                        existing.selectedUnit = selectedUnit;
                    }
                    if (!existing.expectedReturns) existing.expectedReturns = [];
                    mergeExpectedReturns(existing.expectedReturns, incomingReturns);
                    const primaryRet = existing.expectedReturns[0];
                    if (primaryRet) {
                        existing.expectedReturnItemName = existing.expectedReturns.map(r => r.itemName).join(', ');
                        existing.expectedReturnItemDesc = primaryRet.itemDesc;
                        existing.expectedReturnUnit = primaryRet.unit;
                        existing.pendingReturnQty = existing.expectedReturns.reduce((s, r) => s + (r.pendingQty || 0), 0);
                    }
                    if (chalNum && !existing.challanNumbers.includes(chalNum)) {
                        existing.challanNumbers.push(chalNum);
                    }
                    if (chalDate && (!existing.latestDate || new Date(chalDate) > new Date(existing.latestDate))) {
                        existing.latestDate = chalDate;
                    }
                    existing.status = existing.balanceQty > 0 ? 'Pending' : 'Cleared';
                } else {
                    const balance = Math.max(0, sentQty - recvQty);
                    const secBalance = hasSec && secUnit
                        ? (balance <= 0 ? 0 : Math.max(0, parseFloat((secSentQty - secRecvQty).toFixed(4))))
                        : undefined;
                    const expectedReturns: VendorExpectedReturnSummary[] = [];
                    mergeExpectedReturns(expectedReturns, incomingReturns);
                    const primaryRet = expectedReturns[0];

                    map.set(key, {
                        vendorId: vId,
                        vendorName: vName,
                        vendorCity: vCity,
                        itemId: it?.item || it?._id || '',
                        itemName: cleanName,
                        itemDescription: getItemDescription(it),
                        itemType: it?.itemType || 'rm',
                        unit,
                        selectedUnit,
                        hasSecondaryUnit: hasSec,
                        secondaryUnit: secUnit || undefined,
                        totalSentQty: sentQty,
                        totalReceivedQty: recvQty,
                        balanceQty: balance,
                        totalSecondarySentQty: hasSec ? secSentQty : undefined,
                        totalSecondaryReceivedQty: hasSec ? secRecvQty : undefined,
                        balanceSecondaryQty: secBalance,
                        expectedReturnItemName: expectedReturns.length > 0 ? expectedReturns.map(r => r.itemName).join(', ') : '',
                        expectedReturnItemDesc: primaryRet?.itemDesc,
                        expectedReturnUnit: primaryRet?.unit,
                        pendingReturnQty: expectedReturns.reduce((s, r) => s + (r.pendingQty || 0), 0),
                        expectedReturns,
                        challanNumbers: chalNum ? [chalNum] : [],
                        latestDate: chalDate,
                        status: balance > 0 ? 'Pending' : 'Cleared'
                    });
                }
            };

            if (isAssembly) {
                if (challan.assemblyGroups && challan.assemblyGroups.length > 0) {
                    challan.assemblyGroups.forEach(grp => {
                        const out = grp.assemblyOutputItem;
                        const retSummary = buildExpectedReturnSummary(out, 'Assembled Product', out?.receivingUnit || 'PCS', 0);
                        const retList = retSummary ? [retSummary] : [];

                        (grp.items || []).forEach((it: any) => {
                            processRow(it, 'Assembly Component', retList);
                        });
                    });
                } else {
                    const out = challan.assemblyOutputItem;
                    const retSummary = buildExpectedReturnSummary(out, 'Assembled Product', out?.receivingUnit || 'PCS', 0);
                    const retList = retSummary ? [retSummary] : [];

                    (challan.items || []).forEach((it: any) => {
                        processRow(it, 'Assembly Component', retList);
                    });
                }
            } else {
                (challan.items || []).forEach((it: any) => {
                    const retList: VendorExpectedReturnSummary[] = [];
                    if (Array.isArray(it.returningItems) && it.returningItems.length > 0) {
                        it.returningItems.forEach((ret: any) => {
                            const s = buildExpectedReturnSummary(ret, '', it.unit || 'PCS', Number(it.quantitySent) || 0);
                            if (s) retList.push(s);
                        });
                    } else {
                        const legacyName = it.itemToBeReceived || it.receivedItemName || '';
                        if (legacyName) {
                            const s = buildExpectedReturnSummary(
                                {
                                    receivedItemName: legacyName,
                                    description: it.description,
                                    receivingUnit: it.receivingUnit || it.unit || 'PCS',
                                    quantityToBeReceived: it.quantityToBeReceived ?? it.quantitySent,
                                    quantityReceived: it.quantityReceived,
                                    hasSecondaryUnit: it.hasSecondaryUnit,
                                    secondaryUnit: it.secondaryUnit,
                                    conversionFactor: it.conversionFactor,
                                    selectedUnit: it.selectedUnit,
                                    secondaryQuantityToBeReceived: it.secondaryQuantitySent,
                                    secondaryQuantityReceived: it.secondaryQuantityReceived,
                                },
                                legacyName,
                                it.unit || 'PCS',
                                Number(it.quantitySent) || 0
                            );
                            if (s) retList.push(s);
                        }
                    }

                    processRow(it, 'Material Item', retList);
                });
            }
        });

        return Array.from(map.values()).sort((a, b) => b.balanceQty - a.balanceQty);
    }, [challans]);

    // Filtered Item-Wise Stock based on current filters
    const filteredItemStock = useMemo(() => {
        let rows = itemWiseVendorStock.filter(row => {
            if (selectedVendors.length > 0 && !selectedVendors.includes(row.vendorName)) return false;
            if (onlyPendingBalance && row.balanceQty <= 0) return false;
            if (searchTerm.trim()) {
                const term = searchTerm.trim();
                const matches =
                    isSpaceFreeMatch(row.itemName, term) ||
                    isSpaceFreeMatch(row.itemDescription, term) ||
                    isSpaceFreeMatch(row.vendorName, term) ||
                    isSpaceFreeMatch(formatRowUnitLabel(row), term) ||
                    (row.expectedReturnItemName && isSpaceFreeMatch(row.expectedReturnItemName, term)) ||
                    (row.expectedReturns?.some(r => isSpaceFreeMatch(r.itemName, term) || isSpaceFreeMatch(r.itemDesc, term) || isSpaceFreeMatch(r.unit, term) || isSpaceFreeMatch(r.secondaryUnit, term))) ||
                    row.challanNumbers.some(c => isSpaceFreeMatch(c, term));
                if (!matches) return false;
            }

            // Excel-Style Column Filters across all 10 columns
            for (const [col, selectedVals] of Object.entries(itemStockColFilters)) {
                if (!selectedVals || selectedVals.length === 0) continue;
                if (col === 'challanNumbers') {
                    const rowChallans = row.challanNumbers || [];
                    if (!rowChallans.some(c => selectedVals.includes(c))) return false;
                    continue;
                }
                if (col === 'expectedReturnItemName') {
                    const retNames = row.expectedReturns && row.expectedReturns.length > 0
                        ? row.expectedReturns.map(r => r.itemName)
                        : [row.expectedReturnItemName || '-'];
                    if (!retNames.some(n => selectedVals.includes(n))) return false;
                    continue;
                }
                let cellVal = '';
                if (col === 'vendorName') cellVal = row.vendorName || '-';
                else if (col === 'itemName') cellVal = row.itemName || '-';
                else if (col === 'itemType') cellVal = (row.itemType || 'RM').toUpperCase();
                else if (col === 'unit') cellVal = formatRowUnitLabel(row);
                else if (col === 'totalSentQty') cellVal = String(row.totalSentQty ?? 0);
                else if (col === 'totalReceivedQty') cellVal = String(row.totalReceivedQty ?? 0);
                else if (col === 'balanceQty') cellVal = String(row.balanceQty ?? 0);
                else if (col === 'status') cellVal = row.balanceQty > 0 ? 'Pending' : 'Cleared';
                if (!selectedVals.includes(cellVal)) return false;
            }

            // Numeric Conditions (> 0 / = 0)
            for (const [col, cond] of Object.entries(itemStockNumericConds)) {
                if (!cond || cond === 'all') continue;
                const num = Number((row as any)[col] || 0);
                if (cond === 'gt0' && !(num > 0)) return false;
                if (cond === 'eq0' && num !== 0) return false;
            }

            return true;
        });

        if (itemStockSortConfig) {
            const { key, direction } = itemStockSortConfig;
            const numericCols = new Set(['totalSentQty', 'totalReceivedQty', 'balanceQty']);
            rows = [...rows].sort((a, b) => {
                if (numericCols.has(key)) {
                    const aNum = Number((a as any)[key] || 0);
                    const bNum = Number((b as any)[key] || 0);
                    return direction === 'asc' ? aNum - bNum : bNum - aNum;
                }
                const getSortStr = (r: any) => {
                    if (key === 'status') return r.balanceQty > 0 ? 'Pending' : 'Cleared';
                    if (key === 'unit') return formatRowUnitLabel(r);
                    if (key === 'challanNumbers') return (r.challanNumbers || []).join(', ');
                    if (key === 'itemType') return (r.itemType || 'RM').toUpperCase();
                    return String(r[key] || '');
                };
                const aStr = getSortStr(a);
                const bStr = getSortStr(b);
                return direction === 'asc'
                    ? aStr.localeCompare(bStr, undefined, { numeric: true })
                    : bStr.localeCompare(aStr, undefined, { numeric: true });
            });
        }

        return rows;
    }, [itemWiseVendorStock, selectedVendors, onlyPendingBalance, searchTerm, itemStockColFilters, itemStockNumericConds, itemStockSortConfig]);

    // Summary Totals for Item-Wise View (with Unit-Wise Breakdown to prevent mixing KG + PCS)
    const itemStockTotals = useMemo(() => {
        let totalSent = 0;
        let totalRecv = 0;
        let totalBalance = 0;
        const vendorIds = new Set<string>();
        const sentByUnit = new Map<string, number>();
        const recvByUnit = new Map<string, number>();
        const balByUnit = new Map<string, number>();

        filteredItemStock.forEach(r => {
            const u = (r.unit || 'PCS').toUpperCase();
            const s = Number(r.totalSentQty) || 0;
            const rv = Number(r.totalReceivedQty) || 0;
            const b = Number(r.balanceQty) || 0;
            totalSent += s;
            totalRecv += rv;
            totalBalance += b;
            sentByUnit.set(u, (sentByUnit.get(u) || 0) + s);
            recvByUnit.set(u, (recvByUnit.get(u) || 0) + rv);
            balByUnit.set(u, (balByUnit.get(u) || 0) + b);
            vendorIds.add(r.vendorId);
        });

        const toEntries = (m: Map<string, number>) =>
            Array.from(m.entries()).map(([unit, qty]) => ({ unit, qty }));

        return {
            uniqueItemCount: filteredItemStock.length,
            totalSent,
            totalRecv,
            totalBalance,
            sentUnitEntries: toEntries(sentByUnit),
            recvUnitEntries: toEntries(recvByUnit),
            balUnitEntries: toEntries(balByUnit),
            vendorCount: vendorIds.size
        };
    }, [filteredItemStock]);

    // Open Challan by Number
    const handleOpenChallanByNumber = (num: string) => {
        const c = challans.find(ch => ch.challanNumber === num);
        if (c) {
            openPreview(c);
        }
    };

    // Excel Export for Item-Wise Vendor Stock
    const handleExportItemStockExcel = () => {
        if (filteredItemStock.length === 0) {
            onError('No items available to export with current filters');
            return;
        }
        try {
            exportVendorItemStockToExcel({
                items: filteredItemStock,
                vendorName: selectedVendors.length === 1 ? selectedVendors[0] : selectedVendors.length > 1 ? `${selectedVendors.length} Selected Vendors` : undefined,
                companyInfo,
                onlyPending: onlyPendingBalance
            });
            onSuccess('Item-wise vendor stock exported to Excel successfully');
        } catch (err: any) {
            onError(err?.message || 'Failed to export item stock to Excel');
        }
    };

    // Render dynamic date input based on selected mode
    const renderDateFilterInput = () => {
        if (filterMode === 'daily') {
            return (
                <input
                    type="date"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="h-9 px-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                />
            );
        }
        if (filterMode === 'monthly') {
            return (
                <input
                    type="month"
                    value={filterDate}
                    onChange={(e) => setFilterDate(e.target.value)}
                    className="h-9 px-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                />
            );
        }
        return (
            <select
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="h-9 px-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
            >
                <option value="">All Financial Years</option>
                {financialYearOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                        {opt.label} (Apr - Mar)
                    </option>
                ))}
            </select>
        );
    };

    return (
        <div className="animate-in fade-in duration-300 flex flex-col flex-1 min-h-0 gap-3">
            <div className="shrink-0 sticky top-0 z-40 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-md space-y-2.5">
                {/* Mobile App Header (Top bar for mobile view) */}
                <div className="sm:hidden space-y-2">
                    <div className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 p-2 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
                        {/* Left: Create DC Button */}
                        <button
                            onClick={() => handleCreateChallan()}
                            className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-bold rounded-xl shadow-xs transition-all shrink-0 cursor-pointer"
                        >
                            <Plus size={15} />
                            <span>Create DC</span>
                        </button>

                        {/* Center: Search input */}
                        <div className="relative flex-1 min-w-0">
                            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={13} />
                            <input
                                type="text"
                                placeholder={challanViewMode === 'item-stock' ? "Search items, vendor..." : "Search DC..."}
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full h-8.5 pl-7 pr-6 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-medium text-gray-800 dark:text-gray-200 focus:outline-none"
                            />
                            {searchTerm && (
                                <button
                                    onClick={() => setSearchTerm('')}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 p-0.5 text-xs font-bold"
                                >
                                    ✕
                                </button>
                            )}
                        </div>

                        {/* Right: Filter Bottom Sheet Trigger */}
                        <button
                            onClick={() => setIsMobileFilterOpen(true)}
                            className={`relative p-2 rounded-xl border transition-all cursor-pointer ${activeFilterCount > 0
                                ? 'bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-950/60 dark:border-indigo-800 dark:text-indigo-300'
                                : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                                }`}
                            title="Open Filters"
                        >
                            <SlidersHorizontal size={15} />
                            {activeFilterCount > 0 && (
                                <span className="absolute -top-1 -right-1 w-4 h-4 bg-indigo-600 text-white rounded-full text-[9px] font-black flex items-center justify-center">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>
                    </div>
                </div>

                {/* Mobile Sub-Tab Switcher (Visible on mobile only) */}
                <div className="sm:hidden flex items-center justify-between gap-2">
                    <div className="flex bg-gray-100 dark:bg-gray-800/70 p-1 rounded-2xl gap-1 flex-1">
                        <button
                            onClick={() => setChallanViewMode('challans')}
                            className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${challanViewMode === 'challans'
                                ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                                : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                                }`}
                        >
                            <Truck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>Challans Register</span>
                            <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${challanViewMode === 'challans'
                                ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                                : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                                }`}>
                                {challans.length}
                            </span>
                        </button>

                        <button
                            onClick={() => setChallanViewMode('item-stock')}
                            className={`flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${challanViewMode === 'item-stock'
                                ? 'bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                                : 'text-gray-500 hover:text-gray-900 dark:hover:text-white'
                                }`}
                        >
                            <Boxes className="w-3.5 h-3.5 text-amber-500" />
                            <span>Item-Wise Vendor Stock</span>
                        </button>
                    </div>
                </div>

                {/* Mobile Quick-Toggle Status Pills (shown when in challans mode) */}
                {challanViewMode === 'challans' && (
                    <div className="sm:hidden flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                        {STATUS_OPTIONS.map(st => {
                            const isChecked = selectedStatuses.includes(st.id);
                            return (
                                <button
                                    key={st.id}
                                    type="button"
                                    onClick={() => toggleStatus(st.id)}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap flex items-center gap-1.5 border cursor-pointer ${isChecked
                                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                        : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                                        }`}
                                >
                                    <div className={`w-2 h-2 rounded-full ${isChecked ? 'bg-white' : st.dotColor}`} />
                                    <span>{st.label}</span>
                                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${isChecked ? 'bg-white/20 text-white' : `${st.badgeBg} ${st.badgeText}`
                                        }`}>
                                        {tabCounts[st.id]}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* Desktop Table Header Toolbar: Search + Two Sub-Tabs (Challans Register / Item-Wise Vendor Stock) + Filters + Date Dropdown + Create Button */}
                <div className="hidden sm:block bg-white dark:bg-gray-900 p-2.5 rounded-2xl border border-gray-200 dark:border-gray-800 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">

                        {/* Left: Search + Sub-Tabs (Challans Register & Item-Wise Vendor Stock) + Status/Workflow Filters */}
                        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[280px]">
                            {/* Search Input */}
                            <div className="relative min-w-[170px] w-52 lg:w-60">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                                <input
                                    type="text"
                                    placeholder={challanViewMode === 'item-stock' ? "Search Item, Desc, Vendor..." : "Search Challan #, PO #, Vendor..."}
                                    value={searchTerm}
                                    onChange={(e) => setSearchTerm(e.target.value)}
                                    className="w-full h-9 pl-9 pr-7 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-medium text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                                />
                                {searchTerm && (
                                    <button
                                        onClick={() => setSearchTerm('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 cursor-pointer text-xs font-bold"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>

                            {/* Two Sub-Tabs Next to Search Bar: Challans Register & Item-Wise Vendor Stock */}
                            <div className="flex items-center bg-gray-100 dark:bg-gray-800/80 p-1 rounded-xl border border-gray-200/70 dark:border-gray-700 gap-1 shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setChallanViewMode('challans')}
                                    className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${challanViewMode === 'challans'
                                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs'
                                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                        }`}
                                >
                                    <Truck size={13} className={challanViewMode === 'challans' ? 'text-white' : 'text-indigo-500'} />
                                    <span>Challans Register</span>
                                    <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-extrabold ${challanViewMode === 'challans'
                                        ? 'bg-white/20 text-white'
                                        : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                                        }`}>
                                        {challans.length}
                                    </span>
                                </button>

                                <button
                                    type="button"
                                    onClick={() => setChallanViewMode('item-stock')}
                                    className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${challanViewMode === 'item-stock'
                                        ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs'
                                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                        }`}
                                >
                                    <Boxes size={13} className={challanViewMode === 'item-stock' ? 'text-white' : 'text-amber-500'} />
                                    <span>Item-Wise Vendor Stock</span>
                                </button>
                            </div>

                            {/* Item-Stock Quick Action Controls */}
                            {challanViewMode === 'item-stock' && (
                                <>
                                    <button
                                        type="button"
                                        onClick={() => setOnlyPendingBalance(!onlyPendingBalance)}
                                        className={`h-9 flex items-center gap-1.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer shrink-0 ${onlyPendingBalance
                                            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                            : 'bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300'
                                            }`}
                                        title="Toggle showing only items with pending balance (> 0) or all history"
                                    >
                                        <Filter size={12} />
                                        <span>{onlyPendingBalance ? 'Pending Balance' : 'All History'}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleExportItemStockExcel}
                                        className="h-9 flex items-center gap-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
                                        title="Export Item-Wise Vendor Stock to Excel"
                                    >
                                        <Download size={13} />
                                        <span>Export Excel</span>
                                    </button>

                                    {activeItemStockColFilterCount > 0 && (
                                        <button
                                            type="button"
                                            onClick={clearAllItemStockColFilters}
                                            className="h-9 flex items-center gap-1.5 px-3 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-xl text-xs font-bold transition-all cursor-pointer shrink-0"
                                            title="Clear all active column filters and sorting"
                                        >
                                            <X size={13} />
                                            <span>Clear Filters ({activeItemStockColFilterCount})</span>
                                        </button>
                                    )}
                                </>
                            )}

                            {/* Date Range Filter Dropdown (Default: Last 2 Months) */}
                            <div className="flex items-center gap-1.5 shrink-0">
                                <select
                                    value={datePreset}
                                    onChange={(e) => handleDatePresetChange(e.target.value as any)}
                                    className="h-9 px-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-xs font-bold text-gray-700 dark:text-gray-200 outline-none cursor-pointer"
                                    title="Filter Challans by Date Range"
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
                                            value={rangeStartDate}
                                            onChange={(e) => setRangeStartDate(e.target.value)}
                                            className="h-9 px-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs text-gray-700 dark:text-gray-200"
                                        />
                                        <span className="text-[10px] text-gray-400">to</span>
                                        <input
                                            type="date"
                                            value={rangeEndDate}
                                            onChange={(e) => setRangeEndDate(e.target.value)}
                                            className="h-9 px-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs text-gray-700 dark:text-gray-200"
                                        />
                                    </div>
                                )}
                            </div>

                            {/* Status Multi-Select Dropdown (when in Challans mode) */}
                            {challanViewMode === 'challans' && (
                                <div className="relative" ref={statusDropdownRef}>
                                    <button
                                        type="button"
                                        onClick={() => setIsStatusDropdownOpen(!isStatusDropdownOpen)}
                                        className={`h-9 px-3 rounded-xl border text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${isStatusDropdownOpen || selectedStatuses.length > 0
                                            ? 'bg-indigo-50/80 border-indigo-200 text-indigo-700 dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-300'
                                            : 'bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                                            }`}
                                        title="Filter by Challan Status (Multiple selection allowed)"
                                    >
                                        <span className="flex items-center gap-1.5">
                                            <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse" />
                                            <span>Status: {getStatusDropdownLabel()}</span>
                                        </span>
                                        <ChevronDown size={14} className={`text-gray-400 transition-transform ${isStatusDropdownOpen ? 'rotate-180' : ''}`} />
                                    </button>

                                    {/* Dropdown Menu */}
                                    {isStatusDropdownOpen && (
                                        <div className="absolute left-0 top-full mt-1.5 z-[70] min-w-[250px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-2.5 space-y-1.5 animate-in fade-in zoom-in-95 duration-100">
                                            <div className="text-[10px] font-bold text-slate-400 uppercase px-1 pb-1 border-b border-slate-100 dark:border-slate-800">
                                                Select Status (Multiple Allowed)
                                            </div>

                                            {STATUS_OPTIONS.map(st => {
                                                const isChecked = selectedStatuses.includes(st.id);
                                                return (
                                                    <button
                                                        key={st.id}
                                                        type="button"
                                                        onClick={() => toggleStatus(st.id)}
                                                        className={`w-full flex items-center justify-between p-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${isChecked
                                                            ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200'
                                                            : 'hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                                                            }`}
                                                    >
                                                        <div className="flex items-center gap-2">
                                                            <div className={`w-4 h-4 rounded-md border flex items-center justify-center ${isChecked ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                                                                }`}>
                                                                {isChecked && <Check size={12} strokeWidth={3} />}
                                                            </div>
                                                            <div className="flex items-center gap-1.5">
                                                                <div className={`w-2 h-2 rounded-full ${st.dotColor}`} />
                                                                <span>{st.label}</span>
                                                            </div>
                                                        </div>
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${st.badgeBg} ${st.badgeText}`}>
                                                            {tabCounts[st.id]}
                                                        </span>
                                                    </button>
                                                );
                                            })}

                                            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] px-1 font-bold">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedStatuses(['active', 'overdue', 'received'])}
                                                    className="text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                                >
                                                    Select All
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedStatuses(['active'])}
                                                    className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
                                                >
                                                    Reset to Active
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Workflow Type Selector (when in Challans mode) */}
                            {challanViewMode === 'challans' && (
                                <select
                                    value={workflowFilter}
                                    onChange={(e) => setWorkflowFilter(e.target.value as any)}
                                    className="h-9 px-2.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer max-w-[165px] truncate"
                                >
                                    <option value="all">📦 All DC Types</option>
                                    <option value="store-conversion">🏭 Store Conversion</option>
                                    <option value="store-to-wip">🔄 Store to WIP</option>
                                    <option value="wip-to-wip">📦 WIP to WIP (Coating)</option>
                                    <option value="route-card">⚙️ Route-Card Op</option>
                                </select>
                            )}
                        </div>

                        {/* Right: Live Count + Create Returnable DC Button */}
                        <div className="flex flex-wrap items-center gap-2">
                            {/* Total Count Badge */}
                            <div className="h-9 px-3 flex items-center text-xs font-bold text-gray-600 dark:text-gray-300 bg-indigo-50/70 dark:bg-indigo-950/40 rounded-xl border border-indigo-100 dark:border-indigo-900/60 whitespace-nowrap">
                                Total: <span className="text-indigo-700 dark:text-indigo-300 font-black ml-1.5">
                                    {challanViewMode === 'item-stock' ? filteredItemStock.length : filteredChallans.length}
                                </span>
                            </div>

                            {/* Primary Action Button: Create Returnable DC */}
                            <button
                                onClick={() => handleCreateChallan()}
                                className="h-9 flex items-center justify-center gap-1.5 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer shrink-0"
                            >
                                <Plus size={14} />
                                <span>Create Returnable DC</span>
                            </button>
                        </div>

                    </div>
                </div>

                {/* Active Excel Column Filters Banner */}
                {(selectedVendors.length > 0 || selectedPurposes.length > 0 || selectedCreators.length > 0) && (
                    <div className="px-3.5 py-2 bg-indigo-50/80 dark:bg-indigo-950/40 rounded-xl border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between text-xs animate-in fade-in">
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                                <Filter size={12} className="text-indigo-600 dark:text-indigo-400" />
                                Active Table Filters:
                            </span>
                            {selectedVendors.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200 font-semibold text-[11px]">
                                    <span>Vendor: {selectedVendors.length === 1 ? selectedVendors[0] : `${selectedVendors.length} selected`}</span>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedVendors([])}
                                        className="hover:text-red-500 cursor-pointer ml-0.5 font-bold"
                                    >
                                        ✕
                                    </button>
                                </span>
                            )}
                            {selectedPurposes.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200 font-semibold text-[11px]">
                                    <span>Purpose: {selectedPurposes.length === 1 ? selectedPurposes[0] : `${selectedPurposes.length} selected`}</span>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedPurposes([])}
                                        className="hover:text-red-500 cursor-pointer ml-0.5 font-bold"
                                    >
                                        ✕
                                    </button>
                                </span>
                            )}
                            {selectedCreators.length > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200 font-semibold text-[11px]">
                                    <span>Created By: {selectedCreators.length === 1 ? selectedCreators[0] : `${selectedCreators.length} selected`}</span>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedCreators([])}
                                        className="hover:text-red-500 cursor-pointer ml-0.5 font-bold"
                                    >
                                        ✕
                                    </button>
                                </span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={() => { setSelectedVendors([]); setSelectedPurposes([]); setSelectedCreators([]); }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs transition-colors cursor-pointer"
                        >
                            <RotateCcw size={11} /> Clear Filters
                        </button>
                    </div>
                )}
            </div>

            {/* Content Logic: High-Density ERP Data Table */}
            {loading ? (
                <div className="flex justify-center p-12"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div></div>
            ) : challanViewMode === 'item-stock' ? (
                filteredItemStock.length === 0 ? (
                    <div className="text-center py-12 bg-gray-50 dark:bg-gray-800/40 rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 pb-28 sm:pb-20">
                        <Boxes className="mx-auto h-12 w-12 text-gray-300 dark:text-gray-600 mb-3" />
                        <p className="text-gray-500 dark:text-gray-400 font-medium text-sm">No items found matching current filters</p>
                        {onlyPendingBalance ? (
                            <button
                                onClick={() => setOnlyPendingBalance(false)}
                                className="mt-3 text-indigo-600 dark:text-indigo-400 font-bold text-xs hover:underline cursor-pointer"
                            >
                                Show full dispatch history (including cleared items)
                            </button>
                        ) : selectedVendors.length > 0 || activeItemStockColFilterCount > 0 ? (
                            <button
                                onClick={clearAllItemStockColFilters}
                                className="mt-3 text-indigo-600 dark:text-indigo-400 font-bold text-xs hover:underline cursor-pointer"
                            >
                                Clear all column filters
                            </button>
                        ) : null}
                    </div>
                ) : (
                    <>
                        {/* Desktop ERP Data Table */}
                        <div className="hidden md:flex flex-col flex-1 min-h-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                            <div className="overflow-x-auto overflow-y-auto flex-1 max-h-[calc(100vh-275px)] scrollbar-thin">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800 shadow-2xs">
                                        <tr>
                                            <th className="px-3.5 py-3 text-center w-12">#</th>
                                            <th className="px-4 py-3">
                                                <ColumnFilter
                                                    column="vendorName"
                                                    title="Subcontractor / Vendor"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.vendorName || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('vendorName', vals)}
                                                    getValue={(r) => r.vendorName || '-'}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-4 py-3">
                                                <ColumnFilter
                                                    column="itemName"
                                                    title="Item Name & Description"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.itemName || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('itemName', vals)}
                                                    getValue={(r) => r.itemName || '-'}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-3.5 py-3 text-center">
                                                <ColumnFilter
                                                    column="itemType"
                                                    title="Type"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.itemType || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('itemType', vals)}
                                                    getValue={(r) => (r.itemType || 'RM').toUpperCase()}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-3 py-3 text-center">
                                                <ColumnFilter
                                                    column="unit"
                                                    title="Unit"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.unit || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('unit', vals)}
                                                    getValue={(r) => formatRowUnitLabel(r)}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-3.5 py-3 text-right">
                                                <ColumnFilter
                                                    column="totalSentQty"
                                                    title="Sent Qty"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.totalSentQty || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('totalSentQty', vals)}
                                                    getValue={(r) => String(r.totalSentQty ?? 0)}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                    isNumeric
                                                    numericCondition={itemStockNumericConds.totalSentQty || 'all'}
                                                    onNumericConditionChange={(c) => handleItemStockNumericChange('totalSentQty', c)}
                                                />
                                            </th>
                                            <th className="px-3.5 py-3 text-right">
                                                <ColumnFilter
                                                    column="totalReceivedQty"
                                                    title="Received Qty"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.totalReceivedQty || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('totalReceivedQty', vals)}
                                                    getValue={(r) => String(r.totalReceivedQty ?? 0)}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                    isNumeric
                                                    numericCondition={itemStockNumericConds.totalReceivedQty || 'all'}
                                                    onNumericConditionChange={(c) => handleItemStockNumericChange('totalReceivedQty', c)}
                                                />
                                            </th>
                                            <th className="px-4 py-3 text-right bg-amber-50/40 dark:bg-amber-950/20">
                                                <ColumnFilter
                                                    column="balanceQty"
                                                    title="Balance at Vendor"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.balanceQty || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('balanceQty', vals)}
                                                    getValue={(r) => String(r.balanceQty ?? 0)}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                    isNumeric
                                                    numericCondition={itemStockNumericConds.balanceQty || 'all'}
                                                    onNumericConditionChange={(c) => handleItemStockNumericChange('balanceQty', c)}
                                                />
                                            </th>
                                            <th className="px-4 py-3">
                                                <ColumnFilter
                                                    column="expectedReturnItemName"
                                                    title="Expected Return Item"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.expectedReturnItemName || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('expectedReturnItemName', vals)}
                                                    getValues={(r) => (r.expectedReturns && r.expectedReturns.length > 0 ? r.expectedReturns.map((x: any) => x.itemName) : [r.expectedReturnItemName || '-'])}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-4 py-3">
                                                <ColumnFilter
                                                    column="challanNumbers"
                                                    title="Active Challans"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.challanNumbers || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('challanNumbers', vals)}
                                                    getValues={(r) => r.challanNumbers || []}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                            <th className="px-3.5 py-3 text-center">
                                                <ColumnFilter
                                                    column="status"
                                                    title="Status"
                                                    data={itemWiseVendorStock}
                                                    currentFilters={itemStockColFilters.status || []}
                                                    onFilterChange={(vals) => handleItemStockFilterChange('status', vals)}
                                                    getValue={(r) => (r.balanceQty > 0 ? 'Pending' : 'Cleared')}
                                                    sortConfig={itemStockSortConfig}
                                                    onSortChange={handleItemStockSortChange}
                                                />
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                        {filteredItemStock.map((row, idx) => (
                                            <tr key={`${row.vendorId}_${row.itemName}_${idx}`} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                                                <td className="px-3.5 py-3 text-center text-xs font-mono font-bold text-slate-400">
                                                    {idx + 1}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="font-bold text-xs text-slate-900 dark:text-slate-100">
                                                        {row.vendorName}
                                                    </div>
                                                    {row.vendorCity && (
                                                        <div className="text-[11px] text-slate-400">
                                                            {row.vendorCity}
                                                        </div>
                                                    )}
                                                </td>
                                                {/* Item Name & Description (Strict AGENTS.md Compliance) */}
                                                <td className="px-4 py-3 max-w-sm">
                                                    <div>
                                                        <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white line-clamp-1">
                                                            {row.itemName}
                                                        </div>
                                                        {row.itemDescription && (
                                                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                                                {row.itemDescription}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-3.5 py-3 text-center">
                                                    <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 uppercase">
                                                        {row.itemType || 'RM'}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-3 text-center">
                                                    <div className="text-xs font-bold text-slate-700 dark:text-slate-200 whitespace-nowrap">
                                                        {formatRowUnitLabel(row)}
                                                    </div>
                                                    {row.hasSecondaryUnit && row.secondaryUnit && row.selectedUnit && row.selectedUnit !== row.unit && (
                                                        <div className="text-[9.5px] font-bold text-indigo-600 dark:text-indigo-400 mt-0.5 whitespace-nowrap">
                                                            Sent in {row.selectedUnit}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                                    <div className="font-extrabold text-xs text-slate-800 dark:text-slate-200">
                                                        {fmtStockQty(row.totalSentQty)} <span className="text-[10px] font-bold text-slate-500">{row.unit}</span>
                                                    </div>
                                                    {row.hasSecondaryUnit && row.secondaryUnit && (
                                                        <div className="text-[10.5px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                                                            {fmtStockQty(row.totalSecondarySentQty)} {row.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                                                    <div className="font-bold text-xs text-emerald-600 dark:text-emerald-400">
                                                        {fmtStockQty(row.totalReceivedQty)} <span className="text-[10px] font-semibold opacity-80">{row.unit}</span>
                                                    </div>
                                                    {row.hasSecondaryUnit && row.secondaryUnit && (
                                                        <div className="text-[10.5px] font-semibold text-emerald-600/80 dark:text-emerald-400/80 mt-0.5">
                                                            {fmtStockQty(row.totalSecondaryReceivedQty)} {row.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-right bg-amber-50/40 dark:bg-amber-950/20 whitespace-nowrap">
                                                    <div className={`px-2.5 py-1 rounded-lg text-xs font-black inline-block ${row.balanceQty > 0
                                                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200 border border-amber-300 dark:border-amber-800'
                                                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                                                        }`}>
                                                        <div>{fmtStockQty(row.balanceQty)} {row.unit}</div>
                                                        {row.hasSecondaryUnit && row.secondaryUnit && (
                                                            <div className="text-[10px] font-bold opacity-85 mt-0.5">
                                                                {fmtStockQty(row.balanceSecondaryQty)} {row.secondaryUnit}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 max-w-xs">
                                                    {row.expectedReturns && row.expectedReturns.length > 0 ? (
                                                        <div className="space-y-1.5">
                                                            {row.expectedReturns.map((ret, rIdx) => (
                                                                <div key={`${ret.itemName}_${ret.unit}_${rIdx}`} className={rIdx > 0 ? 'pt-1.5 border-t border-slate-100 dark:border-slate-800' : ''}>
                                                                    <div className="font-bold text-xs text-indigo-700 dark:text-indigo-400 line-clamp-1">
                                                                        {ret.itemName}
                                                                    </div>
                                                                    {ret.itemDesc && (
                                                                        <div className="text-[10px] text-slate-500 italic mt-0.5 line-clamp-1">
                                                                            {ret.itemDesc}
                                                                        </div>
                                                                    )}
                                                                    <div className="text-[10.5px] font-semibold text-slate-600 dark:text-slate-300 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                                                        <span>Exp: <strong className="text-slate-800 dark:text-slate-100">{fmtStockQty(ret.expectedQty)} {ret.unit}</strong></span>
                                                                        {ret.pendingQty > 0 ? (
                                                                            <span className="text-amber-700 dark:text-amber-400 font-bold">· Pend: {fmtStockQty(ret.pendingQty)} {ret.unit}</span>
                                                                        ) : (
                                                                            <span className="text-emerald-600 dark:text-emerald-400 font-bold">· Cleared</span>
                                                                        )}
                                                                    </div>
                                                                    {ret.hasSecondaryUnit && ret.secondaryUnit && (
                                                                        <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                                                                            <span>({fmtStockQty(ret.secondaryExpectedQty)} {ret.secondaryUnit}</span>
                                                                            {ret.pendingQty > 0 && (
                                                                                <span className="text-amber-600 dark:text-amber-400">· Pend: {fmtStockQty(ret.secondaryPendingQty)} {ret.secondaryUnit}</span>
                                                                            )}
                                                                            <span>)</span>
                                                                            {ret.selectedUnit && ret.selectedUnit !== ret.unit && (
                                                                                <span className="text-[9.5px] px-1 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800">
                                                                                    Exp in {ret.selectedUnit}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    ) : (
                                                        <span className="text-slate-400 text-xs">-</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <div className="flex flex-wrap gap-1 max-w-[200px]">
                                                        {row.challanNumbers.map((cNum) => (
                                                            <button
                                                                key={cNum}
                                                                type="button"
                                                                onClick={() => handleOpenChallanByNumber(cNum)}
                                                                className="px-1.5 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-bold border border-indigo-100 dark:border-indigo-900 cursor-pointer transition-colors"
                                                                title={`View DC #${cNum}`}
                                                            >
                                                                {cNum}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </td>
                                                <td className="px-3.5 py-3 text-center whitespace-nowrap">
                                                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${row.balanceQty > 0
                                                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                                        }`}>
                                                        {row.balanceQty > 0 ? 'Pending' : 'Cleared'}
                                                    </span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                    <tfoot className="sticky bottom-0 z-10 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs font-bold text-xs text-slate-700 dark:text-slate-200 border-t border-slate-200 dark:border-slate-800">
                                        <tr>
                                            <td colSpan={5} className="px-4 py-3 text-right uppercase tracking-wider text-[11px] font-extrabold text-slate-500">
                                                Grand Total ({filteredItemStock.length} items — Unit-Wise):
                                            </td>
                                            <td className="px-3.5 py-3 text-right font-black">
                                                <div className="flex flex-col items-end gap-0.5">
                                                    {itemStockTotals.sentUnitEntries.map((e) => (
                                                        <span key={e.unit} className="whitespace-nowrap">{fmtStockQty(e.qty)} <span className="text-[10px] text-slate-500">{e.unit}</span></span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-3.5 py-3 text-right font-black text-emerald-600">
                                                <div className="flex flex-col items-end gap-0.5">
                                                    {itemStockTotals.recvUnitEntries.map((e) => (
                                                        <span key={e.unit} className="whitespace-nowrap">{fmtStockQty(e.qty)} <span className="text-[10px] opacity-80">{e.unit}</span></span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-right font-black text-amber-700 dark:text-amber-300 bg-amber-50/50 dark:bg-amber-950/30">
                                                <div className="flex flex-col items-end gap-0.5">
                                                    {itemStockTotals.balUnitEntries.map((e) => (
                                                        <span key={e.unit} className="whitespace-nowrap">{fmtStockQty(e.qty)} <span className="text-[10px] opacity-80">{e.unit}</span></span>
                                                    ))}
                                                </div>
                                            </td>
                                            <td colSpan={3}></td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>
                        </div>

                        {/* Mobile Card View for Item-Wise Stock */}
                        <div className="md:hidden flex-1 min-h-0 max-h-[calc(100vh-280px)] overflow-y-auto overscroll-contain flex flex-col gap-3 pb-28 sm:pb-20 pr-0.5">
                            {filteredItemStock.map((row, idx) => (
                                <div key={`${row.vendorId}_${row.itemName}_${idx}`} className="bg-white dark:bg-slate-900 p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col gap-2.5">
                                    <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-800 pb-2">
                                        <div>
                                            <div className="font-bold text-slate-900 dark:text-white text-xs">
                                                {row.itemName}
                                            </div>
                                            {row.itemDescription && (
                                                <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                                    {row.itemDescription}
                                                </div>
                                            )}
                                            <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 mt-1 flex items-center gap-1">
                                                <Building2 size={12} />
                                                <span>{row.vendorName}</span>
                                                {row.vendorCity && <span className="text-slate-400">({row.vendorCity})</span>}
                                            </div>
                                        </div>
                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black shrink-0 ${row.balanceQty > 0
                                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                            }`}>
                                            {row.balanceQty > 0 ? 'Pending' : 'Cleared'}
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-3 gap-2 py-1 bg-slate-50 dark:bg-slate-800/50 p-2.5 rounded-xl text-center">
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Sent</span>
                                            <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200 block">{fmtStockQty(row.totalSentQty)} {row.unit}</span>
                                            {row.hasSecondaryUnit && row.secondaryUnit && (
                                                <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 block">{fmtStockQty(row.totalSecondarySentQty)} {row.secondaryUnit}</span>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase block">Received</span>
                                            <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 block">{fmtStockQty(row.totalReceivedQty)} {row.unit}</span>
                                            {row.hasSecondaryUnit && row.secondaryUnit && (
                                                <span className="text-[10px] font-semibold text-emerald-600/80 dark:text-emerald-400/80 block">{fmtStockQty(row.totalSecondaryReceivedQty)} {row.secondaryUnit}</span>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-black text-amber-700 dark:text-amber-400 uppercase block">Balance</span>
                                            <span className="text-xs font-black text-amber-800 dark:text-amber-300 block">{fmtStockQty(row.balanceQty)} {row.unit}</span>
                                            {row.hasSecondaryUnit && row.secondaryUnit && (
                                                <span className="text-[10px] font-bold text-amber-700/85 dark:text-amber-300/85 block">{fmtStockQty(row.balanceSecondaryQty)} {row.secondaryUnit}</span>
                                            )}
                                        </div>
                                    </div>

                                    {row.expectedReturns && row.expectedReturns.length > 0 && (
                                        <div className="text-xs space-y-1.5 text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-2">
                                            <span className="text-slate-400 text-[10px] font-bold uppercase block">Expected Return:</span>
                                            {row.expectedReturns.map((ret, rIdx) => (
                                                <div key={`${ret.itemName}_${ret.unit}_${rIdx}`} className="bg-indigo-50/50 dark:bg-indigo-950/20 px-2.5 py-1.5 rounded-lg border border-indigo-100 dark:border-indigo-900/40">
                                                    <div className="font-bold text-indigo-700 dark:text-indigo-400 text-xs">{ret.itemName}</div>
                                                    {ret.itemDesc && <div className="text-[10px] text-slate-500 italic">{ret.itemDesc}</div>}
                                                    <div className="text-[10.5px] font-semibold mt-0.5">
                                                        Exp: <strong>{fmtStockQty(ret.expectedQty)} {ret.unit}</strong>
                                                        {ret.pendingQty > 0 && <span className="text-amber-700 dark:text-amber-400 font-bold"> · Pend: {fmtStockQty(ret.pendingQty)} {ret.unit}</span>}
                                                    </div>
                                                    {ret.hasSecondaryUnit && ret.secondaryUnit && (
                                                        <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                                            ({fmtStockQty(ret.secondaryExpectedQty)} {ret.secondaryUnit}
                                                            {ret.pendingQty > 0 && <span className="text-amber-600 dark:text-amber-400"> · Pend: {fmtStockQty(ret.secondaryPendingQty)} {ret.secondaryUnit}</span>})
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    )}

                                    <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-100 dark:border-slate-800">
                                        <span className="text-[10px] font-bold text-slate-400 uppercase mr-1">Challans:</span>
                                        {row.challanNumbers.map((cNum) => (
                                            <button
                                                key={cNum}
                                                type="button"
                                                onClick={() => handleOpenChallanByNumber(cNum)}
                                                className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-mono text-[10px] font-bold cursor-pointer"
                                            >
                                                {cNum}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>
                )
            ) : filteredChallans.length === 0 ? (
                <div className="text-center py-12 bg-gray-50 dark:bg-gray-800/40 rounded-2xl border border-dashed border-gray-200 dark:border-gray-700 pb-28 sm:pb-20">
                    <Truck className="mx-auto h-12 w-12 text-gray-300 dark:text-gray-600 mb-3" />
                    <p className="text-gray-500 dark:text-gray-400 font-medium text-sm">No returnable delivery challans found matching current filters</p>
                    <div className="mt-4">
                        <button
                            onClick={() => handleCreateChallan()}
                            className="text-indigo-600 dark:text-indigo-400 font-bold text-xs hover:underline"
                        >
                            + Create New Returnable DC
                        </button>
                    </div>
                </div>
            ) : (
                <>
                    {/* Desktop ERP Data Table */}
                    <div className="hidden md:flex flex-col flex-1 min-h-0 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                        <div className="overflow-x-auto overflow-y-auto flex-1 max-h-[calc(100vh-275px)] scrollbar-thin">
                            <table className="w-full text-sm text-left border-collapse">
                                <thead className="sticky top-0 z-20 bg-slate-50/95 dark:bg-slate-800/95 backdrop-blur-xs text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-800 shadow-2xs">
                                    <tr>
                                        <th className="px-3.5 py-3 text-center w-12">#</th>
                                        <th className="px-4 py-3">Challan Details</th>
                                        {renderExcelHeader('vendor', 'Subcontractor / Vendor')}
                                        <th className="px-3.5 py-3">Outward PO / MRP Ref</th>
                                        {renderExcelHeader('purpose', 'Purpose of Outward')}
                                        <th className="px-3.5 py-3">Status</th>
                                        {renderExcelHeader('createdBy', 'Created By & Date')}
                                        <th className="px-4 py-3 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {paginatedChallans.map((challan, idx) => {
                                        const remainingSecs = getRemainingEditSeconds(challan.createdAt || challan.date);
                                        const isActionable = isEditAllowed(challan.createdAt || challan.date) && challan.status !== 'Closed';
                                        const isOverdue = challan.expectedReturnDate && new Date(challan.expectedReturnDate) < new Date() && challan.status !== 'Closed';

                                        // Material Sent Summary
                                        const isAssembly = challan.operationMode === 'assembly';
                                        const primarySentItem = challan.items?.[0];
                                        const sentItemCount = challan.items?.length || 0;
                                        const totalSentQty = (challan.items || []).reduce((acc, it) => acc + (Number(it.quantitySent) || 0), 0);
                                        const sentUnit = primarySentItem?.unit || 'PCS';
                                        const sentProcessType = primarySentItem?.processType || (isAssembly ? 'Assembly / Welding' : 'Job Work');
                                        const sentRate = Number(primarySentItem?.processRate != null ? primarySentItem.processRate : primarySentItem?.unitPrice) || 0;
                                        const sentDesc = getItemDescription(primarySentItem);

                                        // Returning Item Summary
                                        let retName = '-';
                                        let retDesc = '';
                                        let expQty = 0;
                                        let recvQty = 0;
                                        let pendingQty = 0;
                                        let retUnit = 'PCS';

                                        if (isAssembly) {
                                            if (challan.assemblyGroups && challan.assemblyGroups.length > 0) {
                                                const firstGrp = challan.assemblyGroups[0];
                                                const out = firstGrp.assemblyOutputItem;
                                                const extraCount = challan.assemblyGroups.length - 1;
                                                retName = out?.itemName || 'Assembled Product';
                                                if (extraCount > 0) {
                                                    retName = `${retName} (+${extraCount} more sets)`;
                                                }
                                                retDesc = getItemDescription(out);
                                                expQty = challan.assemblyGroups.reduce((acc, g) => acc + (Number(g.assemblyOutputItem?.quantityToBeReceived) || 0), 0);
                                                recvQty = challan.assemblyGroups.reduce((acc, g) => acc + (Number(g.assemblyOutputItem?.quantityReceived) || 0), 0);
                                                pendingQty = Math.max(0, expQty - recvQty);
                                                retUnit = out?.receivingUnit || 'PCS';
                                            } else if (challan.assemblyOutputItem) {
                                                const out = challan.assemblyOutputItem;
                                                retName = out.itemName || 'Assembled / Welded Product';
                                                retDesc = getItemDescription(out);
                                                expQty = Number(out.quantityToBeReceived) || 0;
                                                recvQty = Number(out.quantityReceived) || 0;
                                                pendingQty = Math.max(0, expQty - recvQty);
                                                retUnit = out.receivingUnit || 'PCS';
                                            }
                                        } else if (primarySentItem) {
                                            const firstRet = primarySentItem.returningItems?.[0];
                                            retName = firstRet?.receivedItemName || primarySentItem.itemName || 'Converted Item';
                                            retDesc = getItemDescription(firstRet);
                                            expQty = Number(firstRet?.quantityToBeReceived || primarySentItem.quantitySent) || 0;
                                            recvQty = Number(firstRet?.quantityReceived || primarySentItem.quantityReceived) || 0;
                                            pendingQty = Math.max(0, expQty - recvQty);
                                            retUnit = firstRet?.receivingUnit || primarySentItem.unit || 'PCS';
                                        }

                                        return (
                                            <tr key={challan._id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors group">
                                                {/* 1. Row Index */}
                                                <td className="px-3.5 py-3 text-center text-xs font-mono font-bold text-slate-400">
                                                    {idx + 1}
                                                </td>

                                                {/* 2. Challan Details */}
                                                <td className="px-4 py-3">
                                                    <div className="flex flex-col gap-1">
                                                        <div className="flex items-center gap-1.5">
                                                            <button
                                                                onClick={() => openPreview(challan)}
                                                                className="text-xs font-black text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 hover:underline flex items-center gap-1 cursor-pointer font-mono"
                                                                title="Click to preview complete DC details"
                                                            >
                                                                {challan.challanNumber}
                                                                <Eye size={12} className="opacity-70 group-hover:opacity-100" />
                                                            </button>
                                                        </div>
                                                        <div className="flex flex-wrap items-center gap-1">
                                                            {/* DC Type Badge */}
                                                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border ${challan.jobWorkType === 'route-card'
                                                                ? 'bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                                                                : challan.jobWorkType === 'store-to-wip'
                                                                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                                                                    : challan.jobWorkType === 'wip-to-wip'
                                                                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                                                        : 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
                                                                }`}>
                                                                {challan.jobWorkType === 'route-card' ? 'Route-Card' :
                                                                    challan.jobWorkType === 'store-to-wip' ? 'Store ➔ WIP' :
                                                                        challan.jobWorkType === 'wip-to-wip' ? 'WIP ➔ WIP' : 'RM Conv.'}
                                                            </span>

                                                            {/* Purpose Badge */}
                                                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${getPurposeBadgeStyle(challan.purpose || primarySentItem?.processType)}`} title="Purpose of Outward Movement">
                                                                {challan.purpose === 'Others' && challan.otherPurpose ? challan.otherPurpose : (challan.purpose || primarySentItem?.processType || 'Machining')}
                                                            </span>

                                                            {/* Mode Badge */}
                                                            {isAssembly ? (
                                                                <span className="px-1.5 py-0.5 rounded text-[9px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-200 dark:border-amber-800 uppercase tracking-tight" title="Many components welded / assembled into 1 return item">
                                                                    Many ➔ 1 Kit
                                                                </span>
                                                            ) : (
                                                                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                                                    1 ➔ Many
                                                                </span>
                                                            )}

                                                            {/* E-Way Bill */}
                                                            {challan.ewayBillNo && (
                                                                <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400 font-semibold" title={`E-Way Bill: ${challan.ewayBillNo}`}>
                                                                    EW: {challan.ewayBillNo.slice(-6)}
                                                                </span>
                                                            )}

                                                            {/* Attached Outward PO Number (Click to open/edit in PO Tab) */}
                                                            {(challan as any).poNumber && (
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleOpenOrCreatePO(challan);
                                                                    }}
                                                                    className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                                                                    title={`Open & edit Linked Outward PO: ${(challan as any).poNumber}`}
                                                                >
                                                                    <span>PO: {(challan as any).poNumber}</span>
                                                                    <ExternalLink size={9} />
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                </td>

                                                {/* 3. Subcontractor / Vendor */}
                                                <td className="px-4 py-3">
                                                    <div className="font-bold text-xs text-slate-900 dark:text-slate-100 line-clamp-1">
                                                        {challan.vendor?.name || 'Unknown Vendor'}
                                                    </div>
                                                    {challan.vendor?.city && (
                                                        <div className="text-[11px] text-slate-400">
                                                            {challan.vendor.city}
                                                        </div>
                                                    )}
                                                </td>

                                                {/* 4. Outward PO & MRP Plan Ref */}
                                                <td className="px-3.5 py-3 text-xs">
                                                    <div className="flex flex-col items-start gap-1">
                                                        {(challan as any).poNumber && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenOrCreatePO(challan)}
                                                                className="px-2 py-0.5 bg-emerald-50 hover:bg-emerald-600 dark:bg-emerald-950/60 text-emerald-700 hover:text-white dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded text-[11px] font-mono font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                                                                title={`Open & edit Linked PO ${(challan as any).poNumber} in Job Work PO tab`}
                                                            >
                                                                <span>PO: {(challan as any).poNumber}</span>
                                                                <ExternalLink size={10} />
                                                            </button>
                                                        )}
                                                        {challan.mrpNumber && (
                                                            <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded text-[11px] font-bold max-w-[200px] truncate" title={`MRP: ${formatMrpDisplay(challan)}`}>
                                                                MRP: {formatMrpDisplay(challan)}
                                                            </span>
                                                        )}
                                                        {!(challan as any).poNumber && !challan.mrpNumber && (
                                                            <span className="text-slate-400 text-xs">-</span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* 5. Purpose of Outward Movement */}
                                                <td className="px-4 py-3">
                                                    <div className="flex flex-col items-start gap-1">
                                                        <span className={`px-2.5 py-1 rounded-lg text-xs font-bold border uppercase tracking-wider inline-flex items-center gap-1.5 shadow-xs ${getPurposeBadgeStyle(challan.purpose || primarySentItem?.purpose || primarySentItem?.processType)}`}>
                                                            <span>🎯</span>
                                                            <span>{challan.purpose === 'Others' && challan.otherPurpose ? challan.otherPurpose : (challan.purpose || primarySentItem?.purpose || primarySentItem?.processType || 'Machining')}</span>
                                                        </span>
                                                        {challan.purpose === 'Others' && challan.otherPurpose && (
                                                            <span className="text-[10px] text-slate-400 italic">Custom: {challan.otherPurpose}</span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* 6. Status (Standalone) */}
                                                <td className="px-3.5 py-3 whitespace-nowrap">
                                                    <div className="flex flex-col items-start gap-1">
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${challan.status === 'Open' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' :
                                                            challan.status === 'Partial' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300' :
                                                                challan.status === 'Closed' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' :
                                                                    'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                                                            }`}>
                                                            {challan.status}
                                                        </span>
                                                        {(challan as any).billingStatus === 'Fully Billed' && (
                                                            <span
                                                                className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                                                                title={(challan as any).serviceBillReference ? `Billed via: ${(challan as any).serviceBillReference}` : 'Fully Billed'}
                                                            >
                                                                Billed
                                                            </span>
                                                        )}
                                                        {(challan as any).billingStatus === 'Partially Billed' && (
                                                            <span
                                                                className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                                                                title={(challan as any).serviceBillReference ? `Partially Billed via: ${(challan as any).serviceBillReference}` : 'Partially Billed'}
                                                            >
                                                                Part. Billed
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* 7. Created By & Dates */}
                                                <td className="px-3.5 py-3 whitespace-nowrap">
                                                    <div className="flex items-center gap-1.5">
                                                        <User size={13} className="text-slate-400 shrink-0" />
                                                        <span className="font-semibold text-xs text-slate-700 dark:text-slate-200">
                                                            {getCreatorName(challan)}
                                                        </span>
                                                    </div>
                                                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                                                        Sent: {formatDateTime(challan.date)}
                                                    </div>
                                                    {challan.expectedReturnDate && (
                                                        <div className={`text-[11px] font-semibold mt-0.5 flex items-center gap-1 ${isOverdue ? 'text-red-600 font-bold' : 'text-slate-500'
                                                            }`}>
                                                            {isOverdue && <AlertTriangle size={11} className="text-red-500 shrink-0" />}
                                                            Due: {formatDateTime(challan.expectedReturnDate)}
                                                        </div>
                                                    )}
                                                </td>

                                                {/* 8. Quick Actions & 24h Countdown Timer */}
                                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                                    <div className="flex justify-end items-center gap-1.5">
                                                        {/* Preview Action */}
                                                        <button
                                                            onClick={() => openPreview(challan)}
                                                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded-lg transition-colors cursor-pointer border border-indigo-200 dark:border-indigo-800"
                                                            title="Preview Challan (Outward & Inward Items, Details, PDF)"
                                                        >
                                                            <Eye size={14} />
                                                        </button>

                                                        {/* Mark Return / Receive Action */}
                                                        {challan.status !== 'Closed' && (
                                                            <button
                                                                onClick={() => openReceiveModal(challan)}
                                                                className="px-2.5 py-1.5 bg-gray-900 hover:bg-black text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 shadow-xs cursor-pointer"
                                                                title="Mark Received / Return Items"
                                                            >
                                                                <Truck size={13} />
                                                                <span>Return</span>
                                                            </button>
                                                        )}

                                                        {/* Create Job Work PO OR Download Existing Linked PO (with PO# hover tooltip) */}
                                                        {(challan as any).poNumber ? (
                                                            <div className="relative group/po inline-flex">
                                                                <button
                                                                    type="button"
                                                                    disabled={downloadingPoId === String(challan._id || (challan as any).poNumber)}
                                                                    onClick={() => handleDownloadLinkedPO(challan)}
                                                                    className="px-2 py-1.5 text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-600 hover:text-white rounded-lg transition-colors cursor-pointer border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1 text-[11px] font-bold disabled:opacity-60"
                                                                    title={`Download PO: ${(challan as any).poNumber}`}
                                                                >
                                                                    <Download size={12} className={downloadingPoId === String(challan._id || (challan as any).poNumber) ? 'animate-bounce' : ''} />
                                                                    <span>{downloadingPoId === String(challan._id || (challan as any).poNumber) ? 'Loading...' : 'Download PO'}</span>
                                                                </button>
                                                                <div className="pointer-events-none opacity-0 group-hover/po:opacity-100 transition-opacity duration-150 absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 px-2.5 py-1 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-[10px] font-mono font-bold whitespace-nowrap shadow-lg border border-slate-700 z-30">
                                                                    PO: {(challan as any).poNumber}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                onClick={() => handleOpenOrCreatePO(challan)}
                                                                className="p-1.5 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 rounded-lg transition-colors cursor-pointer border border-emerald-200 dark:border-emerald-800"
                                                                title="Create Job Work PO from this Challan"
                                                            >
                                                                <FileText size={14} />
                                                            </button>
                                                        )}

                                                        {/* Direct Print PDF */}
                                                        <button
                                                            onClick={() => exportChallanToPDF(challan)}
                                                            className="p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer border border-blue-200 dark:border-blue-800"
                                                            title="Download PDF"
                                                        >
                                                            <FileText size={14} />
                                                        </button>

                                                        {/* Edit/Delete Countdown Timer */}
                                                        {isActionable ? (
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
                                                                    onClick={() => { setPrefillData(challan); setIsFormOpen(true); }}
                                                                    className="p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors cursor-pointer border border-blue-200 dark:border-blue-800"
                                                                    title={`Edit Returnable DC (${formatRemainingTime(remainingSecs)} left)`}
                                                                >
                                                                    <Edit2 size={13} />
                                                                </button>

                                                                <button
                                                                    onClick={() => handleDelete(challan._id, challan.challanNumber, challan.createdAt || challan.date)}
                                                                    className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer border border-rose-200 dark:border-rose-800"
                                                                    title={`Delete Returnable DC (${formatRemainingTime(remainingSecs)} left)`}
                                                                >
                                                                    <Trash2 size={13} />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <span
                                                                title={challan.status === 'Closed' ? 'Challan is fully closed and locked' : `Action window expired (${getPolicyHours('jobWorkChallan')}h limit)`}
                                                                className="px-2 py-1 bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500 rounded-xl text-[10px] font-semibold inline-flex items-center gap-1 border border-slate-200 dark:border-slate-700"
                                                            >
                                                                <Lock size={11} /> Locked
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {filteredChallans.length > 0 && (
                            <div className="px-4 py-2.5 bg-gray-50/80 dark:bg-gray-800/50 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                                <div className="text-gray-500 dark:text-gray-400 font-medium">
                                    Showing <span className="font-bold text-gray-900 dark:text-white">{pageSize === 0 ? 1 : (safeChallanPage - 1) * pageSize + 1}</span>–<span className="font-bold text-gray-900 dark:text-white">{pageSize === 0 ? filteredChallans.length : Math.min(safeChallanPage * pageSize, filteredChallans.length)}</span> of <span className="font-bold text-gray-900 dark:text-white">{filteredChallans.length}</span> challans
                                </div>
                                <div className="flex items-center gap-2">
                                    <select
                                        value={pageSize}
                                        onChange={(e) => setPageSize(Number(e.target.value))}
                                        className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-xs font-semibold text-gray-700 dark:text-gray-200 outline-none cursor-pointer"
                                    >
                                        <option value={50}>50 / page</option>
                                        <option value={100}>100 / page</option>
                                        <option value={200}>200 / page</option>
                                        <option value={0}>All ({filteredChallans.length})</option>
                                    </select>
                                    {pageSize !== 0 && totalChallanPages > 1 && (
                                        <div className="flex items-center gap-1">
                                            <button type="button" disabled={safeChallanPage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed font-bold">Prev</button>
                                            <span className="px-2 font-bold text-gray-700 dark:text-gray-300">{safeChallanPage} / {totalChallanPages}</span>
                                            <button type="button" disabled={safeChallanPage >= totalChallanPages} onClick={() => setCurrentPage(p => Math.min(totalChallanPages, p + 1))} className="px-2 py-1 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed font-bold">Next</button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Mobile Card View (Responsive for Phone/Tablet) */}
                    <div className="md:hidden flex-1 min-h-0 max-h-[calc(100vh-280px)] overflow-y-auto overscroll-contain flex flex-col gap-3 pb-28 sm:pb-20 pr-0.5">
                        {paginatedChallans.map((challan) => {
                            const remainingSecs = getRemainingEditSeconds(challan.createdAt || challan.date);
                            const isActionable = isEditAllowed(challan.createdAt || challan.date) && challan.status !== 'Closed';
                            const isOverdue = challan.expectedReturnDate && new Date(challan.expectedReturnDate) < new Date() && challan.status !== 'Closed';

                            const isAssembly = challan.operationMode === 'assembly';
                            const primarySentItem = challan.items?.[0];
                            const sentItemCount = challan.items?.length || 0;
                            const totalSentQty = (challan.items || []).reduce((acc, it) => acc + (Number(it.quantitySent) || 0), 0);
                            const sentUnit = primarySentItem?.unit || 'PCS';

                            let retName = '-';
                            let expQty = 0;
                            let recvQty = 0;
                            let pendingQty = 0;

                            if (isAssembly) {
                                if (challan.assemblyGroups && challan.assemblyGroups.length > 0) {
                                    const firstGrp = challan.assemblyGroups[0];
                                    const out = firstGrp.assemblyOutputItem;
                                    const extraCount = challan.assemblyGroups.length - 1;
                                    retName = out?.itemName || 'Assembled Product';
                                    if (extraCount > 0) {
                                        retName = `${retName} (+${extraCount} more sets)`;
                                    }
                                    expQty = challan.assemblyGroups.reduce((acc, g) => acc + (Number(g.assemblyOutputItem?.quantityToBeReceived) || 0), 0);
                                    recvQty = challan.assemblyGroups.reduce((acc, g) => acc + (Number(g.assemblyOutputItem?.quantityReceived) || 0), 0);
                                    pendingQty = Math.max(0, expQty - recvQty);
                                } else if (challan.assemblyOutputItem) {
                                    const out = challan.assemblyOutputItem;
                                    retName = out.itemName || 'Assembled Product';
                                    expQty = Number(out.quantityToBeReceived) || 0;
                                    recvQty = Number(out.quantityReceived) || 0;
                                    pendingQty = Math.max(0, expQty - recvQty);
                                }
                            } else if (primarySentItem) {
                                const firstRet = primarySentItem.returningItems?.[0];
                                retName = firstRet?.receivedItemName || primarySentItem.itemName || 'Converted Item';
                                expQty = Number(firstRet?.quantityToBeReceived || primarySentItem.quantitySent) || 0;
                                recvQty = Number(firstRet?.quantityReceived || primarySentItem.quantityReceived) || 0;
                                pendingQty = Math.max(0, expQty - recvQty);
                            }

                            return (
                                <div key={challan._id} className="bg-white dark:bg-slate-900 p-4 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 flex flex-col gap-3">
                                    <div className="flex justify-between items-start border-b border-slate-100 dark:border-slate-800 pb-2">
                                        <div>
                                            <span
                                                onClick={() => openPreview(challan)}
                                                className="text-xs font-mono text-indigo-600 dark:text-indigo-400 font-bold block mb-0.5 cursor-pointer hover:underline"
                                            >
                                                DC #{challan.challanNumber}
                                            </span>
                                            <div className="flex items-center gap-1.5 my-1">
                                                <span className="text-[10px] font-bold text-slate-400 uppercase">Purpose:</span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border inline-flex items-center gap-1 ${getPurposeBadgeStyle(challan.purpose || primarySentItem?.purpose || primarySentItem?.processType)}`}>
                                                    <span>🎯</span>
                                                    <span>{challan.purpose === 'Others' && challan.otherPurpose ? challan.otherPurpose : (challan.purpose || primarySentItem?.purpose || primarySentItem?.processType || 'Machining')}</span>
                                                </span>
                                            </div>
                                            <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                                                {challan.vendor?.name || 'Vendor'}
                                            </h4>
                                        </div>
                                        <div className="flex flex-col items-end gap-1">
                                            <div className="flex items-center gap-1 flex-wrap justify-end">
                                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${challan.status === 'Open' ? 'bg-blue-100 text-blue-800' :
                                                    challan.status === 'Partial' ? 'bg-amber-100 text-amber-800' :
                                                        challan.status === 'Closed' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                                                    }`}>
                                                    {challan.status}
                                                </span>
                                                {(challan as any).billingStatus === 'Fully Billed' && (
                                                    <span
                                                        className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800"
                                                        title={(challan as any).serviceBillReference ? `Billed via: ${(challan as any).serviceBillReference}` : 'Fully Billed'}
                                                    >
                                                        Billed
                                                    </span>
                                                )}
                                                {(challan as any).billingStatus === 'Partially Billed' && (
                                                    <span
                                                        className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
                                                        title={(challan as any).serviceBillReference ? `Partially Billed via: ${(challan as any).serviceBillReference}` : 'Partially Billed'}
                                                    >
                                                        Part. Billed
                                                    </span>
                                                )}
                                            </div>
                                            {challan.mrpNumber && (
                                                <span className="text-[10px] font-semibold text-slate-500 truncate max-w-[180px]" title={`MRP: ${formatMrpDisplay(challan)}`}>
                                                    MRP: {formatMrpDisplay(challan)}
                                                </span>
                                            )}
                                            {(challan as any).poNumber && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenOrCreatePO(challan)}
                                                    className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                                                    title={`Open & edit PO: ${(challan as any).poNumber}`}
                                                >
                                                    <span>PO: {(challan as any).poNumber}</span>
                                                    <ExternalLink size={9} />
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <div className="text-xs space-y-1.5 text-slate-600 dark:text-slate-300">
                                        <div className="flex justify-between">
                                            <span className="text-slate-400">Sent Date:</span>
                                            <span>{formatDateTime(challan.date)}</span>
                                        </div>
                                        {challan.expectedReturnDate && (
                                            <div className="flex justify-between">
                                                <span className="text-slate-400">Due Date:</span>
                                                <span className={isOverdue ? 'text-red-600 font-bold' : ''}>
                                                    {formatDateTime(challan.expectedReturnDate)}
                                                </span>
                                            </div>
                                        )}
                                        <div className="flex justify-between items-center">
                                            <span className="text-slate-400">Created By:</span>
                                            <span className="font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1">
                                                <User size={12} className="text-slate-400" />
                                                {getCreatorName(challan)}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Mobile Actions */}
                                    <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-1">
                                            <button
                                                onClick={() => openPreview(challan)}
                                                className="px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 rounded-lg hover:bg-indigo-100 flex items-center gap-1 cursor-pointer"
                                            >
                                                <Eye size={13} /> Preview
                                            </button>
                                            <button
                                                onClick={() => exportChallanToPDF(challan)}
                                                className="p-1.5 text-blue-600 bg-blue-50 rounded-lg hover:bg-blue-100 cursor-pointer"
                                                title="Download Challan PDF"
                                            >
                                                <FileText size={13} />
                                            </button>
                                            {(challan as any).poNumber ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDownloadLinkedPO(challan)}
                                                    className="px-2 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-600 hover:text-white flex items-center gap-1 cursor-pointer border border-emerald-200"
                                                    title={`Download PO: ${(challan as any).poNumber}`}
                                                >
                                                    <Download size={12} /> PO
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenOrCreatePO(challan)}
                                                    className="px-2 py-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 rounded-lg hover:bg-emerald-100 flex items-center gap-1 cursor-pointer border border-emerald-200"
                                                    title="Create Job Work PO"
                                                >
                                                    <Plus size={12} /> PO
                                                </button>
                                            )}
                                        </div>

                                        <div className="flex items-center gap-1.5">
                                            {challan.status !== 'Closed' && (
                                                <button
                                                    onClick={() => openReceiveModal(challan)}
                                                    className="px-3 py-1.5 bg-gray-900 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer shadow-xs"
                                                >
                                                    <Truck size={13} /> Return
                                                </button>
                                            )}

                                            {isActionable ? (
                                                <div className="flex items-center gap-1">
                                                    {remainingSecs === Infinity ? (
                                                        <span className="px-1.5 py-1 bg-emerald-50 text-emerald-700 rounded font-mono text-[9px] font-bold border border-emerald-200 flex items-center gap-0.5">
                                                            <ShieldCheck size={9} className="text-emerald-600" />
                                                            Unlimited
                                                        </span>
                                                    ) : (
                                                        <span className="px-1.5 py-1 bg-amber-50 text-amber-700 rounded font-mono text-[9px] font-bold border border-amber-200">
                                                            {formatRemainingTime(remainingSecs)}
                                                        </span>
                                                    )}
                                                    <button
                                                        onClick={() => { setPrefillData(challan); setIsFormOpen(true); }}
                                                        className="p-1.5 text-blue-600 bg-blue-50 rounded-lg cursor-pointer"
                                                    >
                                                        <Edit2 size={12} />
                                                    </button>
                                                    <button
                                                        onClick={() => handleDelete(challan._id, challan.challanNumber, challan.createdAt || challan.date)}
                                                        className="p-1.5 text-rose-600 bg-rose-50 rounded-lg cursor-pointer"
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            ) : (
                                                <span className="px-1.5 py-1 bg-slate-100 text-slate-400 rounded text-[10px] font-semibold flex items-center gap-1">
                                                    <Lock size={10} /> Locked
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </>
            )}

            {/* Mobile Filter Bottom-Sheet Drawer */}
            {isMobileFilterOpen && (
                <div className="sm:hidden fixed inset-0 z-[200] flex flex-col justify-end bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
                    <div
                        className="fixed inset-0"
                        onClick={() => setIsMobileFilterOpen(false)}
                    />
                    <div className="relative bg-white dark:bg-slate-900 rounded-t-[26px] p-4 space-y-4 max-h-[85vh] overflow-y-auto border-t border-slate-200 dark:border-slate-800 shadow-2xl animate-in slide-in-from-bottom duration-200">
                        {/* Drawer Handle */}
                        <div className="flex justify-center pb-1">
                            <div className="w-12 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
                        </div>

                        {/* Header */}
                        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                            <div className="flex items-center gap-2">
                                <SlidersHorizontal size={16} className="text-indigo-600" />
                                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Filter Challans</h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsMobileFilterOpen(false)}
                                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Status Checkboxes */}
                        <div>
                            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-2">Challan Status (Multi-Select)</label>
                            <div className="grid grid-cols-1 gap-2">
                                {STATUS_OPTIONS.map(st => {
                                    const isChecked = selectedStatuses.includes(st.id);
                                    return (
                                        <button
                                            key={st.id}
                                            type="button"
                                            onClick={() => toggleStatus(st.id)}
                                            className={`flex items-center justify-between p-2.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${isChecked
                                                ? 'bg-indigo-50/70 border-indigo-300 text-indigo-900 dark:bg-indigo-950/40 dark:border-indigo-800 dark:text-indigo-200'
                                                : 'bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                                }`}
                                        >
                                            <div className="flex items-center gap-2">
                                                <div className={`w-4 h-4 rounded-md border flex items-center justify-center ${isChecked ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                                                    }`}>
                                                    {isChecked && <Check size={12} strokeWidth={3} />}
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                    <div className={`w-2 h-2 rounded-full ${st.dotColor}`} />
                                                    <span>{st.label}</span>
                                                </div>
                                            </div>
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${st.badgeBg} ${st.badgeText}`}>
                                                {tabCounts[st.id]}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Workflow Filter */}
                        <div>
                            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">DC Workflow</label>
                            <select
                                value={workflowFilter}
                                onChange={(e) => setWorkflowFilter(e.target.value as any)}
                                className="w-full h-9 px-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300"
                            >
                                <option value="all">📦 All DC Types</option>
                                <option value="store-conversion">🏭 Store Conversion</option>
                                <option value="store-to-wip">🔄 Store to WIP</option>
                                <option value="wip-to-wip">📦 WIP to WIP (Coating)</option>
                                <option value="route-card">⚙️ Route-Card Op</option>
                            </select>
                        </div>

                        {/* Vendor Multi-Select Filter */}
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-bold text-slate-500 uppercase">Subcontractor / Vendor</label>
                                {selectedVendors.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setSelectedVendors([])}
                                        className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
                                    >
                                        Clear ({selectedVendors.length})
                                    </button>
                                )}
                            </div>
                            <div className="relative mb-2">
                                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={13} />
                                <input
                                    type="text"
                                    placeholder="Type vendor name..."
                                    value={vendorSearchQuery}
                                    onChange={(e) => setVendorSearchQuery(e.target.value)}
                                    className="w-full h-8.5 pl-8 pr-6 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none"
                                />
                                {vendorSearchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setVendorSearchQuery('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 p-0.5 text-xs font-bold cursor-pointer"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>
                            <div className="max-h-40 overflow-y-auto space-y-1 border border-slate-200 dark:border-slate-700 rounded-xl p-1 bg-slate-50/50 dark:bg-slate-800/40">
                                <label className="flex items-center justify-between p-2 rounded-lg text-xs font-bold transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            checked={selectedVendors.length === uniqueVendorNames.length && uniqueVendorNames.length > 0}
                                            onChange={() => handleSelectAllExcel('vendor', uniqueVendorNames)}
                                            className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                        />
                                        <span>(Select All Vendors)</span>
                                    </div>
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                        {uniqueVendorNames.length}
                                    </span>
                                </label>
                                {uniqueVendorNames
                                    .filter(vName => vName.toLowerCase().includes(vendorSearchQuery.toLowerCase().trim()))
                                    .map(vName => {
                                        const isChecked = selectedVendors.includes(vName);
                                        const count = getValueCount('vendor', vName);
                                        return (
                                            <label
                                                key={vName}
                                                className="flex items-center justify-between p-2 rounded-lg text-xs font-bold transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                                            >
                                                <div className="flex items-center gap-2 min-w-0 pr-2">
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={() => handleToggleExcelValue('vendor', vName)}
                                                        className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                                    />
                                                    <span className="truncate">{vName}</span>
                                                </div>
                                                <span className="shrink-0 text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400">
                                                    {count}
                                                </span>
                                            </label>
                                        );
                                    })}
                            </div>
                        </div>

                        {/* Purpose Multi-Select Filter */}
                        <div>
                            <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-bold text-slate-500 uppercase">Purpose of Outward</label>
                                {selectedPurposes.length > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => setSelectedPurposes([])}
                                        className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
                                    >
                                        Clear ({selectedPurposes.length})
                                    </button>
                                )}
                            </div>
                            <div className="max-h-36 overflow-y-auto space-y-1 border border-slate-200 dark:border-slate-700 rounded-xl p-1 bg-slate-50/50 dark:bg-slate-800/40">
                                <label className="flex items-center justify-between p-2 rounded-lg text-xs font-bold transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700">
                                    <div className="flex items-center gap-2">
                                        <input
                                            type="checkbox"
                                            checked={selectedPurposes.length === uniquePurposeNames.length && uniquePurposeNames.length > 0}
                                            onChange={() => handleSelectAllExcel('purpose', uniquePurposeNames)}
                                            className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                        />
                                        <span>(Select All Purposes)</span>
                                    </div>
                                    <span className="text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                                        {uniquePurposeNames.length}
                                    </span>
                                </label>
                                {uniquePurposeNames.map(p => {
                                    const isChecked = selectedPurposes.includes(p);
                                    const count = getValueCount('purpose', p);
                                    return (
                                        <label
                                            key={p}
                                            className="flex items-center justify-between p-2 rounded-lg text-xs font-bold transition-all cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300"
                                        >
                                            <div className="flex items-center gap-2 min-w-0 pr-2">
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => handleToggleExcelValue('purpose', p)}
                                                    className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                                />
                                                <span className="truncate">{p}</span>
                                            </div>
                                            <span className="shrink-0 text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400">
                                                {count}
                                            </span>
                                        </label>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Created By Filter (Mobile) */}
                        {uniqueCreatorNames.length > 0 && (
                            <div>
                                <div className="flex items-center justify-between mb-1.5">
                                    <label className="text-[11px] font-bold text-slate-500 uppercase">Created By ({selectedCreators.length}/{uniqueCreatorNames.length})</label>
                                    {selectedCreators.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setSelectedCreators([])}
                                            className="text-[10px] text-rose-600 font-bold hover:underline"
                                        >
                                            Clear
                                        </button>
                                    )}
                                </div>
                                <div className="max-h-36 overflow-y-auto space-y-1 bg-slate-50 dark:bg-slate-800/50 p-2 rounded-xl border border-slate-200 dark:border-slate-700">
                                    {uniqueCreatorNames.map(creator => {
                                        const isChecked = selectedCreators.includes(creator);
                                        const count = getValueCount('createdBy', creator);
                                        return (
                                            <label
                                                key={creator}
                                                className="flex items-center justify-between text-xs p-1 rounded-lg hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                                            >
                                                <div className="flex items-center gap-2 min-w-0 pr-2">
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={() => handleToggleExcelValue('createdBy', creator)}
                                                        className="rounded text-indigo-600 focus:ring-0 cursor-pointer"
                                                    />
                                                    <span className="truncate">{creator}</span>
                                                </div>
                                                <span className="shrink-0 text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400">
                                                    {count}
                                                </span>
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        {/* Date Mode & Picker */}
                        <div>
                            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">Date Filter</label>
                            <div className="flex gap-2 mb-2">
                                {[
                                    { id: 'daily', label: 'Day' },
                                    { id: 'monthly', label: 'Month' },
                                    { id: 'yearly', label: 'Year' }
                                ].map(type => (
                                    <button
                                        key={type.id}
                                        type="button"
                                        onClick={() => { setFilterMode(type.id as any); setFilterDate(''); }}
                                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${filterMode === type.id
                                            ? 'bg-indigo-600 text-white'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                            }`}
                                    >
                                        {type.label}
                                    </button>
                                ))}
                            </div>
                            {renderDateFilterInput()}
                        </div>

                        {/* Action Buttons */}
                        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedStatuses(['active']);
                                    setWorkflowFilter('all');
                                    setSelectedVendors([]);
                                    setSelectedPurposes([]);
                                    setSelectedCreators([]);
                                    setVendorSearchQuery('');
                                    setFilterDate('');
                                }}
                                className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold hover:bg-slate-50 text-center cursor-pointer"
                            >
                                Reset Filters
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsMobileFilterOpen(false)}
                                className="py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold text-center shadow-sm cursor-pointer"
                            >
                                Apply ({challanViewMode === 'item-stock' ? filteredItemStock.length : filteredChallans.length})
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Forms & Modals — conditionally mounted so closed form costs 0ms */}
            {isFormOpen && (
                <JobWorkForm
                    isOpen={isFormOpen}
                    isModal={true}
                    onClose={() => { setIsFormOpen(false); setPrefillData(null); }}
                    onSuccess={handleCreateSuccess}
                    onError={onError}
                    vendors={vendors}
                    jobWorkSuppliers={jobWorkSuppliers}
                    rawMaterials={rawMaterials}
                    boughtOuts={boughtOuts}
                    materials={materials}
                    consumables={consumables}
                    inventoryList={inventoryList}
                    inHouseItems={inHouseItems}
                    mrpPlans={mrpPlans}
                    initialData={prefillData}
                    token={token}
                    companyInfo={companyInfo}
                />
            )}

            {/* Modals */}
            {isReceiveModalOpen && selectedChallan && (
                <JobWorkReceiveModal
                    isOpen={isReceiveModalOpen}
                    onClose={() => setIsReceiveModalOpen(false)}
                    onSuccess={handleReceiveSuccess}
                    onError={onError}
                    challan={selectedChallan}
                    token={token}
                />
            )}

            {isPreviewOpen && previewChallan && (
                <JobWorkPreviewModal
                    isOpen={isPreviewOpen}
                    onClose={() => setIsPreviewOpen(false)}
                    challan={previewChallan}
                    vendors={vendors}
                    jobWorkSuppliers={jobWorkSuppliers}
                    companyInfo={companyInfo}
                    token={token}
                    onRefresh={fetchChallans}
                    onEdit={(c) => { setPrefillData(c); setIsPreviewOpen(false); setIsFormOpen(true); }}
                    onReceive={(c) => { setIsPreviewOpen(false); openReceiveModal(c); }}
                    onDelete={(id) => { setIsPreviewOpen(false); handleDelete(id, previewChallan.challanNumber); }}
                    onCreatePO={(c) => {
                        handleOpenOrCreatePO(c);
                    }}
                />
            )}

            {/* Job Work PO Modal */}
            {isJobWorkPOModalOpen && (
                <JobWorkPOModal
                    isOpen={isJobWorkPOModalOpen}
                    onClose={() => {
                        setIsJobWorkPOModalOpen(false);
                        setJobWorkPOInitialChallan(null);
                    }}
                    onSuccess={() => {
                        showSuccessToast("Job Work PO created / linked successfully");
                        fetchChallans();
                    }}
                    vendors={vendors}
                    materials={materials}
                    rawMaterials={rawMaterials}
                    boughtOuts={boughtOuts}
                    consumables={consumables}
                    inHouseItems={inHouseItems}
                    initialChallan={jobWorkPOInitialChallan}
                />
            )}
        </div>
    );
}
