import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  ShoppingCart, RefreshCw, AlertTriangle, CheckCircle2, 
  Layers, Filter, Search, ArrowRight, ArrowLeft, Building2, Truck, 
  Plus, CheckSquare, Square, ChevronDown, ChevronRight, ChevronLeft,
  TrendingDown, FileText, Sparkles, Send, Boxes, GitBranch,
  Factory, Package, Check, Eye, Clock, Calendar, Download, Printer, Tag, X, RotateCcw, Target,
  BarChart3, FileSpreadsheet, Users, ExternalLink
} from 'lucide-react';
import { apiGet, apiPost, apiPut, apiPatch } from '@/src/lib/api';
import { generateNestedBOMPDF } from '@/src/utils/generateNestedBOMPDF';
import { generateNestedBOMExcel } from '@/src/utils/generateNestedBOMExcel';
import { generateTypeClassificationExcel } from '@/src/utils/generateTypeClassificationExcel';
import ConvertToPurchaseBucketModal from '@/src/features/store/components/modals/ConvertToPurchaseBucketModal';
import LinkedCustomerPOsModal from '@/src/features/store/components/modals/LinkedCustomerPOsModal';
import ColumnFilter from '../tables/ColumnFilter';
import Swal from 'sweetalert2';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import TablePaginationBar from '@/src/components/TablePaginationBar';

interface MRPProcurementWorkbenchProps {
  token: string;
  onOpenRfqModal?: (items: any[]) => void;
  onOpenPoModal?: (initialData: any) => void;
  onRefreshPlans?: () => void;
}

const STATUS_OPTIONS = [
  'Pending',
  'Raised RFQ',
  'PO Sent',
  'Material Received',
  'Issued for Production',
  'Completed'
];

const PLANNING_STATUS_OPTIONS = [
  { id: 'not_planned', label: 'Not Planned (Pending Purchase)', icon: AlertTriangle, color: 'text-rose-500' },
  { id: 'in_purchase_bucket', label: 'In Purchase Bucket (Converted)', icon: Boxes, color: 'text-indigo-600' },
  { id: 'in_procurement', label: 'In Procurement / PO Sent', icon: Truck, color: 'text-blue-500' },
  { id: 'stock_covered', label: 'Stock Covered', icon: CheckCircle2, color: 'text-emerald-500' },
  { id: 'completed', label: 'Completed', icon: Check, color: 'text-slate-400' },
];

