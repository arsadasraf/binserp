"use client";

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { formatMrpDisplay } from '@/src/utils/mrpDisplayHelper';
import { 
  Layers, 
  Search, 
  Factory, 
  Eye, 
  RefreshCw, 
  Boxes, 
  Package, 
  ShoppingCart, 
  CheckCircle2, 
  Clock, 
  ArrowUpRight, 
  FileText,
  Filter,
  Warehouse,
  History,
  Download,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  IndianRupee,
  LayoutGrid,
  RotateCcw,
  AlertTriangle,
  LayoutDashboard,
  SlidersHorizontal,
  FilterX,
  Flame
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiGet } from '@/src/lib/api';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { getCurrentFinancialYear, getFinancialYearOptions, isDateInFinancialYear } from '@/src/utils/financialYearHelper';
import ColumnFilter from '../tables/ColumnFilter';
import WipLedgerDrawer from '../modals/WipLedgerDrawer';
import WipActionModal from '../modals/WipActionModal';
import WipMultiItemConvertModal from '../modals/WipMultiItemConvertModal';
import MrpWipMaterialPreviewModal from '../modals/MrpWipMaterialPreviewModal';
import MoveWipToFgModal from '../modals/MoveWipToFgModal';

export type WipSubTabType = 'all' | 'rm' | 'bo' | 'consumable' | 'fg' | 'mrp' | 'ledger' | 'mrp-buckets';

interface WipInventoryTabProps {
    token: string | null;
    companyInfo?: any;
    activeSubTab?: WipSubTabType;
    title?: string;
    description?: string;
    vendorPriceLists?: any[];
    priceLists?: any[];
    onError: (msg: string) => void;
    onSuccess: (msg: string) => void;
}