export default function MRPProcurementWorkbench({
  token,
  onOpenRfqModal,
  onOpenPoModal,
  onRefreshPlans
}: MRPProcurementWorkbenchProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [selectedPlan, setSelectedPlan] = useState<any | null>(null);
  const [viewMode, setViewMode] = useState<'nested-tree' | 'consolidated-types'>('nested-tree');
  const [workbenchViewMode, setWorkbenchViewMode] = useState<'plans' | 'items'>('plans');
  const [activeTypeTab, setActiveTypeTab] = useState<'rm' | 'bo' | 'component' | 'subassembly' | 'assembly'>('rm');
  const [showQuickMetrics, setShowQuickMetrics] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [onlyShortages, setOnlyShortages] = useState(false);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('all');
  const [selectedVendorFilter, setSelectedVendorFilter] = useState<string>('all');
  const [selectedCustomerFilter, setSelectedCustomerFilter] = useState<string>('all');
  const [isCustomerDropdownOpen, setIsCustomerDropdownOpen] = useState(false);
  const customerDropdownRef = useRef<HTMLDivElement>(null);
  const [isCustomerPoModalOpen, setIsCustomerPoModalOpen] = useState(false);
  const [customerModalPlan, setCustomerModalPlan] = useState<any | null>(null);

  // Multi-Customer & Order Reference Parser for MRP Plans
  const getPlanCustomerInfo = (plan: any) => {
    const custMap = new Map<string, any[]>();

    if (Array.isArray(plan?.customerPOs) && plan.customerPOs.length > 0) {
      plan.customerPOs.forEach((cpo: any) => {
        const name = cpo.customerName?.trim() || plan.customerName?.trim() || 'Internal Demand';
        if (!custMap.has(name)) custMap.set(name, []);
        custMap.get(name)!.push(cpo);
      });
    }

    if (plan?.customerName) {
      const rawNames = plan.customerName.split(',').map((s: string) => s.trim()).filter(Boolean);
      rawNames.forEach((n: string) => {
        if (!custMap.has(n)) {
          custMap.set(n, plan.customerPoNumber ? [{ customerPoNumber: plan.customerPoNumber, customerName: n }] : []);
        }
      });
    }

    if (custMap.size === 0) {
      const defaultName = plan?.customerName?.trim() || 'Internal Demand';
      custMap.set(defaultName, plan?.customerPoNumber ? [{ customerPoNumber: plan.customerPoNumber, customerName: defaultName }] : []);
    }

    const customerList = Array.from(custMap.keys());
    const totalCustomers = customerList.length;
    const firstCustomer = customerList[0] || 'Internal Demand';
    const remainingCount = totalCustomers - 1;
    const totalPOs = Array.isArray(plan?.customerPOs) && plan.customerPOs.length > 0
      ? plan.customerPOs.length
      : plan?.customerPoNumber ? 1 : 0;

    return {
      customerList,
      totalCustomers,
      firstCustomer,
      remainingCount,
      totalPOs,
      isMultiCustomer: totalCustomers > 1,
    };
  };

  const handleOpenCustomerModalForPlan = (plan: any, e: React.MouseEvent) => {
    e.stopPropagation();
    setCustomerModalPlan(plan);
    setIsCustomerPoModalOpen(true);
  };

  // Filter Tab 1: Planning Status Multi-Select State
  const [selectedPlanningStatuses, setSelectedPlanningStatuses] = useState<string[]>([]);
  const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false);
  const statusDropdownRef = useRef<HTMLDivElement>(null);

  // Filter Tab 2: Plan Date Filter State (Created / Plan Date)
  const [planDateFilter, setPlanDateFilter] = useState<'all' | 'today' | 'yesterday' | '7days' | 'thisMonth' | 'custom'>('all');
  const [planStartDate, setPlanStartDate] = useState<string>('');
  const [planEndDate, setPlanEndDate] = useState<string>('');
  const [isPlanDateDropdownOpen, setIsPlanDateDropdownOpen] = useState(false);
  const planDateDropdownRef = useRef<HTMLDivElement>(null);

  // Filter Tab 3: Target / Due Date Filter State (Target / Delivery Date)
  const [targetDateFilter, setTargetDateFilter] = useState<'all' | 'today' | 'yesterday' | '7days' | 'next7days' | 'thisMonth' | 'custom'>('all');
  const [targetStartDate, setTargetStartDate] = useState<string>('');
  const [targetEndDate, setTargetEndDate] = useState<string>('');
  const [isTargetDateDropdownOpen, setIsTargetDateDropdownOpen] = useState(false);
  const targetDateDropdownRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (statusDropdownRef.current && !statusDropdownRef.current.contains(target)) {
        setIsStatusDropdownOpen(false);
      }
      if (planDateDropdownRef.current && !planDateDropdownRef.current.contains(target)) {
        setIsPlanDateDropdownOpen(false);
      }
      if (targetDateDropdownRef.current && !targetDateDropdownRef.current.contains(target)) {
        setIsTargetDateDropdownOpen(false);
      }
      if (customerDropdownRef.current && !customerDropdownRef.current.contains(target)) {
        setIsCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(new Set());
  const [submittingPO, setSubmittingPO] = useState(false);
  const [submittingPPC, setSubmittingPPC] = useState(false);

  // Purchase Bucket State (Mapping BOM cut sizes to standard commercial purchasable items)
  const [procurementSubView, setProcurementSubView] = useState<'cut_sizes' | 'purchase_buckets'>('cut_sizes');
  const [bucketModalItem, setBucketModalItem] = useState<any | null>(null);
  const [bucketModalItems, setBucketModalItems] = useState<any[] | null>(null);
  const [expandedBucketIds, setExpandedBucketIds] = useState<Set<string>>(new Set());

  // Excel Column Filter State for 9 Standard Columns (Both Tree & Type Classification Views)
  const [colFilterMaterialName, setColFilterMaterialName] = useState<string[]>([]);
  const [colFilterCategory, setColFilterCategory] = useState<string[]>([]);
  const [colFilterGrossRequired, setColFilterGrossRequired] = useState<string[]>([]);
  const [numCondGrossRequired, setNumCondGrossRequired] = useState<'all' | 'gt0' | 'eq0'>('all');
  const [colFilterLiveStock, setColFilterLiveStock] = useState<string[]>([]);
  const [numCondLiveStock, setNumCondLiveStock] = useState<'all' | 'gt0' | 'eq0'>('all');
  const [colFilterInTransit, setColFilterInTransit] = useState<string[]>([]);
  const [numCondInTransit, setNumCondInTransit] = useState<'all' | 'gt0' | 'eq0'>('all');
  const [colFilterShortage, setColFilterShortage] = useState<string[]>([]);
  const [numCondShortage, setNumCondShortage] = useState<'all' | 'gt0' | 'eq0'>('all');
  const [colFilterPreferredSupplier, setColFilterPreferredSupplier] = useState<string[]>([]);
  const [colFilterPlanningRemark, setColFilterPlanningRemark] = useState<string[]>([]);
  const [colFilterPONumber, setColFilterPONumber] = useState<string[]>([]);
  const [colFilterBOMStatus, setColFilterBOMStatus] = useState<string[]>([]);
  const [tableSortConfig, setTableSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

  // Tab scrolling ref & handler for Type Switcher Tabs
  const typeTabsRef = useRef<HTMLDivElement>(null);
  const scrollTypeTabs = (direction: 'left' | 'right') => {
    if (typeTabsRef.current) {
      const scrollAmount = direction === 'left' ? -220 : 220;
      typeTabsRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };
  const [companyInfo, setCompanyInfo] = useState<any>(null);

  const fetchWorkbenchData = async (planId?: string) => {
    if (!token) return;
    setLoading(true);
    try {
      const url = planId 
        ? `/api/purchase/mrp/procurement-workbench?mrpId=${planId}`
        : '/api/purchase/mrp/procurement-workbench';
      const [res, compRes] = await Promise.all([
        apiGet(url, token),
        apiGet('/api/store/company-info', token).catch(() => null)
      ]);

      if (res?.data) {
        setData(res.data);
        if (planId) {
          const found = (res.data.mrpTreeList || []).find((p: any) => p._id === planId);
          if (found) setSelectedPlan(found);
        }
      }
      if (compRes) {
        setCompanyInfo(compRes.companyInfo || compRes);
      } else {
        try {
          const raw = localStorage.getItem("companyInfo") || localStorage.getItem("company");
          if (raw) setCompanyInfo(JSON.parse(raw));
        } catch (e) {}
      }
    } catch (err: any) {
      console.error("Failed to load MRP Procurement Workbench:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWorkbenchData();
  }, [token]);

  const mrpTreeList = data?.mrpTreeList || [];
  const classifiedLists = data?.classifiedLists || {
    rmList: [],
    boList: [],
    componentList: [],
    subAssemblyList: [],
    assemblyList: []
  };

  const totalWorkbenchMaterialsCount = useMemo(() => {
    return (
      (classifiedLists.rmList?.length || 0) +
      (classifiedLists.boList?.length || 0) +
      (classifiedLists.componentList?.length || 0) +
      (classifiedLists.subAssemblyList?.length || 0) +
      (classifiedLists.assemblyList?.length || 0)
    );
  }, [classifiedLists]);

  // Extract Unique Customers across all active MRP plans
  const availableCustomers = useMemo(() => {
    const custSet = new Set<string>();
    (mrpTreeList || []).forEach((plan: any) => {
      if (plan.customerName && plan.customerName !== 'Internal Demand') {
        custSet.add(plan.customerName.trim());
      }
      if (Array.isArray(plan.customerPOs)) {
        plan.customerPOs.forEach((cpo: any) => {
          if (cpo.customerName) custSet.add(cpo.customerName.trim());
        });
      }
    });
    return Array.from(custSet).filter(Boolean).sort();
  }, [mrpTreeList]);

  // Computed linked customer POs array for selected MRP plan
  const linkedCustomerPOs = useMemo(() => {
    if (!selectedPlan) return [];
    if (Array.isArray(selectedPlan.customerPOs) && selectedPlan.customerPOs.length > 0) {
      return selectedPlan.customerPOs;
    }
    if (selectedPlan.customerPoNumber || selectedPlan.customerName) {
      return [{
        customerPoNumber: selectedPlan.customerPoNumber || 'N/A',
        customerName: selectedPlan.customerName || 'Internal Demand',
        poDate: selectedPlan.poDate || selectedPlan.planDate || selectedPlan.createdAt,
        targetDate: selectedPlan.targetDate || selectedPlan.deliveryDate,
        totalAmount: selectedPlan.totalIncome || 0,
        totalAmountInINR: selectedPlan.totalIncome || 0,
        currency: selectedPlan.currency || 'INR',
        exchangeRate: selectedPlan.exchangeRate || 1
      }];
    }
    return [];
  }, [selectedPlan]);

  // Unified Date preset matching helper
  const matchDatePreset = (
    rawDate: any,
    preset: string = 'all',
    customStart?: string,
    customEnd?: string
  ) => {
    if (!preset || preset === 'all') return true;
    if (!rawDate) return false;
    const d = new Date(rawDate);
    if (isNaN(d.getTime())) return false;

    const today = new Date();
    const isSameDay = (d1: Date, d2: Date) =>
      d1.getFullYear() === d2.getFullYear() &&
      d1.getMonth() === d2.getMonth() &&
      d1.getDate() === d2.getDate();

    if (preset === 'today') {
      return isSameDay(d, today);
    } else if (preset === 'yesterday') {
      const yesterday = new Date();
      yesterday.setDate(today.getDate() - 1);
      return isSameDay(d, yesterday);
    } else if (preset === '7days') {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(today.getDate() - 7);
      sevenDaysAgo.setHours(0, 0, 0, 0);
      return d >= sevenDaysAgo && d <= today;
    } else if (preset === 'next7days') {
      const nextSevenDays = new Date();
      nextSevenDays.setDate(today.getDate() + 7);
      nextSevenDays.setHours(23, 59, 59, 999);
      const startOfToday = new Date();
      startOfToday.setHours(0, 0, 0, 0);
      return d >= startOfToday && d <= nextSevenDays;
    } else if (preset === 'thisMonth') {
      return d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    } else if (preset === 'custom') {
      if (customStart && customEnd) {
        const s = new Date(customStart);
        s.setHours(0, 0, 0, 0);
        const e = new Date(customEnd);
        e.setHours(23, 59, 59, 999);
        return d >= s && d <= e;
      } else if (customStart) {
        const s = new Date(customStart);
        return isSameDay(d, s) || d >= s;
      } else if (customEnd) {
        const e = new Date(customEnd);
        return isSameDay(d, e) || d <= e;
      }
    }
    return true;
  };

  // Helper function to format preset button label
  const formatPresetLabel = (preset: string, start?: string, end?: string) => {
    if (preset === 'custom') {
      if (start && end) return `${start} → ${end}`;
      if (start) return `From ${start}`;
      if (end) return `Until ${end}`;
      return 'Custom';
    }
    switch (preset) {
      case 'today': return 'Today';
      case 'yesterday': return 'Yesterday';
      case '7days': return 'Last 7 Days';
      case 'next7days': return 'Next 7 Days';
      case 'thisMonth': return 'This Month';
      case 'all':
      default:
        return 'All';
    }
  };

  // Live Status Counts across active MRP Plans
  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {
      not_planned: 0,
      in_procurement: 0,
      stock_covered: 0,
      completed: 0
    };
    (mrpTreeList || []).forEach((plan: any) => {
      const status = plan.planPlanningStatus || 
        (plan.planTotalShortages === 0 ? 'Stock Covered' : (plan.planTotalInTransit >= plan.planTotalShortages ? 'PO In-Transit' : 'Not Planned'));
      if (status === 'Not Planned' || status === 'Partially Planned') counts.not_planned++;
      if (status === 'PO In-Transit' || status === 'Partially Planned' || status === 'In Procurement') counts.in_procurement++;
      if (status === 'Stock Covered') counts.stock_covered++;
      if (status === 'Completed' || plan.status === 'Completed') counts.completed++;
    });
    return counts;
  }, [mrpTreeList]);

  // Filtered MRP list for the initial selection view (Plans)
  const filteredMrpList = useMemo(() => {
    return (mrpTreeList || []).filter((plan: any) => {
      // 1. Plan Date Filter (Created / Plan Date)
      const rawPlanDate = plan.createdAt || plan.planDate || plan.date;
      if (!matchDatePreset(rawPlanDate, planDateFilter, planStartDate, planEndDate)) {
        return false;
      }

      // 2. Target Date Filter (Due / Delivery / Target Date)
      const rawTargetDate = plan.targetDate || plan.deliveryDate;
      if (!matchDatePreset(rawTargetDate, targetDateFilter, targetStartDate, targetEndDate)) {
        return false;
      }

      // 3. Search Term
      if (searchTerm && searchTerm.trim()) {
        const s = searchTerm.trim();
        const matchesSearch =
          isSpaceFreeMatch(plan.mrpNumber, s) ||
          isSpaceFreeMatch(plan.customerName, s) ||
          isSpaceFreeMatch(plan.customerPoNumber, s) ||
          (Array.isArray(plan.fgItems) && plan.fgItems.some((fg: any) => 
            isSpaceFreeMatch(fg.fgItemName, s) ||
            isSpaceFreeMatch(fg.description, s)
          ));
        if (!matchesSearch) return false;
      }

      // 4. Customer Filter
      if (selectedCustomerFilter !== 'all') {
        const planCust = (plan.customerName || '').toLowerCase();
        const targetCust = selectedCustomerFilter.toLowerCase();
        const hasMatchingCPO = Array.isArray(plan.customerPOs) && 
          plan.customerPOs.some((cpo: any) => (cpo.customerName || '').toLowerCase().includes(targetCust));
        if (!planCust.includes(targetCust) && !hasMatchingCPO) return false;
      }

      // 5. Material Planning Status Filter (Multi-select)
      if (selectedPlanningStatuses.length > 0) {
        const status = plan.planPlanningStatus || 
          (plan.planTotalShortages === 0 ? 'Stock Covered' : (plan.planTotalInTransit >= plan.planTotalShortages ? 'PO In-Transit' : 'Not Planned'));
        
        const matchesAny = selectedPlanningStatuses.some(st => {
          if (st === 'not_planned') return status === 'Not Planned' || status === 'Partially Planned';
          if (st === 'in_procurement') return status === 'PO In-Transit' || status === 'Partially Planned' || status === 'In Procurement';
          if (st === 'stock_covered') return status === 'Stock Covered';
          if (st === 'completed') return status === 'Completed' || plan.status === 'Completed';
          return false;
        });
        if (!matchesAny) return false;
      }

      // 6. Shortages Only Toggle
      if (onlyShortages && plan.planTotalShortages <= 0) {
        return false;
      }

      return true;
    });
  }, [
    mrpTreeList, searchTerm,
    planDateFilter, planStartDate, planEndDate,
    targetDateFilter, targetStartDate, targetEndDate,
    selectedCustomerFilter, selectedPlanningStatuses, onlyShortages
  ]);

  // Active items for classification view inside selected MRP with robust canonical deduplication
  const currentTypeList = useMemo(() => {
    let rawList: any[] = [];
    switch (activeTypeTab) {
      case 'rm': rawList = classifiedLists.rmList || []; break;
      case 'bo': rawList = classifiedLists.boList || []; break;
      case 'component': rawList = classifiedLists.componentList || []; break;
      case 'subassembly': rawList = classifiedLists.subAssemblyList || []; break;
      case 'assembly': rawList = classifiedLists.assemblyList || []; break;
      default: rawList = classifiedLists.rmList || []; break;
    }

    const map = new Map<string, any>();
    rawList.forEach((item: any) => {
      const canonicalKey = (item.materialId ? String(item.materialId) : '') ||
                           (item.materialKey ? String(item.materialKey) : '') ||
                           (item.materialCode ? item.materialCode.toLowerCase().trim() : '') ||
                           (item.materialName ? item.materialName.toLowerCase().trim() : '');
      if (!canonicalKey) return;

      if (!map.has(canonicalKey)) {
        map.set(canonicalKey, {
          ...item,
          mrpSources: Array.isArray(item.mrpSources) ? [...item.mrpSources] : []
        });
      } else {
        const existing = map.get(canonicalKey)!;
        existing.grossRequired = (Number(existing.grossRequired) || 0) + (Number(item.grossRequired) || 0);
        existing.requiredQuantity = (Number(existing.requiredQuantity) || 0) + (Number(item.requiredQuantity) || 0);
        existing.netShortage = Math.max(0, (Number(existing.grossRequired) || 0) - (Number(existing.currentPhysicalStock) || 0) - (Number(existing.totalInTransitPO) || 0));
        existing.estimatedValue = (Number(existing.netShortage) || 0) * (existing.bestVendor?.rate || existing.estimatedRate || 0);
        if (!existing.description && item.description) existing.description = item.description;
        if (!existing.materialCode && item.materialCode) existing.materialCode = item.materialCode;
        if (!existing.poNumber && item.poNumber) existing.poNumber = item.poNumber;
        if (item.poNumbers && item.poNumbers.length > 0) {
          existing.poNumbers = Array.from(new Set([...(existing.poNumbers || []), ...item.poNumbers]));
          if (!existing.poNumber && existing.poNumbers.length > 0) existing.poNumber = existing.poNumbers[0];
        }
        if (Array.isArray(item.mrpSources)) {
          item.mrpSources.forEach((src: any) => {
            const foundSrc = existing.mrpSources.find((s: any) => s.mrpNumber === src.mrpNumber || String(s.mrpId) === String(src.mrpId));
            if (foundSrc) {
              foundSrc.requiredQty = (Number(foundSrc.requiredQty) || 0) + (Number(src.requiredQty) || 0);
            } else {
              existing.mrpSources.push(src);
            }
          });
        }
      }
    });

    return Array.from(map.values());
  }, [classifiedLists, activeTypeTab]);

  // Available categories for active type tab
  const availableCategories = useMemo(() => {
    const cats = new Set<string>();
    (currentTypeList || []).forEach((it: any) => {
      if (it.category) cats.add(it.category.trim());
    });
    return Array.from(cats).filter(Boolean).sort();
  }, [currentTypeList]);

  // Available vendors for active type tab
  const availableVendors = useMemo(() => {
    const map = new Map<string, { id: string; name: string; isPreferred?: boolean; count: number }>();
    (currentTypeList || []).forEach((it: any) => {
      const v = it.bestVendor;
      if (v?.vendorId || v?.vendorName) {
        const id = v.vendorId ? String(v.vendorId) : v.vendorName;
        if (!map.has(id)) {
          map.set(id, {
            id,
            name: v.vendorName || "Vendor",
            isPreferred: Boolean(v.isPreferred),
            count: 0
          });
        }
        const entry = map.get(id)!;
        entry.count += 1;
        if (v.isPreferred) entry.isPreferred = true;
      }
    });
    return Array.from(map.values()).sort((a, b) => (b.isPreferred ? 1 : 0) - (a.isPreferred ? 1 : 0) || a.name.localeCompare(b.name));
  }, [currentTypeList]);  // Aggregated materials across selectedPlan for Nested BOM Tree view column filtering
  const allPlanNestedMaterials = useMemo(() => {
    if (!selectedPlan?.fgItems) return [];
    const list: any[] = [];
    selectedPlan.fgItems.forEach((fg: any) => {
      (fg.nestedMaterials || []).forEach((n: any) => {
        list.push(n);
      });
    });
    return list;
  }, [selectedPlan]);

  // Dynamic dataset for Excel column filter dropdowns based on active view mode
  const activeDatasetForFilters = useMemo(() => {
    if (viewMode === 'nested-tree') {
      return allPlanNestedMaterials;
    }
    return currentTypeList || [];
  }, [viewMode, allPlanNestedMaterials, currentTypeList]);

  const matchesExcelFilters = (item: any) => {
    // 1. Material Name
    if (colFilterMaterialName.length > 0 && !colFilterMaterialName.includes(item.materialName)) return false;

    // 2. Category
    const cat = item.category || (item.itemType === 'RM' ? 'Raw Material' : item.itemType === 'BO' ? 'Bought Out' : item.itemType === 'SubAssembly' ? 'Sub Assembly' : 'Component');
    if (colFilterCategory.length > 0 && !colFilterCategory.includes(cat)) return false;

    // 3. Gross Required
    const gross = Number(item.grossRequired ?? item.totalRequired ?? item.requiredQuantity ?? 0);
    if (numCondGrossRequired === 'gt0' && gross <= 0) return false;
    if (numCondGrossRequired === 'eq0' && gross !== 0) return false;
    if (colFilterGrossRequired.length > 0 && !colFilterGrossRequired.includes(String(gross))) return false;

    // 4. Live Stock
    const stock = Number(item.currentPhysicalStock ?? 0);
    if (numCondLiveStock === 'gt0' && stock <= 0) return false;
    if (numCondLiveStock === 'eq0' && stock !== 0) return false;
    if (colFilterLiveStock.length > 0 && !colFilterLiveStock.includes(String(stock))) return false;

    // 5. In-Transit PO
    const inTransit = Number(item.totalInTransitPO ?? 0);
    if (numCondInTransit === 'gt0' && inTransit <= 0) return false;
    if (numCondInTransit === 'eq0' && inTransit !== 0) return false;
    if (colFilterInTransit.length > 0 && !colFilterInTransit.includes(String(inTransit))) return false;

    // 6. True Net Shortage
    const shortage = Number(item.netShortage ?? 0);
    if (numCondShortage === 'gt0' && shortage <= 0) return false;
    if (numCondShortage === 'eq0' && shortage !== 0) return false;
    if (colFilterShortage.length > 0 && !colFilterShortage.includes(String(shortage))) return false;

    // 7. Preferred Supplier
    const vendorName = item.bestVendor?.vendorName || item.bestVendor?.name || 'No Quote';
    if (colFilterPreferredSupplier.length > 0 && !colFilterPreferredSupplier.includes(vendorName)) return false;

    // 8. Planning Remark
    const remark = item.materialPlanningStatus || (shortage === 0 ? 'Stock Covered' : 'Not Planned');
    if (colFilterPlanningRemark.length > 0 && !colFilterPlanningRemark.includes(remark)) return false;

    // 9. PO Number
    const poNum = item.poNumber || (Array.isArray(item.poNumbers) ? item.poNumbers[0] : '') || 'No PO';
    if (colFilterPONumber.length > 0 && !colFilterPONumber.includes(poNum)) return false;

    // 10. BOM Item Status
    const st = item.status || 'Pending';
    if (colFilterBOMStatus.length > 0 && !colFilterBOMStatus.includes(st)) return false;

    return true;
  };

  // Sort helper for items based on tableSortConfig
  const sortItems = (items: any[]) => {
    if (!tableSortConfig) return items;
    const { key, direction } = tableSortConfig;
    return [...items].sort((a, b) => {
      let valA: any;
      let valB: any;

      if (key === 'materialName') {
        valA = a.materialName || '';
        valB = b.materialName || '';
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (key === 'category') {
        valA = a.category || '';
        valB = b.category || '';
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (key === 'grossRequired') {
        valA = Number(a.grossRequired ?? a.totalRequired ?? a.requiredQuantity ?? 0);
        valB = Number(b.grossRequired ?? b.totalRequired ?? b.requiredQuantity ?? 0);
        return direction === 'asc' ? valA - valB : valB - valA;
      }
      if (key === 'currentPhysicalStock') {
        valA = Number(a.currentPhysicalStock ?? 0);
        valB = Number(b.currentPhysicalStock ?? 0);
        return direction === 'asc' ? valA - valB : valB - valA;
      }
      if (key === 'totalInTransitPO') {
        valA = Number(a.totalInTransitPO ?? 0);
        valB = Number(b.totalInTransitPO ?? 0);
        return direction === 'asc' ? valA - valB : valB - valA;
      }
      if (key === 'netShortage') {
        valA = Number(a.netShortage ?? 0);
        valB = Number(b.netShortage ?? 0);
        return direction === 'asc' ? valA - valB : valB - valA;
      }
      if (key === 'preferredSupplier') {
        valA = a.bestVendor?.vendorName || '';
        valB = b.bestVendor?.vendorName || '';
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (key === 'materialPlanningStatus') {
        valA = a.materialPlanningStatus || (Number(a.netShortage || 0) === 0 ? 'Stock Covered' : 'Not Planned');
        valB = b.materialPlanningStatus || (Number(b.netShortage || 0) === 0 ? 'Stock Covered' : 'Not Planned');
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (key === 'poNumber') {
        valA = a.poNumber || (Array.isArray(a.poNumbers) ? a.poNumbers[0] : '') || '';
        valB = b.poNumber || (Array.isArray(b.poNumbers) ? b.poNumbers[0] : '') || '';
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      if (key === 'status') {
        valA = a.status || 'Pending';
        valB = b.status || 'Pending';
        return direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return 0;
    });
  };

  const handleSortChange = (key: string, direction: 'asc' | 'desc') => {
    setTableSortConfig(prev => {
      if (prev && prev.key === key && prev.direction === direction) {
        return null;
      }
      return { key, direction };
    });
  };

  const isAnyExcelFilterActive = useMemo(() => {
    return (
      colFilterMaterialName.length > 0 ||
      colFilterCategory.length > 0 ||
      colFilterGrossRequired.length > 0 || numCondGrossRequired !== 'all' ||
      colFilterLiveStock.length > 0 || numCondLiveStock !== 'all' ||
      colFilterInTransit.length > 0 || numCondInTransit !== 'all' ||
      colFilterShortage.length > 0 || numCondShortage !== 'all' ||
      colFilterPreferredSupplier.length > 0 ||
      colFilterPlanningRemark.length > 0 ||
      colFilterPONumber.length > 0 ||
      colFilterBOMStatus.length > 0 ||
      Boolean(tableSortConfig)
    );
  }, [
    colFilterMaterialName, colFilterCategory,
    colFilterGrossRequired, numCondGrossRequired,
    colFilterLiveStock, numCondLiveStock,
    colFilterInTransit, numCondInTransit,
    colFilterShortage, numCondShortage,
    colFilterPreferredSupplier, colFilterPlanningRemark,
    colFilterPONumber, colFilterBOMStatus, tableSortConfig
  ]);

  const handleResetExcelFilters = () => {
    setColFilterMaterialName([]);
    setColFilterCategory([]);
    setColFilterGrossRequired([]);
    setNumCondGrossRequired('all');
    setColFilterLiveStock([]);
    setNumCondLiveStock('all');
    setColFilterInTransit([]);
    setNumCondInTransit('all');
    setColFilterShortage([]);
    setNumCondShortage('all');
    setColFilterPreferredSupplier([]);
    setColFilterPlanningRemark([]);
    setColFilterPONumber([]);
    setColFilterBOMStatus([]);
    setTableSortConfig(null);
  };

  const filteredConsolidatedList = useMemo(() => {
    const list = currentTypeList.filter((item: any) => {
      // 1. Search Query
      if (searchTerm && searchTerm.trim()) {
        const s = searchTerm.trim();
        const matchesSearch =
          isSpaceFreeMatch(item.materialName, s) ||
          isSpaceFreeMatch(item.description, s) ||
          isSpaceFreeMatch(item.materialCode, s) ||
          isSpaceFreeMatch(item.category, s) ||
          isSpaceFreeMatch(item.bestVendor?.vendorName, s) ||
          (Array.isArray(item.mrpSources) && item.mrpSources.some((src: any) =>
            isSpaceFreeMatch(src.mrpNumber, s) ||
            isSpaceFreeMatch(src.customerName, s) ||
            isSpaceFreeMatch(src.customerPoNumber, s)
          ));
        if (!matchesSearch) return false;
      }

      // 2. Shortages Toggle
      if (onlyShortages && item.netShortage <= 0) return false;
      
      // 3. Category Filter
      if (selectedCategoryFilter !== 'all' && item.category !== selectedCategoryFilter) return false;
      
      // 4. Vendor Filter
      if (selectedVendorFilter === 'preferred_only') {
        if (!item.bestVendor?.isPreferred) return false;
      } else if (selectedVendorFilter !== 'all') {
        const vId = item.bestVendor?.vendorId ? String(item.bestVendor.vendorId) : item.bestVendor?.vendorName;
        if (vId !== selectedVendorFilter) return false;
      }

      // 5. Plan Date Filter
      if (planDateFilter !== 'all' || planStartDate || planEndDate) {
        const rawPlanDate = item.latestPlanDate || item.mrpSources?.[0]?.planDate || item.mrpSources?.[0]?.createdAt;
        if (!matchDatePreset(rawPlanDate, planDateFilter, planStartDate, planEndDate)) return false;
      }

      // 6. Target Date Filter
      if (targetDateFilter !== 'all' || targetStartDate || targetEndDate) {
        const rawTargetDate = item.earliestTargetDate || item.mrpSources?.[0]?.targetDate;
        if (!matchDatePreset(rawTargetDate, targetDateFilter, targetStartDate, targetEndDate)) return false;
      }

      // 7. Customer Filter
      if (selectedCustomerFilter !== 'all') {
        const targetCust = selectedCustomerFilter.toLowerCase();
        const matchesCust =
          (Array.isArray(item.customerNames) && item.customerNames.some((c: string) => c.toLowerCase().includes(targetCust))) ||
          (Array.isArray(item.mrpSources) && item.mrpSources.some((src: any) => (src.customerName || '').toLowerCase().includes(targetCust)));
        if (!matchesCust) return false;
      }

      // 8. Material Planning Status Filter (Multi-select)
      if (selectedPlanningStatuses.length > 0) {
        const pStatus = item.materialPlanningStatus || (item.netShortage === 0 ? 'Stock Covered' : 'Not Planned');
        const matchesAny = selectedPlanningStatuses.some(st => {
          if (st === 'not_planned') return pStatus === 'Not Planned' || pStatus === 'Pending';
          if (st === 'in_purchase_bucket') return Boolean(item.purchaseBucket) || pStatus === 'In Purchase Bucket' || pStatus.includes('Converted');
          if (st === 'in_procurement') return ['PO Sent', 'Raised RFQ', 'PO In-Transit', 'Partially In-Transit'].includes(pStatus);
          if (st === 'stock_covered') return pStatus === 'Stock Covered' || item.netShortage === 0;
          if (st === 'completed') return pStatus === 'Completed';
          return false;
        });
        if (!matchesAny) return false;
      }

      // 9. Excel-Style Column Filters!
      if (!matchesExcelFilters(item)) return false;

      return true;
    });

    return sortItems(list);
  }, [
    currentTypeList,
    searchTerm,
    onlyShortages,
    selectedCategoryFilter,
    selectedVendorFilter,
    planDateFilter,
    planStartDate,
    planEndDate,
    targetDateFilter,
    targetStartDate,
    targetEndDate,
    selectedCustomerFilter,
    selectedPlanningStatuses,
    colFilterMaterialName,
    colFilterCategory,
    colFilterGrossRequired,
    numCondGrossRequired,
    colFilterLiveStock,
    numCondLiveStock,
    colFilterInTransit,
    numCondInTransit,
    colFilterShortage,
    numCondShortage,
    colFilterPreferredSupplier,
    colFilterPlanningRemark,
    colFilterBOMStatus,
    tableSortConfig
  ]);

  const isAnyFilterActive = useMemo(() => {
    return (
      selectedPlanningStatuses.length > 0 ||
      planDateFilter !== 'all' ||
      Boolean(planStartDate || planEndDate) ||
      targetDateFilter !== 'all' ||
      Boolean(targetStartDate || targetEndDate) ||
      selectedCustomerFilter !== 'all' ||
      selectedCategoryFilter !== 'all' ||
      selectedVendorFilter !== 'all' ||
      onlyShortages ||
      Boolean(searchTerm) ||
      isAnyExcelFilterActive
    );
  }, [
    selectedPlanningStatuses,
    planDateFilter, planStartDate, planEndDate,
    targetDateFilter, targetStartDate, targetEndDate,
    selectedCustomerFilter, selectedCategoryFilter, selectedVendorFilter,
    onlyShortages, searchTerm,
    isAnyExcelFilterActive
  ]);

  const handleResetAllFilters = () => {
    setSelectedPlanningStatuses([]);
    setPlanDateFilter('all');
    setPlanStartDate('');
    setPlanEndDate('');
    setTargetDateFilter('all');
    setTargetStartDate('');
    setTargetEndDate('');
    setSelectedCustomerFilter('all');
    setSelectedCategoryFilter('all');
    setSelectedVendorFilter('all');
    setOnlyShortages(false);
    setSearchTerm('');
    setSelectedKeys(new Set());
    handleResetExcelFilters();
  };

  // Selection toggle (Exclusively in Types Classification View)
  const toggleSelect = (key: string) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelectedKeys(next);
  };

  // Whether active view is showing purchase buckets (only for RM and BO)
  const isBucketSubView = (activeTypeTab === 'rm' || activeTypeTab === 'bo') && procurementSubView === 'purchase_buckets';

  // Derived purchase buckets from API data for RM or BO
  const currentBuckets = useMemo(() => {
    if (activeTypeTab === 'rm') {
      return data?.purchaseBuckets?.rmBuckets || [];
    }
    if (activeTypeTab === 'bo') {
      return data?.purchaseBuckets?.boBuckets || [];
    }
    return [];
  }, [data?.purchaseBuckets, activeTypeTab]);

  // Filtered purchase buckets according to search, vendor, and shortages
  const filteredBuckets = useMemo(() => {
    return currentBuckets.filter((bucket: any) => {
      if (searchTerm && searchTerm.trim()) {
        const s = searchTerm.trim();
        const match =
          isSpaceFreeMatch(bucket.targetPurchaseItemName, s) ||
          isSpaceFreeMatch(bucket.targetPurchaseItemDescription, s) ||
          isSpaceFreeMatch(bucket.targetPurchaseItemCategory, s) ||
          (bucket.sourceCutSizes && bucket.sourceCutSizes.some((cs: any) => 
            isSpaceFreeMatch(cs.sourceItemName, s) || 
            isSpaceFreeMatch(cs.sourceItemDescription, s)
          ));
        if (!match) return false;
      }
      if (selectedVendorFilter && selectedVendorFilter !== 'all') {
        if (selectedVendorFilter === 'preferred_only') {
          if (!bucket.bestVendor?.isPreferred) return false;
        } else {
          if (String(bucket.bestVendor?.vendorId) !== selectedVendorFilter) return false;
        }
      }
      if (onlyShortages && bucket.netShortage <= 0) {
        return false;
      }
      return true;
    });
  }, [currentBuckets, searchTerm, selectedVendorFilter, onlyShortages]);

  const [bucketPage, setBucketPage] = useState<number>(1);
  const [bucketPageSize, setBucketPageSize] = useState<number>(50);
  const [matPage, setMatPage] = useState<number>(1);
  const [matPageSize, setMatPageSize] = useState<number>(50);

  useEffect(() => {
    setBucketPage(1);
  }, [filteredBuckets.length, bucketPageSize]);

  useEffect(() => {
    setMatPage(1);
  }, [filteredConsolidatedList.length, matPageSize]);

  const paginatedBuckets = useMemo(() => {
    if (bucketPageSize <= 0) return filteredBuckets;
    const start = (bucketPage - 1) * bucketPageSize;
    return filteredBuckets.slice(start, start + bucketPageSize);
  }, [filteredBuckets, bucketPage, bucketPageSize]);

  const paginatedConsolidatedList = useMemo(() => {
    if (matPageSize <= 0) return filteredConsolidatedList;
    const start = (matPage - 1) * matPageSize;
    return filteredConsolidatedList.slice(start, start + matPageSize);
  }, [filteredConsolidatedList, matPage, matPageSize]);

  const toggleSelectAll = () => {
    if (isBucketSubView) {
      if (selectedKeys.size === filteredBuckets.length && filteredBuckets.length > 0) {
        setSelectedKeys(new Set());
      } else {
        setSelectedKeys(new Set(filteredBuckets.map((b: any, bIdx: number) => b.bucketKey || `bucket_${b.targetPurchaseItemId || bIdx}`)));
      }
      return;
    }

    if (selectedKeys.size === filteredConsolidatedList.length && filteredConsolidatedList.length > 0) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filteredConsolidatedList.map((i: any, idx: number) => i.materialKey || i.materialId || i._id || `mat_row_${idx}`)));
    }
  };

  const toggleExpandNode = (nodeKey: string) => {
    const next = new Set(expandedNodes);
    if (next.has(nodeKey)) next.delete(nodeKey);
    else next.add(nodeKey);
    setExpandedNodes(next);
  };

  // Reusable Dual-Unit Display Helper Function
  const renderDualUnitQty = (
    qty: number,
    primaryUnit: string = 'PCS',
    item?: any,
    options?: {
      align?: 'center' | 'left' | 'right';
      isShortage?: boolean;
      isInTransit?: boolean;
      isPerFG?: boolean;
      fontClass?: string;
    }
  ) => {
    const isDual = Boolean(item?.hasSecondaryUnit && item?.secondaryUnit && Number(item?.conversionFactor) > 0);
    const convFactor = Number(item?.conversionFactor) || 1;
    const cleanPrimaryQty = parseFloat((Number(qty) || 0).toFixed(2));
    const secondaryQty = isDual
      ? Math.round(cleanPrimaryQty * convFactor)
      : null;

    const alignClass = 
      options?.align === 'left' ? 'items-start text-left' :
      options?.align === 'right' ? 'items-end text-right' :
      'items-center text-center';

    if (options?.isShortage) {
      if (qty <= 0) {
        return (
          <div className="flex flex-col items-center">
            <span className="text-emerald-600 font-bold text-[11px]">Covered</span>
          </div>
        );
      }
      return (
        <div className="flex flex-col items-center">
          <span className="font-black text-rose-600 bg-rose-50 dark:bg-rose-950/80 px-2 py-0.5 rounded text-[11px] whitespace-nowrap">
            {cleanPrimaryQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} {primaryUnit}
          </span>
          {isDual && secondaryQty !== null && (
            <span className="text-[10px] font-semibold text-rose-500/90 dark:text-rose-400 mt-0.5 whitespace-nowrap">
              ({secondaryQty.toLocaleString('en-IN')} {item.secondaryUnit})
            </span>
          )}
        </div>
      );
    }

    if (options?.isInTransit) {
      if (qty <= 0) {
        return <span className="text-slate-300">-</span>;
      }
      return (
        <div className="flex flex-col items-center">
          <span className="font-bold text-blue-600 bg-blue-50 dark:bg-blue-950/80 px-1.5 py-0.5 rounded text-[10px] whitespace-nowrap">
            {cleanPrimaryQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} {primaryUnit}
          </span>
          {isDual && secondaryQty !== null && (
            <span className="text-[9px] font-semibold text-blue-500/90 dark:text-blue-400 mt-0.5 whitespace-nowrap">
              ({secondaryQty.toLocaleString('en-IN')} {item.secondaryUnit})
            </span>
          )}
        </div>
      );
    }

    const defaultFont = options?.fontClass || 'font-bold text-slate-800 dark:text-slate-200';

    return (
      <div className={`flex flex-col ${alignClass}`}>
        <span className={`${defaultFont} whitespace-nowrap`}>
          {cleanPrimaryQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} {primaryUnit}
        </span>
        {isDual && secondaryQty !== null && (
          <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 mt-0.5 whitespace-nowrap">
            ({secondaryQty.toLocaleString('en-IN')} {item.secondaryUnit})
          </span>
        )}
      </div>
    );
  };

  const selectedItems = useMemo(() => {
    if (isBucketSubView) {
      return filteredBuckets
        .filter((b: any, bIdx: number) => {
          const bKey = b.bucketKey || `bucket_${b.targetPurchaseItemId || bIdx}`;
          return selectedKeys.has(bKey);
        })
        .map((b: any, bIdx: number) => {
          const bKey = b.bucketKey || `bucket_${b.targetPurchaseItemId || bIdx}`;
          const cutSizes = b.sourceCutSizes || b.mappedItems || [];
          const cutSizeNames = cutSizes.map((cs: any) => `${cs.sourceItemName} (${cs.grossRequired} ${b.unit})`).join(', ') || '';
          const bName = b.targetPurchaseItemName || b.materialName || 'Commercial Purchase Item';
          const bDesc = b.targetPurchaseItemDescription || b.description || '';
          const bCat = b.targetPurchaseItemCategory || b.category || '';
          return {
            materialId: b.targetPurchaseItemId || b.materialId,
            materialKey: bKey,
            materialName: bName,
            materialCode: b.targetPurchaseItemCode || b.materialCode || '',
            description: bDesc,
            category: bCat,
            itemType: activeTypeTab,
            unit: b.unit,
            hasSecondaryUnit: Boolean(b.hasSecondaryUnit && b.secondaryUnit),
            secondaryUnit: b.secondaryUnit || '',
            conversionFactor: Number(b.conversionFactor) || 1,
            grossRequired: b.grossRequired,
            secondaryGrossRequired: b.secondaryGrossRequired,
            currentPhysicalStock: b.currentPhysicalStock,
            secondaryCurrentPhysicalStock: b.secondaryCurrentPhysicalStock,
            totalInTransitPO: b.totalInTransitPO,
            secondaryTotalInTransitPO: b.secondaryTotalInTransitPO,
            netShortage: b.netShortage,
            secondaryNetShortage: b.secondaryNetShortage,
            bestVendor: b.bestVendor,
            isBucket: true,
            sourceCutSizes: cutSizes,
            mrpSources: b.mrpSources,
            customPoDescription: `Purchase Bucket: ${bName}. Consolidated for ${cutSizes.length} cut size(s): ${cutSizeNames}`
          };
        });
    }
    return filteredConsolidatedList.filter((item: any, idx: number) => {
      const rowKey = item.materialKey || item.materialId || item._id || `mat_row_${idx}`;
      return selectedKeys.has(rowKey);
    });
  }, [isBucketSubView, filteredBuckets, filteredConsolidatedList, selectedKeys, activeTypeTab]);

  // PDF Export for Multi-Level Nested BOM Tree
  const handleExportBOMPDF = () => {
    if (!selectedPlan) return;
    generateNestedBOMPDF({
      mrpNumber: selectedPlan.mrpNumber,
      customerName: selectedPlan.customerName,
      customerPoNumber: selectedPlan.customerPoNumber,
      targetDate: selectedPlan.targetDate,
      status: selectedPlan.status,
      fgItems: selectedPlan.fgItems || [],
      companyInfo
    });
  };

  // Excel Export for Nested Multi-Level BOM Tree & Type Classification (RM, BO, Components)
  const handleExportBOMExcel = () => {
    if (!selectedPlan) return;
    generateNestedBOMExcel({
      plan: selectedPlan,
      nestedMaterials: allPlanNestedMaterials,
      classifiedLists: classifiedLists
    });
  };

  // Excel Export for Active Type Classification Tab (Filtered & Respects Checkbox Selection)
  const handleExportCurrentTypeExcel = () => {
    if (isBucketSubView) {
      if (filteredBuckets.length === 0) {
        Swal.fire('No Data to Export', 'There are no purchase buckets matching the active filters to export.', 'info');
        return;
      }

      const hasSelection = selectedKeys.size > 0;
      const targetBuckets = hasSelection
        ? filteredBuckets.filter((b: any, bIdx: number) => {
            const bKey = b.bucketKey || `bucket_${b.targetPurchaseItemId || bIdx}`;
            return selectedKeys.has(bKey);
          })
        : filteredBuckets;

      if (hasSelection && targetBuckets.length === 0) {
        Swal.fire('No Matching Selection', 'None of the selected items match the current bucket view.', 'info');
        return;
      }

      generateTypeClassificationExcel({
        plan: selectedPlan,
        activeTypeTab,
        isBucketView: true,
        buckets: targetBuckets,
        isSubsetSelected: hasSelection
      });
      return;
    }

    if (filteredConsolidatedList.length === 0) {
      Swal.fire('No Data to Export', `There are no ${activeTypeTab.toUpperCase()} items matching the active filters to export.`, 'info');
      return;
    }

    const hasSelection = selectedKeys.size > 0;
    const targetItems = hasSelection
      ? filteredConsolidatedList.filter((item: any, idx: number) => {
          const rowKey = item.materialKey || item.materialId || item._id || `mat_row_${idx}`;
          return selectedKeys.has(rowKey);
        })
      : filteredConsolidatedList;

    if (hasSelection && targetItems.length === 0) {
      Swal.fire('No Matching Selection', `None of the selected items are present in the ${activeTypeTab.toUpperCase()} table.`, 'info');
      return;
    }

    generateTypeClassificationExcel({
      plan: selectedPlan,
      activeTypeTab,
      isBucketView: false,
      items: targetItems,
      isSubsetSelected: hasSelection
    });
  };

  // Open Manual Outward PO Modal prefilled with selected items
  const handleOpenManualPO = async () => {
    if (selectedItems.length === 0) {
      Swal.fire('No Items Selected', 'Please select items to create an Outward Purchase Order.', 'info');
      return;
    }

    // Budget Guard Check
    if (selectedPlan && selectedPlan.targetExpense > 0) {
      const estimatedItemsCost = selectedItems.reduce((sum: number, it: any) => {
        const qty = Number(it.netShortage || it.requiredQuantity || it.grossRequired) || 1;
        const rate = Number(it.bestVendor?.rate || it.estimatedRate || 0);
        return sum + (qty * rate);
      }, 0);

      const currentCommitted = Number(selectedPlan.committedExpense || 0);
      const targetExpense = Number(selectedPlan.targetExpense || 0);
      const projectedTotal = currentCommitted + estimatedItemsCost;

      if (projectedTotal > targetExpense) {
        const overrun = projectedTotal - targetExpense;
        const result = await Swal.fire({
          title: '🚨 Budget Overrun Alert',
          html: `
            <div class="text-left text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p>Creating this Purchase Order (est. <b>₹${Math.round(estimatedItemsCost).toLocaleString('en-IN')}</b>) will cause total procurement commitments for MRP <b>${selectedPlan.mrpNumber}</b> to reach <b>₹${Math.round(projectedTotal).toLocaleString('en-IN')}</b>.</p>
              <div class="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200">
                <div><b>Target Budget Ceiling:</b> ₹${targetExpense.toLocaleString('en-IN')}</div>
                <div><b>Current Committed POs:</b> ₹${currentCommitted.toLocaleString('en-IN')}</div>
                <div><b>Projected Overrun:</b> ₹${Math.round(overrun).toLocaleString('en-IN')} (${Math.round((projectedTotal / targetExpense) * 100)}% of budget ceiling)</div>
              </div>
              <p class="font-medium">Do you wish to proceed with raising this Purchase Order anyway?</p>
            </div>
          `,
          icon: 'warning',
          showCancelButton: true,
          confirmButtonColor: '#e11d48',
          confirmButtonText: 'Yes, Proceed Anyway',
          cancelButtonText: 'Cancel & Review'
        });

        if (!result.isConfirmed) {
          return;
        }
      }
    }

    if (onOpenPoModal) {
      const poItems = selectedItems.map((it: any) => {
        const qty = Number(it.netShortage || it.requiredQuantity || it.grossRequired) || 1;
        const rate = Number(it.bestVendor?.rate || it.estimatedRate || 0);
        const lineSub = qty * rate; // pure amount without tax

        // Resolve itemType
        let resolvedItemType: 'rm' | 'bo' | 'consumable' = 'rm';
        const rawType = (it.itemType || '').toLowerCase();
        if (rawType.includes('bo') || rawType.includes('bought')) {
          resolvedItemType = 'bo';
        } else if (rawType.includes('consumable')) {
          resolvedItemType = 'consumable';
        }

        const isDual = Boolean(it.hasSecondaryUnit && it.secondaryUnit);
        const convFactor = Number(it.conversionFactor) || 1;
        const secQty = isDual ? (Number(it.secondaryNetShortage || it.secondaryGrossRequired) || Math.round(qty * convFactor)) : undefined;

        return {
          material: it.materialId || '',
          materialName: it.materialName,
          materialCode: it.materialCode || '',
          itemType: resolvedItemType,
          category: it.category || '',
          quantity: qty,
          unit: it.unit || (resolvedItemType === 'rm' ? 'KG' : 'PCS'),
          hasSecondaryUnit: isDual,
          secondaryUnit: it.secondaryUnit || '',
          conversionFactor: convFactor,
          secondaryQuantity: secQty,
          rate: rate,
          amount: lineSub,
          description: it.customPoDescription || it.description || `MRP Requirement for ${it.mrpSources?.map((s: any) => s.mrpNumber).join(', ') || it.parentMRP || selectedPlan?.mrpNumber || 'MRP'}`,
          isBucket: Boolean(it.isBucket),
          sourceCutSizes: it.sourceCutSizes || []
        };
      });

      const targetVendorId = (selectedVendorFilter && selectedVendorFilter !== 'all' && selectedVendorFilter !== 'preferred_only')
        ? selectedVendorFilter
        : (selectedItems.find((i: any) => i.bestVendor?.vendorId)?.bestVendor?.vendorId || '');

      onOpenPoModal({
        vendor: targetVendorId,
        items: poItems,
        mrpPlanId: selectedPlan?._id,
        mrpNumber: selectedPlan?.mrpNumber,
        selectedItemKeys: selectedItems.map((i: any) => i.materialKey),
        remarks: `Generated from MRP Procurement Workbench (${selectedPlan?.mrpNumber || 'MRP'}${selectedCategoryFilter !== 'all' ? ` - ${selectedCategoryFilter}` : ''})`
      });
    }
  };

  // 1-Click Auto PO generation
  const handleBulkGeneratePO = async () => {
    if (selectedItems.length === 0) {
      Swal.fire('No Items Selected', 'Please select material shortages to generate Purchase Orders.', 'info');
      return;
    }

    const unassigned = selectedItems.filter((i: any) => !i.bestVendor?.vendorId);
    if (unassigned.length > 0) {
      const result = await Swal.fire({
        title: 'Preferred Vendor Not Mapped',
        html: `<p class="text-xs text-slate-600 dark:text-slate-300"><b>${unassigned.length}</b> selected item(s) do not have a preferred vendor in price lists.<br/><br/>Would you like to open the <b>Outward PO Form</b> to select vendors manually, or create an <b>RFQ</b>?</p>`,
        icon: 'info',
        showCancelButton: true,
        showDenyButton: true,
        confirmButtonColor: '#059669',
        denyButtonColor: '#4f46e5',
        confirmButtonText: '📝 Open Outward PO Form',
        denyButtonText: '📑 Create Outward RFQ',
        cancelButtonText: 'Cancel'
      });

      if (result.isConfirmed) {
        handleOpenManualPO();
        return;
      } else if (result.isDenied) {
        handleCreateRFQ();
        return;
      } else {
        return;
      }
    }

    // Budget Guard Check for Bulk Generate
    if (selectedPlan && selectedPlan.targetExpense > 0) {
      const estimatedItemsCost = selectedItems.reduce((sum: number, it: any) => {
        const qty = Number(it.netShortage || it.requiredQuantity || it.grossRequired) || 1;
        const rate = Number(it.bestVendor?.rate || it.estimatedRate || 0);
        return sum + (qty * rate);
      }, 0);

      const currentCommitted = Number(selectedPlan.committedExpense || 0);
      const targetExpense = Number(selectedPlan.targetExpense || 0);
      const projectedTotal = currentCommitted + estimatedItemsCost;

      if (projectedTotal > targetExpense) {
        const overrun = projectedTotal - targetExpense;
        const result = await Swal.fire({
          title: '🚨 Budget Overrun Alert',
          html: `
            <div class="text-left text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p>Bulk generating these Purchase Orders (est. <b>₹${Math.round(estimatedItemsCost).toLocaleString('en-IN')}</b>) will cause commitments for MRP <b>${selectedPlan.mrpNumber}</b> to reach <b>₹${Math.round(projectedTotal).toLocaleString('en-IN')}</b>.</p>
              <div class="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200">
                <div><b>Target Budget Ceiling:</b> ₹${targetExpense.toLocaleString('en-IN')}</div>
                <div><b>Projected Overrun:</b> ₹${Math.round(overrun).toLocaleString('en-IN')} (${Math.round((projectedTotal / targetExpense) * 100)}% of budget ceiling)</div>
              </div>
              <p class="font-medium">Do you wish to proceed with generating these POs?</p>
            </div>
          `,
          icon: 'warning',
          showCancelButton: true,
          confirmButtonColor: '#e11d48',
          confirmButtonText: 'Yes, Proceed Anyway',
          cancelButtonText: 'Cancel'
        });

        if (!result.isConfirmed) {
          return;
        }
      }
    }

    const confirm = await Swal.fire({
      title: 'Generate Consolidated POs?',
      html: `Generate Purchase Orders for <b>${selectedItems.length}</b> shortage item(s) grouped by preferred suppliers.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      confirmButtonText: '⚡ Generate POs'
    });

    if (!confirm.isConfirmed) return;

    setSubmittingPO(true);
    try {
      const payload = {
        mrpPlanId: selectedPlan?._id,
        mrpNumber: selectedPlan?.mrpNumber,
        items: selectedItems.map((it: any) => ({
          materialId: it.materialId || it._id || it.material?._id,
          materialName: it.materialName,
          materialCode: it.materialCode,
          itemType: (it.itemType || 'rm').toLowerCase(),
          orderQuantity: it.netShortage || it.requiredQuantity,
          unit: it.unit,
          hasSecondaryUnit: Boolean(it.hasSecondaryUnit && it.secondaryUnit),
          secondaryUnit: it.secondaryUnit || '',
          conversionFactor: Number(it.conversionFactor) || 1,
          secondaryQuantity: it.hasSecondaryUnit ? (Number(it.secondaryNetShortage) || Math.round((it.netShortage || it.requiredQuantity) * (Number(it.conversionFactor) || 1))) : undefined,
          rate: it.bestVendor?.rate || it.estimatedRate || 0,
          vendorId: it.bestVendor?.vendorId,
          sourceMRPs: it.mrpSources?.map((s: any) => s.mrpNumber) || [it.parentMRP || selectedPlan?.mrpNumber].filter(Boolean),
          mrpSources: it.mrpSources || (selectedPlan ? [{ mrpId: selectedPlan._id, mrpNumber: selectedPlan.mrpNumber }] : []),
          sourceCutSizes: it.sourceCutSizes || []
        }))
      };

      const res = await apiPost('/api/purchase/mrp/bulk-generate-po', payload, token);

      // After PO generation, update statuses for bucket items and their cut sizes with the generated PO number
      const createdPOs = res?.data?.purchaseOrders || [];
      const createdPoNums = createdPOs.map((p: any) => p.poNumber).filter(Boolean);
      const mainPoNum = createdPoNums[0] || "";

      try {
        const statusPayload = {
          planId: selectedPlan?._id,
          mrpNumber: selectedPlan?.mrpNumber,
          items: selectedItems.map((it: any) => ({
            planId: selectedPlan?._id || it.planId || it.mrpSources?.[0]?.mrpId,
            mrpNumber: selectedPlan?.mrpNumber || it.mrpNumber || it.mrpSources?.[0]?.mrpNumber,
            materialName: it.materialName,
            materialCode: it.materialCode,
            sourceCutSizes: it.sourceCutSizes || [],
            status: 'PO Raised',
            poNumber: mainPoNum
          })),
          status: 'PO Raised',
          poNumber: mainPoNum
        };
        if (selectedPlan?._id) {
          await apiPut(`/api/purchase/mrp/plan/${selectedPlan._id}/item-status`, statusPayload, token);
        } else {
          await apiPut('/api/purchase/mrp/update-item-status', statusPayload, token);
        }
      } catch (statusErr) {
        console.warn('Could not update MRP item statuses after auto PO:', statusErr);
      }

      Swal.fire({
        icon: 'success',
        title: 'Purchase Orders Created!',
        html: `Successfully created <b>${createdPOs.length || 1}</b> Purchase Order(s).<br/>${createdPoNums.length > 0 ? `<span class="font-mono text-xs text-emerald-700 font-bold">${createdPoNums.join(', ')}</span>` : ''}`,
        timer: 3500
      });

      setSelectedKeys(new Set());
      if (selectedPlan) {
        fetchWorkbenchData(selectedPlan._id);
      } else {
        fetchWorkbenchData();
      }
      if (onRefreshPlans) onRefreshPlans();
    } catch (err: any) {
      Swal.fire('Error', err.message || 'Failed to generate Purchase Orders', 'error');
    } finally {
      setSubmittingPO(false);
    }
  };

  // 1-Click RFQ generation
  const handleCreateRFQ = () => {
    if (selectedItems.length === 0) {
      Swal.fire('No Items Selected', 'Please select material shortages to create an RFQ.', 'info');
      return;
    }

    if (onOpenRfqModal) {
      const rfqItems = selectedItems.map((it: any) => {
        const rawType = String(it.itemType || it.category || 'rm').toLowerCase();
        const resolvedItemType = rawType.includes('bo') || rawType.includes('bought')
          ? 'bo'
          : rawType.includes('consumable')
          ? 'consumable'
          : 'rm';
        const qty = Number(it.netShortage || it.requiredQuantity || it.grossRequired) || 1;
        const hasSec = Boolean(it.hasSecondaryUnit && it.secondaryUnit);
        const convFactor = Number(it.conversionFactor) || 1;
        const cleanDesc = String(it.description || it.descriptions || it.customPoDescription || '').trim();
        return {
          planId: selectedPlan?._id || it.planId || it.mrpSources?.[0]?.mrpId,
          sourceMRP: selectedPlan?.mrpNumber || it.parentMRP || it.mrpSources?.[0]?.mrpNumber || '',
          materialId: it.materialId || it.material || '',
          materialName: it.materialName,
          materialCode: it.materialCode,
          category: it.category,
          itemType: resolvedItemType,
          quantity: qty,
          requiredQuantity: qty,
          currentStock: it.currentPhysicalStock,
          shortage: qty,
          unit: it.unit || 'PCS',
          hasSecondaryUnit: hasSec,
          secondaryUnit: it.secondaryUnit || '',
          conversionFactor: convFactor,
          secondaryQuantity: hasSec ? (Number(it.secondaryNetShortage || it.secondaryGrossRequired) || Number((qty * convFactor).toFixed(4))) : undefined,
          rateUnit: 'primary' as const,
          description: cleanDesc,
          isBucket: Boolean(it.isBucket),
          sourceCutSizes: it.sourceCutSizes || [],
          mrpSources: it.mrpSources || []
        };
      });
      onOpenRfqModal(rfqItems);
    }
  };

  // 1-Click Send to PPC Intake Bucket (for Components, Sub-Assemblies, Assemblies)
  const handleSendToPPC = async () => {
    if (selectedItems.length === 0) {
      Swal.fire('No Items Selected', 'Please select components or assemblies to send to PPC Order Intake.', 'info');
      return;
    }

    const confirm = await Swal.fire({
      title: 'Send to PPC Intake Bucket?',
      html: `Dispatch <b>${selectedItems.length}</b> component/assembly item(s) to <b>PPC Order Intake</b> for in-house shopfloor manufacturing and route card scheduling.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#7c3aed',
      confirmButtonText: '🏭 ⚡ Yes, Send to PPC'
    });

    if (!confirm.isConfirmed) return;

    setSubmittingPPC(true);
    try {
      const payload = {
        mrpPlanId: selectedPlan?._id,
        mrpNumber: selectedPlan?.mrpNumber,
        customerName: selectedPlan?.customerName,
        customerPoNumber: selectedPlan?.customerPoNumber,
        items: selectedItems.map((it: any) => ({
          materialName: it.materialName,
          materialCode: it.materialCode,
          itemType: it.itemType,
          quantity: it.netShortage || it.requiredQuantity,
          unit: it.unit,
          targetDate: selectedPlan?.targetDate
        }))
      };

      const res = await apiPost('/api/purchase/mrp/send-to-ppc', payload, token);
      Swal.fire({
        icon: 'success',
        title: 'Sent to PPC Intake Bucket!',
        text: res.message || `Dispatched to PPC Order Intake for shopfloor routing.`,
        timer: 3000
      });

      setSelectedKeys(new Set());
    } catch (err: any) {
      Swal.fire('Error', err.message || 'Failed to dispatch to PPC', 'error');
    } finally {
      setSubmittingPPC(false);
    }
  };

  // Manual Status Update (Single or Bulk) — works with both cut-size items and bucket items, even without a selectedPlan
  const handleUpdateItemStatus = async (newStatus: string, specificItem?: any) => {
    const targetItems = specificItem ? [specificItem] : selectedItems;
    if (targetItems.length === 0) {
      Swal.fire('No Items Selected', 'Please select items to update status.', 'info');
      return;
    }

    try {
      if (selectedPlan) {
        // Single-plan mode: update specifically this plan
        const payload = {
          planId: selectedPlan._id,
          mrpNumber: selectedPlan.mrpNumber,
          items: targetItems.map((i: any) => ({
            planId: selectedPlan._id,
            mrpNumber: selectedPlan.mrpNumber,
            materialKey: i.materialKey,
            materialName: i.materialName,
            materialCode: i.materialCode,
            sourceCutSizes: i.sourceCutSizes || [],
            status: newStatus
          })),
          status: newStatus
        };
        await apiPut(`/api/purchase/mrp/plan/${selectedPlan._id}/item-status`, payload, token);
      } else {
        // Multi-plan / all-plans mode: update via the cross-plan endpoint with per-item plan tagging
        const payload = {
          items: targetItems.map((i: any) => ({
            planId: i.planId || i.mrpSources?.[0]?.mrpId,
            mrpNumber: i.mrpNumber || i.mrpSources?.[0]?.mrpNumber,
            materialName: i.materialName,
            materialCode: i.materialCode,
            sourceCutSizes: i.sourceCutSizes || [],
            status: newStatus
          })),
          status: newStatus
        };
        await apiPut('/api/purchase/mrp/update-item-status', payload, token);
      }
      
      // Optimistic update: classifiedLists
      const updateList = (list: any[]) =>
        (list || []).map((item: any) => {
          const isMatch = targetItems.some((ti: any) => ti.materialKey === item.materialKey);
          return isMatch ? { ...item, status: newStatus } : item;
        });

      // Optimistic update: purchaseBuckets
      const updateBuckets = (buckets: any[]) =>
        (buckets || []).map((b: any) => {
          const bKey = b.bucketKey || `bucket_${b.targetPurchaseItemId}`;
          const isDirectMatch = targetItems.some((ti: any) => ti.materialKey === bKey || ti.materialKey === b.bucketKey || (ti.materialName && ti.materialName === b.targetPurchaseItemName));
          const hasContainedMatch = (b.sourceCutSizes || []).some((cs: any) =>
            targetItems.some((ti: any) => ti.materialKey === cs.materialKey || ti.materialName === cs.sourceItemName || ti.materialName === cs.materialName)
          );
          if (isDirectMatch) {
            const updatedSources = (b.sourceCutSizes || []).map((cs: any) => ({ ...cs, status: newStatus }));
            return { ...b, status: newStatus, sourceCutSizes: updatedSources };
          }
          if (hasContainedMatch) {
            const updatedSources = (b.sourceCutSizes || []).map((cs: any) => {
              const matched = targetItems.some((ti: any) => ti.materialKey === cs.materialKey || ti.materialName === cs.sourceItemName || ti.materialName === cs.materialName);
              return matched ? { ...cs, status: newStatus } : cs;
            });
            return { ...b, sourceCutSizes: updatedSources };
          }
          return b;
        });

      setData((prev: any) => ({
        ...prev,
        classifiedLists: {
          rmList: updateList(prev?.classifiedLists?.rmList),
          boList: updateList(prev?.classifiedLists?.boList),
          componentList: updateList(prev?.classifiedLists?.componentList),
          subAssemblyList: updateList(prev?.classifiedLists?.subAssemblyList),
          assemblyList: updateList(prev?.classifiedLists?.assemblyList)
        },
        purchaseBuckets: {
          rmBuckets: updateBuckets(prev?.purchaseBuckets?.rmBuckets),
          boBuckets: updateBuckets(prev?.purchaseBuckets?.boBuckets)
        }
      }));

      Swal.fire({
        toast: true,
        position: 'top-end',
        icon: 'success',
        title: `Status: "${newStatus}"`,
        showConfirmButton: false,
        timer: 2000
      });

      if (!specificItem) setSelectedKeys(new Set());
    } catch (err: any) {
      Swal.fire('Error', err.message || 'Failed to update item status', 'error');
    }
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'Raised RFQ':
      case 'RFQ Raised':
        return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300';
      case 'PO Sent':
      case 'PO Raised':
        return 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-300';
      case 'Material Received':
        return 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border-teal-300';
      case 'Issued for Production':
        return 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border-purple-300';
      case 'Completed':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300';
      case 'Pending':
      default:
        return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300';
    }
  };

  const handleSelectPlan = (plan: any) => {
    setSelectedPlan(plan);
    setSelectedKeys(new Set());
    fetchWorkbenchData(plan._id);
  };

  const handleBackToList = () => {
    setSelectedPlan(null);
    setSelectedKeys(new Set());
    fetchWorkbenchData();
  };

  const [syncingBOM, setSyncingBOM] = useState(false);

  const handleSyncBOM = async () => {
    if (!selectedPlan?._id) return;
    try {
      setSyncingBOM(true);
      const res = await apiPost(`/api/purchase/mrp/plan/${selectedPlan._id}/sync-bom`, {}, token);
      if (res?.success && res?.mrpPlan) {
        Swal.fire({
          icon: 'success',
          title: 'Plan Synchronized',
          text: `MRP Plan ${selectedPlan.mrpNumber} synchronized with latest BOM, Customer PO quantities & prices, and Sales Price Lists.`,
          timer: 2000,
          showConfirmButton: false
        });
        setSelectedPlan(res.mrpPlan);
        await fetchWorkbenchData(res.mrpPlan._id);
        if (onRefreshPlans) onRefreshPlans();
      } else {
        throw new Error(res?.message || 'Sync failed');
      }
    } catch (err: any) {
      Swal.fire('Sync Error', err.message || 'Failed to sync latest BOM', 'error');
    } finally {
      setSyncingBOM(false);
    }
  };

  // Is active tab eligible for PPC dispatch
  const isPpcEligibleTab = activeTypeTab === 'component' || activeTypeTab === 'subassembly' || activeTypeTab === 'assembly';

  // Render Consolidated Types Classification View (Reusable for Single Plan and All Active Plans Consolidated)
  const renderTypesClassificationView = (isConsolidated: boolean = false) => (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-2">
      {/* Type Switcher Pills with Arrow Controls & Smooth Touch Scroll (PINNED) */}
      <div className="shrink-0 relative flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200/80 dark:border-slate-700/60 shadow-2xs">
        {/* Left Scroll Chevron */}
        <button
          type="button"
          onClick={() => scrollTypeTabs('left')}
          className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          title="Scroll tabs left"
          aria-label="Scroll tabs left"
        >
          <ChevronLeft size={15} />
        </button>

        {/* Scrollable Tab Strip with Touch Pan & No Clipping */}
        <div
          ref={typeTabsRef}
          className="flex items-center gap-1 overflow-x-auto scroll-smooth touch-pan-x min-w-0 flex-1 py-0.5 px-1 no-scrollbar"
        >
          <button
            type="button"
            onClick={() => {
              setActiveTypeTab('rm');
              setSelectedCategoryFilter('all');
              setSelectedVendorFilter('all');
              setSelectedKeys(new Set());
            }}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold ${
              activeTypeTab === 'rm'
                ? 'bg-white dark:bg-slate-900 text-cyan-600 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Package size={13} />
            <span>🔩 Raw Materials</span>
            <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
              activeTypeTab === 'rm' ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}>
              {classifiedLists.rmList?.length || 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTypeTab('bo');
              setSelectedCategoryFilter('all');
              setSelectedVendorFilter('all');
              setSelectedKeys(new Set());
            }}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold ${
              activeTypeTab === 'bo'
                ? 'bg-white dark:bg-slate-900 text-blue-600 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Boxes size={13} />
            <span>📦 Bought Out Items</span>
            <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
              activeTypeTab === 'bo' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}>
              {classifiedLists.boList?.length || 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTypeTab('component');
              setSelectedCategoryFilter('all');
              setSelectedVendorFilter('all');
              setSelectedKeys(new Set());
            }}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold ${
              activeTypeTab === 'component'
                ? 'bg-white dark:bg-slate-900 text-purple-600 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Factory size={13} />
            <span>⚙️ Components</span>
            <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
              activeTypeTab === 'component' ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}>
              {classifiedLists.componentList?.length || 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTypeTab('subassembly');
              setSelectedCategoryFilter('all');
              setSelectedVendorFilter('all');
              setSelectedKeys(new Set());
            }}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold ${
              activeTypeTab === 'subassembly'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <GitBranch size={13} />
            <span>🧩 Sub-Assemblies</span>
            <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
              activeTypeTab === 'subassembly' ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}>
              {classifiedLists.subAssemblyList?.length || 0}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTypeTab('assembly');
              setSelectedCategoryFilter('all');
              setSelectedVendorFilter('all');
              setSelectedKeys(new Set());
            }}
            className={`px-3 py-1.5 rounded-lg whitespace-nowrap shrink-0 transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold ${
              activeTypeTab === 'assembly'
                ? 'bg-white dark:bg-slate-900 text-emerald-600 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CheckCircle2 size={13} />
            <span>🏆 Assemblies</span>
            <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
              activeTypeTab === 'assembly' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
            }`}>
              {classifiedLists.assemblyList?.length || 0}
            </span>
          </button>
        </div>

        {/* Right Scroll Chevron */}
        <button
          type="button"
          onClick={() => scrollTypeTabs('right')}
          className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
          title="Scroll tabs right"
          aria-label="Scroll tabs right"
        >
          <ChevronRight size={15} />
        </button>
      </div>

      {/* Sub-view Switcher for RM / BO: [📋 Cut Sizes / BOM Items] vs [📦 Purchase Buckets] (PINNED) */}
      {(activeTypeTab === 'rm' || activeTypeTab === 'bo') && (
        <div className="shrink-0 flex items-center justify-between flex-wrap gap-2 px-1">
          <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700/60 shadow-2xs">
            <button
              type="button"
              onClick={() => {
                setProcurementSubView('cut_sizes');
                setSelectedKeys(new Set());
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                procurementSubView === 'cut_sizes'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <span>📋 BOM Cut Sizes</span>
              <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                procurementSubView === 'cut_sizes' ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200' : 'bg-slate-200/60 dark:bg-slate-700/60 text-slate-500'
              }`}>
                {currentTypeList.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setProcurementSubView('purchase_buckets');
                setSelectedKeys(new Set());
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                procurementSubView === 'purchase_buckets'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'text-slate-500 hover:text-cyan-600 dark:hover:text-cyan-400'
              }`}
              title="View consolidated commercial purchasable items"
            >
              <Boxes size={13} />
              <span>📦 Consolidated Purchase Buckets</span>
              <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                procurementSubView === 'purchase_buckets' ? 'bg-white/20 text-white' : 'bg-slate-200/60 dark:bg-slate-700/60 text-slate-500'
              }`}>
                {currentBuckets.length}
              </span>
            </button>
          </div>

          {procurementSubView === 'purchase_buckets' && (
            <div className="hidden sm:flex text-[11px] font-semibold text-slate-500 dark:text-slate-400 items-center gap-1.5">
              <Sparkles size={13} className="text-amber-500" />
              <span>Multiple BOM cut sizes mapped into standard purchasable item buckets for single RFQ / PO release</span>
            </div>
          )}
        </div>
      )}

      {/* Action Toolbar for Selected Items (PINNED) */}
      <div className="shrink-0 bg-white dark:bg-slate-900 p-2 sm:p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-2">
        <div className="flex items-center gap-2 flex-wrap justify-between sm:justify-start">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
              {selectedKeys.size} {isBucketSubView ? 'bucket(s)' : 'item(s)'} selected in {activeTypeTab.toUpperCase()}
            </span>
            <span className="text-xs font-semibold text-slate-400">
              ({isBucketSubView ? `${filteredBuckets.length} of ${currentBuckets.length} buckets` : `${filteredConsolidatedList.length} of ${currentTypeList.length} items`})
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isBucketSubView) {
                const unplannedKeys = filteredBuckets
                  .filter((b: any) => b.netShortage > 0)
                  .map((b: any, bIdx: number) => b.bucketKey || `bucket_${b.targetPurchaseItemId || bIdx}`);
                setSelectedKeys(new Set(unplannedKeys));
              } else {
                const unplannedKeys = filteredConsolidatedList
                  .filter((i: any) => i.netShortage > 0 && (!i.materialPlanningStatus || i.materialPlanningStatus === 'Not Planned' || i.materialPlanningStatus === 'Pending'))
                  .map((i: any, idx: number) => i.materialKey || i.materialId || i._id || `mat_row_${idx}`);
                setSelectedKeys(new Set(unplannedKeys));
              }
            }}
            className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg font-bold text-xs transition-all flex items-center gap-1 cursor-pointer shrink-0"
            title="Select all items with shortages where PO has not yet been raised"
          >
            <AlertTriangle size={11} className="text-amber-600" />
            <span>Select Unplanned Shortages</span>
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 scroll-smooth touch-pan-x flex-nowrap sm:flex-wrap justify-start sm:justify-end no-scrollbar">
          
          {/* Manual Status Bulk Dropdown */}
          <div className="flex items-center shrink-0">
            <select
              disabled={selectedKeys.size === 0}
              onChange={(e) => {
                if (e.target.value) {
                  handleUpdateItemStatus(e.target.value);
                  e.target.value = '';
                }
              }}
              defaultValue=""
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-bold text-xs disabled:opacity-30 transition-all cursor-pointer outline-none border border-slate-200 dark:border-slate-700 shrink-0"
            >
              <option value="" disabled>🏷️ Set Status ({selectedKeys.size})</option>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          {/* Excel Export for Active Filtered Type Classification */}
          <button
            type="button"
            onClick={handleExportCurrentTypeExcel}
            className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0 whitespace-nowrap"
            title={`Export ${selectedKeys.size > 0 ? `${selectedKeys.size} selected` : 'all filtered'} ${isBucketSubView ? 'purchase buckets' : activeTypeTab.toUpperCase()} items to Excel`}
          >
            <FileSpreadsheet size={13} />
            <span>
              {selectedKeys.size > 0
                ? `Export Selected (${selectedKeys.size})`
                : `Export Excel (${isBucketSubView ? filteredBuckets.length : filteredConsolidatedList.length})`}
            </span>
          </button>

          {/* Common Purchasing Actions: RFQ & PO */}
          <button
            onClick={handleCreateRFQ}
            disabled={selectedKeys.size === 0}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl font-bold text-xs disabled:opacity-30 transition-all flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <FileText size={12} />
            <span>Create RFQ ({selectedKeys.size})</span>
          </button>

          {/* Action: Send to Purchase Bucket (Only for RM & BO in Cut Sizes view) */}
          {(activeTypeTab === 'rm' || activeTypeTab === 'bo') && !isBucketSubView && (
            <button
              onClick={() => {
                if (selectedItems.length === 0) {
                  Swal.fire('No Items Selected', `Please select ${activeTypeTab.toUpperCase()} items to send to a Purchase Bucket.`, 'info');
                  return;
                }
                setBucketModalItems(selectedItems);
              }}
              disabled={selectedKeys.size === 0}
              className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              title={`Send ${selectedKeys.size} selected cut size(s) into a consolidated commercial purchase bucket`}
            >
              <Boxes size={13} />
              <span>📦 Send to Purchase Bucket ({selectedKeys.size})</span>
            </button>
          )}

          <button
            onClick={handleOpenManualPO}
            disabled={selectedKeys.size === 0}
            className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            title="Open Outward PO Form prefilled with selected items"
          >
            <ShoppingCart size={12} />
            <span>
              {selectedVendorFilter !== 'all' && selectedVendorFilter !== 'preferred_only'
                ? `📝 Release PO to ${availableVendors.find(v => v.id === selectedVendorFilter)?.name || 'Vendor'} (${selectedKeys.size})`
                : `📝 Create Outward PO (${selectedKeys.size})`}
            </span>
          </button>

          <button
            onClick={handleBulkGeneratePO}
            disabled={selectedKeys.size === 0 || submittingPO}
            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 font-bold text-xs rounded-xl shadow-xs disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            title="1-Click Auto Generate Purchase Orders grouped by vendor"
          >
            <Sparkles size={12} className="text-amber-400 dark:text-amber-600" />
            <span>{submittingPO ? "Generating..." : `⚡ Auto PO (${selectedKeys.size})`}</span>
          </button>

          {/* Dual Action: Send to PPC Intake Bucket (Only for Components, Sub-Assemblies, Assemblies) */}
          {isPpcEligibleTab && (
            <button
              onClick={handleSendToPPC}
              disabled={selectedKeys.size === 0 || submittingPPC}
              className="px-3.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-xl shadow-xs disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
              title="Dispatch to PPC Order Intake for in-house manufacturing"
            >
              <Factory size={12} />
              <span>{submittingPPC ? "Sending to PPC..." : `🏭 ⚡ Send to PPC Intake (${selectedKeys.size})`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Tables & Mobile Cards Container: Render Consolidated Purchase Buckets OR Cut Sizes BOM Items */}
      {isBucketSubView ? (
        <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          {/* Desktop Table View (ONLY TABLE SCROLLS) */}
          <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto scroll-smooth">
            <table className="w-full min-w-[960px] text-xs text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-700 shadow-2xs backdrop-blur-xs">
                <tr>
                  <th className="p-3 w-8 text-center">
                    <button onClick={toggleSelectAll} className="text-slate-400 hover:text-cyan-600">
                      {selectedKeys.size === filteredBuckets.length && filteredBuckets.length > 0 ? (
                        <CheckSquare size={14} className="text-cyan-600" />
                      ) : (
                        <Square size={14} />
                      )}
                    </button>
                  </th>
                  <th className="p-3 w-8 text-center"></th>
                  <th className="p-3">Commercial Purchase Item (Bucket)</th>
                  <th className="p-3">Category</th>
                  <th className="p-3 text-center">Consolidated Gross</th>
                  <th className="p-3 text-center">Bucket Live Stock</th>
                  <th className="p-3 text-center">In-Transit PO</th>
                  <th className="p-3 text-center">Net Shortage (To Buy)</th>
                  <th className="p-3 text-center">Status</th>
                  <th className="p-3 text-center">PO Number</th>
                  <th className="p-3">Preferred Supplier</th>
                  <th className="p-3 text-center">Cut Sizes Dumped</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredBuckets.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="p-8 text-center text-slate-400">
                      No purchase buckets created yet. Switch to "BOM Cut Sizes" tab and click "+ Convert to Purchase {activeTypeTab === 'rm' ? 'RM' : 'BO'}" on any cut size to create a purchase bucket.
                    </td>
                  </tr>
                ) : (
                  paginatedBuckets.map((bucket: any, bIdx: number) => {
                    const bKey = bucket.bucketKey || `bucket_${bucket.targetPurchaseItemId || bIdx}`;
                    const isSelected = selectedKeys.has(bKey);
                    const isExpanded = expandedBucketIds.has(bKey);
                    return (
                      <React.Fragment key={`${bKey}_${bIdx}`}>
                        <tr className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 ${isSelected ? "bg-cyan-50/50 dark:bg-cyan-950/20" : ""}`}>
                          <td className="p-3 text-center">
                            <button onClick={() => toggleSelect(bKey)} className="text-slate-400 hover:text-cyan-600">
                              {isSelected ? <CheckSquare size={14} className="text-cyan-600" /> : <Square size={14} />}
                            </button>
                          </td>
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                const next = new Set(expandedBucketIds);
                                if (next.has(bucket.bucketKey)) next.delete(bucket.bucketKey);
                                else next.add(bucket.bucketKey);
                                setExpandedBucketIds(next);
                              }}
                              className="text-slate-400 hover:text-cyan-600 transition-transform cursor-pointer"
                              title={isExpanded ? "Collapse contained cut sizes" : "Expand contained cut sizes"}
                            >
                              {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            </button>
                          </td>
                          <td className="p-3">
                            <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                              <Boxes size={14} className="text-cyan-600 shrink-0" />
                              <span>{bucket.targetPurchaseItemName || bucket.materialName || 'Commercial Purchase Item'}</span>
                            </div>
                            {(bucket.targetPurchaseItemDescription || bucket.description) && (
                              <span className="block text-[11px] text-slate-500 italic mt-0.5 ml-5">
                                {bucket.targetPurchaseItemDescription || bucket.description}
                              </span>
                            )}
                            <div className="text-[10px] text-slate-400 mt-1 ml-5 flex items-center gap-2">
                              <span>Units: <strong className="font-mono text-slate-600 dark:text-slate-300">{bucket.unit}</strong></span>
                              {bucket.hasSecondaryUnit && bucket.secondaryUnit && (
                                <span>| Sec: <strong className="font-mono text-slate-600 dark:text-slate-300">{bucket.secondaryUnit} (Factor: {bucket.conversionFactor})</strong></span>
                              )}
                            </div>
                          </td>
                          <td className="p-3">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold border bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-200/80 dark:border-cyan-800/50">
                              {bucket.targetPurchaseItemCategory || (activeTypeTab === 'rm' ? 'Raw Material' : 'Bought Out')}
                            </span>
                          </td>
                          <td className="p-3 text-center">
                            {renderDualUnitQty(
                              Number(bucket.grossRequired) || 0,
                              bucket.unit,
                              bucket
                            )}
                          </td>
                          <td className="p-3 text-center">
                            {renderDualUnitQty(
                              Number(bucket.currentPhysicalStock) || 0,
                              bucket.unit,
                              bucket,
                              { fontClass: 'font-semibold text-slate-600 dark:text-slate-400' }
                            )}
                          </td>
                          <td className="p-3 text-center">
                            {renderDualUnitQty(
                              Number(bucket.totalInTransitPO) || 0,
                              bucket.unit,
                              bucket,
                              { isInTransit: true }
                            )}
                          </td>
                          <td className="p-3 text-center">
                            {renderDualUnitQty(
                              Number(bucket.netShortage) || 0,
                              bucket.unit,
                              bucket,
                              { isShortage: true }
                            )}
                          </td>
                          {/* Bucket Status Column */}
                          <td className="p-3 text-center">
                            <div className="inline-block relative">
                              <select
                                value={bucket.status || 'Pending'}
                                onChange={(e) => {
                                  const bKey = bucket.bucketKey || `bucket_${bucket.targetPurchaseItemId || bIdx}`;
                                  const bucketItem = {
                                    materialKey: bKey,
                                    materialName: bucket.targetPurchaseItemName || bucket.materialName || '',
                                    materialCode: bucket.targetPurchaseItemCode || bucket.materialCode || '',
                                    sourceCutSizes: bucket.sourceCutSizes || []
                                  };
                                  handleUpdateItemStatus(e.target.value, bucketItem);
                                }}
                                className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-5 text-center transition-all ${getStatusBadgeClass(bucket.status || 'Pending')}`}
                              >
                                {STATUS_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">{opt}</option>
                                ))}
                              </select>
                              <ChevronDown size={10} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                            </div>
                          </td>
                          {/* PO Number Column */}
                          <td className="p-3 text-center">
                            {bucket.poNumbers && bucket.poNumbers.length > 0 ? (
                              <div className="flex flex-col items-center gap-1">
                                {bucket.poNumbers.map((poNum: string, pIdx: number) => (
                                  <span
                                    key={pIdx}
                                    title={`Purchase Order: ${poNum}`}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 shadow-2xs whitespace-nowrap"
                                  >
                                    <span>📄 {poNum}</span>
                                  </span>
                                ))}
                              </div>
                            ) : bucket.inTransitPOs && bucket.inTransitPOs.length > 0 ? (
                              <div className="flex flex-col items-center gap-1">
                                {bucket.inTransitPOs.map((po: any, pIdx: number) => (
                                  <span
                                    key={pIdx}
                                    title={`In-Transit PO: ${po.poNumber}`}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 text-cyan-800 dark:bg-cyan-950/70 dark:text-cyan-300 border border-cyan-300 dark:border-cyan-700 shadow-2xs whitespace-nowrap"
                                  >
                                    <span>🚚 {po.poNumber}</span>
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-300 dark:text-slate-600 font-mono text-[11px]">—</span>
                            )}
                          </td>
                          <td className="p-3">
                            {bucket.bestVendor ? (
                              <div className="text-[11px]">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-bold text-slate-800 dark:text-slate-200">{bucket.bestVendor.vendorName}</span>
                                  {bucket.bestVendor.isPreferred && (
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300">
                                      ⭐ Preferred
                                    </span>
                                  )}
                                </div>
                                <span className="text-slate-400 block text-[10px] font-mono">₹{Number(bucket.bestVendor.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 })} / {bucket.unit}</span>
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-[10px]">No vendor quote</span>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              onClick={() => {
                                const next = new Set(expandedBucketIds);
                                if (next.has(bucket.bucketKey)) next.delete(bucket.bucketKey);
                                else next.add(bucket.bucketKey);
                                setExpandedBucketIds(next);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold transition-colors cursor-pointer"
                            >
                              <Layers size={11} />
                              <span>{(bucket.sourceCutSizes || bucket.mappedItems || []).length} Cut Size(s)</span>
                            </button>
                          </td>
                        </tr>

                        {/* Expanded Drawer: List Contained Cut Sizes with Breakdowns */}
                        {isExpanded && (
                          <tr className="bg-slate-50/70 dark:bg-slate-800/40">
                            <td colSpan={12} className="p-3 pl-12 pr-6 border-b border-slate-200 dark:border-slate-700">
                              <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-3 shadow-2xs space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                                    <span>Cut Sizes Dumped into</span>
                                    <strong className="text-cyan-600 dark:text-cyan-400">"{bucket.targetPurchaseItemName || bucket.materialName || 'Commercial Purchase Item'}"</strong>:
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    Total Contained: {(bucket.sourceCutSizes || bucket.mappedItems || []).length} items
                                  </span>
                                </div>

                                <table className="w-full text-xs text-left">
                                  <thead className="text-[10px] uppercase text-slate-400 font-semibold border-b border-slate-100 dark:border-slate-800">
                                    <tr>
                                      <th className="py-1.5 px-2">BOM Cut Size Name & Description</th>
                                      <th className="py-1.5 px-2 text-center">Gross Required</th>
                                      <th className="py-1.5 px-2 text-center">Live Stock</th>
                                      <th className="py-1.5 px-2 text-center">Shortage</th>
                                      <th className="py-1.5 px-2 text-center">Status</th>
                                      <th className="py-1.5 px-2 text-center">PO #</th>
                                      <th className="py-1.5 px-2 text-center">Demanded In</th>
                                      <th className="py-1.5 px-2 text-right">Mapping Action</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                                    {((bucket.sourceCutSizes || bucket.mappedItems || []) as any[]).map((cs: any, csIdx: number) => {
                                      const matchedSource = currentTypeList.find((i: any) => String(i.materialId) === String(cs.sourceItemId));
                                      const csStatus = cs.status || 'Pending';
                                      return (
                                        <tr key={csIdx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                          <td className="py-2 px-2">
                                            <div className="font-semibold text-slate-800 dark:text-slate-200">{cs.sourceItemName}</div>
                                            {cs.sourceItemDescription && (
                                              <div className="text-[10px] text-slate-400 italic">{cs.sourceItemDescription}</div>
                                            )}
                                          </td>
                                          <td className="py-2 px-2 text-center font-bold text-slate-700 dark:text-slate-300">
                                            {cs.grossRequired} {bucket.unit}
                                            {bucket.hasSecondaryUnit && bucket.secondaryUnit && (
                                              <div className="text-[10px] font-normal text-slate-400">
                                                ({Math.round(cs.grossRequired * (Number(bucket.conversionFactor) || 1))} {bucket.secondaryUnit})
                                              </div>
                                            )}
                                          </td>
                                          <td className="py-2 px-2 text-center text-slate-500">
                                            {cs.currentPhysicalStock || 0} {bucket.unit}
                                          </td>
                                          <td className="py-2 px-2 text-center font-bold text-rose-600 dark:text-rose-400">
                                            {cs.netShortage || 0} {bucket.unit}
                                          </td>
                                          {/* Per-cut-size status selector */}
                                          <td className="py-2 px-2 text-center">
                                            <div className="inline-block relative">
                                              <select
                                                value={csStatus}
                                                onChange={(e) => {
                                                  const csItem = {
                                                    materialKey: cs.materialKey || `cs_${csIdx}`,
                                                    materialName: cs.sourceItemName || cs.materialName || '',
                                                    materialCode: cs.sourceItemCode || cs.materialCode || '',
                                                    sourceCutSizes: []
                                                  };
                                                  handleUpdateItemStatus(e.target.value, csItem);
                                                }}
                                                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-4 text-center transition-all ${getStatusBadgeClass(csStatus)}`}
                                              >
                                                {STATUS_OPTIONS.map((opt) => (
                                                  <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">{opt}</option>
                                                ))}
                                              </select>
                                              <ChevronDown size={9} className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                                            </div>
                                          </td>
                                          {/* Cut Size PO # */}
                                          <td className="py-2 px-2 text-center">
                                            {cs.poNumber ? (
                                              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700 whitespace-nowrap">
                                                📄 {cs.poNumber}
                                              </span>
                                            ) : (
                                              <span className="text-slate-300 dark:text-slate-600 font-mono text-[10px]">—</span>
                                            )}
                                          </td>
                                          <td className="py-2 px-2 text-center">
                                            <div className="flex flex-wrap items-center justify-center gap-1">
                                              {(cs.mrpSources || []).map((mrp: any, mIdx: number) => (
                                                <span key={mIdx} className="px-1.5 py-0.2 rounded text-[9px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
                                                  {mrp.mrpNumber || mrp}
                                                </span>
                                              ))}
                                            </div>
                                          </td>
                                          <td className="py-2 px-2 text-right">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                if (matchedSource) {
                                                  setBucketModalItem(matchedSource);
                                                } else {
                                                  setBucketModalItem({
                                                    materialId: cs.sourceItemId,
                                                    materialName: cs.sourceItemName,
                                                    description: cs.sourceItemDescription,
                                                    category: cs.sourceItemCategory,
                                                    unit: bucket.unit,
                                                    hasSecondaryUnit: bucket.hasSecondaryUnit,
                                                    secondaryUnit: bucket.secondaryUnit,
                                                    conversionFactor: bucket.conversionFactor,
                                                    grossRequired: cs.grossRequired,
                                                    netShortage: cs.netShortage,
                                                    purchaseBucket: {
                                                      targetPurchaseItemId: bucket.targetPurchaseItemId,
                                                      targetPurchaseItemName: bucket.targetPurchaseItemName,
                                                      targetPurchaseItemDescription: bucket.targetPurchaseItemDescription,
                                                      targetPurchaseItemCategory: bucket.targetPurchaseItemCategory
                                                    }
                                                  });
                                                }
                                              }}
                                              className="text-xs text-cyan-600 hover:text-cyan-700 font-bold hover:underline cursor-pointer"
                                            >
                                              Re-map / Unmap
                                            </button>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Dedicated Native Mobile Cards View for Purchase Buckets */}
          <div className="md:hidden flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5 divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredBuckets.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                No purchase buckets created yet. Switch to "BOM Cut Sizes" tab and click "+ Convert to Purchase {activeTypeTab === 'rm' ? 'RM' : 'BO'}" on any cut size to create a purchase bucket.
              </div>
            ) : (
              paginatedBuckets.map((bucket: any, bIdx: number) => {
                const bKey = bucket.bucketKey || `bucket_${bucket.targetPurchaseItemId || bIdx}`;
                const isSelected = selectedKeys.has(bKey);
                const isExpanded = expandedBucketIds.has(bKey);
                const bucketName = bucket.targetPurchaseItemName || bucket.materialName || 'Commercial Purchase Item';
                const bucketDesc = bucket.targetPurchaseItemDescription || bucket.description;

                return (
                  <div
                    key={`${bKey}_${bIdx}`}
                    className={`bg-white dark:bg-slate-900/90 rounded-2xl border p-3.5 shadow-xs transition-all space-y-3 ${
                      isSelected
                        ? "border-cyan-500 bg-cyan-50/20 dark:bg-cyan-950/20"
                        : "border-slate-200/90 dark:border-slate-800"
                    }`}
                  >
                    {/* Top Row: Checkbox, Name, Category */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(bKey);
                          }}
                          className="mt-0.5 text-slate-400 hover:text-cyan-600 shrink-0"
                        >
                          {isSelected ? <CheckSquare size={16} className="text-cyan-600" /> : <Square size={16} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                            <Boxes size={14} className="text-cyan-600 shrink-0" />
                            <span className="truncate">{bucketName}</span>
                          </div>
                          {bucketDesc && (
                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                              {bucketDesc}
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400 mt-1 flex items-center gap-1.5">
                            <span>Unit: <strong className="font-mono text-slate-600 dark:text-slate-300">{bucket.unit}</strong></span>
                            {bucket.hasSecondaryUnit && bucket.secondaryUnit && (
                              <span>| Sec: <strong className="font-mono text-slate-600 dark:text-slate-300">{bucket.secondaryUnit} ({bucket.conversionFactor})</strong></span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span className="shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold border bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-200/80 dark:border-cyan-800/50">
                        {bucket.targetPurchaseItemCategory || (activeTypeTab === 'rm' ? 'Raw Material' : 'Bought Out')}
                      </span>
                    </div>

                    {/* Metrics Grid 4-col */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50/80 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 text-center">
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">Gross Req</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(bucket.grossRequired) || 0, bucket.unit, bucket)}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">Live Stock</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(bucket.currentPhysicalStock) || 0, bucket.unit, bucket, { fontClass: 'font-semibold text-slate-600 dark:text-slate-400' })}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">In-Transit</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(bucket.totalInTransitPO) || 0, bucket.unit, bucket, { isInTransit: true })}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">To Buy</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(bucket.netShortage) || 0, bucket.unit, bucket, { isShortage: true })}</div>
                      </div>
                    </div>

                    {/* Status, PO, Vendor Info */}
                    <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <div className="inline-block relative">
                          <select
                            value={bucket.status || 'Pending'}
                            onChange={(e) => {
                              const bucketItem = {
                                materialKey: bKey,
                                materialName: bucketName,
                                materialCode: bucket.targetPurchaseItemCode || bucket.materialCode || '',
                                sourceCutSizes: bucket.sourceCutSizes || []
                              };
                              handleUpdateItemStatus(e.target.value, bucketItem);
                            }}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-5 text-center transition-all ${getStatusBadgeClass(bucket.status || 'Pending')}`}
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">{opt}</option>
                            ))}
                          </select>
                          <ChevronDown size={10} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                        </div>

                        {bucket.poNumbers && bucket.poNumbers.length > 0 && (
                          bucket.poNumbers.map((poNum: string, pIdx: number) => (
                            <span key={pIdx} className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 whitespace-nowrap">
                              📄 {poNum}
                            </span>
                          ))
                        )}
                      </div>

                      {bucket.bestVendor && (
                        <div className="text-right text-[11px]">
                          <span className="font-bold text-slate-700 dark:text-slate-300">{bucket.bestVendor.vendorName}</span>
                          <span className="text-[10px] text-slate-400 block font-mono">₹{Number(bucket.bestVendor.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 })}/{bucket.unit}</span>
                        </div>
                      )}
                    </div>

                    {/* Contained Cut Sizes Toggle */}
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => {
                          const next = new Set(expandedBucketIds);
                          if (next.has(bucket.bucketKey)) next.delete(bucket.bucketKey);
                          else next.add(bucket.bucketKey);
                          setExpandedBucketIds(next);
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                      >
                        <Layers size={13} />
                        <span>{(bucket.sourceCutSizes || bucket.mappedItems || []).length} Contained Cut Size(s)</span>
                        {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      </button>
                    </div>

                    {/* Contained Cut Sizes Accordion Drawer on Mobile */}
                    {isExpanded && (
                      <div className="bg-slate-50 dark:bg-slate-800/60 rounded-xl p-2.5 space-y-2 border border-slate-200/80 dark:border-slate-700/60">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                          Contained Cut Sizes:
                        </span>
                        {((bucket.sourceCutSizes || bucket.mappedItems || []) as any[]).map((cs: any, csIdx: number) => {
                          const matchedSource = currentTypeList.find((i: any) => String(i.materialId) === String(cs.sourceItemId));
                          return (
                            <div key={csIdx} className="bg-white dark:bg-slate-900 p-2 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5 text-xs">
                              <div className="flex items-start justify-between gap-1">
                                <div>
                                  <div className="font-semibold text-slate-800 dark:text-slate-200 text-xs">{cs.sourceItemName}</div>
                                  {cs.sourceItemDescription && <div className="text-[10px] text-slate-400 italic">{cs.sourceItemDescription}</div>}
                                </div>
                                <span className="font-bold text-rose-600 dark:text-rose-400 font-mono text-[11px] shrink-0">
                                  {cs.netShortage || 0} {bucket.unit} short
                                </span>
                              </div>

                              <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 dark:border-slate-800">
                                <span className="text-slate-400 font-mono">Gross: {cs.grossRequired} {bucket.unit}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (matchedSource) {
                                      setBucketModalItem(matchedSource);
                                    } else {
                                      setBucketModalItem({
                                        materialId: cs.sourceItemId,
                                        materialName: cs.sourceItemName,
                                        description: cs.sourceItemDescription,
                                        category: cs.sourceItemCategory,
                                        unit: bucket.unit,
                                        hasSecondaryUnit: bucket.hasSecondaryUnit,
                                        secondaryUnit: bucket.secondaryUnit,
                                        conversionFactor: bucket.conversionFactor,
                                        grossRequired: cs.grossRequired,
                                        netShortage: cs.netShortage,
                                        purchaseBucket: {
                                          targetPurchaseItemId: bucket.targetPurchaseItemId,
                                          targetPurchaseItemName: bucket.targetPurchaseItemName,
                                          targetPurchaseItemDescription: bucket.targetPurchaseItemDescription,
                                          targetPurchaseItemCategory: bucket.targetPurchaseItemCategory
                                        }
                                      });
                                    }
                                  }}
                                  className="text-[11px] text-cyan-600 hover:text-cyan-700 font-bold hover:underline cursor-pointer"
                                >
                                  Re-map / Unmap
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <TablePaginationBar
            totalItems={filteredBuckets.length}
            currentPage={bucketPage}
            pageSize={bucketPageSize}
            onPageChange={setBucketPage}
            onPageSizeChange={(size) => {
              setBucketPageSize(size);
              setBucketPage(1);
            }}
            itemLabel="buckets"
          />
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
          {/* Desktop Table View (ONLY TABLE SCROLLS) */}
          <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto scroll-smooth">
            <table className="w-full min-w-[960px] text-xs text-left">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-700 shadow-2xs backdrop-blur-xs">
                <tr>
                  <th className="p-3 w-8 text-center">
                    <button onClick={toggleSelectAll} className="text-slate-400 hover:text-emerald-600">
                      {selectedKeys.size === filteredConsolidatedList.length && filteredConsolidatedList.length > 0 ? (
                        <CheckSquare size={14} className="text-emerald-600" />
                      ) : (
                        <Square size={14} />
                      )}
                    </button>
                  </th>
                  <th className="p-3">
                    <ColumnFilter
                      column="materialName"
                      title="Material Name & Description"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterMaterialName}
                      onFilterChange={setColFilterMaterialName}
                      getValue={(item) => item.materialName || '-'}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="p-3">
                    <ColumnFilter
                      column="category"
                      title="Category"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterCategory}
                      onFilterChange={setColFilterCategory}
                      getValue={(item) => item.category || '-'}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="grossRequired"
                      title="Gross Required"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterGrossRequired}
                      onFilterChange={setColFilterGrossRequired}
                      getValue={(item) => String(Number(item.grossRequired ?? item.totalRequired ?? item.requiredQuantity ?? 0))}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                      isNumeric={true}
                      numericCondition={numCondGrossRequired}
                      onNumericConditionChange={setNumCondGrossRequired}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="currentPhysicalStock"
                      title="Live Stock"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterLiveStock}
                      onFilterChange={setColFilterLiveStock}
                      getValue={(item) => String(Number(item.currentPhysicalStock ?? 0))}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                      isNumeric={true}
                      numericCondition={numCondLiveStock}
                      onNumericConditionChange={setNumCondLiveStock}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="totalInTransitPO"
                      title="In-Transit PO"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterInTransit}
                      onFilterChange={setColFilterInTransit}
                      getValue={(item) => String(Number(item.totalInTransitPO ?? 0))}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                      isNumeric={true}
                      numericCondition={numCondInTransit}
                      onNumericConditionChange={setNumCondInTransit}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="netShortage"
                      title="True Net Shortage"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterShortage}
                      onFilterChange={setColFilterShortage}
                      getValue={(item) => String(Number(item.netShortage ?? 0))}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                      isNumeric={true}
                      numericCondition={numCondShortage}
                      onNumericConditionChange={setNumCondShortage}
                    />
                  </th>
                  <th className="p-3">
                    <ColumnFilter
                      column="preferredSupplier"
                      title="Preferred Supplier"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterPreferredSupplier}
                      onFilterChange={setColFilterPreferredSupplier}
                      getValue={(item) => item.bestVendor?.vendorName || item.bestVendor?.name || 'No Quote'}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="materialPlanningStatus"
                      title="Planning Remark"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterPlanningRemark}
                      onFilterChange={setColFilterPlanningRemark}
                      getValue={(item) => item.materialPlanningStatus || (Number(item.netShortage ?? 0) === 0 ? 'Stock Covered' : 'Not Planned')}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="poNumber"
                      title="PO Number"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterPONumber}
                      onFilterChange={setColFilterPONumber}
                      getValue={(item) => item.poNumber || (Array.isArray(item.poNumbers) ? item.poNumbers[0] : '') || 'No PO'}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                  <th className="p-3 text-center">
                    <ColumnFilter
                      column="status"
                      title="BOM Item Status"
                      data={activeDatasetForFilters}
                      currentFilters={colFilterBOMStatus}
                      onFilterChange={setColFilterBOMStatus}
                      getValue={(item) => item.status || 'Pending'}
                      sortConfig={tableSortConfig}
                      onSortChange={handleSortChange}
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredConsolidatedList.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-slate-400">
                      No {activeTypeTab.toUpperCase()} items found matching the selected filters.
                    </td>
                  </tr>
                ) : (
                  paginatedConsolidatedList.map((item: any, idx: number) => {
                    const rowKey = item.materialKey || item.materialId || item._id || `mat_row_${idx}`;
                    const isSelected = selectedKeys.has(rowKey);
                    const currentStatus = item.status || 'Pending';

                    return (
                      <tr key={`${rowKey}_${idx}`} className={`hover:bg-slate-50 dark:hover:bg-slate-800/60 ${isSelected ? "bg-emerald-50/50 dark:bg-emerald-950/20" : ""}`}>
                        <td className="p-3 text-center">
                          <button onClick={() => toggleSelect(rowKey)} className="text-slate-400 hover:text-emerald-600">
                            {isSelected ? <CheckSquare size={14} className="text-emerald-600" /> : <Square size={14} />}
                          </button>
                        </td>

                        <td className="p-3">
                          <div className="font-bold text-slate-900 dark:text-white">{item.materialName}</div>
                          {item.description && <span className="block text-[11px] text-slate-500 italic mt-0.5">{item.description}</span>}
                          
                          {/* Purchase Bucket Conversion Indicator & Action for RM and BO */}
                          {(activeTypeTab === 'rm' || activeTypeTab === 'bo') && (
                            <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                              {item.isDetachedForPlan ? (
                                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                                  <span>🔓 Detached ({selectedPlan?.mrpNumber || 'This MRP'})</span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setBucketModalItem(item);
                                    }}
                                    className="ml-1 text-[9px] underline font-bold hover:text-amber-950 dark:hover:text-amber-100 cursor-pointer"
                                    title="Re-bind this item to a purchase bucket"
                                  >
                                    Re-map
                                  </button>
                                </div>
                              ) : item.purchaseBucket ? (
                                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[10px]">
                                  <Boxes size={10} className="text-indigo-500 shrink-0" />
                                  <span>
                                    {item.purchaseBucket.isPlanSpecific ? (
                                      <span className="mr-1 px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-200 dark:bg-indigo-900 text-indigo-900 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700">
                                        ⚡ Plan Mapped
                                      </span>
                                    ) : (
                                      <span className="mr-1 px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600">
                                        🌐 Global
                                      </span>
                                    )}
                                    Bucket: <strong className="font-semibold">{item.purchaseBucket.targetPurchaseItemName || item.purchaseBucket.name || 'Commercial Purchase Item'}</strong>
                                    {item.purchaseBucket.conversionFactor && item.purchaseBucket.conversionFactor !== 1 ? (
                                      <span className="ml-1 font-mono text-[9px] text-indigo-600 dark:text-indigo-400">(@ {item.purchaseBucket.conversionFactor}x)</span>
                                    ) : null}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setBucketModalItem(item);
                                    }}
                                    className="ml-1 text-[9px] underline font-bold hover:text-indigo-900 dark:hover:text-indigo-200 cursor-pointer"
                                    title="Change conversion or detach for this MRP"
                                  >
                                    Edit
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBucketModalItem(item);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 hover:bg-cyan-50 dark:bg-slate-800 dark:hover:bg-cyan-950/50 border border-slate-200 hover:border-cyan-300 dark:border-slate-700 dark:hover:border-cyan-700 text-slate-600 hover:text-cyan-700 dark:text-slate-400 dark:hover:text-cyan-300 text-[10px] font-medium transition-colors cursor-pointer"
                                  title={`Convert ${item.materialName} to standard purchasable item bucket`}
                                >
                                  <ArrowRight size={10} />
                                  <span>+ Convert to Purchase {activeTypeTab === 'rm' ? 'RM' : 'BO'}</span>
                                </button>
                              )}
                            </div>
                          )}

                          {/* Target Required Date & Sources */}
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            {item.earliestTargetDate && (
                              <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800/60 inline-flex items-center gap-1">
                                <Calendar size={10} />
                                Due: {new Date(item.earliestTargetDate).toLocaleDateString('en-IN')}
                              </span>
                            )}
                            {Array.isArray(item.mrpSources) && item.mrpSources.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <span className="text-[10px] text-slate-400 font-medium">Demanded in:</span>
                                {item.mrpSources.map((src: any, sIdx: number) => {
                                  const mrpNum = src.mrpNumber || src;
                                  const matchedPlan = mrpTreeList.find((p: any) => p.mrpNumber === mrpNum);
                                  return (
                                    <button
                                      key={sIdx}
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (matchedPlan) handleSelectPlan(matchedPlan);
                                      }}
                                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono transition-colors ${
                                        matchedPlan 
                                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 cursor-pointer' 
                                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                                      }`}
                                      title={matchedPlan ? `Click to inspect ${mrpNum} Nested BOM` : mrpNum}
                                    >
                                      {mrpNum} {src.requiredQty || src.quantity ? `(${src.requiredQty || src.quantity} ${item.unit}${item.hasSecondaryUnit && item.secondaryUnit ? ` / ${Math.round((src.requiredQty || src.quantity) * (Number(item.conversionFactor) || 1))} ${item.secondaryUnit}` : ''})` : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className="p-3">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                            activeTypeTab === 'rm'
                              ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200/80 dark:border-blue-800/50'
                              : activeTypeTab === 'bo'
                              ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/50'
                              : activeTypeTab === 'component'
                              ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border-purple-200/80 dark:border-purple-800/50'
                              : activeTypeTab === 'subassembly'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/50'
                              : activeTypeTab === 'assembly'
                              ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/50'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}>
                            {item.category || '-'}
                          </span>
                        </td>

                        <td className="p-3 text-center">
                          {renderDualUnitQty(
                            Number(item.grossRequired || item.requiredQuantity) || 0,
                            item.unit,
                            item
                          )}
                        </td>

                        <td className="p-3 text-center">
                          {renderDualUnitQty(
                            Number(item.currentPhysicalStock) || 0,
                            item.unit,
                            item,
                            { fontClass: 'font-semibold text-slate-600 dark:text-slate-400' }
                          )}
                        </td>

                        <td className="p-3 text-center">
                          {renderDualUnitQty(
                            Number(item.totalInTransitPO) || 0,
                            item.unit,
                            item,
                            { isInTransit: true }
                          )}
                        </td>

                        <td className="p-3 text-center">
                          {renderDualUnitQty(
                            Number(item.netShortage) || 0,
                            item.unit,
                            item,
                            { isShortage: true }
                          )}
                        </td>

                        <td className="p-3">
                          {item.bestVendor ? (
                            <div className="text-[11px]">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-bold text-slate-800 dark:text-slate-200">{item.bestVendor.vendorName}</span>
                                {item.bestVendor.isPreferred && (
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300">
                                    ⭐ Preferred
                                  </span>
                                )}
                              </div>
                              <span className="text-slate-400 block text-[10px] font-mono">₹{Number(item.bestVendor.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 })} / {item.unit}</span>
                            </div>
                          ) : (
                            <span className="text-slate-400 italic text-[10px]">No vendor quote</span>
                          )}
                        </td>

                        {/* Material Planning Status (Remark) */}
                        <td className="p-3 text-center">
                          {(() => {
                            if (item.isDetachedForPlan) {
                              return (
                                <div className="inline-flex flex-col items-center">
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 inline-flex items-center gap-1 whitespace-nowrap">
                                    🔓 Detached
                                  </span>
                                  <span className="text-[9px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5">
                                    Direct Purchase
                                  </span>
                                </div>
                              );
                            }

                            if (item.purchaseBucket) {
                              return (
                                <div className="inline-flex flex-col items-center">
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-300 inline-flex items-center gap-1 whitespace-nowrap">
                                    <Boxes size={10} className="text-indigo-600" /> Converted
                                  </span>
                                  <span className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-400 mt-0.5 max-w-[140px] truncate" title={`Converted to: ${item.purchaseBucket.targetPurchaseItemName}`}>
                                    → {item.purchaseBucket.targetPurchaseItemName}
                                  </span>
                                </div>
                              );
                            }

                            const pStatus = item.materialPlanningStatus || (item.netShortage === 0 ? 'Stock Covered' : 'Not Planned');
                            if (pStatus === 'Completed') {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 whitespace-nowrap">
                                  ✓ Completed
                                </span>
                              );
                            }
                            if (pStatus === 'PO Sent') {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 whitespace-nowrap">
                                  📦 PO Sent
                                </span>
                              );
                            }
                            if (pStatus === 'Raised RFQ') {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 whitespace-nowrap">
                                  📑 RFQ Raised
                                </span>
                              );
                            }
                            if (pStatus === 'PO In-Transit') {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 border border-cyan-300 whitespace-nowrap">
                                  🚚 PO In-Transit
                                </span>
                              );
                            }
                            if (pStatus === 'Partially In-Transit') {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-300 whitespace-nowrap">
                                  ⏳ Partial In-Transit
                                </span>
                              );
                            }
                            if (pStatus === 'Stock Covered' || item.netShortage === 0) {
                              return (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 whitespace-nowrap">
                                  ✅ Stock Covered
                                </span>
                              );
                            }
                            return (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 inline-flex items-center gap-1 whitespace-nowrap">
                                <AlertTriangle size={10} /> ⚠️ Not Planned
                              </span>
                            );
                          })()}
                        </td>

                        {/* PO Number */}
                        <td className="p-3 text-center">
                          {item.poNumber || (Array.isArray(item.poNumbers) && item.poNumbers.length > 0) ? (
                            <div className="inline-flex flex-col items-center gap-0.5">
                              <span 
                                className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shadow-2xs whitespace-nowrap"
                                title={`PO Number: ${item.poNumbers?.join(', ') || item.poNumber}`}
                              >
                                📄 {item.poNumber || item.poNumbers?.[0]}
                              </span>
                              {Array.isArray(item.poNumbers) && item.poNumbers.length > 1 && (
                                <span className="text-[9px] text-slate-400 font-mono">
                                  +{item.poNumbers.length - 1} more
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400 font-mono text-[11px]">-</span>
                          )}
                        </td>

                        {/* Interactive Manual Status Selector (Last Column) */}
                        <td className="p-3 text-center">
                          <div className="inline-block relative">
                            <select
                              value={currentStatus}
                              onChange={(e) => handleUpdateItemStatus(e.target.value, item)}
                              className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-5 text-center transition-all ${getStatusBadgeClass(currentStatus)}`}
                            >
                              {STATUS_OPTIONS.map((opt) => (
                                <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">
                                  {opt}
                                </option>
                              ))}
                            </select>
                            <ChevronDown size={10} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Dedicated Native Mobile Cards View for Material Shortages */}
          <div className="md:hidden flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5 divide-y divide-slate-100 dark:divide-slate-800/80">
            {filteredConsolidatedList.length === 0 ? (
              <div className="p-8 text-center text-slate-400">
                No {activeTypeTab.toUpperCase()} items found matching the selected filters.
              </div>
            ) : (
              paginatedConsolidatedList.map((item: any, idx: number) => {
                const rowKey = item.materialKey || item.materialId || item._id || `mat_row_${idx}`;
                const isSelected = selectedKeys.has(rowKey);
                const currentStatus = item.status || 'Pending';
                const pStatus = item.materialPlanningStatus || (item.netShortage === 0 ? 'Stock Covered' : 'Not Planned');

                return (
                  <div
                    key={`${rowKey}_${idx}`}
                    className={`bg-white dark:bg-slate-900/90 rounded-2xl border p-3.5 shadow-xs transition-all space-y-3 ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-50/20 dark:bg-emerald-950/20"
                        : "border-slate-200/90 dark:border-slate-800"
                    }`}
                  >
                    {/* Header Row: Checkbox, Name & Desc, Category */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelect(rowKey);
                          }}
                          className="mt-0.5 text-slate-400 hover:text-emerald-600 shrink-0"
                        >
                          {isSelected ? <CheckSquare size={16} className="text-emerald-600" /> : <Square size={16} />}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                            {item.materialName}
                          </div>
                          {item.description && (
                            <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                              {item.description}
                            </div>
                          )}
                        </div>
                      </div>

                      <span className={`shrink-0 px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                        activeTypeTab === 'rm'
                          ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-200/80 dark:border-blue-800/50'
                          : activeTypeTab === 'bo'
                          ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/50'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}>
                        {item.category || (activeTypeTab === 'rm' ? 'Raw Material' : activeTypeTab === 'bo' ? 'Bought Out' : 'Component')}
                      </span>
                    </div>

                    {/* Purchase Bucket Conversion Action for RM / BO */}
                    {(activeTypeTab === 'rm' || activeTypeTab === 'bo') && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {item.isDetachedForPlan ? (
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                            <span>🔓 Detached ({selectedPlan?.mrpNumber || 'This MRP'})</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBucketModalItem(item);
                              }}
                              className="ml-1 text-[9px] underline font-bold hover:text-amber-950 cursor-pointer"
                            >
                              Re-map
                            </button>
                          </div>
                        ) : item.purchaseBucket ? (
                          <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[10px]">
                            <Boxes size={10} className="text-indigo-500 shrink-0" />
                            <span>
                              {item.purchaseBucket.isPlanSpecific ? (
                                <span className="mr-1 px-1 py-0.2 rounded text-[9px] font-bold bg-indigo-200 dark:bg-indigo-900 text-indigo-900 dark:text-indigo-200">
                                  ⚡ Plan
                                </span>
                              ) : (
                                <span className="mr-1 px-1 py-0.2 rounded text-[9px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                                  🌐 Global
                                </span>
                              )}
                              Bucket: <strong className="font-semibold">{item.purchaseBucket.targetPurchaseItemName || item.purchaseBucket.name || 'Commercial Item'}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setBucketModalItem(item);
                              }}
                              className="ml-1 text-[9px] underline font-bold hover:text-indigo-900 cursor-pointer"
                            >
                              Edit
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setBucketModalItem(item);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-cyan-50 dark:bg-slate-800 dark:hover:bg-cyan-950/50 border border-slate-200 hover:border-cyan-300 text-slate-600 hover:text-cyan-700 text-[10.5px] font-bold cursor-pointer transition-colors"
                          >
                            <ArrowRight size={11} />
                            <span>+ Convert to Purchase {activeTypeTab === 'rm' ? 'RM' : 'BO'}</span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* Demanded in & Target Date */}
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                      {item.earliestTargetDate && (
                        <span className="font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded-md border border-amber-200 dark:border-amber-800/60 inline-flex items-center gap-1">
                          <Calendar size={10} /> Due: {new Date(item.earliestTargetDate).toLocaleDateString('en-IN')}
                        </span>
                      )}
                      {Array.isArray(item.mrpSources) && item.mrpSources.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-slate-400 font-medium">Demanded in:</span>
                          {item.mrpSources.map((src: any, sIdx: number) => {
                            const mrpNum = src.mrpNumber || src;
                            const matchedPlan = mrpTreeList.find((p: any) => p.mrpNumber === mrpNum);
                            return (
                              <button
                                key={sIdx}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (matchedPlan) handleSelectPlan(matchedPlan);
                                }}
                                className={`px-1.5 py-0.2 rounded font-mono ${
                                  matchedPlan
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 cursor-pointer'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border border-slate-200'
                                }`}
                              >
                                {mrpNum}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 4-col Metrics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50/80 dark:bg-slate-800/50 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 text-center">
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">Gross Req</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(item.grossRequired || item.requiredQuantity) || 0, item.unit, item)}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">Live Stock</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(item.currentPhysicalStock) || 0, item.unit, item, { fontClass: 'font-semibold text-slate-600 dark:text-slate-400' })}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">In-Transit</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(item.totalInTransitPO) || 0, item.unit, item, { isInTransit: true })}</div>
                      </div>
                      <div>
                        <span className="text-[9.5px] uppercase tracking-wider text-slate-400 font-bold block">Shortage</span>
                        <div className="mt-0.5">{renderDualUnitQty(Number(item.netShortage) || 0, item.unit, item, { isShortage: true })}</div>
                      </div>
                    </div>

                    {/* Planning Remark & Interactive Status Selector & Vendor */}
                    <div className="flex items-center justify-between flex-wrap gap-2 text-xs pt-1 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {/* Planning Remark Badge */}
                        {pStatus === 'Completed' ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300">
                            ✓ Completed
                          </span>
                        ) : pStatus === 'PO Sent' ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300">
                            📦 PO Sent
                          </span>
                        ) : pStatus === 'Stock Covered' || item.netShortage === 0 ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                            ✅ Stock Covered
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 inline-flex items-center gap-1">
                            <AlertTriangle size={10} /> ⚠️ Not Planned
                          </span>
                        )}

                        {/* PO Number Badge */}
                        {(item.poNumber || (Array.isArray(item.poNumbers) && item.poNumbers.length > 0)) && (
                          <span 
                            className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                            title={`PO Number: ${item.poNumbers?.join(', ') || item.poNumber}`}
                          >
                            📄 {item.poNumber || item.poNumbers?.[0]}
                          </span>
                        )}

                        {/* Status Select */}
                        <div className="inline-block relative">
                          <select
                            value={currentStatus}
                            onChange={(e) => handleUpdateItemStatus(e.target.value, item)}
                            className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-5 text-center transition-all ${getStatusBadgeClass(currentStatus)}`}
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">
                                {opt}
                              </option>
                            ))}
                          </select>
                          <ChevronDown size={10} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                        </div>
                      </div>

                      {item.bestVendor ? (
                        <div className="text-right text-[11px]">
                          <span className="font-bold text-slate-700 dark:text-slate-300">{item.bestVendor.vendorName}</span>
                          <span className="text-[10px] text-slate-400 block font-mono">₹{Number(item.bestVendor.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 })}/{item.unit}</span>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic text-[10px]">No vendor quote</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <TablePaginationBar
            totalItems={filteredConsolidatedList.length}
            currentPage={matPage}
            pageSize={matPageSize}
            onPageChange={setMatPage}
            onPageSizeChange={(size) => {
              setMatPageSize(size);
              setMatPage(1);
            }}
            itemLabel="materials"
          />
        </div>
      )}

      {/* Floating Action Bar for Mobile when items are selected */}
      {selectedKeys.size > 0 && (
        <div className="md:hidden shrink-0 bg-slate-900/95 dark:bg-slate-800/95 backdrop-blur-md text-white p-2.5 rounded-2xl shadow-xl border border-slate-700/80 flex items-center justify-between gap-2 z-20">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="w-5 h-5 rounded-full bg-emerald-500 text-white font-black text-[11px] flex items-center justify-center">
              {selectedKeys.size}
            </span>
            <span className="text-xs font-bold">Selected</span>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
            <select
              onChange={(e) => {
                if (e.target.value) {
                  handleUpdateItemStatus(e.target.value);
                  e.target.value = '';
                }
              }}
              defaultValue=""
              className="px-2 py-1 bg-slate-800 dark:bg-slate-700 text-white rounded-lg font-bold text-[11px] border border-slate-600 outline-none cursor-pointer shrink-0"
            >
              <option value="" disabled>🏷️ Status</option>
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt} value={opt} className="bg-slate-900 text-white">{opt}</option>
              ))}
            </select>

            <button
              onClick={handleCreateRFQ}
              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-bold text-[11px] border border-slate-600 flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <FileText size={11} />
              <span>RFQ</span>
            </button>

            <button
              onClick={handleOpenManualPO}
              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <ShoppingCart size={11} />
              <span>Outward PO</span>
            </button>

            <button
              onClick={handleBulkGeneratePO}
              disabled={submittingPO}
              className="px-2.5 py-1 bg-amber-500 hover:bg-amber-400 text-slate-900 rounded-lg font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <Sparkles size={11} />
              <span>{submittingPO ? "..." : "Auto PO"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="w-full flex-1 min-h-0 flex flex-col overflow-hidden gap-2">
      
      {/* ========================================================================= */}
      {/* VIEW 1: INITIAL MRP NUMBERS LIST (Click on an MRP number to view BOM)     */}
      {/* ========================================================================= */}
      {/* ========================================================================= */}
      {/* VIEW 1: INITIAL MRP NUMBERS LIST & UNIFIED TOP FILTER BAR                */}
      {/* ========================================================================= */}
      {!selectedPlan && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-2">
          
          {/* ========================================================================= */}
          {/* UNIFIED FILTER BAR (Applies to both Plans View and Items Wise View)       */}
          {/* ========================================================================= */}
          {/* Controls Toolbar: Search, View Switcher, 3 Dropdown Filter Tabs, Customer, Toggles, Reset, Refresh in Single Line (PINNED) */}
          <div className="shrink-0 relative z-30 bg-white dark:bg-slate-900 p-2 sm:p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-wrap xl:flex-nowrap items-center justify-between gap-2">
            
            {/* Left Group: Search & View Mode Switcher */}
            <div className="flex items-center gap-2 shrink-0 min-w-0 flex-1 max-w-sm sm:max-w-md">
              {/* Search Box */}
              <div className="relative flex-1 min-w-[130px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="text"
                  placeholder={workbenchViewMode === 'plans' ? "Search MRP #, Customer, FG..." : "Search Material, Vendor, Category..."}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/20 bg-slate-50/50 dark:bg-slate-800/50 text-slate-900 dark:text-white"
                />
                {searchTerm && (
                  <button
                    type="button"
                    onClick={() => setSearchTerm('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs cursor-pointer p-0.5"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              {/* View Mode Toggle: Plans vs Items */}
              <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl text-xs font-semibold shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setWorkbenchViewMode('plans');
                    setSelectedKeys(new Set());
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    workbenchViewMode === 'plans'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title="View MRP Demand Plans"
                >
                  <Layers size={13} />
                  <span>Plans ({filteredMrpList.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWorkbenchViewMode('items');
                    setSelectedKeys(new Set());
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    workbenchViewMode === 'items'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                  title="Consolidated Shortages across Active MRP Plans"
                >
                  <Package size={13} />
                  <span>Items ({filteredConsolidatedList.length})</span>
                </button>
              </div>
            </div>

            {/* Center / Right Group: The Dropdown Filter Tabs + Actions */}
            <div className="flex items-center gap-1.5 shrink-0 flex-wrap sm:flex-nowrap">
              
              {/* TAB 1: Material Planning Status Multi-Select Dropdown */}
              <div className="relative shrink-0" ref={statusDropdownRef}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsStatusDropdownOpen(prev => !prev);
                    setIsPlanDateDropdownOpen(false);
                    setIsTargetDateDropdownOpen(false);
                    setIsCustomerDropdownOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    selectedPlanningStatuses.length > 0
                      ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  <CheckCircle2 size={13} className="text-emerald-500 shrink-0" />
                  <span className="truncate max-w-[130px]">
                    {selectedPlanningStatuses.length === 0
                      ? 'Planning Status'
                      : selectedPlanningStatuses.length === 1
                      ? (PLANNING_STATUS_OPTIONS.find(o => o.id === selectedPlanningStatuses[0])?.label?.split(' ')[0] || '1 Selected')
                      : `Status (${selectedPlanningStatuses.length})`}
                  </span>
                  <ChevronDown size={12} className={`text-slate-400 shrink-0 transition-transform ${isStatusDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isStatusDropdownOpen && (
                  <div onClick={(e) => e.stopPropagation()} className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl z-50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5 px-1">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Planning Status</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedPlanningStatuses(PLANNING_STATUS_OPTIONS.map(o => o.id))}
                          className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline font-bold cursor-pointer"
                        >
                          Select All
                        </button>
                        <span className="text-slate-300 dark:text-slate-600">•</span>
                        <button
                          type="button"
                          onClick={() => setSelectedPlanningStatuses([])}
                          className="text-[11px] text-slate-500 hover:underline font-bold cursor-pointer"
                        >
                          Clear
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1">
                      {PLANNING_STATUS_OPTIONS.map((opt) => {
                        const isSelected = selectedPlanningStatuses.includes(opt.id);
                        const count = statusCounts[opt.id] || 0;
                        const Icon = opt.icon;
                        return (
                          <div
                            key={opt.id}
                            onClick={() => {
                              setSelectedPlanningStatuses(prev => 
                                prev.includes(opt.id) ? prev.filter(s => s !== opt.id) : [...prev, opt.id]
                              );
                            }}
                            className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/80 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2">
                              <div className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                                isSelected 
                                  ? 'bg-emerald-600 border-emerald-600 text-white' 
                                  : 'border-slate-300 dark:border-slate-600'
                              }`}>
                                {isSelected && <Check size={11} className="stroke-[3]" />}
                              </div>
                              <span className={`text-xs flex items-center gap-1.5 ${isSelected ? 'font-bold text-slate-900 dark:text-white' : 'font-medium text-slate-700 dark:text-slate-300'}`}>
                                <Icon size={12} className={opt.color} />
                                {opt.label}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                              {count}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* TAB 2: Plan Date Dropdown */}
              <div className="relative shrink-0" ref={planDateDropdownRef}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsPlanDateDropdownOpen(prev => !prev);
                    setIsStatusDropdownOpen(false);
                    setIsTargetDateDropdownOpen(false);
                    setIsCustomerDropdownOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    planDateFilter !== 'all' || planStartDate || planEndDate
                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  <Calendar size={13} className="text-blue-500 shrink-0" />
                  <span className="truncate max-w-[130px]">
                    Plan: {formatPresetLabel(planDateFilter, planStartDate, planEndDate)}
                  </span>
                  <ChevronDown size={12} className={`text-slate-400 shrink-0 transition-transform ${isPlanDateDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isPlanDateDropdownOpen && (
                  <div onClick={(e) => e.stopPropagation()} className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl z-50 p-3 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Plan Date (Created)</span>
                      {(planDateFilter !== 'all' || planStartDate || planEndDate) && (
                        <button
                          type="button"
                          onClick={() => {
                            setPlanDateFilter('all');
                            setPlanStartDate('');
                            setPlanEndDate('');
                          }}
                          className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-bold cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1">
                      {[
                        { id: 'all', label: 'All Dates' },
                        { id: 'today', label: 'Today' },
                        { id: 'yesterday', label: 'Yesterday' },
                        { id: '7days', label: 'Last 7 Days' },
                        { id: 'thisMonth', label: 'This Month' },
                        { id: 'custom', label: 'Custom Range' },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setPlanDateFilter(p.id as any);
                            if (p.id !== 'custom') {
                              setPlanStartDate('');
                              setPlanEndDate('');
                              setIsPlanDateDropdownOpen(false);
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left transition-all cursor-pointer ${
                            planDateFilter === p.id
                              ? 'bg-blue-600 text-white font-bold shadow-2xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    {planDateFilter === 'custom' && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div>
                          <span className="text-[10px] text-slate-400 font-bold block mb-0.5">From Date</span>
                          <input
                            type="date"
                            value={planStartDate}
                            onChange={(e) => setPlanStartDate(e.target.value)}
                            className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold outline-none text-slate-700 dark:text-slate-200"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 font-bold block mb-0.5">To Date</span>
                          <input
                            type="date"
                            value={planEndDate}
                            onChange={(e) => setPlanEndDate(e.target.value)}
                            className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold outline-none text-slate-700 dark:text-slate-200"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsPlanDateDropdownOpen(false)}
                          className="w-full py-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg cursor-pointer transition-colors mt-1"
                        >
                          Apply Custom
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* TAB 3: Target / Due Date Dropdown */}
              <div className="relative shrink-0" ref={targetDateDropdownRef}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsTargetDateDropdownOpen(prev => !prev);
                    setIsStatusDropdownOpen(false);
                    setIsPlanDateDropdownOpen(false);
                    setIsCustomerDropdownOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    targetDateFilter !== 'all' || targetStartDate || targetEndDate
                      ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  <Calendar size={13} className="text-amber-500 shrink-0" />
                  <span className="truncate max-w-[130px]">
                    Due: {formatPresetLabel(targetDateFilter, targetStartDate, targetEndDate)}
                  </span>
                  <ChevronDown size={12} className={`text-slate-400 shrink-0 transition-transform ${isTargetDateDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isTargetDateDropdownOpen && (
                  <div onClick={(e) => e.stopPropagation()} className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl z-50 p-3 space-y-2.5">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Target / Due Date</span>
                      {(targetDateFilter !== 'all' || targetStartDate || targetEndDate) && (
                        <button
                          type="button"
                          onClick={() => {
                            setTargetDateFilter('all');
                            setTargetStartDate('');
                            setTargetEndDate('');
                          }}
                          className="text-[11px] text-amber-600 dark:text-amber-400 hover:underline font-bold cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1">
                      {[
                        { id: 'all', label: 'All Dates' },
                        { id: 'today', label: 'Today' },
                        { id: 'yesterday', label: 'Yesterday' },
                        { id: '7days', label: 'Last 7 Days' },
                        { id: 'next7days', label: 'Next 7 Days' },
                        { id: 'thisMonth', label: 'This Month' },
                        { id: 'custom', label: 'Custom Range' },
                      ].map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setTargetDateFilter(p.id as any);
                            if (p.id !== 'custom') {
                              setTargetStartDate('');
                              setTargetEndDate('');
                              setIsTargetDateDropdownOpen(false);
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left transition-all cursor-pointer ${
                            targetDateFilter === p.id
                              ? 'bg-amber-600 text-white font-bold shadow-2xs'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>

                    {targetDateFilter === 'custom' && (
                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                        <div>
                          <span className="text-[10px] text-slate-400 font-bold block mb-0.5">From Date</span>
                          <input
                            type="date"
                            value={targetStartDate}
                            onChange={(e) => setTargetStartDate(e.target.value)}
                            className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold outline-none text-slate-700 dark:text-slate-200"
                          />
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-400 font-bold block mb-0.5">To Date</span>
                          <input
                            type="date"
                            value={targetEndDate}
                            onChange={(e) => setTargetEndDate(e.target.value)}
                            className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold outline-none text-slate-700 dark:text-slate-200"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsTargetDateDropdownOpen(false)}
                          className="w-full py-1 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer transition-colors mt-1"
                        >
                          Apply Custom
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Customer Dropdown */}
              <div className="relative shrink-0" ref={customerDropdownRef}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsCustomerDropdownOpen(prev => !prev);
                    setIsStatusDropdownOpen(false);
                    setIsPlanDateDropdownOpen(false);
                    setIsTargetDateDropdownOpen(false);
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                    selectedCustomerFilter !== 'all'
                      ? 'bg-purple-50 dark:bg-purple-950/60 border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200/70'
                  }`}
                >
                  <Building2 size={13} className="text-purple-500 shrink-0" />
                  <span className="truncate max-w-[120px]">
                    {selectedCustomerFilter === 'all' ? 'Customer' : selectedCustomerFilter}
                  </span>
                  <ChevronDown size={12} className={`text-slate-400 shrink-0 transition-transform ${isCustomerDropdownOpen ? 'rotate-180' : ''}`} />
                </button>

                {isCustomerDropdownOpen && (
                  <div onClick={(e) => e.stopPropagation()} className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl z-50 p-2.5 space-y-1.5 max-h-72 overflow-y-auto">
                    <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-1.5 px-1">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Customer</span>
                      {selectedCustomerFilter !== 'all' && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCustomerFilter('all');
                            setIsCustomerDropdownOpen(false);
                          }}
                          className="text-[11px] text-purple-600 dark:text-purple-400 hover:underline font-bold cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="space-y-0.5">
                      <div
                        onClick={() => {
                          setSelectedCustomerFilter('all');
                          setIsCustomerDropdownOpen(false);
                        }}
                        className={`px-2 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                          selectedCustomerFilter === 'all' ? 'bg-purple-600 text-white font-bold' : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        All Customers
                      </div>
                      {availableCustomers.map((cust) => (
                        <div
                          key={cust}
                          onClick={() => {
                            setSelectedCustomerFilter(cust);
                            setIsCustomerDropdownOpen(false);
                          }}
                          className={`px-2 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors truncate ${
                            selectedCustomerFilter === cust ? 'bg-purple-600 text-white font-bold' : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {cust}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Items View Contextual: Category & Supplier */}
              {workbenchViewMode === 'items' && (
                <>
                  <select
                    value={selectedCategoryFilter}
                    onChange={(e) => {
                      setSelectedCategoryFilter(e.target.value);
                      setSelectedKeys(new Set());
                    }}
                    className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 outline-none cursor-pointer max-w-[130px] truncate"
                  >
                    <option value="all">All Categories</option>
                    {availableCategories.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>

                  <select
                    value={selectedVendorFilter}
                    onChange={(e) => {
                      setSelectedVendorFilter(e.target.value);
                      setSelectedKeys(new Set());
                    }}
                    className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 outline-none cursor-pointer max-w-[130px] truncate"
                  >
                    <option value="all">All Suppliers</option>
                    <option value="preferred_only">⭐ Preferred</option>
                    {availableVendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.isPreferred ? "⭐ " : ""}{v.name}</option>
                    ))}
                  </select>
                </>
              )}

              {/* Quick Toggle: Shortages Only */}
              <button
                type="button"
                onClick={() => setOnlyShortages(prev => !prev)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap border shrink-0 flex items-center gap-1 ${
                  onlyShortages
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border-amber-300 dark:border-amber-700 shadow-2xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200/70'
                }`}
                title="Show only items with shortages"
              >
                <span>{onlyShortages ? '✓ Shortages' : 'Shortages'}</span>
              </button>

              {/* Reset All Filters Button */}
              {isAnyFilterActive && (
                <button
                  type="button"
                  onClick={handleResetAllFilters}
                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold rounded-xl cursor-pointer border border-slate-200 dark:border-slate-700 shrink-0 flex items-center gap-1"
                  title="Reset All Filters"
                >
                  <RotateCcw size={11} />
                  <span>Reset</span>
                </button>
              )}

              {/* Refresh Button */}
              <button
                type="button"
                onClick={() => fetchWorkbenchData()}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors bg-white dark:bg-slate-900 cursor-pointer shrink-0"
                title="Refresh Workbench Data"
              >
                <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              </button>
            </div>
          </div>

          {/* Conditional View: Consolidated Items vs Plans List */}
          {workbenchViewMode === 'items' ? (
            renderTypesClassificationView(true)
          ) : (
            <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
              {/* MRP Numbers Table */}
              {loading ? (
                <div className="flex-1 flex flex-col items-center justify-center p-16 text-center">
                  <RefreshCw className="w-8 h-8 animate-spin text-emerald-600 mx-auto mb-2" />
                  <p className="text-xs text-slate-400 font-semibold">Loading MRP Demand Plans...</p>
                </div>
              ) : filteredMrpList.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-16 text-center">
                  <Package className="w-10 h-10 text-slate-300 mx-auto mb-2 opacity-60" />
                  <h3 className="text-xs font-bold text-slate-800 dark:text-slate-200">No MRP Plans Found</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">Adjust your date or status filters, or create an MRP Demand Plan in Tab 1 to start procurement.</p>
                </div>
              ) : (
                <>
                  {/* Desktop Table View (ONLY TABLE SCROLLS) */}
                  <div className="hidden md:block flex-1 min-h-0 overflow-y-auto overflow-x-auto scroll-smooth">
                    <table className="w-full min-w-[880px] text-xs text-left">
                      <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-700 shadow-2xs backdrop-blur-xs">
                        <tr>
                          <th className="p-3.5">MRP Number</th>
                          <th className="p-3.5">Customer & PO Ref</th>
                          <th className="p-3.5">Dates (Plan / Due)</th>
                          <th className="p-3.5">Finished Goods (FG) Demand</th>
                          <th className="p-3.5 text-center">Live Shortages</th>
                          <th className="p-3.5 text-center">In-Transit POs</th>
                          <th className="p-3.5 text-center">Material Planning Status</th>
                          <th className="p-3.5 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {filteredMrpList.map((plan: any, pIdx: number) => {
                          const planKey = plan._id ? String(plan._id) : (plan.mrpNumber || `plan_${pIdx}`);
                          const fgCount = (plan.fgItems || []).length;
                          const firstFG = (plan.fgItems || [])[0];

                          return (
                            <tr 
                              key={planKey}
                              onClick={() => handleSelectPlan(plan)}
                              className="hover:bg-emerald-50/40 dark:hover:bg-emerald-950/20 cursor-pointer transition-colors"
                            >
                              {/* MRP Number */}
                              <td className="p-3.5">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="font-mono text-xs font-black text-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
                                    {plan.mrpNumber}
                                  </span>
                                  {plan.isBOMOutdated && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 animate-pulse" title="FG BOM changed in catalog. Click to view and sync.">
                                      <RefreshCw size={9} /> BOM Changed
                                    </span>
                                  )}
                                </div>
                              </td>

                              {/* Customer & PO */}
                              <td className="p-3.5">
                                {(() => {
                                  const custInfo = getPlanCustomerInfo(plan);

                                  if (custInfo.isMultiCustomer) {
                                    return (
                                      <div>
                                        <div className="flex items-center gap-1 font-bold text-slate-900 dark:text-white text-xs truncate">
                                          <Building2 size={12} className="text-amber-500 shrink-0" />
                                          <span className="truncate" title={custInfo.firstCustomer}>{custInfo.firstCustomer}</span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenCustomerModalForPlan(plan, e)}
                                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 transition-all cursor-pointer shadow-2xs mt-1"
                                          title={`Click to view all ${custInfo.totalCustomers} customers and order references`}
                                        >
                                          <Users size={11} className="text-amber-600 shrink-0" />
                                          <span>+{custInfo.remainingCount} More Customer{custInfo.remainingCount > 1 ? 's' : ''} ({custInfo.totalPOs} PO{custInfo.totalPOs > 1 ? 's' : ''})</span>
                                          <ExternalLink size={10} className="text-amber-500 opacity-80 shrink-0" />
                                        </button>
                                      </div>
                                    );
                                  }

                                  return (
                                    <div>
                                      <div className="flex items-center gap-1 font-bold text-slate-900 dark:text-white text-xs truncate">
                                        <Building2 size={12} className="text-slate-400 shrink-0" />
                                        <span className="truncate" title={custInfo.firstCustomer}>{custInfo.firstCustomer}</span>
                                      </div>
                                      {plan.isConsolidated && plan.customerPOs && plan.customerPOs.length > 1 ? (
                                        <button
                                          type="button"
                                          onClick={(e) => handleOpenCustomerModalForPlan(plan, e)}
                                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 transition-all cursor-pointer shadow-2xs mt-1"
                                          title="Click to view all linked Customer POs"
                                        >
                                          <FileText size={11} className="text-amber-600 shrink-0" />
                                          <span>{plan.customerPOs.length} Linked POs</span>
                                          <ExternalLink size={10} className="text-amber-500 opacity-80 shrink-0" />
                                        </button>
                                      ) : plan.customerPoNumber ? (
                                        <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 block truncate mt-0.5">
                                          PO: {plan.customerPoNumber}
                                        </span>
                                      ) : null}
                                    </div>
                                  );
                                })()}
                              </td>

                              {/* Dates: Plan Date & Due Date */}
                              <td className="p-3.5">
                                <div className="text-[11px] space-y-0.5">
                                  {plan.planDate && (
                                    <div className="text-slate-600 dark:text-slate-400">
                                      <span className="text-[10px] text-slate-400 uppercase font-semibold">Plan: </span>
                                      {new Date(plan.planDate).toLocaleDateString('en-IN')}
                                    </div>
                                  )}
                                  {plan.targetDate && (
                                    <div className="text-amber-700 dark:text-amber-400 font-semibold">
                                      <span className="text-[10px] text-slate-400 uppercase font-semibold">Due: </span>
                                      {new Date(plan.targetDate).toLocaleDateString('en-IN')}
                                    </div>
                                  )}
                                </div>
                              </td>

                              {/* FG Summary */}
                              <td className="p-3.5">
                                <div className="space-y-1">
                                  {(plan.fgItems || []).slice(0, 2).map((fg: any, fgIdx: number) => {
                                    const itemName = fg.fgItem?.name || fg.fgItemName || "FG Item";
                                    const itemDesc = fg.fgItem?.description || fg.fgItem?.descriptions || fg.description;
                                    return (
                                      <div key={fgIdx} className="leading-tight">
                                        <div className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200">
                                          {itemName}
                                          <span className="text-[11px] font-normal text-slate-500 ml-1.5 font-mono">
                                            ({fg.quantity} {fg.unit || 'PCS'})
                                          </span>
                                        </div>
                                        {itemDesc && (
                                          <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">
                                            {itemDesc}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {fgCount > 2 && (
                                    <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                                      +{fgCount - 2} more finished goods
                                    </span>
                                  )}
                                  <span className="text-[10px] text-slate-400 block font-mono">
                                    {fgCount} FG Item{fgCount > 1 ? 's' : ''} planned
                                  </span>
                                </div>
                              </td>

                              {/* Live Shortages */}
                              <td className="p-3.5 text-center">
                                {plan.planTotalShortages > 0 ? (
                                  <span className="inline-flex items-center gap-1 font-bold text-red-600 bg-red-50 dark:bg-red-950 px-2 py-0.5 rounded text-[11px]">
                                    <AlertTriangle size={11} /> {plan.planTotalShortages} Shortage Units
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950 px-2 py-0.5 rounded text-[11px]">
                                    <CheckCircle2 size={11} /> Stock Covered
                                  </span>
                                )}
                              </td>

                              {/* In-Transit POs */}
                              <td className="p-3.5 text-center">
                                {plan.planTotalInTransit > 0 ? (
                                  <span className="font-bold text-blue-600 bg-blue-50 dark:bg-blue-950 px-2 py-0.5 rounded text-[11px]">
                                    {plan.planTotalInTransit} Units In-Transit
                                  </span>
                                ) : (
                                  <span className="text-slate-300">-</span>
                                )}
                              </td>

                              {/* Material Planning Status */}
                              <td className="p-3.5 text-center">
                                {plan.planTotalShortages === 0 ? (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 whitespace-nowrap">
                                    ✅ Material Planned / Covered
                                  </span>
                                ) : plan.planTotalInTransit >= plan.planTotalShortages ? (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 whitespace-nowrap">
                                    🚚 PO In-Transit
                                  </span>
                                ) : plan.planTotalInTransit > 0 ? (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-300 whitespace-nowrap">
                                    ⏳ Partially In-Transit
                                  </span>
                                ) : (
                                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 inline-flex items-center gap-1 whitespace-nowrap">
                                    <AlertTriangle size={10} /> ⚠️ Not Planned
                                  </span>
                                )}
                              </td>

                              {/* Open BOM Trigger Button */}
                              <td className="p-3.5 text-right">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleSelectPlan(plan);
                                  }}
                                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1 ml-auto cursor-pointer"
                                >
                                  <span>View Nested BOM</span>
                                  <ChevronRight size={13} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Dedicated Native Mobile Cards View */}
                  <div className="md:hidden flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2.5 divide-y divide-slate-100 dark:divide-slate-800/80">
                    {filteredMrpList.map((plan: any, pIdx: number) => {
                      const planKey = plan._id ? String(plan._id) : (plan.mrpNumber || `plan_${pIdx}`);
                      const fgCount = (plan.fgItems || []).length;
                      const firstFG = (plan.fgItems || [])[0];

                      return (
                        <div
                          key={planKey}
                          onClick={() => handleSelectPlan(plan)}
                          className="bg-white dark:bg-slate-900/90 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-3.5 shadow-xs hover:border-emerald-300 dark:hover:border-emerald-700 active:scale-[0.99] transition-all cursor-pointer space-y-3"
                        >
                          {/* Top: MRP # & Live Shortages chip */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-mono text-xs font-black text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/70 px-2.5 py-1 rounded-xl border border-emerald-200 dark:border-emerald-800">
                                {plan.mrpNumber}
                              </span>
                              {plan.isBOMOutdated && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 flex items-center gap-1 animate-pulse">
                                  <RefreshCw size={9} /> BOM Changed
                                </span>
                              )}
                            </div>
                            {plan.planTotalShortages > 0 ? (
                              <span className="inline-flex items-center gap-1 font-bold text-red-600 bg-red-50 dark:bg-red-950/70 border border-red-200 px-2.5 py-1 rounded-xl text-[10.5px]">
                                <AlertTriangle size={11} /> {plan.planTotalShortages} Shortages
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 px-2.5 py-1 rounded-xl text-[10.5px]">
                                <CheckCircle2 size={11} /> Stock Covered
                              </span>
                            )}
                          </div>

                          {/* Customer & PO */}
                          <div className="flex items-center justify-between text-xs">
                            {(() => {
                              const custInfo = getPlanCustomerInfo(plan);

                              return (
                                <>
                                  <div className="flex items-center gap-1.5 text-slate-800 dark:text-slate-200 font-bold truncate">
                                    <Building2 size={13} className={custInfo.isMultiCustomer ? "text-amber-500 shrink-0" : "text-slate-400 shrink-0"} />
                                    <span className="truncate">{custInfo.firstCustomer}</span>
                                  </div>

                                  {custInfo.isMultiCustomer ? (
                                    <button
                                      type="button"
                                      onClick={(e) => handleOpenCustomerModalForPlan(plan, e)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0 cursor-pointer shadow-2xs"
                                      title={`View all ${custInfo.totalCustomers} customers and ${custInfo.totalPOs} POs`}
                                    >
                                      <Users size={11} className="text-amber-600 shrink-0" />
                                      <span>+{custInfo.remainingCount} More ({custInfo.totalPOs} POs)</span>
                                    </button>
                                  ) : plan.isConsolidated && plan.customerPOs && plan.customerPOs.length > 1 ? (
                                    <button
                                      type="button"
                                      onClick={(e) => handleOpenCustomerModalForPlan(plan, e)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10.5px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0 cursor-pointer"
                                    >
                                      <FileText size={11} className="text-amber-600 shrink-0" />
                                      <span>{plan.customerPOs.length} POs</span>
                                    </button>
                                  ) : plan.customerPoNumber ? (
                                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-lg">
                                      PO: {plan.customerPoNumber}
                                    </span>
                                  ) : null}
                                </>
                              );
                            })()}
                          </div>

                          {/* FG Demand Summary (Strict rule compliance: AGENTS.md) */}
                          <div className="bg-slate-50/80 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 space-y-1.5">
                            {(plan.fgItems || []).map((fg: any, fgIdx: number) => {
                              const itemName = fg.fgItem?.name || fg.fgItemName || "FG Item";
                              const itemDesc = fg.fgItem?.description || fg.fgItem?.descriptions || fg.description;
                              return (
                                <div key={fgIdx} className="space-y-0.5 border-b border-slate-100 dark:border-slate-800/80 pb-1.5 last:border-b-0 last:pb-0">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-bold text-slate-900 dark:text-white">
                                      {itemName}
                                    </span>
                                    <span className="font-mono text-[10px] text-slate-400 font-bold">
                                      {fg.quantity} {fg.unit || 'PCS'}
                                    </span>
                                  </div>
                                  {itemDesc && (
                                    <div className="text-[11px] text-slate-500 italic line-clamp-1">
                                      {itemDesc}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>

                          {/* Bottom info & Action */}
                          <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                            <div className="space-y-0.5 text-slate-500 text-[10.5px]">
                              {plan.targetDate && (
                                <div className="text-amber-600 dark:text-amber-400 font-semibold">
                                  Due: {new Date(plan.targetDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                                </div>
                              )}
                              {plan.planTotalInTransit > 0 && (
                                <div className="text-blue-600 font-semibold">
                                  🚚 {plan.planTotalInTransit} In-Transit
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelectPlan(plan);
                              }}
                              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1 cursor-pointer"
                            >
                              <span>View Nested BOM</span>
                              <ChevronRight size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* VIEW 2: SELECTED MRP PLAN WORKBENCH WITH NESTED BOM & CLASSIFICATIONS     */}
      {/* ========================================================================= */}
      {selectedPlan && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden gap-2">
          
          {/* Top Header Bar with Navigation, Customer PO Popup & Actions (SINGLE LINE PINNED) */}
          <div className="shrink-0 bg-white dark:bg-slate-900 p-2 sm:p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs flex items-center justify-between gap-3 overflow-x-auto no-scrollbar whitespace-nowrap min-w-0">
            
            {/* Left Section: Back, MRP Number, Customer & PO Popup Trigger, Budget Guard */}
            <div className="flex items-center gap-2 shrink-0 min-w-0">
              <button
                type="button"
                onClick={handleBackToList}
                className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors flex items-center gap-1.5 text-xs font-bold cursor-pointer shrink-0"
                title="Back to All MRP Plans"
              >
                <ArrowLeft size={14} />
                <span>All MRPs</span>
              </button>

              <span className="px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs font-mono font-black shrink-0">
                {selectedPlan.mrpNumber}
              </span>

              {/* Customer & PO Details Button (Opens Popup Modal) */}
              <button
                type="button"
                onClick={() => {
                  setCustomerModalPlan(selectedPlan);
                  setIsCustomerPoModalOpen(true);
                }}
                className="px-2.5 py-1 rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/60 dark:hover:bg-purple-900/60 text-purple-700 dark:text-purple-300 font-bold text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs shrink-0"
                title={`Click to view Customer & PO details\nCustomer: ${selectedPlan.customerName || 'Internal Demand'}\nPO: ${selectedPlan.customerPoNumber || 'N/A'}`}
              >
                <Building2 size={12} className="text-purple-600 dark:text-purple-400 shrink-0" />
                <span>Customer & PO</span>
                {linkedCustomerPOs.length > 1 && (
                  <span className="px-1.5 py-0.2 rounded-xs text-[10px] font-bold bg-purple-200 dark:bg-purple-900 text-purple-900 dark:text-purple-200">
                    {linkedCustomerPOs.length}
                  </span>
                )}
              </button>

              {/* Budget Guard Pill */}
              {selectedPlan.targetExpense > 0 && (
                <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold flex items-center gap-1 shrink-0 ${
                  selectedPlan.committedExpense > selectedPlan.targetExpense
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200'
                    : selectedPlan.committedExpense >= selectedPlan.targetExpense * 0.85
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200'
                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200'
                }`} title={`Committed: ₹${(selectedPlan.committedExpense || 0).toLocaleString('en-IN')} / Target: ₹${selectedPlan.targetExpense.toLocaleString('en-IN')}`}>
                  <Target size={11} />
                  <span>Budget: ₹{(selectedPlan.committedExpense || 0).toLocaleString('en-IN')} / ₹{selectedPlan.targetExpense.toLocaleString('en-IN')}</span>
                  {selectedPlan.committedExpense > selectedPlan.targetExpense && <span className="font-black text-rose-600">🚨 (Over)</span>}
                </span>
              )}
            </div>

            {/* View Mode Switcher & Top Actions */}
            <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
              
              {/* Mode Toggle: Nested Tree vs Type Classification */}
              <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-bold shrink-0">
                <button
                  onClick={() => {
                    setViewMode('nested-tree');
                    setSelectedKeys(new Set());
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer shrink-0 whitespace-nowrap ${
                    viewMode === 'nested-tree'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <GitBranch size={13} />
                  <span>Nested BOM Tree</span>
                </button>

                <button
                  onClick={() => {
                    setViewMode('consolidated-types');
                    setSelectedKeys(new Set());
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer shrink-0 whitespace-nowrap ${
                    viewMode === 'consolidated-types'
                      ? 'bg-white dark:bg-slate-900 text-emerald-600 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Layers size={13} />
                  <span>Type Classification</span>
                </button>
              </div>

              {/* PDF Export Button (Visible on Tree view) */}
              {viewMode === 'nested-tree' && (
                <button
                  onClick={handleExportBOMPDF}
                  className="px-3.5 py-1.5 bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0 whitespace-nowrap"
                  title="Export Multi-Level BOM PDF"
                >
                  <Download size={13} />
                  <span>Export BOM PDF</span>
                </button>
              )}

              {/* Excel Export Button (Export Multi-Level BOM & Classification sheets) */}
              <button
                onClick={handleExportBOMExcel}
                className="px-3.5 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0 whitespace-nowrap"
                title="Export Nested BOM & Type Classification (RM, BO, Components) to Excel"
              >
                <FileSpreadsheet size={13} />
                <span>Export BOM Excel</span>
              </button>

              {/* Sync Plan (BOM, Customer PO & Sales Price) Button */}
              <button
                onClick={handleSyncBOM}
                disabled={syncingBOM}
                className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-bold text-xs rounded-xl border border-amber-200 dark:border-amber-800 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                title="Synchronize latest BOM configurations, Customer PO quantities & prices, and Sales Price Lists"
              >
                <RefreshCw size={13} className={syncingBOM ? "animate-spin text-amber-600" : ""} />
                <span>{syncingBOM ? "Syncing..." : "Sync Plan (BOM & PO)"}</span>
              </button>

              {/* Dashboard Metrics Toggle */}
              <button
                onClick={() => setShowQuickMetrics(!showQuickMetrics)}
                className={`px-3 py-1.5 rounded-xl border font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap ${
                  showQuickMetrics
                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-950/60 dark:border-indigo-700 dark:text-indigo-300 shadow-xs'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
                }`}
                title={showQuickMetrics ? "Hide Dashboard Summary Metrics" : "Show Dashboard Summary Metrics"}
              >
                <BarChart3 size={13} className={showQuickMetrics ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400"} />
                <span>{showQuickMetrics ? "Hide Dashboard" : "Show Dashboard"}</span>
              </button>

              <button
                onClick={() => fetchWorkbenchData(selectedPlan._id)}
                className="p-2 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl cursor-pointer shrink-0"
                title="Refresh Live Stock"
              >
                <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              </button>
            </div>
          </div>

          {/* Outdated BOM Alert Banner */}
          {selectedPlan.isBOMOutdated && (
            <div className="shrink-0 p-2.5 bg-amber-500/10 border border-amber-400/30 rounded-xl flex items-center justify-between gap-3 text-amber-800 dark:text-amber-300 text-xs">
              <div className="flex items-center gap-2">
                <AlertTriangle size={15} className="text-amber-600 shrink-0" />
                <span><strong>BOM Configuration Changed:</strong> The Finished Goods BOM for this plan has been modified in the catalog. Sync now to refresh material requirements, cut sizes, and shortages.</span>
              </div>
              <button
                onClick={handleSyncBOM}
                disabled={syncingBOM}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg text-xs transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={syncingBOM ? "animate-spin" : ""} />
                Sync Now
              </button>
            </div>
          )}

          {/* Quick Metrics Bar (HIDDEN BY DEFAULT - TOGGLEABLE) */}
          {showQuickMetrics && (
            <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 sm:p-2.5 rounded-xl shadow-xs">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Finished Goods</span>
                <div className="text-lg sm:text-xl font-black text-slate-900 dark:text-white mt-0.5">
                  {(selectedPlan.fgItems || []).length} <span className="text-xs font-semibold text-slate-400">items</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 sm:p-2.5 rounded-xl shadow-xs">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-red-500">Net Shortages</span>
                <div className="text-lg sm:text-xl font-black text-red-600 dark:text-red-400 mt-0.5">
                  {selectedPlan.planTotalShortages} <span className="text-xs font-semibold text-slate-400">units</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 sm:p-2.5 rounded-xl shadow-xs">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-blue-500">In-Transit Open POs</span>
                <div className="text-lg sm:text-xl font-black text-blue-600 mt-0.5">
                  {selectedPlan.planTotalInTransit} <span className="text-xs font-semibold text-slate-400">units</span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2 sm:p-2.5 rounded-xl shadow-xs">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-600">Procurement Status</span>
                <div className="mt-1">
                  {selectedPlan.isProcurementFulfilled ? (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      ✅ Fulfilled
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                      ⏳ Shortages Pending
                    </span>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Active Excel Column Filters Strip */}
          {isAnyExcelFilterActive && (
            <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 rounded-xl text-xs">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                <span className="font-bold text-indigo-900 dark:text-indigo-200 flex items-center gap-1">
                  <Filter size={12} className="text-indigo-600 dark:text-indigo-400" />
                  Active Column Filters:
                </span>
                {colFilterMaterialName.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Material: <strong>{colFilterMaterialName.length}</strong>
                    <button onClick={() => setColFilterMaterialName([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {colFilterCategory.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Category: <strong>{colFilterCategory.join(', ')}</strong>
                    <button onClick={() => setColFilterCategory([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {(colFilterGrossRequired.length > 0 || numCondGrossRequired !== 'all') && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Gross Req: <strong>{numCondGrossRequired !== 'all' ? (numCondGrossRequired === 'gt0' ? '> 0' : '= 0') : `${colFilterGrossRequired.length} values`}</strong>
                    <button onClick={() => { setColFilterGrossRequired([]); setNumCondGrossRequired('all'); }} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {(colFilterLiveStock.length > 0 || numCondLiveStock !== 'all') && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Stock: <strong>{numCondLiveStock !== 'all' ? (numCondLiveStock === 'gt0' ? '> 0' : '= 0') : `${colFilterLiveStock.length} values`}</strong>
                    <button onClick={() => { setColFilterLiveStock([]); setNumCondLiveStock('all'); }} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {(colFilterInTransit.length > 0 || numCondInTransit !== 'all') && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    In-Transit: <strong>{numCondInTransit !== 'all' ? (numCondInTransit === 'gt0' ? '> 0' : '= 0') : `${colFilterInTransit.length} values`}</strong>
                    <button onClick={() => { setColFilterInTransit([]); setNumCondInTransit('all'); }} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {(colFilterShortage.length > 0 || numCondShortage !== 'all') && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Shortage: <strong>{numCondShortage !== 'all' ? (numCondShortage === 'gt0' ? '> 0' : '= 0') : `${colFilterShortage.length} values`}</strong>
                    <button onClick={() => { setColFilterShortage([]); setNumCondShortage('all'); }} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {colFilterPreferredSupplier.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Supplier: <strong>{colFilterPreferredSupplier.length} selected</strong>
                    <button onClick={() => setColFilterPreferredSupplier([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {colFilterPlanningRemark.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Remark: <strong>{colFilterPlanningRemark.join(', ')}</strong>
                    <button onClick={() => setColFilterPlanningRemark([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {colFilterPONumber.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    PO: <strong>{colFilterPONumber.join(', ')}</strong>
                    <button onClick={() => setColFilterPONumber([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {colFilterBOMStatus.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Status: <strong>{colFilterBOMStatus.join(', ')}</strong>
                    <button onClick={() => setColFilterBOMStatus([])} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
                {tableSortConfig && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 rounded-md text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                    Sort: <strong>{tableSortConfig.key} ({tableSortConfig.direction})</strong>
                    <button onClick={() => setTableSortConfig(null)} className="hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                )}
              </div>

              <button
                onClick={handleResetExcelFilters}
                className="px-2.5 py-1 bg-white hover:bg-rose-50 dark:bg-slate-900 dark:hover:bg-rose-950 text-rose-600 dark:text-rose-400 font-bold text-[11px] rounded-lg border border-rose-200 dark:border-rose-900 transition-colors shrink-0 cursor-pointer shadow-2xs"
              >
                Clear All Filters
              </button>
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 1: NESTED MULTI-LEVEL BOM TREE VIEW (9 COLUMNS WITH EXCEL FILTERS)    */}
          {/* ========================================================================= */}
          {viewMode === 'nested-tree' && (
            <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1 scroll-smooth">
              {(selectedPlan.fgItems || []).map((fg: any, fgIdx: number) => {
                const fgKey = `${selectedPlan._id}_fg_${fgIdx}`;
                const isExpanded = expandedNodes.has(fgKey) || true;
                const displayedMaterials = sortItems((fg.nestedMaterials || []).filter(matchesExcelFilters));

                return (
                  <div key={fgIdx} className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs">
                    
                    {/* Level 1: Finished Good / Assembly Header */}
                    <div 
                      onClick={() => toggleExpandNode(fgKey)}
                      className="p-3.5 bg-slate-50 dark:bg-slate-800/60 flex justify-between items-center cursor-pointer hover:bg-slate-100/60 transition-colors border-b border-slate-200 dark:border-slate-700"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="p-1 rounded bg-emerald-600 text-white text-[9px] font-black uppercase">
                          Level 1: Assembly / FG
                        </span>
                        <span className="font-bold text-sm text-slate-900 dark:text-white">
                          {fg.fgItem?.name || fg.fgItemName || "FG Item"}
                        </span>
                        {(fg.fgItem?.description || fg.fgItem?.descriptions || fg.description) && (
                          <span className="text-xs text-slate-500 italic font-normal">({fg.fgItem?.description || fg.fgItem?.descriptions || fg.description})</span>
                        )}
                        {fg.bomNumber && (
                          <span className="px-1.5 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 font-mono text-[9px]">
                            {fg.bomNumber}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        <span className="font-bold text-slate-600 dark:text-slate-300">
                          Order Target: <strong>{fg.quantity} {fg.unit}</strong>
                          {fg.hasSecondaryUnit && fg.secondaryUnit && (
                            <span className="text-[10px] text-slate-400 font-medium ml-1">
                              ({Math.round(fg.quantity * (Number(fg.conversionFactor) || 1))} {fg.secondaryUnit})
                            </span>
                          )}
                        </span>
                        <span className="font-bold text-teal-600">
                          GRN Received: <strong>{fg.receivedQuantity} {fg.unit}</strong>
                          {fg.hasSecondaryUnit && fg.secondaryUnit && (
                            <span className="text-[10px] text-teal-500/80 font-medium ml-1">
                              ({Math.round(fg.receivedQuantity * (Number(fg.conversionFactor) || 1))} {fg.secondaryUnit})
                            </span>
                          )}
                        </span>
                        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      </div>
                    </div>

                    {/* Level 2, 3, 4: Nested Child Materials Table (9 Standardized Columns) */}
                    {isExpanded && (
                      <>
                        {/* Desktop Table View */}
                        <div className="hidden md:block overflow-x-auto scroll-smooth">
                          <table className="w-full min-w-[960px] text-xs text-left">
                            <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-700 shadow-2xs backdrop-blur-xs">
                              <tr>
                                <th className="p-3">
                                  <ColumnFilter
                                    column="materialName"
                                    title="Material Name & Description"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterMaterialName}
                                    onFilterChange={setColFilterMaterialName}
                                    getValue={(item) => item.materialName || '-'}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                                <th className="p-3">
                                  <ColumnFilter
                                    column="category"
                                    title="Category"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterCategory}
                                    onFilterChange={setColFilterCategory}
                                    getValue={(item) => item.category || '-'}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="grossRequired"
                                    title="Gross Required"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterGrossRequired}
                                    onFilterChange={setColFilterGrossRequired}
                                    getValue={(item) => String(Number(item.grossRequired ?? item.totalRequired ?? item.requiredQuantity ?? 0))}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                    isNumeric={true}
                                    numericCondition={numCondGrossRequired}
                                    onNumericConditionChange={setNumCondGrossRequired}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="currentPhysicalStock"
                                    title="Live Stock"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterLiveStock}
                                    onFilterChange={setColFilterLiveStock}
                                    getValue={(item) => String(Number(item.currentPhysicalStock ?? 0))}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                    isNumeric={true}
                                    numericCondition={numCondLiveStock}
                                    onNumericConditionChange={setNumCondLiveStock}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="totalInTransitPO"
                                    title="In-Transit PO"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterInTransit}
                                    onFilterChange={setColFilterInTransit}
                                    getValue={(item) => String(Number(item.totalInTransitPO ?? 0))}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                    isNumeric={true}
                                    numericCondition={numCondInTransit}
                                    onNumericConditionChange={setNumCondInTransit}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="netShortage"
                                    title="True Net Shortage"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterShortage}
                                    onFilterChange={setColFilterShortage}
                                    getValue={(item) => String(Number(item.netShortage ?? 0))}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                    isNumeric={true}
                                    numericCondition={numCondShortage}
                                    onNumericConditionChange={setNumCondShortage}
                                  />
                                </th>
                                <th className="p-3">
                                  <ColumnFilter
                                    column="preferredSupplier"
                                    title="Preferred Supplier"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterPreferredSupplier}
                                    onFilterChange={setColFilterPreferredSupplier}
                                    getValue={(item) => item.bestVendor?.vendorName || item.bestVendor?.name || 'No Quote'}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="materialPlanningStatus"
                                    title="Planning Remark"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterPlanningRemark}
                                    onFilterChange={setColFilterPlanningRemark}
                                    getValue={(item) => item.materialPlanningStatus || (Number(item.netShortage ?? 0) === 0 ? 'Stock Covered' : 'Not Planned')}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="poNumber"
                                    title="PO Number"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterPONumber}
                                    onFilterChange={setColFilterPONumber}
                                    getValue={(item) => item.poNumber || (Array.isArray(item.poNumbers) ? item.poNumbers[0] : '') || 'No PO'}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                                <th className="p-3 text-center">
                                  <ColumnFilter
                                    column="status"
                                    title="BOM Item Status"
                                    data={activeDatasetForFilters}
                                    currentFilters={colFilterBOMStatus}
                                    onFilterChange={setColFilterBOMStatus}
                                    getValue={(item) => item.status || 'Pending'}
                                    sortConfig={tableSortConfig}
                                    onSortChange={handleSortChange}
                                  />
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                              {displayedMaterials.length === 0 ? (
                                <tr>
                                  <td colSpan={10} className="p-8 text-center text-slate-400 italic">
                                    No nested materials match the active column filters.
                                  </td>
                                </tr>
                              ) : (
                                displayedMaterials.map((nMat: any, nIdx: number) => {
                                  const levelIndent = nMat.level ? (nMat.level - 1) * 16 : 0;
                                  const currentStatus = nMat.status || 'Pending';

                                  return (
                                    <tr key={nIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                                      {/* 1. Material Name & Description (Strict AGENTS.md Standard) */}
                                      <td className="p-3">
                                        <div style={{ paddingLeft: `${levelIndent}px` }} className="flex items-start gap-1.5">
                                          {nMat.level > 1 && (
                                            <span className="text-slate-400 font-mono text-xs mt-0.5 shrink-0" title={`Level ${nMat.level}`}>
                                              ↳
                                            </span>
                                          )}
                                          <div className="min-w-0">
                                            <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white leading-tight">
                                              {nMat.materialName}
                                            </div>
                                            {(nMat.description || nMat.descriptions) && (
                                              <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                                {nMat.description || nMat.descriptions}
                                              </div>
                                            )}
                                          </div>
                                        </div>
                                      </td>

                                      {/* 2. Category */}
                                      <td className="p-3">
                                        <span className={`px-2 py-0.5 rounded text-[9px] font-bold border ${
                                          nMat.itemType === 'SubAssembly' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300 dark:border-amber-700' :
                                          nMat.itemType === 'Component' ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border-purple-300 dark:border-purple-700' :
                                          nMat.itemType === 'BO' ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700' :
                                          nMat.itemType === 'Assembly' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700' :
                                          'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-300 dark:border-blue-700'
                                        }`}>
                                          {nMat.category || '-'}
                                        </span>
                                      </td>

                                      {/* 3. Gross Required */}
                                      <td className="p-3 text-center">
                                        <div className="flex flex-col items-center">
                                          {renderDualUnitQty(
                                            Number(nMat.totalRequired || nMat.requiredQuantity || nMat.grossRequired) || 0,
                                            nMat.unit,
                                            nMat
                                          )}
                                          <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 mt-0.5" title="Requirement per Finished Good unit">
                                            (Req/FG: {Number(nMat.quantityPerFG) || 1} {nMat.unit})
                                          </span>
                                        </div>
                                      </td>

                                      {/* 4. Live Stock */}
                                      <td className="p-3 text-center">
                                        {renderDualUnitQty(
                                          Number(nMat.currentPhysicalStock) || 0,
                                          nMat.unit,
                                          nMat,
                                          { fontClass: 'font-semibold text-slate-600 dark:text-slate-400' }
                                        )}
                                      </td>

                                      {/* 5. In-Transit PO */}
                                      <td className="p-3 text-center">
                                        {renderDualUnitQty(
                                          Number(nMat.totalInTransitPO) || 0,
                                          nMat.unit,
                                          nMat,
                                          { isInTransit: true }
                                        )}
                                      </td>

                                      {/* 6. True Net Shortage */}
                                      <td className="p-3 text-center">
                                        {renderDualUnitQty(
                                          Number(nMat.netShortage) || 0,
                                          nMat.unit,
                                          nMat,
                                          { isShortage: true }
                                        )}
                                      </td>

                                      {/* 7. Preferred Supplier */}
                                      <td className="p-3">
                                        {nMat.bestVendor ? (
                                          <div className="text-[11px]">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <span className="font-bold text-slate-800 dark:text-slate-200">{nMat.bestVendor.vendorName}</span>
                                              {nMat.bestVendor.isPreferred && (
                                                <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300">
                                                  ⭐ Preferred
                                                </span>
                                              )}
                                            </div>
                                            <span className="text-slate-400 block text-[10px] font-mono">₹{Number(nMat.bestVendor.rate).toLocaleString('en-IN', { minimumFractionDigits: 2 })} / {nMat.unit}</span>
                                          </div>
                                        ) : (
                                          <span className="text-slate-400 italic text-[10px]">No vendor quote</span>
                                        )}
                                      </td>

                                      {/* 8. Planning Remark */}
                                      <td className="p-3 text-center">
                                        {(() => {
                                          const pStatus = nMat.materialPlanningStatus || (Number(nMat.netShortage || 0) === 0 ? 'Stock Covered' : 'Not Planned');
                                          if (pStatus === 'Completed') {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-300 whitespace-nowrap">
                                                ✓ Completed
                                              </span>
                                            );
                                          }
                                          if (pStatus === 'PO Sent') {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-300 whitespace-nowrap">
                                                📦 PO Sent
                                              </span>
                                            );
                                          }
                                          if (pStatus === 'Raised RFQ') {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 whitespace-nowrap">
                                                📑 RFQ Raised
                                              </span>
                                            );
                                          }
                                          if (pStatus === 'PO In-Transit') {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300 border border-cyan-300 whitespace-nowrap">
                                                🚚 PO In-Transit
                                              </span>
                                            );
                                          }
                                          if (pStatus === 'Partially In-Transit') {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border border-purple-300 whitespace-nowrap">
                                                ⏳ Partial In-Transit
                                              </span>
                                            );
                                          }
                                          if (pStatus === 'Stock Covered' || Number(nMat.netShortage || 0) === 0) {
                                            return (
                                              <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 whitespace-nowrap">
                                                ✅ Stock Covered
                                              </span>
                                            );
                                          }
                                          return (
                                            <span className="px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 inline-flex items-center gap-1 whitespace-nowrap">
                                              <AlertTriangle size={10} /> ⚠️ Not Planned
                                            </span>
                                          );
                                        })()}
                                      </td>

                                      {/* 9. PO Number */}
                                      <td className="p-3 text-center">
                                        {nMat.poNumber || (Array.isArray(nMat.poNumbers) && nMat.poNumbers.length > 0) ? (
                                          <div className="inline-flex flex-col items-center gap-0.5">
                                            <span 
                                              className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shadow-2xs whitespace-nowrap"
                                              title={`PO Number: ${nMat.poNumbers?.join(', ') || nMat.poNumber}`}
                                            >
                                              📄 {nMat.poNumber || nMat.poNumbers?.[0]}
                                            </span>
                                            {Array.isArray(nMat.poNumbers) && nMat.poNumbers.length > 1 && (
                                              <span className="text-[9px] text-slate-400 font-mono">
                                                +{nMat.poNumbers.length - 1} more
                                              </span>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="text-slate-400 font-mono text-[11px]">-</span>
                                        )}
                                      </td>

                                      {/* 10. BOM Item Status */}
                                      <td className="p-3 text-center">
                                        <div className="inline-block relative">
                                          <select
                                            value={currentStatus}
                                            onChange={(e) => handleUpdateItemStatus(e.target.value, nMat)}
                                            className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-5 text-center transition-all ${getStatusBadgeClass(currentStatus)}`}
                                          >
                                            {STATUS_OPTIONS.map((opt) => (
                                              <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">
                                                {opt}
                                              </option>
                                            ))}
                                          </select>
                                          <ChevronDown size={10} className="absolute right-1.5 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })
                              )}
                            </tbody>
                          </table>
                        </div>

                        {/* Mobile Cards View for Nested Materials */}
                        <div className="md:hidden p-2.5 space-y-2 divide-y divide-slate-100 dark:divide-slate-800">
                          {displayedMaterials.length === 0 ? (
                            <div className="p-4 text-center text-slate-400 italic text-xs">
                              No nested materials match the active column filters.
                            </div>
                          ) : (
                            displayedMaterials.map((nMat: any, nIdx: number) => {
                              const currentStatus = nMat.status || 'Pending';

                              return (
                                <div key={nIdx} className="pt-2 first:pt-0 space-y-1.5 text-xs">
                                  <div className="flex items-start justify-between gap-1.5">
                                    <div className="flex items-start gap-1 min-w-0">
                                      {nMat.level > 1 && (
                                        <span className="text-slate-400 font-mono text-[10px] mt-0.5 shrink-0">
                                          {'↳'.repeat(nMat.level - 1)}
                                        </span>
                                      )}
                                      <div className="min-w-0">
                                        <span className="font-bold text-slate-800 dark:text-slate-200">
                                          {nMat.materialName}
                                        </span>
                                        {(nMat.description || nMat.descriptions) && (
                                          <span className="block text-[10.5px] text-slate-500 italic mt-0.5 line-clamp-2">
                                            {nMat.description || nMat.descriptions}
                                          </span>
                                        )}
                                      </div>
                                    </div>

                                    <span className={`shrink-0 px-2 py-0.5 rounded text-[9px] font-bold border ${
                                      nMat.itemType === 'SubAssembly' ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border-amber-300 dark:border-amber-700' :
                                      nMat.itemType === 'Component' ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300 border-purple-300 dark:border-purple-700' :
                                      nMat.itemType === 'BO' ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700' :
                                      nMat.itemType === 'Assembly' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700' :
                                      'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border-blue-300 dark:border-blue-700'
                                    }`}>
                                      {nMat.category || '-'}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-4 gap-1.5 bg-slate-50/80 dark:bg-slate-800/50 p-2 rounded-xl text-center">
                                    <div>
                                      <span className="text-[9px] uppercase tracking-wider text-slate-400 font-bold block">Req/FG</span>
                                      <div className="mt-0.5">{renderDualUnitQty(Number(nMat.quantityPerFG) || 1, nMat.unit, nMat, { isPerFG: true, fontClass: 'font-mono text-[11px] text-slate-600 dark:text-slate-400' })}</div>
                                    </div>
                                    <div>
                                      <span className="text-[9px] uppercase tracking-wider text-slate-400 font-bold block">Total Req</span>
                                      <div className="mt-0.5">{renderDualUnitQty(Number(nMat.totalRequired || nMat.requiredQuantity || nMat.grossRequired) || 0, nMat.unit, nMat)}</div>
                                    </div>
                                    <div>
                                      <span className="text-[9px] uppercase tracking-wider text-slate-400 font-bold block">Live Stock</span>
                                      <div className="mt-0.5">{renderDualUnitQty(Number(nMat.currentPhysicalStock) || 0, nMat.unit, nMat, { fontClass: 'font-semibold text-[11px] text-slate-600 dark:text-slate-400' })}</div>
                                    </div>
                                    <div>
                                      <span className="text-[9px] uppercase tracking-wider text-slate-400 font-bold block">Shortage</span>
                                      <div className="mt-0.5">{renderDualUnitQty(Number(nMat.netShortage) || 0, nMat.unit, nMat, { isShortage: true })}</div>
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-between gap-2 pt-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {(() => {
                                        const pStatus = nMat.materialPlanningStatus || (Number(nMat.netShortage || 0) === 0 ? 'Stock Covered' : 'Not Planned');
                                        return (
                                          <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400">
                                            Status: <strong>{pStatus}</strong>
                                          </span>
                                        );
                                      })()}
                                      {(nMat.poNumber || (Array.isArray(nMat.poNumbers) && nMat.poNumbers.length > 0)) && (
                                        <span 
                                          className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                                          title={`PO Number: ${nMat.poNumbers?.join(', ') || nMat.poNumber}`}
                                        >
                                          📄 {nMat.poNumber || nMat.poNumbers?.[0]}
                                        </span>
                                      )}
                                    </div>
                                    <div className="inline-block relative">
                                      <select
                                        value={currentStatus}
                                        onChange={(e) => handleUpdateItemStatus(e.target.value, nMat)}
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border outline-none cursor-pointer appearance-none pr-4 text-center transition-all ${getStatusBadgeClass(currentStatus)}`}
                                      >
                                        {STATUS_OPTIONS.map((opt) => (
                                          <option key={opt} value={opt} className="text-slate-800 bg-white dark:bg-slate-900 dark:text-slate-200">
                                            {opt}
                                          </option>
                                        ))}
                                      </select>
                                      <ChevronDown size={8} className="absolute right-1 top-1/2 -translate-y-1/2 pointer-events-none opacity-60" />
                                    </div>
                                  </div>

                                  {nMat.bestVendor && (
                                    <div className="flex items-center justify-between text-[10.5px] text-slate-500 pt-0.5">
                                      <span className="font-semibold text-slate-700 dark:text-slate-300">Quote: {nMat.bestVendor.vendorName}</span>
                                      <span className="font-mono">₹{nMat.bestVendor.rate}/{nMat.unit}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 2: TYPES CLASSIFICATION VIEW (SELECTION, MANUAL STATUS & ACTIONS)      */}
          {/* ========================================================================= */}
          {viewMode === 'consolidated-types' && renderTypesClassificationView(false)}
        </div>
      )}

      {/* Modal: Convert Cut Size to Purchasable Item Bucket */}
      {(bucketModalItem || (bucketModalItems && bucketModalItems.length > 0)) && (
        <ConvertToPurchaseBucketModal
          isOpen={Boolean(bucketModalItem || (bucketModalItems && bucketModalItems.length > 0))}
          onClose={() => {
            setBucketModalItem(null);
            setBucketModalItems(null);
          }}
          item={bucketModalItem}
          items={bucketModalItems || undefined}
          token={token}
          mrpPlanId={selectedPlan?._id}
          mrpNumber={selectedPlan?.mrpNumber}
          onSuccess={() => {
            fetchWorkbenchData(selectedPlan?._id);
            setSelectedKeys(new Set());
          }}
        />
      )}

      {/* Modal: Customer & PO Details Popup */}
      {(isCustomerPoModalOpen || Boolean(customerModalPlan)) && (
        (() => {
          const activePlan = customerModalPlan || selectedPlan;
          if (!activePlan) return null;

          const effectivePOs = Array.isArray(activePlan.customerPOs) && activePlan.customerPOs.length > 0
            ? activePlan.customerPOs
            : (() => {
                const info = getPlanCustomerInfo(activePlan);
                if (info.customerList.length > 0) {
                  return info.customerList.map((cName) => ({
                    customerName: cName,
                    customerPoNumber: activePlan.customerPoNumber || 'N/A',
                    poDate: activePlan.poDate || activePlan.planDate || activePlan.createdAt,
                    targetDate: activePlan.targetDate || activePlan.deliveryDate,
                    totalAmount: activePlan.totalIncome || 0,
                    totalAmountInINR: activePlan.totalIncome || 0,
                    currency: activePlan.currency || 'INR',
                    exchangeRate: activePlan.exchangeRate || 1
                  }));
                }
                return [];
              })();

          return (
            <LinkedCustomerPOsModal
              isOpen={Boolean(customerModalPlan || isCustomerPoModalOpen)}
              onClose={() => {
                setIsCustomerPoModalOpen(false);
                setCustomerModalPlan(null);
              }}
              mrpNumber={activePlan.mrpNumber}
              planTitle={activePlan.title || `${activePlan.customerName || 'Customer'} Demand`}
              customerName={activePlan.customerName}
              customerPOs={effectivePOs}
            />
          );
        })()
      )}
    </div>
  );
}