export default function WipInventoryTab({ 
    token, 
    companyInfo, 
    activeSubTab = 'rm',
    title,
    description,
    vendorPriceLists = [],
    priceLists = [],
    onError, 
    onSuccess 
}: WipInventoryTabProps) {
    const router = useRouter();
    const [wipType, setWipType] = useState<WipSubTabType>(activeSubTab === 'mrp-buckets' ? 'mrp' : activeSubTab);
    const [loading, setLoading] = useState(true);
    const [wipItems, setWipItems] = useState<any[]>([]);
    const [mrpBuckets, setMrpBuckets] = useState<any[]>([]);
    const [ledgerTransactions, setLedgerTransactions] = useState<any[]>([]);
    const [summary, setSummary] = useState({
        totalItems: 0,
        totalActiveWipItems: 0,
        totalIssuedQty: 0,
        totalJobWorkSentQty: 0,
        totalReturnedQty: 0,
        totalFgConsumedQty: 0,
        netPendingWipQty: 0,
        shopfloorWipQty: 0,
        jobWorkWipQty: 0
    });

    // Filter States
    const [searchTerm, setSearchTerm] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [filterCategory, setFilterCategory] = useState('');
    const [filterItemType, setFilterItemType] = useState<'all' | 'rm' | 'bo' | 'consumable' | 'fg'>('all');
    const [filterMrp, setFilterMrp] = useState('');
    const [filterStatus, setFilterStatus] = useState<'All' | 'Active WIP Only' | 'WIP Zero' | 'Completed'>('All');
    const [mrpFilterStatus, setMrpFilterStatus] = useState<'Active' | 'Complete' | 'All'>('Active');
    const [filterDatePreset, setFilterDatePreset] = useState<'all' | 'today' | 'this_month' | 'last_30_days' | 'fy' | 'custom'>('all');
    const [filterFy, setFilterFy] = useState<string>(() => getCurrentFinancialYear());
    const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
    const [filterStartDate, setFilterStartDate] = useState('');
    const [filterEndDate, setFilterEndDate] = useState('');

    // Client-side pagination state (keeps DOM lightweight & instant even with large catalogs/ledgers)
    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState<number>(50);

    // Debounce search by 150ms so typing stays instant
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchTerm);
        }, 150);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    // Excel-style Column Filters & Sorting State
    const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
    const [numericConditions, setNumericConditions] = useState<Record<string, 'all' | 'gt0' | 'eq0'>>({});
    const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

    // MRP Material Preview Modal State
    const [previewMrpBucket, setPreviewMrpBucket] = useState<any | null>(null);
    const [isMrpPreviewOpen, setIsMrpPreviewOpen] = useState(false);

    // Ledger Drawer State
    const [selectedWipItem, setSelectedWipItem] = useState<any | null>(null);
    const [isLedgerOpen, setIsLedgerOpen] = useState(false);

    // WIP Return, Scrap & Conversion Action Modal State
    const [actionModalItem, setActionModalItem] = useState<any | null>(null);
    const [actionModalMode, setActionModalMode] = useState<'return' | 'scrap' | 'convert' | 'consume'>('return');
    const [isActionModalOpen, setIsActionModalOpen] = useState(false);
    const [isMultiConvertOpen, setIsMultiConvertOpen] = useState(false);

    // Move to FG Inventory Modal State (Exclusively for FG WIP)
    const [moveToFgItem, setMoveToFgItem] = useState<any | null>(null);
    const [isMoveToFgOpen, setIsMoveToFgOpen] = useState(false);

    // Dashboard & Focus State (Hidden by default)
    const [showDashboard, setShowDashboard] = useState<boolean>(false);
    const [focusedItemId, setFocusedItemId] = useState<string | null>(null);

    // Reset pagination to page 1 whenever filters, search, or subtab change
    useEffect(() => {
        setCurrentPage(1);
    }, [wipType, debouncedSearch, filterCategory, filterItemType, filterStatus, filterMrp, columnFilters, numericConditions, sortConfig, filterDatePreset, filterStartDate, filterEndDate, pageSize]);

    // Reset filters and focused item when subtab changes
    useEffect(() => {
        setFocusedItemId(null);
        setFilterItemType('all');
        setColumnFilters({});
        setNumericConditions({});
        setSortConfig(null);
    }, [wipType]);

    // Handlers for Excel-style Column Filtering & Sorting
    const handleFilterChange = (column: string, values: string[]) => {
        setColumnFilters(prev => {
            const next = { ...prev };
            if (values.length === 0) {
                delete next[column];
            } else {
                next[column] = values;
            }
            return next;
        });
    };

    const handleNumericConditionChange = (column: string, condition: 'all' | 'gt0' | 'eq0') => {
        setNumericConditions(prev => {
            const next = { ...prev };
            if (condition === 'all') {
                delete next[column];
            } else {
                next[column] = condition;
            }
            return next;
        });
    };

    const handleSortChange = (column: string, direction: 'asc' | 'desc') => {
        if (sortConfig?.key === column && sortConfig?.direction === direction) {
            setSortConfig(null);
        } else {
            setSortConfig({ key: column, direction });
        }
    };

    const clearAllFilters = () => {
        setColumnFilters({});
        setNumericConditions({});
        setSortConfig(null);
        setSearchTerm('');
        setFilterCategory('');
        setFilterItemType('all');
        setFilterStatus('All');
        setFilterMrp('');
    };

    const getColumnDisplayName = (col: string) => {
        switch (col) {
            case 'materialName': return 'Material';
            case 'category': return 'Category';
            case 'mainStoreStock': return 'Store Stock';
            case 'shopfloorWipQty': return 'Shopfloor WIP';
            case 'jobWorkWipQty': return 'Job Work Stock';
            case 'pendingWipQty': return 'Total WIP';
            case 'unitPrice': return 'Rate';
            case 'wipValuation': return 'WIP Valuation';
            case 'status': return 'Status';
            default: return col;
        }
    };

    // Formatting helpers for primary (.2 max) and secondary (Math.round)
    const formatPrimary = (v: any): number => {
        const n = Number(v);
        return isNaN(n) ? 0 : parseFloat(n.toFixed(2));
    };
    const formatSec = (v: any): number => {
        const n = Number(v);
        return isNaN(n) ? 0 : Math.round(n);
    };

    // Count active filters
    const activeFilterCount = useMemo(() => {
        let count = Object.keys(columnFilters).length + Object.keys(numericConditions).length;
        if (searchTerm.trim()) count++;
        if (filterCategory) count++;
        if (filterItemType !== 'all') count++;
        if (filterStatus !== 'All') count++;
        if (filterMrp) count++;
        return count;
    }, [columnFilters, numericConditions, searchTerm, filterCategory, filterItemType, filterStatus, filterMrp]);

    // Local price list state with optional fallback fetch if parent didn't provide props
    const [localVendorPriceLists, setLocalVendorPriceLists] = useState<any[]>(vendorPriceLists || []);
    const [localPriceLists, setLocalPriceLists] = useState<any[]>(priceLists || []);

    useEffect(() => {
        if (vendorPriceLists && vendorPriceLists.length > 0) {
            setLocalVendorPriceLists(vendorPriceLists);
        }
    }, [vendorPriceLists]);

    useEffect(() => {
        if (priceLists && priceLists.length > 0) {
            setLocalPriceLists(priceLists);
        }
    }, [priceLists]);

    useEffect(() => {
        if (!token) return;
        const needsVendorPrices = wipType === 'all' || wipType === 'rm' || wipType === 'bo' || wipType === 'consumable' || wipType === 'mrp' || wipType === 'mrp-buckets';
        const needsSalesPrices = wipType === 'all' || wipType === 'fg' || wipType === 'mrp' || wipType === 'mrp-buckets';

        if (needsVendorPrices && (!vendorPriceLists || vendorPriceLists.length === 0) && localVendorPriceLists.length === 0) {
            apiGet('/api/purchase/price-list?light=true', token)
                .then(res => {
                    if (res && res.data) setLocalVendorPriceLists(res.data);
                    else if (Array.isArray(res)) setLocalVendorPriceLists(res);
                })
                .catch(() => {});
        }
        if (needsSalesPrices && (!priceLists || priceLists.length === 0) && localPriceLists.length === 0) {
            apiGet('/api/sales/price-list', token)
                .then(res => {
                    if (res && res.data) setLocalPriceLists(res.data);
                    else if (Array.isArray(res)) setLocalPriceLists(res);
                })
                .catch(() => {});
        }
    }, [token, wipType]);

    const effectiveVendorPriceLists = (vendorPriceLists && vendorPriceLists.length > 0) ? vendorPriceLists : localVendorPriceLists;
    const effectivePriceLists = (priceLists && priceLists.length > 0) ? priceLists : localPriceLists;

    // O(1) Pre-indexed Vendor Price Map (Purchase Price List for RM, BO, Consumables)
    const vendorPriceMap = useMemo(() => {
        const map = new Map<string, { price: number; isPreferred: boolean; vendorName?: string; taxRate?: number; pricingUnit?: string; isSecondaryUnit?: boolean }>();
        const sortedEntries = [...(effectiveVendorPriceLists || [])].sort((a: any, b: any) => {
            const aPref = a.isPreferred ? 1 : 0;
            const bPref = b.isPreferred ? 1 : 0;
            return aPref - bPref;
        });

        sortedEntries.forEach((entry: any) => {
            const matObj = typeof entry.material === 'object' && entry.material ? entry.material : null;
            const matId = (matObj?._id || (typeof entry.material === 'string' ? entry.material : null) || entry.materialId)?.toString();
            const matCode = (matObj?.code || entry.materialCode || entry.code)?.toString().trim().toUpperCase();
            const matName = (matObj?.name || entry.materialName || entry.name)?.toString().trim().toLowerCase();

            const price = Number(entry.price || 0);
            const isPreferred = Boolean(entry.isPreferred);
            const vendorName = entry.vendor?.name || entry.vendorName;
            const taxRate = entry.taxRate;
            const pricingUnit = entry.pricingUnit;
            const isSecondaryUnit = Boolean(entry.isSecondaryUnit);

            const priceObj = { price, isPreferred, vendorName, taxRate, pricingUnit, isSecondaryUnit };

            if (matId) map.set(matId, priceObj);
            if (matCode && matCode !== 'N/A' && matCode !== '-') map.set(`code:${matCode}`, priceObj);
            if (matName && matName !== '-' && matName !== 'item') map.set(`name:${matName}`, priceObj);
        });
        return map;
    }, [effectiveVendorPriceLists]);

    // O(1) Pre-indexed Sales Price Map (Sales Price List for FG & Components)
    const salesPriceMap = useMemo(() => {
        const map = new Map<string, { price: number; taxRate?: number; hsnCode?: string; pricingUnit?: string; isSecondaryUnit?: boolean }>();
        (effectivePriceLists || []).forEach((entry: any) => {
            const fgObj = typeof entry.fgItem === 'object' && entry.fgItem ? entry.fgItem : null;
            const fgId = (fgObj?._id || (typeof entry.fgItem === 'string' ? entry.fgItem : null) || entry.fgItemId)?.toString();
            const fgCode = (fgObj?.code || entry.fgCode || entry.code)?.toString().trim().toUpperCase();
            const fgName = (fgObj?.name || entry.fgName || entry.name)?.toString().trim().toLowerCase();

            const price = Number(entry.price || 0);
            const priceObj = { 
                price, 
                taxRate: entry.taxRate, 
                hsnCode: entry.hsnCode,
                pricingUnit: entry.pricingUnit,
                isSecondaryUnit: Boolean(entry.isSecondaryUnit)
            };

            if (fgId) map.set(fgId, priceObj);
            if (fgCode && fgCode !== 'N/A' && fgCode !== '-') map.set(`code:${fgCode}`, priceObj);
            if (fgName && fgName !== '-') map.set(`name:${fgName}`, priceObj);
        });
        return map;
    }, [effectivePriceLists]);

    // Helper to resolve unit price, dual-unit conversion, price list source, and visual badge
    const getItemPriceDetails = (item: any, isFg: boolean) => {
        const hasSecondaryUnit = Boolean(item?.hasSecondaryUnit && item?.secondaryUnit && Number(item?.conversionFactor) > 0);
        const factor = Number(item?.conversionFactor) || 1;
        const primaryUnit = item?.unit || (isFg ? 'Nos' : 'PCS');
        const secondaryUnit = item?.secondaryUnit || '';

        if (!item) {
            return {
                unitPrice: 0,
                secondaryUnitPrice: 0,
                primaryUnit,
                secondaryUnit,
                hasSecondaryUnit,
                conversionFactor: factor,
                source: 'Unpriced',
                badgeColor: 'text-slate-600 bg-slate-50 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
                taxRate: undefined,
                vendorName: undefined,
                hsnCode: undefined
            };
        }

        const candidateKeys: string[] = [];

        // 1. Material Master ObjectId
        const matMasterId = (
            (typeof item.materialId === 'object' && item.materialId?._id) ? item.materialId._id :
            (typeof item.material === 'object' && item.material?._id) ? item.material._id :
            (typeof item.fgId === 'object' && item.fgId?._id) ? item.fgId._id :
            (typeof item.materialId === 'string' ? item.materialId : null) ||
            (typeof item.material === 'string' ? item.material : null) ||
            (typeof item.fgId === 'string' ? item.fgId : null)
        )?.toString();
        if (matMasterId) candidateKeys.push(matMasterId);

        // 2. Direct _id / id
        const directId = (item._id || item.id)?.toString();
        if (directId) {
            candidateKeys.push(directId);
            if (directId.includes('_')) {
                const raw = directId.split('_').slice(1).join('_');
                if (raw) candidateKeys.push(raw);
            }
        }

        // 3. Item Code
        const itemCode = (item.materialCode || item.code || item.itemCode)?.toString().trim().toUpperCase();
        if (itemCode && itemCode !== 'N/A' && itemCode !== '-') candidateKeys.push(`code:${itemCode}`);

        // 4. Item Name
        const itemName = (item.materialName || item.name || item.itemName)?.toString().trim().toLowerCase();
        if (itemName && itemName !== '-') candidateKeys.push(`name:${itemName}`);

        if (isFg) {
            for (const key of candidateKeys) {
                if (salesPriceMap.has(key)) {
                    const entry = salesPriceMap.get(key)!;
                    const rawPrice = Number(entry.price || 0);
                    let primaryUnitPrice = rawPrice;
                    let secondaryUnitPrice = 0;

                    if (hasSecondaryUnit && factor > 0) {
                        const isPricedPerSec = Boolean(
                            entry.isSecondaryUnit || 
                            (entry.pricingUnit && entry.pricingUnit.trim().toUpperCase() === secondaryUnit.trim().toUpperCase())
                        );

                        if (isPricedPerSec) {
                            secondaryUnitPrice = rawPrice;
                            primaryUnitPrice = rawPrice * factor;
                        } else {
                            primaryUnitPrice = rawPrice;
                            secondaryUnitPrice = rawPrice / factor;
                        }
                    }

                    return {
                        unitPrice: primaryUnitPrice,
                        secondaryUnitPrice,
                        primaryUnit,
                        secondaryUnit,
                        hasSecondaryUnit,
                        conversionFactor: factor,
                        source: 'Price List',
                        badgeColor: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800',
                        taxRate: entry.taxRate,
                        hsnCode: entry.hsnCode,
                        vendorName: undefined
                    };
                }
            }
            // Fallback check in vendorPriceMap
            for (const key of candidateKeys) {
                if (vendorPriceMap.has(key)) {
                    const entry = vendorPriceMap.get(key)!;
                    const rawPrice = Number(entry.price || 0);
                    let primaryUnitPrice = rawPrice;
                    let secondaryUnitPrice = 0;

                    if (hasSecondaryUnit && factor > 0) {
                        const isPricedPerSec = Boolean(
                            entry.isSecondaryUnit || 
                            (entry.pricingUnit && entry.pricingUnit.trim().toUpperCase() === secondaryUnit.trim().toUpperCase())
                        );

                        if (isPricedPerSec) {
                            secondaryUnitPrice = rawPrice;
                            primaryUnitPrice = rawPrice * factor;
                        } else {
                            primaryUnitPrice = rawPrice;
                            secondaryUnitPrice = rawPrice / factor;
                        }
                    }

                    return {
                        unitPrice: primaryUnitPrice,
                        secondaryUnitPrice,
                        primaryUnit,
                        secondaryUnit,
                        hasSecondaryUnit,
                        conversionFactor: factor,
                        source: 'Price List',
                        badgeColor: 'text-indigo-700 bg-indigo-50 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
                        taxRate: entry.taxRate,
                        hsnCode: undefined,
                        vendorName: entry.vendorName
                    };
                }
            }
            const fallback = Number(item.sellingPrice || item.rate || item.costPrice || item.standardRate || 0);
            return {
                unitPrice: fallback,
                secondaryUnitPrice: hasSecondaryUnit && factor > 0 ? (fallback / factor) : 0,
                primaryUnit,
                secondaryUnit,
                hasSecondaryUnit,
                conversionFactor: factor,
                source: fallback > 0 ? 'Master Rate' : 'Unpriced',
                badgeColor: 'text-slate-600 bg-slate-50 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
                taxRate: undefined,
                vendorName: undefined,
                hsnCode: undefined
            };
        } else {
            for (const key of candidateKeys) {
                if (vendorPriceMap.has(key)) {
                    const entry = vendorPriceMap.get(key)!;
                    const rawPrice = Number(entry.price || 0);
                    let primaryUnitPrice = rawPrice;
                    let secondaryUnitPrice = 0;

                    if (hasSecondaryUnit && factor > 0) {
                        const isPricedPerSec = Boolean(
                            entry.isSecondaryUnit || 
                            (entry.pricingUnit && entry.pricingUnit.trim().toUpperCase() === secondaryUnit.trim().toUpperCase())
                        );

                        if (isPricedPerSec) {
                            secondaryUnitPrice = rawPrice;
                            primaryUnitPrice = rawPrice * factor;
                        } else {
                            primaryUnitPrice = rawPrice;
                            secondaryUnitPrice = rawPrice / factor;
                        }
                    }

                    return {
                        unitPrice: primaryUnitPrice,
                        secondaryUnitPrice,
                        primaryUnit,
                        secondaryUnit,
                        hasSecondaryUnit,
                        conversionFactor: factor,
                        source: 'Price List',
                        badgeColor: 'text-indigo-700 bg-indigo-50 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800',
                        vendorName: entry.vendorName,
                        taxRate: entry.taxRate,
                        hsnCode: undefined
                    };
                }
            }
            const fallback = Number(item.costPrice || item.purchasePrice || item.unitPrice || item.standardRate || item.rate || 0);
            return {
                unitPrice: fallback,
                secondaryUnitPrice: hasSecondaryUnit && factor > 0 ? (fallback / factor) : 0,
                primaryUnit,
                secondaryUnit,
                hasSecondaryUnit,
                conversionFactor: factor,
                source: fallback > 0 ? 'Master Rate' : 'Unpriced',
                badgeColor: 'text-slate-600 bg-slate-50 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
                vendorName: undefined,
                taxRate: undefined,
                hsnCode: undefined
            };
        }
    };

    const isFg = wipType === 'fg';

    const getRowItemType = (item: any): 'rm' | 'bo' | 'consumable' | 'fg' => {
        if (wipType === 'rm' || wipType === 'bo' || wipType === 'consumable' || wipType === 'fg') {
            return wipType;
        }
        const raw = String(item?.itemType || item?.categoryType || '').toLowerCase();
        if (raw === 'fg' || raw.includes('finish') || raw.includes('component') || raw.includes('inhouse')) return 'fg';
        if (raw === 'bo' || raw.includes('bought')) return 'bo';
        if (raw === 'consumable' || raw.includes('consumable')) return 'consumable';
        return 'rm';
    };

    const isItemFg = (item: any): boolean => getRowItemType(item) === 'fg';

    const getItemTypeBadgeMeta = (item: any) => {
        const t = getRowItemType(item);
        if (t === 'fg') {
            return { label: 'FG / Comp', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800' };
        }
        if (t === 'bo') {
            return { label: 'BO', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' };
        }
        if (t === 'consumable') {
            return { label: 'Consumable', cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' };
        }
        return { label: 'RM', cls: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800' };
    };

    const allTypeCounts = useMemo(() => {
        const counts = { all: 0, rm: 0, bo: 0, consumable: 0, fg: 0 };
        (wipItems || []).forEach((it: any) => {
            counts.all++;
            const t = getRowItemType(it);
            counts[t]++;
        });
        return counts;
    }, [wipItems, wipType]);

    const focusedItem = useMemo(() => {
        if (!focusedItemId) return null;
        return wipItems.find((i: any) => (i.id || i._id)?.toString() === focusedItemId) || null;
    }, [wipItems, focusedItemId]);

    // Filtered and Sorted Items for standard RM/BO/FG WIP tabs (Dynamic Excel filtering)
    const filteredItems = useMemo(() => {
        let items = wipItems.filter(item => {
            if (wipType === 'all' && filterItemType !== 'all' && getRowItemType(item) !== filterItemType) {
                return false;
            }
            const priceInfo = getItemPriceDetails(item, isItemFg(item));
            const itemValuation = Number(item.pendingWipQty || 0) * priceInfo.unitPrice;

            // 1. Global Search Filter
            if (debouncedSearch?.trim()) {
                const matches = 
                    isSpaceFreeMatch(item.materialName, debouncedSearch) ||
                    isSpaceFreeMatch(item.materialCode, debouncedSearch) ||
                    isSpaceFreeMatch(item.materialDescription, debouncedSearch) ||
                    isSpaceFreeMatch(item.categoryName, debouncedSearch);
                if (!matches) return false;
            }

            // 2. Toolbar Category Filter
            if (filterCategory) {
                const cat = item.categoryName || item.categoryType;
                if (cat !== filterCategory) return false;
            }

            // 3. Toolbar Status Filter
            if (filterStatus !== 'All') {
                const wipQty = Number(item.pendingWipQty || 0);
                if (filterStatus === 'Active WIP Only' && wipQty <= 0) return false;
                if (filterStatus === 'WIP Zero' && wipQty > 0) return false;
            }

            // 4. Excel-style Multi-Value Column Filters
            for (const [col, selectedVals] of Object.entries(columnFilters)) {
                if (!selectedVals || selectedVals.length === 0) continue;
                let val = '';
                if (col === 'materialName') {
                    val = item.materialName || item.name || '-';
                } else if (col === 'category') {
                    val = item.categoryName || item.categoryType || '-';
                } else if (col === 'mainStoreStock') {
                    val = String(Number(item.mainStoreStock || 0));
                } else if (col === 'shopfloorWipQty') {
                    val = String(Number(item.shopfloorWipQty || 0));
                } else if (col === 'jobWorkWipQty') {
                    val = String(Number(item.jobWorkWipQty || 0));
                } else if (col === 'pendingWipQty') {
                    val = String(Number(item.pendingWipQty || 0));
                } else if (col === 'unitPrice') {
                    val = priceInfo.unitPrice > 0 ? `₹${priceInfo.unitPrice.toLocaleString('en-IN')}` : 'Unpriced';
                } else if (col === 'wipValuation') {
                    val = itemValuation > 0 ? `₹${itemValuation.toLocaleString('en-IN')}` : '₹0';
                } else if (col === 'status') {
                    val = Number(item.pendingWipQty || 0) > 0 ? 'In WIP' : 'WIP Zero';
                } else {
                    val = String(item[col] ?? '-');
                }
                if (!selectedVals.includes(val)) return false;
            }

            // 5. Excel-style Numeric Conditions (> 0 / = 0)
            for (const [col, cond] of Object.entries(numericConditions)) {
                if (cond === 'all') continue;
                let numVal = 0;
                if (col === 'mainStoreStock') numVal = Number(item.mainStoreStock || 0);
                else if (col === 'shopfloorWipQty') numVal = Number(item.shopfloorWipQty || 0);
                else if (col === 'jobWorkWipQty') numVal = Number(item.jobWorkWipQty || 0);
                else if (col === 'pendingWipQty') numVal = Number(item.pendingWipQty || 0);
                else if (col === 'unitPrice') numVal = priceInfo.unitPrice;
                else if (col === 'wipValuation') numVal = itemValuation;

                if (cond === 'gt0' && numVal <= 0) return false;
                if (cond === 'eq0' && numVal !== 0) return false;
            }

            return true;
        });

        // 6. Column Sorting
        if (sortConfig) {
            const { key, direction } = sortConfig;
            items = [...items].sort((a, b) => {
                const priceA = getItemPriceDetails(a, isItemFg(a)).unitPrice;
                const priceB = getItemPriceDetails(b, isItemFg(b)).unitPrice;

                if (key === 'materialName') {
                    const nameA = (a.materialName || a.name || '').toLowerCase();
                    const nameB = (b.materialName || b.name || '').toLowerCase();
                    return direction === 'asc' ? nameA.localeCompare(nameB) : nameB.localeCompare(nameA);
                }
                if (key === 'category') {
                    const catA = (a.categoryName || a.categoryType || '').toLowerCase();
                    const catB = (b.categoryName || b.categoryType || '').toLowerCase();
                    return direction === 'asc' ? catA.localeCompare(catB) : catB.localeCompare(catA);
                }
                if (key === 'status') {
                    const statA = Number(a.pendingWipQty || 0) > 0 ? 'In WIP' : 'WIP Zero';
                    const statB = Number(b.pendingWipQty || 0) > 0 ? 'In WIP' : 'WIP Zero';
                    return direction === 'asc' ? statA.localeCompare(statB) : statB.localeCompare(statA);
                }

                let numA = 0;
                let numB = 0;
                if (key === 'mainStoreStock') {
                    numA = Number(a.mainStoreStock || 0);
                    numB = Number(b.mainStoreStock || 0);
                } else if (key === 'shopfloorWipQty') {
                    numA = Number(a.shopfloorWipQty || 0);
                    numB = Number(b.shopfloorWipQty || 0);
                } else if (key === 'jobWorkWipQty') {
                    numA = Number(a.jobWorkWipQty || 0);
                    numB = Number(b.jobWorkWipQty || 0);
                } else if (key === 'pendingWipQty') {
                    numA = Number(a.pendingWipQty || 0);
                    numB = Number(b.pendingWipQty || 0);
                } else if (key === 'unitPrice') {
                    numA = priceA;
                    numB = priceB;
                } else if (key === 'wipValuation') {
                    numA = Number(a.pendingWipQty || 0) * priceA;
                    numB = Number(b.pendingWipQty || 0) * priceB;
                }

                return direction === 'asc' ? numA - numB : numB - numA;
            });
        }

        return items;
    }, [wipItems, debouncedSearch, filterCategory, filterItemType, filterStatus, columnFilters, numericConditions, sortConfig, wipType, isFg, vendorPriceMap, salesPriceMap]);

    // Lazy KPI Valuation calculation: runs ONLY when Valuation Dashboard is opened (showDashboard === true)
    const wipKpis = useMemo(() => {
        if (!showDashboard) return null;
        const tabTitle = wipType === 'all'
            ? 'All WIP Inventory'
            : wipType === 'bo' 
            ? 'Bought Out (BO)' 
            : wipType === 'consumable'
            ? 'Consumables'
            : wipType === 'fg' 
            ? 'FG / Components' 
            : wipType === 'mrp'
            ? 'MRP WIP Inventory'
            : wipType === 'ledger'
            ? 'WIP Movement Ledger'
            : 'Raw Materials (RM)';

        // 1. Single Item Focus Mode
        if (focusedItem) {
            const priceInfo = getItemPriceDetails(focusedItem, isItemFg(focusedItem));
            const shopfloorQty = Number(focusedItem.shopfloorWipQty || 0);
            const jobWorkQty = Number(focusedItem.jobWorkWipQty || 0);
            const totalWipQty = Number(focusedItem.pendingWipQty || 0);
            const mainStoreQty = Number(focusedItem.mainStoreStock || 0);

            const shopfloorValuation = shopfloorQty * priceInfo.unitPrice;
            const jobWorkValuation = jobWorkQty * priceInfo.unitPrice;
            const totalWipValuation = totalWipQty * priceInfo.unitPrice;
            const mainStoreValuation = mainStoreQty * priceInfo.unitPrice;

            const itemName = focusedItem.materialName || focusedItem.name || 'Unnamed Item';
            const itemDesc = focusedItem.materialDescription || focusedItem.descriptions || focusedItem.description || '';
            const hasSec = Boolean(focusedItem.hasSecondaryUnit && focusedItem.secondaryUnit && (focusedItem.conversionFactor || 0) > 0);
            const factor = Number(focusedItem.conversionFactor) || 1;
            const secWipQty = hasSec ? Math.round(totalWipQty * factor) : 0;
            const secShopfloorQty = hasSec ? Math.round(shopfloorQty * factor) : 0;
            const secJobWorkQty = hasSec ? Math.round(jobWorkQty * factor) : 0;

            return {
                isFocused: true,
                focusedItem,
                itemName,
                itemDesc,
                tabTitle,
                totalItems: 1,
                rawCatalogTotal: wipItems.length,
                pricedItemsCount: priceInfo.unitPrice > 0 ? 1 : 0,
                totalWipQty,
                formattedTotalWipQty: `${totalWipQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${focusedItem.unit || 'PCS'}`,
                shopfloorQty,
                formattedShopfloorQty: `${shopfloorQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${focusedItem.unit || 'PCS'}`,
                jobWorkQty,
                formattedJobWorkQty: `${jobWorkQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${focusedItem.unit || 'PCS'}`,
                mainStoreQty,
                formattedMainStoreQty: `${mainStoreQty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${focusedItem.unit || 'PCS'}`,
                hasSec,
                secWipQty,
                formattedSecWipQty: hasSec ? `${secWipQty.toLocaleString('en-IN', { maximumFractionDigits: 0 })} ${focusedItem.secondaryUnit}` : null,
                secShopfloorQty,
                secJobWorkQty,
                unitPrice: priceInfo.unitPrice,
                formattedUnitPrice: priceInfo.unitPrice > 0 ? (
                    `₹${priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${priceInfo.primaryUnit}` +
                    (priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 ? ` (₹${priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${priceInfo.secondaryUnit})` : '')
                ) : 'Unpriced',
                priceSource: priceInfo.source,
                priceBadgeColor: priceInfo.badgeColor,
                vendorName: priceInfo.vendorName,
                totalWipValuation,
                formattedTotalWipValuation: `₹${totalWipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                shopfloorValuation,
                formattedShopfloorValuation: `₹${shopfloorValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                jobWorkValuation,
                formattedJobWorkValuation: `₹${jobWorkValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                mainStoreValuation,
                formattedMainStoreValuation: `₹${mainStoreValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
            };
        }

        // 2. Aggregate Overview Mode (Dynamically computed from filteredItems)
        let totalWipValuation = 0;
        let totalShopfloorValuation = 0;
        let totalJobWorkValuation = 0;
        let totalMainStoreValuation = 0;
        let totalWipUnits = 0;
        let totalShopfloorUnits = 0;
        let totalJobWorkUnits = 0;
        let totalMainStoreUnits = 0;
        let pricedItemsCount = 0;
        let activeWipItemCount = 0;

        filteredItems.forEach((item: any) => {
            const priceInfo = getItemPriceDetails(item, isItemFg(item));
            const shopfloorQty = Number(item.shopfloorWipQty || 0);
            const jobWorkQty = Number(item.jobWorkWipQty || 0);
            const totalWipQty = Number(item.pendingWipQty || 0);
            const mainStoreQty = Number(item.mainStoreStock || 0);

            if (priceInfo.unitPrice > 0) {
                pricedItemsCount++;
            }
            if (totalWipQty > 0) {
                activeWipItemCount++;
            }

            totalWipUnits += totalWipQty;
            totalShopfloorUnits += shopfloorQty;
            totalJobWorkUnits += jobWorkQty;
            totalMainStoreUnits += mainStoreQty;

            totalWipValuation += (totalWipQty * priceInfo.unitPrice);
            totalShopfloorValuation += (shopfloorQty * priceInfo.unitPrice);
            totalJobWorkValuation += (jobWorkQty * priceInfo.unitPrice);
            totalMainStoreValuation += (mainStoreQty * priceInfo.unitPrice);
        });

        return {
            isFocused: false,
            focusedItem: null,
            itemName: '',
            itemDesc: '',
            tabTitle,
            totalItems: filteredItems.length,
            rawCatalogTotal: wipItems.length,
            activeWipItemCount,
            pricedItemsCount,
            totalWipQty: totalWipUnits,
            formattedTotalWipQty: totalWipUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            shopfloorQty: totalShopfloorUnits,
            formattedShopfloorQty: totalShopfloorUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            jobWorkQty: totalJobWorkUnits,
            formattedJobWorkQty: totalJobWorkUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            mainStoreQty: totalMainStoreUnits,
            formattedMainStoreQty: totalMainStoreUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            hasSec: false,
            secWipQty: 0,
            formattedSecWipQty: null,
            secShopfloorQty: 0,
            secJobWorkQty: 0,
            unitPrice: 0,
            formattedUnitPrice: '',
            priceSource: 'Price List',
            priceBadgeColor: '',
            vendorName: undefined,
            totalWipValuation,
            formattedTotalWipValuation: `₹${totalWipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            shopfloorValuation: totalShopfloorValuation,
            formattedShopfloorValuation: `₹${totalShopfloorValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            jobWorkValuation: totalJobWorkValuation,
            formattedJobWorkValuation: `₹${totalJobWorkValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            mainStoreValuation: totalMainStoreValuation,
            formattedMainStoreValuation: `₹${totalMainStoreValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        };
    }, [showDashboard, filteredItems, wipItems.length, wipType, isFg, vendorPriceMap, salesPriceMap, focusedItem]);

    const handleOpenActionModal = (item: any, mode: 'return' | 'scrap' | 'convert' | 'consume') => {
        setActionModalItem(item);
        setActionModalMode(mode);
        setIsActionModalOpen(true);
    };

    useEffect(() => {
        if (activeSubTab) {
            setWipType(activeSubTab === 'mrp-buckets' ? 'mrp' : activeSubTab);
        }
    }, [activeSubTab]);

    const fetchWipInventory = async () => {
        if (!token) return;
        try {
            setLoading(true);
            const backendType = wipType === 'mrp' ? 'mrp-buckets' : wipType;
            const res = await apiGet(`/api/store/wip/inventory?type=${backendType}`, token);
            setWipItems(res.wipItems || []);
            setMrpBuckets(res.mrpBuckets || []);
            setLedgerTransactions(res.transactionsLedger || res.ledger || []);
            if (res.summary) {
                setSummary(res.summary);
            }
        } catch (err: any) {
            console.error('Failed to fetch WIP inventory data:', err);
            onError(err.message || 'Failed to fetch WIP Inventory');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchWipInventory();
    }, [wipType, token]);

    // Categories list for active items
    const categoriesList = useMemo(() => {
        const set = new Set<string>();
        wipItems.forEach((item) => {
            if (item.categoryName) set.add(item.categoryName);
            else if (item.categoryType) set.add(item.categoryType);
        });
        return Array.from(set);
    }, [wipItems]);

    // MRP Numbers list for filter dropdown
    const mrpList = useMemo(() => {
        const set = new Set<string>();
        mrpBuckets.forEach(b => {
            if (b.mrpNumber) set.add(b.mrpNumber);
        });
        ledgerTransactions.forEach(t => {
            if (t.mrpNumber) set.add(t.mrpNumber);
        });
        return Array.from(set);
    }, [mrpBuckets, ledgerTransactions]);


    // Live counts for MRP status tabs
    const mrpStatusCounts = useMemo(() => {
        let active = 0;
        let complete = 0;
        mrpBuckets.forEach(b => {
            const isBucketCompleted = b.status === 'Completed' || (Number(b.pendingWipQty || 0) <= 0 && Number(b.totalIssuedQty || 0) > 0);
            if (isBucketCompleted) complete++;
            else active++;
        });
        return {
            all: mrpBuckets.length,
            active,
            complete
        };
    }, [mrpBuckets]);

    // Filtered MRP Buckets for MRP WIP Inventory tab (Active by default)
    const filteredMrpBuckets = useMemo(() => {
        return mrpBuckets.filter(bucket => {
            const matchSearch = !debouncedSearch?.trim() ||
                isSpaceFreeMatch(bucket.mrpNumber, debouncedSearch) ||
                isSpaceFreeMatch(bucket.customerName, debouncedSearch) ||
                isSpaceFreeMatch(bucket.productName, debouncedSearch) ||
                isSpaceFreeMatch(bucket.salesOrderNumber, debouncedSearch) ||
                (bucket.items && bucket.items.some((it: any) => 
                    isSpaceFreeMatch(it.materialName, debouncedSearch) || 
                    isSpaceFreeMatch(it.description, debouncedSearch) || 
                    isSpaceFreeMatch(it.materialDescription, debouncedSearch)
                ));

            const matchMrp = !filterMrp || bucket.mrpNumber === filterMrp;
            const isBucketCompleted = bucket.status === 'Completed' || (Number(bucket.pendingWipQty || 0) <= 0 && Number(bucket.totalIssuedQty || 0) > 0);
            const matchStatus = mrpFilterStatus === 'All'
                ? true
                : mrpFilterStatus === 'Complete'
                ? isBucketCompleted
                : !isBucketCompleted; // 'Active' by default

            return matchSearch && matchMrp && matchStatus;
        });
    }, [mrpBuckets, debouncedSearch, filterMrp, mrpFilterStatus]);

    // Filtered Ledger Transactions with Date Filter
    const filteredLedger = useMemo(() => {
        let list = ledgerTransactions.filter(tx => {
            const matchSearch = !debouncedSearch?.trim() ||
                isSpaceFreeMatch(tx.materialName, debouncedSearch) ||
                isSpaceFreeMatch(tx.docNumber, debouncedSearch) ||
                isSpaceFreeMatch(tx.mrpNumber, debouncedSearch) ||
                isSpaceFreeMatch(tx.type, debouncedSearch) ||
                isSpaceFreeMatch(tx.processType, debouncedSearch);

            const matchMrp = !filterMrp || tx.mrpNumber === filterMrp;
            return matchSearch && matchMrp;
        });

        const now = new Date();
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

        if (filterDatePreset === 'today') {
            list = list.filter(tx => new Date(tx.date) >= startOfToday);
        } else if (filterDatePreset === 'this_month') {
            list = list.filter(tx => new Date(tx.date) >= startOfMonth);
        } else if (filterDatePreset === 'last_30_days') {
            list = list.filter(tx => new Date(tx.date) >= thirtyDaysAgo);
        } else if (filterDatePreset === 'fy' && filterFy) {
            list = list.filter(tx => isDateInFinancialYear(tx.date, filterFy));
        } else if (filterDatePreset === 'custom') {
            if (filterStartDate) {
                const sDate = new Date(filterStartDate);
                sDate.setHours(0, 0, 0, 0);
                list = list.filter(tx => new Date(tx.date) >= sDate);
            }
            if (filterEndDate) {
                const eDate = new Date(filterEndDate);
                eDate.setHours(23, 59, 59, 999);
                list = list.filter(tx => new Date(tx.date) <= eDate);
            }
        }

        return list;
    }, [ledgerTransactions, debouncedSearch, filterMrp, filterDatePreset, filterFy, filterStartDate, filterEndDate]);

    // Paginated slices for fast DOM rendering (Excel Export continues exporting all filtered rows)
    const activeTotalCount = wipType === 'ledger' ? filteredLedger.length : filteredItems.length;
    const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(activeTotalCount / pageSize));
    const safePage = Math.min(currentPage, totalPages);

    const paginatedItems = useMemo(() => {
        if (pageSize === 0) return filteredItems;
        const start = (safePage - 1) * pageSize;
        return filteredItems.slice(start, start + pageSize);
    }, [filteredItems, safePage, pageSize]);

    const paginatedLedger = useMemo(() => {
        if (pageSize === 0) return filteredLedger;
        const start = (safePage - 1) * pageSize;
        return filteredLedger.slice(start, start + pageSize);
    }, [filteredLedger, safePage, pageSize]);

    const openLedger = (item: any) => {
        setSelectedWipItem(item);
        setIsLedgerOpen(true);
    };

    // Excel Export Function for All Stock Details
    const exportToExcel = () => {
        const wb = XLSX.utils.book_new();
        const dateStr = new Date().toISOString().split('T')[0];

        if (wipType === 'mrp') {
            const rows = filteredMrpBuckets.map((bucket, idx) => ({
                'S.No': idx + 1,
                'MRP Number': bucket.mrpNumber || '-',
                'Customer / Reference': bucket.customerName || '-',
                'Status': bucket.status || 'Planned',
                'RM Issued': bucket.totalRmIssued || 0,
                'BO Issued': bucket.totalBoIssued || 0,
                'FG / Comp Issued': bucket.totalFgIssued || 0,
                'FG Produced': bucket.totalFgProduced || 0,
                'Net Pending WIP Units': bucket.netPendingWipCount || 0,
                'Items in WIP': (bucket.items || []).map((it: any) => `${it.materialName} (${it.pendingQty} ${it.unit})`).join('; ')
            }));
            const ws = XLSX.utils.json_to_sheet(rows);
            XLSX.utils.book_append_sheet(wb, ws, 'MRP_WIP_Inventory');
            XLSX.writeFile(wb, `MRP_WIP_Inventory_${dateStr}.xlsx`);
        } else if (wipType === 'ledger') {
            const rows = filteredLedger.map((tx, idx) => ({
                'S.No': idx + 1,
                'Date & Time': tx.date ? new Date(tx.date).toLocaleString() : '-',
                'Document #': tx.docNumber || '-',
                'MRP Reference': tx.mrpNumber || 'Direct Issue',
                'Material Name': tx.materialName || '-',
                'Material Code': tx.materialCode || '-',
                'Movement Type': tx.type || '-',
                'Process / Vendor': tx.processType || tx.vendorName || '-',
                'WIP Inward (+)': tx.sentQty > 0 ? tx.sentQty : 0,
                'WIP Consumed (-)': tx.receivedQty > 0 ? tx.receivedQty : 0,
                'QC Rejected (-)': tx.rejectedQty > 0 ? tx.rejectedQty : 0,
                'Unit': tx.unit || 'PCS',
                'Status': tx.status || 'Recorded'
            }));
            const ws = XLSX.utils.json_to_sheet(rows);
            XLSX.utils.book_append_sheet(wb, ws, 'WIP_Movement_Ledger');
            XLSX.writeFile(wb, `WIP_Movement_Ledger_${dateStr}.xlsx`);
        } else {
            const typeLabel = wipType.toUpperCase();
            const rows = filteredItems.map((item, idx) => {
                const rowIsFg = isItemFg(item);
                const priceInfo = getItemPriceDetails(item, rowIsFg);
                const shopfloorVal = (item.shopfloorWipQty || 0) * priceInfo.unitPrice;
                const jobWorkVal = (item.jobWorkWipQty || 0) * priceInfo.unitPrice;
                const wipValuation = (item.pendingWipQty || 0) * priceInfo.unitPrice;

                const rowObj: any = {
                    'S.No': idx + 1,
                    ...(wipType === 'all' ? { 'Item Type': item.categoryType || getItemTypeBadgeMeta(item).label } : {}),
                    'Item Name': item.materialName || '-',
                    'Technical Description': item.materialDescription || '-',
                    'Category': item.categoryName || item.categoryType || '-',
                    'Unit': item.unit || 'PCS',
                    'Main Store Stock': item.mainStoreStock || 0,
                    'Shopfloor WIP': item.shopfloorWipQty || 0,
                    'Pending QC': item.pendingQcQty || 0,
                    'Job Work Stock': item.jobWorkWipQty || 0,
                    'Total WIP': item.pendingWipQty || 0,
                    'Unit Price (INR)': priceInfo.unitPrice,
                    'Price Source': priceInfo.source,
                    'Shopfloor WIP Valuation (INR)': Number(shopfloorVal.toFixed(2)),
                    'Job Work WIP Valuation (INR)': Number(jobWorkVal.toFixed(2)),
                    'Total WIP Valuation (INR)': Number(wipValuation.toFixed(2)),
                    'Status': item.status || (item.pendingWipQty > 0 ? 'In WIP' : 'WIP Zero'),
                    'Last Movement Date': item.lastMovementDate ? new Date(item.lastMovementDate).toLocaleDateString() : '-'
                };
                return rowObj;
            });
            const ws = XLSX.utils.json_to_sheet(rows);
            XLSX.utils.book_append_sheet(wb, ws, `${typeLabel}_WIP`);
            XLSX.writeFile(wb, `${typeLabel}_WIP_Inventory_${dateStr}.xlsx`);
        }
    };

    return (
        <div className="flex flex-col flex-1 min-h-0 gap-3 animate-in fade-in duration-300">
            
            {/* Sticky Header Section: Valuation Dashboard + Filter & Action Toolbar + Active Filters */}
            <div className="shrink-0 sticky top-0 z-20 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-md space-y-2.5">
            {/* Executive WIP Pricing & Valuation Dashboard Header & Cards (Lazy: calculated only on demand) */}
            {showDashboard && wipKpis && (
                <div className="border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl p-3 sm:p-4 shadow-xs">
                    <div className="space-y-3.5">
                        {/* Dynamic Dashboard Control Bar (Item Focus Selector & Mode Badges) */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-slate-100 dark:border-slate-800">
                            {/* Left: Mode Title */}
                            <div className="flex items-center gap-2 flex-wrap">
                                {wipKpis.isFocused ? (
                                    <div className="flex items-center gap-2">
                                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                            <Crosshair size={13} className="text-indigo-600 dark:text-indigo-400 animate-pulse" />
                                            <span>Single Item WIP Analysis</span>
                                        </span>
                                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                            {wipKpis.itemName}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 uppercase tracking-wide">
                                            <LayoutGrid size={14} className="text-indigo-600 dark:text-indigo-400" />
                                            <span>{wipKpis.tabTitle} Executive Valuation Dashboard</span>
                                        </span>
                                        <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 font-mono">
                                            ({wipKpis.totalItems < wipKpis.rawCatalogTotal ? `${wipKpis.totalItems} Filtered of ${wipKpis.rawCatalogTotal} Items` : `${wipKpis.totalItems} Items`} &bull; {wipKpis.pricedItemsCount} Priced)
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* Right: Item Focus Selector & Hide Toggle */}
                            <div className="flex items-center gap-2 shrink-0">
                                <label htmlFor="wip-item-focus-select" className="text-xs font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1 shrink-0">
                                    <Crosshair size={13} className="text-indigo-500" />
                                    <span>Focus Item:</span>
                                </label>
                                <select
                                    id="wip-item-focus-select"
                                    value={focusedItemId || ''}
                                    onChange={(e) => setFocusedItemId(e.target.value ? e.target.value : null)}
                                    className="text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 max-w-[210px] sm:max-w-[300px] truncate shadow-2xs cursor-pointer font-medium"
                                >
                                    <option value="">All Items (Overview Mode)</option>
                                    {wipItems.map((item: any) => {
                                        const id = (item.id || item._id)?.toString();
                                        const name = item.materialName || item.name || 'Unnamed Item';
                                        const desc = item.materialDescription || item.descriptions || item.description;
                                        const label = desc ? `${name} — ${desc}` : name;
                                        return (
                                            <option key={id} value={id}>
                                                {label}
                                            </option>
                                        );
                                    })}
                                </select>
                                {focusedItemId && (
                                    <button
                                        type="button"
                                        onClick={() => setFocusedItemId(null)}
                                        className="text-xs font-bold px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 rounded-xl border border-rose-200 dark:border-rose-800 flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                                        title="Clear focus and return to aggregate overview"
                                    >
                                        <RotateCcw size={12} />
                                        <span>Reset</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setShowDashboard(false)}
                                    className="text-xs font-bold px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl flex items-center gap-1 transition-all cursor-pointer shadow-2xs ml-1"
                                >
                                    <span>Hide</span>
                                    <ChevronUp size={13} />
                                </button>
                            </div>
                        </div>

                        {/* 4 Dynamic KPI Cards with Real-Time Valuation & Excel Filter Response */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            {/* Card 1: TOTAL WIP INVENTORY VALUE (₹) */}
                            <div className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">
                                        {wipKpis.isFocused ? "Item WIP Inventory Value" : "Total WIP Inventory Value"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center">
                                        <IndianRupee size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {wipKpis.formattedTotalWipValuation}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    {wipKpis.isFocused ? (
                                        <>
                                            <span>Rate: <strong className="font-mono text-slate-800 dark:text-slate-200">{wipKpis.formattedUnitPrice}</strong></span>
                                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${wipKpis.priceBadgeColor}`}>
                                                {wipKpis.priceSource}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Shopfloor: <strong className="font-mono text-slate-700 dark:text-slate-300">{wipKpis.formattedShopfloorValuation}</strong></span>
                                            <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                                                {wipKpis.formattedTotalWipQty} Units
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Card 2: MAIN STORE STOCK VALUE (₹) */}
                            <div className="bg-gradient-to-br from-blue-50/90 via-white to-slate-50 dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-blue-200/80 dark:border-blue-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-blue-600 dark:text-blue-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-800 dark:text-blue-300">
                                        {wipKpis.isFocused ? "Item Main Store Value" : "Main Store Stock Value"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center">
                                        <Warehouse size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {wipKpis.formattedMainStoreValuation}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>Store Units: <strong className="font-mono text-blue-600 dark:text-blue-400">{wipKpis.formattedMainStoreQty}</strong></span>
                                    <span className="font-bold text-slate-600 dark:text-slate-300 font-mono">
                                        {wipKpis.mainStoreQty > 0 ? `${((wipKpis.totalWipQty / (wipKpis.mainStoreQty + wipKpis.totalWipQty || 1)) * 100).toFixed(0)}% in WIP` : '—'}
                                    </span>
                                </div>
                            </div>

                            {/* Card 3: Capital Distribution (Shopfloor vs Job Work) */}
                            <div className="bg-gradient-to-br from-amber-50/90 via-purple-50/30 to-slate-50 dark:from-amber-950/20 dark:via-purple-950/20 dark:to-slate-900 p-3.5 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        Capital Distribution
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center">
                                        <Factory size={15} />
                                    </div>
                                </div>
                                <div className="flex items-baseline justify-between">
                                    <div>
                                        <span className="text-[10px] text-amber-600 font-bold uppercase block">Shopfloor</span>
                                        <span className="text-sm font-black font-mono text-amber-700 dark:text-amber-300">
                                            {wipKpis.formattedShopfloorValuation}
                                        </span>
                                    </div>
                                    <div className="text-right">
                                        <span className="text-[10px] text-purple-600 font-bold uppercase block">Job Work</span>
                                        <span className="text-sm font-black font-mono text-purple-700 dark:text-purple-300">
                                            {wipKpis.formattedJobWorkValuation}
                                        </span>
                                    </div>
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                                    <span>In-House: <strong className="font-mono text-amber-600">{wipKpis.formattedShopfloorQty}</strong></span>
                                    <span>Vendors: <strong className="font-mono text-purple-600">{wipKpis.formattedJobWorkQty}</strong></span>
                                </div>
                            </div>

                            {/* Card 4: WIP Stock Volume & SKUs */}
                            <div className="bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {wipKpis.isFocused ? "Active WIP Quantity" : "WIP Volume & SKUs"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center">
                                        <Boxes size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
                                    {wipKpis.isFocused ? (
                                        <span>{wipKpis.formattedTotalWipQty}</span>
                                    ) : (
                                        <>
                                            {wipKpis.formattedTotalWipQty} <span className="text-xs font-semibold text-slate-500 font-sans">Units</span>
                                        </>
                                    )}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    {wipKpis.isFocused ? (
                                        <>
                                            <span>Secondary Unit WIP</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                {wipKpis.formattedSecWipQty || "N/A"}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Active / Filtered SKUs</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                {wipKpis.activeWipItemCount} / {wipKpis.totalItems} Items
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Filter & Action Toolbar */}
            <div className="bg-white dark:bg-slate-900 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs flex flex-col gap-2.5">
                <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center justify-between">
                    <div className="flex-1 flex flex-wrap gap-2.5 items-center">
                        {/* Search Input */}
                        <div className="relative flex-1 sm:w-64 min-w-[200px]">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                            <input
                                type="text"
                                placeholder={wipType === 'mrp' ? "Search MRP Plan / Sales Order..." : "Search Material Name / Code..."}
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 text-slate-900 dark:text-slate-100 placeholder-slate-400"
                            />
                        </div>

                        {/* Category Filter */}
                        {wipType !== 'mrp' && wipType !== 'ledger' && categoriesList.length > 0 && (
                            <select
                                value={filterCategory}
                                onChange={(e) => setFilterCategory(e.target.value)}
                                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="">All Categories</option>
                                {categoriesList.map((cat, idx) => (
                                    <option key={idx} value={cat}>{cat}</option>
                                ))}
                            </select>
                        )}

                        {/* Status Filter */}
                        {wipType === 'mrp' ? (
                            <div className="flex items-center gap-2">
                                {/* Segmented Buttons for 1-Click Status Toggling */}
                                <div className="hidden sm:inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl border border-slate-200 dark:border-slate-700 shrink-0">
                                    <button
                                        type="button"
                                        onClick={() => setMrpFilterStatus('Active')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                            mrpFilterStatus === 'Active'
                                                ? 'bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-xs'
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        Active ({mrpStatusCounts.active})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setMrpFilterStatus('Complete')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                            mrpFilterStatus === 'Complete'
                                                ? 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 shadow-xs'
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        Complete ({mrpStatusCounts.complete})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setMrpFilterStatus('All')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                            mrpFilterStatus === 'All'
                                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        All ({mrpStatusCounts.all})
                                    </button>
                                </div>

                                {/* Dropdown Selector (visible on all screens / dropdown tab) */}
                                <select
                                    value={mrpFilterStatus}
                                    onChange={(e: any) => setMrpFilterStatus(e.target.value)}
                                    className="sm:hidden px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                                >
                                    <option value="Active">Active ({mrpStatusCounts.active})</option>
                                    <option value="Complete">Complete ({mrpStatusCounts.complete})</option>
                                    <option value="All">All ({mrpStatusCounts.all})</option>
                                </select>
                            </div>
                        ) : wipType !== 'ledger' ? (
                            <select
                                value={filterStatus}
                                onChange={(e: any) => setFilterStatus(e.target.value)}
                                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="All">All Status</option>
                                <option value="Active WIP Only">Active WIP Only</option>
                                <option value="WIP Zero">WIP Zero</option>
                            </select>
                        ) : null}

                        {/* MRP Plan Filter for Ledger */}
                        {wipType === 'ledger' && mrpList.length > 0 && (
                            <select
                                value={filterMrp}
                                onChange={(e) => setFilterMrp(e.target.value)}
                                className="px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                            >
                                <option value="">All MRP Plans</option>
                                {mrpList.map((mrp, idx) => (
                                    <option key={idx} value={mrp}>{mrp}</option>
                                ))}
                            </select>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {/* Valuation Dashboard Toggle Button */}
                        <button
                            type="button"
                            onClick={() => setShowDashboard(prev => !prev)}
                            className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border shrink-0 ${
                                showDashboard
                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800 shadow-2xs'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 dark:border-slate-700'
                            }`}
                            title={showDashboard ? "Collapse Valuation Dashboard" : "Expand Valuation Dashboard"}
                        >
                            <LayoutDashboard size={13} className={showDashboard ? "text-indigo-600 dark:text-indigo-400" : "text-slate-500"} />
                            <span>Dashboard</span>
                            {showDashboard ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                        </button>

                        {/* Assemble / Convert to WIP FG Button */}
                        <button
                            onClick={() => setIsMultiConvertOpen(true)}
                            className="px-3.5 py-2 bg-gradient-to-r from-indigo-600 via-indigo-700 to-purple-700 hover:from-indigo-700 hover:to-purple-800 text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-xs cursor-pointer shrink-0"
                            title="Assemble / Convert multiple RM & BO items into In-house WIP FG"
                        >
                            <Factory size={13} />
                            <span>Assemble WIP FG</span>
                        </button>

                        {/* Refresh Data Button */}
                        <button
                            onClick={fetchWipInventory}
                            disabled={loading}
                            className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                        >
                            <RefreshCw size={13} className={loading ? "animate-spin text-indigo-600 dark:text-indigo-400" : "text-slate-500 dark:text-slate-400"} />
                            <span>Refresh</span>
                        </button>

                        {/* Excel Export Button */}
                        <button
                            onClick={exportToExcel}
                            className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:hover:bg-emerald-900 dark:text-emerald-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0 border border-emerald-200/60 dark:border-emerald-800"
                        >
                            <Download size={13} />
                            <span>Export</span>
                        </button>
                    </div>
                </div>

                {/* Quick Item Type Filter Pills for Unified All WIP Inventory View */}
                {wipType === 'all' && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">Type:</span>
                        {([
                            { id: 'all', label: 'All Types', count: allTypeCounts.all, activeCls: 'bg-indigo-600 text-white border-indigo-600' },
                            { id: 'rm', label: 'Raw Materials (RM)', count: allTypeCounts.rm, activeCls: 'bg-blue-600 text-white border-blue-600' },
                            { id: 'bo', label: 'Bought Out (BO)', count: allTypeCounts.bo, activeCls: 'bg-indigo-600 text-white border-indigo-600' },
                            { id: 'consumable', label: 'Consumables', count: allTypeCounts.consumable, activeCls: 'bg-amber-600 text-white border-amber-600' },
                            { id: 'fg', label: 'FG / Components', count: allTypeCounts.fg, activeCls: 'bg-emerald-600 text-white border-emerald-600' },
                        ] as const).map((pill) => {
                            const active = filterItemType === pill.id;
                            return (
                                <button
                                    key={pill.id}
                                    type="button"
                                    onClick={() => setFilterItemType(pill.id)}
                                    className={`px-2.5 py-1 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5 ${
                                        active
                                            ? `${pill.activeCls} shadow-2xs`
                                            : 'bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                                    }`}
                                >
                                    <span>{pill.label}</span>
                                    <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                                        active ? 'bg-white/20 text-white' : 'bg-slate-200/80 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                                    }`}>
                                        {pill.count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}

                {/* Date Filter Bar for Ledger view */}
                {wipType === 'ledger' && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">Date:</span>
                            {[
                                { key: 'all', label: 'All Time' },
                                { key: 'today', label: 'Today' },
                                { key: 'this_month', label: 'This Month' },
                                { key: 'last_30_days', label: 'Last 30 Days' },
                                { key: 'fy', label: 'Financial Year' },
                                { key: 'custom', label: 'Custom Range' },
                            ].map((btn) => (
                                <button
                                    key={btn.key}
                                    onClick={() => setFilterDatePreset(btn.key as any)}
                                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                                        filterDatePreset === btn.key
                                            ? 'bg-indigo-600 text-white shadow-xs'
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                >
                                    {btn.label}
                                </button>
                            ))}
                        </div>

                        {filterDatePreset === 'fy' && (
                            <div className="flex items-center gap-2">
                                <select
                                    value={filterFy}
                                    onChange={(e) => setFilterFy(e.target.value)}
                                    className="px-2.5 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                                    title="Select Financial Year (Apr–Mar)"
                                >
                                    {financialYearOptions.map((fy) => (
                                        <option key={fy.value} value={fy.value}>{fy.label}</option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {filterDatePreset === 'custom' && (
                            <div className="flex items-center gap-2">
                                <input
                                    type="date"
                                    value={filterStartDate}
                                    onChange={(e) => setFilterStartDate(e.target.value)}
                                    className="px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs"
                                />
                                <span className="text-slate-400">to</span>
                                <input
                                    type="date"
                                    value={filterEndDate}
                                    onChange={(e) => setFilterEndDate(e.target.value)}
                                    className="px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs"
                                />
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Active Column Filters & Conditions Ribbon */}
            {activeFilterCount > 0 && wipType !== 'ledger' && (
                <div className="flex flex-wrap items-center gap-1.5 p-2.5 bg-indigo-50/60 dark:bg-slate-800/60 rounded-xl border border-indigo-100 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 animate-in fade-in duration-200">
                    <span className="font-bold flex items-center gap-1 text-indigo-700 dark:text-indigo-300 text-[11px] uppercase tracking-wide mr-1">
                        <SlidersHorizontal size={12} />
                        <span>Active Filters ({activeFilterCount}):</span>
                    </span>

                    {searchTerm.trim() && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-medium shadow-2xs">
                            <span>Search: &ldquo;{searchTerm}&rdquo;</span>
                            <button
                                type="button"
                                onClick={() => setSearchTerm('')}
                                className="hover:text-rose-600 text-slate-400 cursor-pointer ml-0.5 text-xs font-bold leading-none"
                            >
                                &times;
                            </button>
                        </span>
                    )}

                    {filterCategory && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-medium shadow-2xs">
                            <span>Category: {filterCategory}</span>
                            <button
                                type="button"
                                onClick={() => setFilterCategory('')}
                                className="hover:text-rose-600 text-slate-400 cursor-pointer ml-0.5 text-xs font-bold leading-none"
                            >
                                &times;
                            </button>
                        </span>
                    )}

                    {filterStatus !== 'All' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 text-[11px] font-medium shadow-2xs">
                            <span>Status: {filterStatus}</span>
                            <button
                                type="button"
                                onClick={() => setFilterStatus('All')}
                                className="hover:text-rose-600 text-slate-400 cursor-pointer ml-0.5 text-xs font-bold leading-none"
                            >
                                &times;
                            </button>
                        </span>
                    )}

                    {Object.entries(columnFilters).map(([col, vals]) => (
                        <span key={col} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium shadow-2xs">
                            <span>{getColumnDisplayName(col)}: {vals.length === 1 ? vals[0] : `${vals.length} selected`}</span>
                            <button
                                type="button"
                                onClick={() => handleFilterChange(col, [])}
                                className="hover:text-rose-600 text-indigo-400 cursor-pointer ml-0.5 text-xs font-bold leading-none"
                            >
                                &times;
                            </button>
                        </span>
                    ))}

                    {Object.entries(numericConditions).map(([col, cond]) => {
                        if (cond === 'all') return null;
                        return (
                            <span key={col} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium shadow-2xs">
                                <span>{getColumnDisplayName(col)}: {cond === 'gt0' ? '> 0' : '= 0'}</span>
                                <button
                                    type="button"
                                    onClick={() => handleNumericConditionChange(col, 'all')}
                                    className="hover:text-rose-600 text-emerald-400 cursor-pointer ml-0.5 text-xs font-bold leading-none"
                                >
                                    &times;
                                </button>
                            </span>
                        );
                    })}

                    <button
                        type="button"
                        onClick={clearAllFilters}
                        className="ml-auto text-xs font-bold text-rose-600 dark:text-rose-400 hover:text-rose-700 flex items-center gap-1 cursor-pointer pl-2"
                    >
                        <FilterX size={12} />
                        <span>Reset Filters</span>
                    </button>
                </div>
            )}
            </div>

            {/* Main Content Area */}
            {loading ? (
                <div className="flex justify-center p-16 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
                </div>
            ) : wipType === 'mrp' ? (
                /* MRP WIP Inventory Single-Line Table View */
                filteredMrpBuckets.length === 0 ? (
                    <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                        <Boxes className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                        <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">
                            {mrpFilterStatus === 'Active' 
                                ? 'No Active MRP Plans in WIP' 
                                : mrpFilterStatus === 'Complete' 
                                ? 'No Completed MRP Plans Found' 
                                : 'No MRP WIP Tracking Plans Found'}
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">
                            {mrpFilterStatus === 'Active'
                                ? 'All MRP demands are either closed or have no material issued to shopfloor yet. Switch to "All" or "Complete" to view other plans.'
                                : 'Material issues against MRP Plans will group and show cumulative progress here.'}
                        </p>
                    </div>
                ) : (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs flex flex-col flex-1 min-h-0">
                        <div className="overflow-x-auto overflow-y-auto flex-1 max-h-[calc(100vh-275px)] scrollbar-thin">
                            <table className="w-full text-xs text-left border-collapse">
                                <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-[11px] font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700 shadow-2xs">
                                    <tr>
                                        <th className="px-4 py-3.5 whitespace-nowrap">MRP Plan #</th>
                                        <th className="px-4 py-3.5">Target Product &amp; Planned Qty</th>
                                        <th className="px-4 py-3.5">Customer / SO Reference</th>
                                        <th className="px-4 py-3.5 text-center whitespace-nowrap">Issued to WIP</th>
                                        <th className="px-4 py-3.5 text-center whitespace-nowrap">FG Consumed</th>
                                        <th className="px-4 py-3.5 text-center whitespace-nowrap">Pending in WIP</th>
                                        <th className="px-4 py-3.5 text-center whitespace-nowrap">WIP Valuation</th>
                                        <th className="px-4 py-3.5 text-center whitespace-nowrap">Status</th>
                                        <th className="px-4 py-3.5 text-right whitespace-nowrap">Action</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {filteredMrpBuckets.map((bucket) => {
                                        const isCompleted = bucket.status === 'Completed' || (Number(bucket.pendingWipQty || 0) <= 0 && Number(bucket.totalIssuedQty || 0) > 0);
                                        const planWipValuation = (bucket.items || []).reduce((acc: number, it: any) => {
                                            const itPrice = getItemPriceDetails(it, false);
                                            return acc + ((it.pendingQty || 0) * itPrice.unitPrice);
                                        }, 0);

                                        return (
                                            <tr
                                                key={bucket.mrpPlanId || bucket.mrpNumber}
                                                onClick={() => {
                                                    setPreviewMrpBucket(bucket);
                                                    setIsMrpPreviewOpen(true);
                                                }}
                                                className="hover:bg-indigo-50/60 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group"
                                            >
                                                {/* MRP Number */}
                                                <td className="px-4 py-3 whitespace-nowrap">
                                                    <div className="flex items-center gap-2">
                                                        <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 group-hover:bg-indigo-600 group-hover:text-white transition-colors">
                                                            <Boxes size={14} />
                                                        </div>
                                                        <span className="font-black text-slate-900 dark:text-white text-xs group-hover:text-indigo-600 transition-colors">
                                                            {formatMrpDisplay(bucket) || bucket.mrpNumber}
                                                        </span>
                                                    </div>
                                                </td>

                                                {/* Target Product & Planned Qty */}
                                                <td className="px-4 py-3 min-w-[200px]">
                                                    <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                                                        {bucket.productName || "Finished Good"}
                                                    </div>
                                                    <div className="text-[11px] text-slate-500 font-medium">
                                                        Planned: <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{bucket.orderQuantity} {bucket.unit || "PCS"}</span>
                                                    </div>
                                                </td>

                                                {/* Customer / SO Reference */}
                                                <td className="px-4 py-3 min-w-[180px]">
                                                    <div className="font-medium text-slate-700 dark:text-slate-300 truncate">
                                                        {bucket.customerName || "Internal Production"}
                                                    </div>
                                                    {bucket.salesOrderNumber ? (
                                                        <div className="text-[11px] font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                                            SO: {bucket.salesOrderNumber}
                                                        </div>
                                                    ) : (
                                                        <div className="text-[10px] text-slate-400">Direct Demand</div>
                                                    )}
                                                </td>

                                                {/* Issued to WIP */}
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400 text-xs">
                                                        {bucket.totalIssuedQty || 0}
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 block">{bucket.items?.length || 0} items</span>
                                                </td>

                                                {/* FG Consumed */}
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400 text-xs">
                                                        {bucket.totalConsumedQty || 0}
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 block">{bucket.unit || "units"}</span>
                                                </td>

                                                {/* Pending in WIP */}
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="font-mono font-black text-indigo-700 dark:text-indigo-300 text-sm">
                                                        {bucket.pendingWipQty || 0}
                                                    </span>
                                                    <span className="text-[10px] text-indigo-500/80 block">in floor</span>
                                                </td>

                                                {/* WIP Valuation */}
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className="font-mono font-bold text-slate-700 dark:text-slate-300 text-xs">
                                                        {planWipValuation > 0 ? `₹${planWipValuation.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '—'}
                                                    </span>
                                                </td>

                                                {/* Status Badge */}
                                                <td className="px-4 py-3 text-center whitespace-nowrap">
                                                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold ${
                                                        isCompleted
                                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                                            : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-800'
                                                    }`}>
                                                        {isCompleted ? (
                                                            <>
                                                                <CheckCircle2 size={11} /> Complete
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Clock size={11} /> Active (In Prod)
                                                            </>
                                                        )}
                                                    </span>
                                                </td>

                                                {/* Action Preview Button */}
                                                <td className="px-4 py-3 text-right whitespace-nowrap">
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setPreviewMrpBucket(bucket);
                                                            setIsMrpPreviewOpen(true);
                                                        }}
                                                        className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded-lg text-xs font-bold transition-all inline-flex items-center gap-1 shadow-2xs shrink-0 cursor-pointer"
                                                        title="Clickable preview: view all issue material status"
                                                    >
                                                        <Eye size={13} />
                                                        <span>Preview</span>
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )
            ) : wipType === 'ledger' ? (
                /* WIP Movement Ledger View */
                filteredLedger.length === 0 ? (
                    <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                        <History className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                        <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">
                            No WIP Movement Transactions Found
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">Material issues, job work shipments, and FG GRN consumption movements will record here.</p>
                    </div>
                ) : (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm flex flex-col flex-1 min-h-0">
                        <div className="overflow-x-auto overflow-y-auto flex-1 max-h-[calc(100vh-275px)] scrollbar-thin">
                            <table className="w-full text-sm text-left border-collapse">
                                <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700 shadow-2xs">
                                    <tr>
                                        <th className="px-5 py-3.5">Date & Time</th>
                                        <th className="px-5 py-3.5">Document #</th>
                                        <th className="px-5 py-3.5">MRP Reference</th>
                                        <th className="px-5 py-3.5">Material Name</th>
                                        <th className="px-5 py-3.5">Process / Vendor</th>
                                        <th className="px-5 py-3.5">Movement Type</th>
                                        <th className="px-5 py-3.5 text-center">WIP Inward (+)</th>
                                        <th className="px-5 py-3.5 text-center">WIP Consumed (-)</th>
                                        <th className="px-5 py-3.5 text-center">Status</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                                    {paginatedLedger.map((tx: any, idx: number) => {
                                        const isRejection = tx.isRejection || tx.status === 'Rejected' || tx.rejectedQty > 0 || tx.type.toLowerCase().includes('rejection');
                                        return (
                                            <tr key={idx} className={`transition-colors ${
                                                isRejection 
                                                    ? 'bg-rose-50/40 dark:bg-rose-950/20 hover:bg-rose-50/70' 
                                                    : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                                            }`}>
                                                <td className="px-5 py-3.5 text-slate-500 font-mono">
                                                    {new Date(tx.date).toLocaleDateString()} {new Date(tx.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </td>
                                                <td className="px-5 py-3.5 font-bold font-mono text-slate-900 dark:text-white">
                                                    {tx.docNumber}
                                                </td>
                                                <td className="px-5 py-3.5">
                                                    {tx.mrpNumber ? (
                                                        <span className="font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/80 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800 inline-block max-w-[200px] truncate" title={formatMrpDisplay(tx) || tx.mrpNumber}>
                                                            {formatMrpDisplay(tx) || tx.mrpNumber}
                                                        </span>
                                                    ) : (
                                                        <span className="text-slate-400 italic">Direct Store Issue</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-white max-w-[200px]">
                                                    <div className="font-bold">{tx.materialName}</div>
                                                </td>
                                                <td className="px-5 py-3.5 text-xs text-slate-600 dark:text-slate-400">
                                                    <span className="text-slate-700 dark:text-slate-300 font-medium block">{tx.processType || tx.vendorName || '-'}</span>
                                                    {isRejection && tx.rejectionReason && (
                                                        <span className="text-[11px] text-rose-600 block mt-0.5">Reason: {tx.rejectionReason}</span>
                                                    )}
                                                </td>
                                                <td className="px-5 py-3.5 text-slate-600 dark:text-slate-400">
                                                    <span className="font-semibold block text-slate-800 dark:text-slate-200">{tx.type}</span>
                                                </td>
                                                <td className="px-5 py-3.5 text-center font-bold text-amber-600 dark:text-amber-400 font-mono">
                                                    {tx.sentQty > 0 ? `+${tx.sentQty} ${tx.unit}` : '-'}
                                                </td>
                                                <td className="px-5 py-3.5 text-center font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                                                    {isRejection && tx.rejectedQty > 0 ? (
                                                        <span className="text-rose-600 dark:text-rose-400 font-bold">-{tx.rejectedQty} {tx.unit} (Rej)</span>
                                                    ) : (
                                                        tx.receivedQty > 0 ? `-${tx.receivedQty} ${tx.unit}` : '-'
                                                    )}
                                                </td>
                                                <td className="px-5 py-3.5 text-center">
                                                    {isRejection ? (
                                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                                                            QC REJECTED
                                                        </span>
                                                    ) : (
                                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                                            {tx.status || 'Recorded'}
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                        {/* Ledger Pagination Footer */}
                        {filteredLedger.length > 0 && (
                            <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div className="text-slate-500 dark:text-slate-400 font-medium">
                                    Showing <span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1}</span>–<span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? filteredLedger.length : Math.min(safePage * pageSize, filteredLedger.length)}</span> of <span className="font-bold text-slate-900 dark:text-white">{filteredLedger.length}</span> entries
                                </div>
                                <div className="flex items-center gap-2">
                                    <select
                                        value={pageSize}
                                        onChange={(e) => setPageSize(Number(e.target.value))}
                                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                                    >
                                        <option value={50}>50 / page</option>
                                        <option value={100}>100 / page</option>
                                        <option value={200}>200 / page</option>
                                        <option value={0}>All ({filteredLedger.length})</option>
                                    </select>
                                    {pageSize !== 0 && totalPages > 1 && (
                                        <div className="flex items-center gap-1">
                                            <button type="button" disabled={safePage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronLeft size={14} /></button>
                                            <span className="px-2 font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">{safePage} / {totalPages}</span>
                                            <button type="button" disabled={safePage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronRight size={14} /></button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )
            ) : (
                /* Master-Driven RM / BO / FG Table View */
                filteredItems.length === 0 ? (
                    <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                        <Layers className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                        <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">
                            No {wipType === 'all' ? 'WIP Inventory' : wipType === 'rm' ? 'Raw Material (RM)' : wipType === 'bo' ? 'Bought Out (BO)' : wipType === 'consumable' ? 'Consumables' : 'Finished Goods (FG)'} Catalog Items Found
                        </h3>
                        <p className="text-xs text-slate-500 mt-1">Master catalog items will track perpetual WIP balances here.</p>
                    </div>
                ) : (
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm flex flex-col flex-1 min-h-0">
                        {/* Desktop Table View */}
                        <div className="hidden lg:block overflow-x-auto overflow-y-auto flex-1 max-h-[calc(100vh-275px)] scrollbar-thin">
                            <table className="w-full text-sm text-left border-collapse">
                                <thead className="sticky top-0 z-20 bg-slate-100/95 dark:bg-slate-800/95 backdrop-blur-xs shadow-2xs">
                                    <tr className="bg-slate-100/95 dark:bg-slate-800/95 text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                                        <th className="px-4 py-3 text-left">
                                            <ColumnFilter
                                                column="materialName"
                                                title="Material & Description"
                                                data={wipItems}
                                                currentFilters={columnFilters['materialName'] || []}
                                                onFilterChange={(vals) => handleFilterChange('materialName', vals)}
                                                getValue={(item) => item.materialName || item.name || '-'}
                                                sortConfig={sortConfig}
                                                onSortChange={handleSortChange}
                                            />
                                        </th>
                                        <th className="px-4 py-3 text-left">
                                            <ColumnFilter
                                                column="category"
                                                title="Category"
                                                data={wipItems}
                                                currentFilters={columnFilters['category'] || []}
                                                onFilterChange={(vals) => handleFilterChange('category', vals)}
                                                getValue={(item) => item.categoryName || item.categoryType || '-'}
                                                sortConfig={sortConfig}
                                                onSortChange={handleSortChange}
                                            />
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="mainStoreStock"
                                                    title="Main Store Stock"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['mainStoreStock'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('mainStoreStock', vals)}
                                                    getValue={(item) => String(Number(item.mainStoreStock || 0))}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['mainStoreStock'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('mainStoreStock', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="shopfloorWipQty"
                                                    title="Shopfloor WIP"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['shopfloorWipQty'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('shopfloorWipQty', vals)}
                                                    getValue={(item) => String(Number(item.shopfloorWipQty || 0))}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['shopfloorWipQty'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('shopfloorWipQty', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="jobWorkWipQty"
                                                    title="Job Work Stock"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['jobWorkWipQty'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('jobWorkWipQty', vals)}
                                                    getValue={(item) => String(Number(item.jobWorkWipQty || 0))}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['jobWorkWipQty'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('jobWorkWipQty', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="pendingWipQty"
                                                    title="Total WIP"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['pendingWipQty'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('pendingWipQty', vals)}
                                                    getValue={(item) => String(Number(item.pendingWipQty || 0))}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['pendingWipQty'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('pendingWipQty', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="unitPrice"
                                                    title="Rate"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['unitPrice'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('unitPrice', vals)}
                                                    getValue={(item) => {
                                                        const p = getItemPriceDetails(item, isItemFg(item)).unitPrice;
                                                        return p > 0 ? `₹${p.toLocaleString('en-IN')}` : 'Unpriced';
                                                    }}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['unitPrice'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('unitPrice', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-right">
                                            <div className="inline-flex justify-end w-full">
                                                <ColumnFilter
                                                    column="wipValuation"
                                                    title="WIP Valuation"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['wipValuation'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('wipValuation', vals)}
                                                    getValue={(item) => {
                                                        const p = getItemPriceDetails(item, isItemFg(item)).unitPrice;
                                                        const v = (Number(item.pendingWipQty || 0)) * p;
                                                        return v > 0 ? `₹${v.toLocaleString('en-IN')}` : '₹0';
                                                    }}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                    isNumeric={true}
                                                    numericCondition={numericConditions['wipValuation'] || 'all'}
                                                    onNumericConditionChange={(cond) => handleNumericConditionChange('wipValuation', cond)}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-center">
                                            <div className="inline-flex justify-center">
                                                <ColumnFilter
                                                    column="status"
                                                    title="Status"
                                                    data={wipItems}
                                                    currentFilters={columnFilters['status'] || []}
                                                    onFilterChange={(vals) => handleFilterChange('status', vals)}
                                                    getValue={(item) => (Number(item.pendingWipQty || 0) > 0 ? 'In WIP' : 'WIP Zero')}
                                                    sortConfig={sortConfig}
                                                    onSortChange={handleSortChange}
                                                />
                                            </div>
                                        </th>
                                        <th className="px-4 py-3 text-right font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider">
                                            Action
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                    {paginatedItems.map((item) => {
                                        const isRowFg = isItemFg(item);
                                        const priceInfo = getItemPriceDetails(item, isRowFg);
                                        const itemWipValuation = (item.pendingWipQty || 0) * priceInfo.unitPrice;
                                        const isFocusedRow = focusedItemId === (item.id || item._id)?.toString();
                                        const typeBadge = wipType === 'all' ? getItemTypeBadgeMeta(item) : null;

                                        return (
                                            <tr key={item.id} className={`transition-colors ${isFocusedRow ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'}`}>
                                                <td className="px-4 py-3.5 font-bold text-slate-900 dark:text-white max-w-[280px]">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="font-bold text-slate-900 dark:text-white leading-snug">{item.materialName}</span>
                                                        {typeBadge && (
                                                            <span className={`px-1.5 py-0.2 rounded-md text-[9.5px] font-extrabold border shrink-0 ${typeBadge.cls}`}>
                                                                {typeBadge.label}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {item.materialDescription && (
                                                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 italic truncate max-w-[260px] font-normal mt-0.5" title={item.materialDescription}>
                                                            {item.materialDescription}
                                                        </span>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-xs text-slate-700 dark:text-slate-300 font-semibold">
                                                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                                                        {item.categoryName || '-'}
                                                    </span>
                                                </td>

                                                <td className="px-4 py-3.5 text-center font-bold text-slate-700 dark:text-slate-300 font-mono">
                                                    <div>
                                                        {formatPrimary(item.mainStoreStock)} <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] text-slate-400 dark:text-slate-500 font-normal mt-0.5">
                                                            {formatSec(item.mainStoreSecondaryStock != null ? item.mainStoreSecondaryStock : (Number(item.mainStoreStock) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-center font-bold text-slate-900 dark:text-white font-mono">
                                                    <div>
                                                        <span>{formatPrimary(item.shopfloorWipQty)}</span> <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
                                                    </div>
                                                    {item.pendingQcQty > 0 && (
                                                        <span className="inline-block text-[10px] font-bold text-amber-600 dark:text-amber-400 mt-0.5" title="Stock Awaiting QC Inspection">
                                                            (+{formatPrimary(item.pendingQcQty)} in QC)
                                                        </span>
                                                    )}
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] text-indigo-500/80 dark:text-indigo-400/80 font-normal mt-0.5">
                                                            {formatSec(item.shopfloorWipSecondaryQty != null ? item.shopfloorWipSecondaryQty : (Number(item.shopfloorWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-center font-bold text-purple-600 dark:text-purple-400 font-mono">
                                                    <div>
                                                        {formatPrimary(item.jobWorkWipQty || 0)} <span className="text-[10px] font-normal text-slate-400">{item.unit}</span>
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] text-purple-400 dark:text-purple-400/70 font-normal mt-0.5">
                                                            {formatSec(item.jobWorkWipSecondaryQty != null ? item.jobWorkWipSecondaryQty : (Number(item.jobWorkWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-center">
                                                    <div>
                                                        <span className={`inline-block px-3 py-1 rounded-full text-xs font-black font-mono ${
                                                            item.pendingWipQty > 0 
                                                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800' 
                                                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                                        }`}>
                                                            {formatPrimary(item.pendingWipQty)} {item.unit}
                                                        </span>
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold font-mono mt-0.5">
                                                            {formatSec(item.pendingWipSecondaryQty != null ? item.pendingWipSecondaryQty : (Number(item.pendingWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-center font-mono">
                                                    <div className="font-bold text-slate-800 dark:text-slate-200 text-xs">
                                                        {priceInfo.unitPrice > 0 ? `₹${priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                                    </div>
                                                    <div className="text-[10px] text-slate-400 mt-0.5">
                                                        per {priceInfo.primaryUnit}
                                                    </div>
                                                    {priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 && (
                                                        <div className="text-[10px] text-indigo-500 font-medium mt-0.5">
                                                            (₹{priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / {priceInfo.secondaryUnit})
                                                        </div>
                                                    )}
                                                    {priceInfo.unitPrice > 0 && (
                                                        <span className={`inline-block text-[9px] font-bold px-1.5 py-0.2 rounded border mt-0.5 ${priceInfo.badgeColor}`}>
                                                            {priceInfo.source}
                                                        </span>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-right font-mono">
                                                    <div className="font-bold text-emerald-600 dark:text-emerald-400 text-xs">
                                                        {itemWipValuation > 0 ? `₹${itemWipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                                    </div>
                                                    {itemWipValuation > 0 && (
                                                        <div className="text-[10px] text-slate-400 mt-0.5">
                                                            SF: ₹{((item.shopfloorWipQty || 0) * priceInfo.unitPrice).toLocaleString('en-IN', { maximumFractionDigits: 0 })} | JW: ₹{((item.jobWorkWipQty || 0) * priceInfo.unitPrice).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                                                        </div>
                                                    )}
                                                </td>

                                                <td className="px-4 py-3.5 text-center">
                                                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                                        item.pendingWipQty > 0 
                                                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-900' 
                                                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700'
                                                    }`}>
                                                        {item.pendingWipQty > 0 ? 'In WIP' : 'WIP Zero'}
                                                    </span>
                                                </td>

                                                <td className="px-4 py-3.5 text-right">
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        {item.shopfloorWipQty > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenActionModal(item, 'consume')}
                                                                className="p-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:hover:bg-amber-900 dark:text-amber-300 rounded-lg transition-colors inline-flex items-center justify-center border border-amber-200 dark:border-amber-800 cursor-pointer shadow-2xs"
                                                                title="Consume Shopfloor WIP for MRP"
                                                                aria-label="Consume Shopfloor WIP for MRP"
                                                            >
                                                                <Flame size={14} />
                                                            </button>
                                                        )}
                                                        {isRowFg && item.shopfloorWipQty > 0 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setMoveToFgItem(item);
                                                                    setIsMoveToFgOpen(true);
                                                                }}
                                                                className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:hover:bg-emerald-900 dark:text-emerald-300 text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 border border-emerald-200 dark:border-emerald-800 cursor-pointer shadow-2xs"
                                                                title="Move Finished Goods from Shopfloor WIP to Main Store Inventory"
                                                            >
                                                                <Warehouse size={13} /> Move to FG Store
                                                            </button>
                                                        )}
                                                        <button
                                                            onClick={() => openLedger(item)}
                                                            className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:hover:bg-indigo-900 dark:text-indigo-300 text-xs font-bold rounded-lg transition-colors flex items-center gap-1.5 border border-indigo-200 dark:border-indigo-800 cursor-pointer"
                                                            title="View Transaction History"
                                                        >
                                                            <Eye size={13} /> Ledger
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Responsive Mobile / Tablet Card View */}
                        <div className="lg:hidden flex flex-col divide-y divide-slate-100 dark:divide-slate-800 max-h-[calc(100vh-280px)] overflow-y-auto overscroll-contain pb-20">
                            {paginatedItems.map((item) => {
                                const isRowFg = isItemFg(item);
                                const priceInfo = getItemPriceDetails(item, isRowFg);
                                const itemWipValuation = (item.pendingWipQty || 0) * priceInfo.unitPrice;
                                const isFocusedRow = focusedItemId === (item.id || item._id)?.toString();
                                const typeBadge = wipType === 'all' ? getItemTypeBadgeMeta(item) : null;

                                return (
                                <div key={item.id} className={`p-4 flex flex-col gap-3 transition-colors ${isFocusedRow ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : 'bg-white dark:bg-slate-900'}`}>
                                    <div className="flex justify-between items-start gap-2">
                                        <div>
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <h4 className="font-bold text-slate-900 dark:text-white text-sm">
                                                    {item.materialName}
                                                </h4>
                                                {typeBadge && (
                                                    <span className={`px-1.5 py-0.2 rounded-md text-[9.5px] font-extrabold border shrink-0 ${typeBadge.cls}`}>
                                                        {typeBadge.label}
                                                    </span>
                                                )}
                                            </div>
                                            {item.materialDescription && (
                                                <p className="text-[11px] text-slate-500 dark:text-slate-400 italic line-clamp-2 mt-0.5" title={item.materialDescription}>
                                                    {item.materialDescription}
                                                </p>
                                            )}
                                            <div className="mt-1">
                                                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">{item.categoryName || '-'}</span>
                                            </div>
                                        </div>
                                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                            item.pendingWipQty > 0 
                                                ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300' 
                                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                        }`}>
                                            {item.pendingWipQty > 0 ? 'In WIP' : 'WIP Zero'}
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2.5 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-100 dark:border-slate-800 text-center text-xs">
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 block">Store Stock</span>
                                            <span className="font-bold text-slate-700 dark:text-slate-300 font-mono">{formatPrimary(item.mainStoreStock)} <span className="text-[9px] font-normal text-slate-400">{item.unit}</span></span>
                                            {item.hasSecondaryUnit && item.secondaryUnit && (
                                                <span className="text-[9px] text-slate-400 block font-mono">
                                                    {formatSec(item.mainStoreSecondaryStock != null ? item.mainStoreSecondaryStock : (Number(item.mainStoreStock) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                </span>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 block">Shopfloor</span>
                                            <span className="font-bold text-slate-900 dark:text-white font-mono">{formatPrimary(item.shopfloorWipQty)} <span className="text-[9px] font-normal text-slate-400">{item.unit}</span></span>
                                            {item.pendingQcQty > 0 && (
                                                <span className="text-[9px] font-bold text-amber-600 block">
                                                    (+{formatPrimary(item.pendingQcQty)} in QC)
                                                </span>
                                            )}
                                            {item.hasSecondaryUnit && item.secondaryUnit && (
                                                <span className="text-[9px] text-indigo-500 block font-mono">
                                                    {formatSec(item.shopfloorWipSecondaryQty != null ? item.shopfloorWipSecondaryQty : (Number(item.shopfloorWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                </span>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-purple-600 block">Job Work</span>
                                            <span className="font-bold text-purple-600 font-mono">{formatPrimary(item.jobWorkWipQty || 0)} <span className="text-[9px] font-normal text-slate-400">{item.unit}</span></span>
                                            {item.hasSecondaryUnit && item.secondaryUnit && (
                                                <span className="text-[9px] text-purple-400 block font-mono">
                                                    {formatSec(item.jobWorkWipSecondaryQty != null ? item.jobWorkWipSecondaryQty : (Number(item.jobWorkWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                </span>
                                            )}
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-indigo-600 block">Total WIP</span>
                                            <span className="font-black text-indigo-600 font-mono">{formatPrimary(item.pendingWipQty)} <span className="text-[9px] font-normal text-slate-400">{item.unit}</span></span>
                                            {item.hasSecondaryUnit && item.secondaryUnit && (
                                                <span className="text-[9px] text-indigo-600 dark:text-indigo-400 block font-bold font-mono">
                                                    {formatSec(item.pendingWipSecondaryQty != null ? item.pendingWipSecondaryQty : (Number(item.pendingWipQty) || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Rate & WIP Valuation Row */}
                                    <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 text-xs">
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-slate-400 font-medium">Rate:</span>
                                            <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                                                {priceInfo.unitPrice > 0 ? `₹${priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'}
                                            </span>
                                            {priceInfo.unitPrice > 0 && (
                                                <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${priceInfo.badgeColor}`}>
                                                    {priceInfo.source}
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                            WIP Val: <strong className="text-emerald-600 dark:text-emerald-400">₹{itemWipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap gap-2">
                                        {item.shopfloorWipQty > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => handleOpenActionModal(item, 'consume')}
                                                className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-700 dark:bg-amber-950/80 dark:hover:bg-amber-900 dark:text-amber-300 rounded-xl border border-amber-200 dark:border-amber-800 inline-flex items-center justify-center cursor-pointer shadow-2xs shrink-0"
                                                title="Consume Shopfloor WIP for MRP"
                                                aria-label="Consume Shopfloor WIP for MRP"
                                            >
                                                <Flame size={15} />
                                            </button>
                                        )}
                                        {isRowFg && item.shopfloorWipQty > 0 && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setMoveToFgItem(item);
                                                    setIsMoveToFgOpen(true);
                                                }}
                                                className="flex-1 py-1.5 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/80 dark:text-emerald-300 text-xs font-bold rounded-xl border border-emerald-200 dark:border-emerald-800 flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs"
                                                title="Move Finished Goods from Shopfloor WIP to Main Store Inventory"
                                            >
                                                <Warehouse size={13} /> Move to FG Store
                                            </button>
                                        )}
                                        <button
                                            onClick={() => openLedger(item)}
                                            className={`${item.shopfloorWipQty > 0 ? 'flex-1' : 'w-full'} py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:hover:bg-indigo-900 dark:text-indigo-300 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer`}
                                            title="View Transaction History"
                                        >
                                            <Eye size={14} /> Ledger
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                        </div>

                        {/* Stock Table Pagination Footer */}
                        {filteredItems.length > 0 && (
                            <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-800/50 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                                <div className="text-slate-500 dark:text-slate-400 font-medium">
                                    Showing <span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? 1 : (safePage - 1) * pageSize + 1}</span>–<span className="font-bold text-slate-900 dark:text-white">{pageSize === 0 ? filteredItems.length : Math.min(safePage * pageSize, filteredItems.length)}</span> of <span className="font-bold text-slate-900 dark:text-white">{filteredItems.length}</span> items
                                </div>
                                <div className="flex items-center gap-2">
                                    <select
                                        value={pageSize}
                                        onChange={(e) => setPageSize(Number(e.target.value))}
                                        className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                                    >
                                        <option value={50}>50 / page</option>
                                        <option value={100}>100 / page</option>
                                        <option value={200}>200 / page</option>
                                        <option value={0}>All ({filteredItems.length})</option>
                                    </select>
                                    {pageSize !== 0 && totalPages > 1 && (
                                        <div className="flex items-center gap-1">
                                            <button type="button" disabled={safePage <= 1} onClick={() => setCurrentPage(p => Math.max(1, p - 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronLeft size={14} /></button>
                                            <span className="px-2 font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">{safePage} / {totalPages}</span>
                                            <button type="button" disabled={safePage >= totalPages} onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"><ChevronRight size={14} /></button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                )
            )}

            {/* Ledger Drawer Component */}
            {isLedgerOpen && selectedWipItem && (
                <WipLedgerDrawer
                    isOpen={isLedgerOpen}
                    onClose={() => setIsLedgerOpen(false)}
                    wipItem={selectedWipItem}
                />
            )}

            {/* WIP Action Modal (Return to Store & Scrap Write-off) */}
            {isActionModalOpen && actionModalItem && (
                <WipActionModal
                    isOpen={isActionModalOpen}
                    onClose={() => {
                        setIsActionModalOpen(false);
                        setActionModalItem(null);
                    }}
                    wipItem={actionModalItem}
                    mode={actionModalMode}
                    mrpBuckets={mrpBuckets}
                    onSuccess={(msg) => {
                        onSuccess(msg);
                        fetchWipInventory();
                    }}
                    onError={onError}
                />
            )}

            {/* Multi-Item RM & BO to WIP FG Assembly Modal */}
            <WipMultiItemConvertModal
                isOpen={isMultiConvertOpen}
                onClose={() => setIsMultiConvertOpen(false)}
                onSuccess={(msg) => {
                    onSuccess(msg || "WIP Assembly completed successfully");
                    fetchWipInventory();
                }}
                onError={onError}
            />

            {/* MRP WIP Material Issue Preview Modal */}
            <MrpWipMaterialPreviewModal
                isOpen={isMrpPreviewOpen}
                onClose={() => {
                    setIsMrpPreviewOpen(false);
                    setPreviewMrpBucket(null);
                }}
                mrpBucket={previewMrpBucket}
            />

            {/* Move WIP to Main FG Inventory Modal (Exclusively for FG WIP) */}
            <MoveWipToFgModal
                isOpen={isMoveToFgOpen}
                onClose={() => {
                    setIsMoveToFgOpen(false);
                    setMoveToFgItem(null);
                }}
                wipItem={moveToFgItem}
                onSuccess={(msg) => {
                    onSuccess(msg);
                    fetchWipInventory();
                }}
                onError={onError}
                token={token}
            />
        </div>
    );
}
