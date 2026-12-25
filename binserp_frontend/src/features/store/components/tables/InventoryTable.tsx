/**
 * InventoryTable Component
 * 
 * Displays inventory data in a table format with Excel-style column filters & sorting.
 */

import React, { useState, useMemo, useRef, useEffect } from 'react';
import { InventoryItem } from "@/src/features/store/types/store.types";
import { 
    Package, Factory, Download, Search, FileSpreadsheet, ChevronDown, ChevronUp,
    ChevronLeft, ChevronRight, FileDown, RotateCcw, RefreshCw,
    TrendingUp, IndianRupee, AlertTriangle, ArrowUpDown, LayoutGrid,
    Eye, Boxes, Layers, X, Calendar, Crosshair, Sparkles, CheckCircle2,
    SlidersHorizontal, BarChart3, Plus, Check, Filter
} from 'lucide-react';
import * as XLSX from 'xlsx';
import ColumnFilter from './ColumnFilter';
import MasterExcelImportModal from '../modals/MasterExcelImportModal';
import { downloadMasterExcelTemplate } from '@/src/utils/excelMasterHelper';
import { ItemNameAndDescription } from '@/src/utils/itemDisplayHelper';
import { formatUomConversionDisplay, formatUomConversionTooltip } from '@/src/utils/dualUomHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';

const getPageNumbers = (current: number, total: number): (number | string)[] => {
  if (total <= 5) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  if (current <= 3) {
    return [1, 2, 3, 4, '...', total];
  }
  if (current >= total - 2) {
    return [1, '...', total - 3, total - 2, total - 1, total];
  }
  return [1, '...', current - 1, current, current + 1, '...', total];
};

interface InventoryTableProps {
    data: InventoryItem[];
    inHouseData?: any[];
    wipLookupMap?: Map<string, any>;
    vendorPriceLists?: any[];
    priceLists?: any[];
    onEdit: (item: InventoryItem) => void;
    onDelete: (id: string) => void;
    activeSubTab: 'bo' | 'inhouse' | 'consumable' | string;
    onSubTabChange: (tab: any) => void;
    hideTabs?: boolean;
    onItemClick?: (item: InventoryItem) => void;
    refetch?: () => void;
    onCreateGRN?: () => void;
}

export default function InventoryTable({
    data,
    inHouseData = [],
    wipLookupMap,
    vendorPriceLists = [],
    priceLists = [],
    onEdit,
    onDelete,
    activeSubTab,
    onSubTabChange,
    hideTabs,
    onItemClick,
    refetch,
    onCreateGRN
}: InventoryTableProps) {
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isExcelMenuOpen, setIsExcelMenuOpen] = useState(false);
    const [showDashboard, setShowDashboard] = useState<boolean>(false);
    const [showMobileDashboard, setShowMobileDashboard] = useState<boolean>(false);
    const [showMobileFilter, setShowMobileFilter] = useState<boolean>(false);
    const [stockStatusFilter, setStockStatusFilter] = useState<'all' | 'low' | 'out' | 'healthy'>('all');
    const [inventoryTypeFilter, setInventoryTypeFilter] = useState<'all' | 'rm' | 'bo' | 'consumable' | 'fg'>('all');
    const [filters, setFilters] = useState<Record<string, string[]>>({});
    const [searchQuery, setSearchQuery] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);

    const isAllMode = activeSubTab === 'all';

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(searchQuery), 150);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    const getInventoryTypeCode = (item: any): 'rm' | 'bo' | 'consumable' | 'fg' => {
        const raw = String(item?.inventoryType || item?.itemType || '').toLowerCase().trim();
        if (raw === 'fg' || raw.includes('finished') || raw.includes('inhouse') || raw.includes('in-house') || item?.isFgItem) return 'fg';
        if (raw === 'bo' || raw.includes('bought')) return 'bo';
        if (raw === 'consumable' || raw.includes('consumable')) return 'consumable';
        return 'rm';
    };

    const getInventoryTypeLabel = (item: any): string => {
        if (item?.inventoryTypeLabel) return String(item.inventoryTypeLabel);
        const code = getInventoryTypeCode(item);
        if (code === 'fg') return 'Finished Good';
        if (code === 'bo') return 'Bought Out';
        if (code === 'consumable') return 'Consumable';
        return 'Raw Material';
    };

    const renderInventoryTypeBadge = (item: any) => {
        const code = getInventoryTypeCode(item);
        if (code === 'fg') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 whitespace-nowrap">
                    Finished Good
                </span>
            );
        }
        if (code === 'bo') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 whitespace-nowrap">
                    Bought Out
                </span>
            );
        }
        if (code === 'consumable') {
            return (
                <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 whitespace-nowrap">
                    Consumable
                </span>
            );
        }
        return (
            <span className="inline-flex items-center px-2 py-0.5 text-[10.5px] font-bold rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 whitespace-nowrap">
                Raw Material
            </span>
        );
    };

    const inventoryTypeCounts = useMemo(() => {
        if (!isAllMode) return { all: 0, rm: 0, bo: 0, consumable: 0, fg: 0 };
        let rm = 0, bo = 0, consumable = 0, fg = 0;
        (data || []).forEach((item: any) => {
            const code = getInventoryTypeCode(item);
            if (code === 'fg') fg++;
            else if (code === 'bo') bo++;
            else if (code === 'consumable') consumable++;
            else rm++;
        });
        return { all: (data || []).length, rm, bo, consumable, fg };
    }, [data, isAllMode]);

    const [isRefreshing, setIsRefreshing] = useState(false);

    const handleRefresh = async () => {
        if (refetch) {
            setIsRefreshing(true);
            try {
                await refetch();
            } finally {
                setTimeout(() => setIsRefreshing(false), 500);
            }
        }
    };

    const excelMenuRef = useRef<HTMLDivElement>(null);

    // Close Excel menu on click outside
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (excelMenuRef.current && !excelMenuRef.current.contains(event.target as Node)) {
                setIsExcelMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleFilterChange = (column: string, values: string[]) => {
        setFilters(prev => {
            const updated = { ...prev };
            if (values.length === 0) {
                delete updated[column];
            } else {
                updated[column] = values;
            }
            return updated;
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
        setFilters({});
        setSortConfig(null);
        setSearchQuery('');
        setDebouncedSearch('');
        setStockStatusFilter('all');
        setInventoryTypeFilter('all');
    };

    // Dashboard Single Item Focus state
    const [focusedItemId, setFocusedItemId] = useState<string | null>(null);

    // Reset focused item when changing subtabs
    useEffect(() => {
        setFocusedItemId(null);
    }, [activeSubTab]);

    // O(1) Pre-indexed Vendor Price Map (for RM, BO, Consumable from Purchase Price List)
    const vendorPriceMap = useMemo(() => {
        const map = new Map<string, { price: number; isPreferred: boolean; vendorName?: string; taxRate?: number; pricingUnit?: string; isSecondaryUnit?: boolean }>();
        
        // Sort non-preferred entries first so preferred entries always overwrite and take precedence
        const sortedEntries = [...(vendorPriceLists || [])].sort((a: any, b: any) => {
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
    }, [vendorPriceLists]);

    // O(1) Pre-indexed Sales Price Map (for FG from Sales Price List)
    const salesPriceMap = useMemo(() => {
        const map = new Map<string, { price: number; taxRate?: number; hsnCode?: string; pricingUnit?: string; isSecondaryUnit?: boolean }>();
        (priceLists || []).forEach((entry: any) => {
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
    }, [priceLists]);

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

        // 1. Material Master ObjectId or FG ObjectId (highest priority)
        const matMasterId = (
            (typeof item.materialId === 'object' && item.materialId?._id) ? item.materialId._id :
            (typeof item.material === 'object' && item.material?._id) ? item.material._id :
            (typeof item.fgId === 'object' && item.fgId?._id) ? item.fgId._id :
            (typeof item.materialId === 'string' ? item.materialId : null) ||
            (typeof item.material === 'string' ? item.material : null) ||
            (typeof item.fgId === 'string' ? item.fgId : null) ||
            item.masterId ||
            item.rawMaterialId ||
            item.boughtOutId ||
            item.consumableId
        )?.toString();
        if (matMasterId) candidateKeys.push(matMasterId);

        // 2. Direct _id / id
        const directId = (item._id || item.id)?.toString();
        if (directId && directId !== matMasterId) candidateKeys.push(directId);

        // 3. Item Code
        const itemCode = (
            (typeof item.materialId === 'object' && item.materialId?.code) ||
            item.materialCode ||
            item.code ||
            item.itemCode
        )?.toString().trim().toUpperCase();
        if (itemCode && itemCode !== 'N/A' && itemCode !== '-') candidateKeys.push(`code:${itemCode}`);

        // 4. Item Name
        const itemName = (
            (typeof item.materialId === 'object' && item.materialId?.name) ||
            item.materialName ||
            item.name ||
            item.itemName ||
            item.componentName
        )?.toString().trim().toLowerCase();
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
                hsnCode: item.hsnCode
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


    // Format primary quantities cleanly (up to 2 decimal places without trailing zeros)
    const formatQty = (val: number | string | undefined | null): string => {
        if (val === undefined || val === null || val === '') return '0';
        const num = Number(val);
        if (isNaN(num)) return '0';
        return Number(num.toFixed(2)).toString();
    };

    // Format secondary converted quantities to nearest whole integer (e.g. 2.6 -> 3, 2.4 -> 2)
    const formatSecQty = (val: number | string | undefined | null): string => {
        if (val === undefined || val === null || val === '') return '0';
        const num = Number(val);
        if (isNaN(num)) return '0';
        return Math.round(num).toString();
    };

    // Helpers to extract column string/number values
    const getCategoryValue = (item: any) =>
        (typeof item.categoryId === 'object' && item.categoryId?.name) ||
        (typeof item.category === 'object' && item.category?.name) ||
        item.category?.name || item.category || '-';

    const getLocationValue = (item: any) => {
        if (!item.location && !item.locationId) return '-';
        return (typeof item.locationId === 'object' ? item.locationId?.name : (typeof item.location === 'object' ? item.location?.name : (item.location || item.locationId || '-')));
    };

    const getDescriptionValue = (item: any) => item.descriptions || item.description || '-';
    
    const getStockValue = (item: any) => {
        const stock = Number(item.currentStock ?? item.quantity ?? 0);
        return `${formatQty(stock)} ${item.unit || 'PCS'}`;
    };
    const getPrimaryStockValue = getStockValue;

    const getItemWipDetails = (item: any) => {
        if (!item) return { wipStock: 0, shopfloorWip: 0, jobWorkWip: 0 };
        if (item.wipStock !== undefined) {
            return {
                wipStock: Number(item.wipStock || 0),
                shopfloorWip: Number(item.shopfloorWip || 0),
                jobWorkWip: Number(item.jobWorkWip || 0)
            };
        }
        if (wipLookupMap && wipLookupMap.size > 0) {
            const id = item._id ? String(item._id) : '';
            const matId = item.materialId ? (typeof item.materialId === 'object' ? String(item.materialId._id) : String(item.materialId)) : '';
            const code = (item.materialCode || item.code || item.componentCode || '').trim().toUpperCase();
            const name = (item.materialName || item.componentName || item.name || '').trim().toLowerCase();

            const wip = (matId && wipLookupMap.get(matId)) ||
                        (id && wipLookupMap.get(id)) ||
                        (code && wipLookupMap.get(code)) ||
                        (name && wipLookupMap.get(name));

            if (wip) {
                return {
                    wipStock: Number(wip.pendingWipQty ?? wip.totalWip ?? 0),
                    shopfloorWip: Number(wip.shopfloorWipQty ?? wip.shopfloorWip ?? 0),
                    jobWorkWip: Number(wip.jobWorkWipQty ?? wip.jobWorkWip ?? 0)
                };
            }
        }
        return { wipStock: 0, shopfloorWip: 0, jobWorkWip: 0 };
    };

    const getWipStockValue = (item: any) => {
        const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
        if (wipStock <= 0) return '0';
        let str = `${formatQty(wipStock)} ${item.unit || 'PCS'}`;
        if (shopfloorWip > 0 || jobWorkWip > 0) {
            str += ` (SF: ${formatQty(shopfloorWip)}, JW: ${formatQty(jobWorkWip)})`;
        }
        return str;
    };

    const getSecondaryStockValue = (item: any) => {
        if (!item.hasSecondaryUnit || !item.secondaryUnit) return '-';
        const factor = Number(item.conversionFactor) || 1;
        const stock = Number(item.currentStock ?? item.quantity ?? 0);
        return `${formatSecQty(stock * factor)} ${item.secondaryUnit}`;
    };

    const getMonthlyFlowValue = (item: any) => {
        if (!item.monthlyData) return '-';
        const inQty = item.monthlyData.totalInwardQuantity || item.monthlyData.received || 0;
        const outQty = item.monthlyData.totalOutwardQuantity || item.monthlyData.issued || 0;
        let flowStr = `+${formatQty(inQty)} / -${formatQty(outQty)} ${item.unit || 'PCS'}`;
        if (item.hasSecondaryUnit && item.secondaryUnit) {
            const factor = Number(item.conversionFactor) || 1;
            flowStr += ` (+${formatSecQty(inQty * factor)} / -${formatSecQty(outQty * factor)} ${item.secondaryUnit})`;
        }
        return flowStr;
    };

    const getMinStockValue = (item: any) => {
        const min = Number(item.reorderLevel ?? item.minimumStock ?? 0);
        let minStr = `${formatQty(min)} ${item.unit || 'PCS'}`;
        if (item.hasSecondaryUnit && item.secondaryUnit) {
            const factor = Number(item.conversionFactor) || 1;
            minStr += ` (${formatSecQty(min * factor)} ${item.secondaryUnit})`;
        }
        return minStr;
    };

    const applyFiltersAndSort = (items: any[], isInHouse: boolean = false) => {
        let result = items.filter(item => {
            // Inventory Type Filter (All Inventory mode)
            if (isAllMode && inventoryTypeFilter !== 'all') {
                if (getInventoryTypeCode(item) !== inventoryTypeFilter) return false;
            }

            // Global Search Filter (Debounced Bidirectional Space-Free & Multi-Keyword across Name, Description, Category, Type)
            if (debouncedSearch && debouncedSearch.trim()) {
                const name = item.materialName || item.componentName || item.name || '';
                const desc = item.descriptions || item.description || item.specification || '';
                const cat = getCategoryValue(item) || '';
                const invTypeLbl = isAllMode ? getInventoryTypeLabel(item) : '';
                const combined = `${name} ${desc} ${cat} ${invTypeLbl}`;

                if (
                    !isSpaceFreeMatch(name, debouncedSearch) &&
                    !isSpaceFreeMatch(desc, debouncedSearch) &&
                    !isSpaceFreeMatch(cat, debouncedSearch) &&
                    !isSpaceFreeMatch(combined, debouncedSearch)
                ) {
                    return false;
                }
            }

            // Stock Health Status Filter
            if (stockStatusFilter !== 'all') {
                const stock = Number(item.currentStock ?? item.quantity ?? 0);
                const min = Number(item.reorderLevel ?? item.minimumStock ?? 0);
                if (stockStatusFilter === 'low') {
                    if (!(min > 0 && stock <= min)) return false;
                } else if (stockStatusFilter === 'out') {
                    if (stock > 0) return false;
                } else if (stockStatusFilter === 'healthy') {
                    if (stock <= min || stock <= 0) return false;
                }
            }

            // Column Filters
            return Object.entries(filters).every(([key, selectedValues]) => {
                if (!selectedValues || selectedValues.length === 0) return true;
                const rowIsFg = isInHouse || getInventoryTypeCode(item) === 'fg';

                let itemValue = '';
                if (key === 'inventoryType') {
                    itemValue = getInventoryTypeLabel(item);
                } else if (key === 'category') {
                    itemValue = getCategoryValue(item);
                } else if (key === 'location') {
                    itemValue = getLocationValue(item);
                } else if (key === 'materialName' || key === 'name') {
                    itemValue = item.materialName || item.componentName || item.name || '-';
                } else if (key === 'descriptions' || key === 'description') {
                    itemValue = getDescriptionValue(item);
                } else if (key === 'currentStock' || key === 'quantity') {
                    itemValue = getStockValue(item);
                } else if (key === 'wipStock') {
                    itemValue = getWipStockValue(item);
                } else if (key === 'secondaryStock') {
                    itemValue = getSecondaryStockValue(item);
                } else if (key === 'monthlyFlow') {
                    itemValue = getMonthlyFlowValue(item);
                } else if (key === 'reorderLevel') {
                    itemValue = getMinStockValue(item);
                } else if (key === 'unit') {
                    itemValue = item.unit || '-';
                } else if (key === 'unitPrice') {
                    const price = getItemPriceDetails(item, rowIsFg).unitPrice;
                    itemValue = price > 0 ? `₹${price.toLocaleString('en-IN')}` : 'Unpriced';
                } else if (key === 'type') {
                    itemValue = item.type || '-';
                } else if (key === 'allocatedQuantity') {
                    itemValue = String(item.allocatedQuantity || 0);
                } else {
                    itemValue = String(item[key] || '-');
                }

                return selectedValues.includes(itemValue);
            });
        });

        // Column Sorting
        if (sortConfig) {
            const { key, direction } = sortConfig;
            result.sort((a, b) => {
                let valA: any = '';
                let valB: any = '';
                const aIsFg = isInHouse || getInventoryTypeCode(a) === 'fg';
                const bIsFg = isInHouse || getInventoryTypeCode(b) === 'fg';

                if (key === 'inventoryType') {
                    valA = getInventoryTypeLabel(a);
                    valB = getInventoryTypeLabel(b);
                } else if (key === 'category') {
                    valA = getCategoryValue(a);
                    valB = getCategoryValue(b);
                } else if (key === 'location') {
                    valA = getLocationValue(a);
                    valB = getLocationValue(b);
                } else if (key === 'materialName' || key === 'name') {
                    valA = a.materialName || a.componentName || a.name || '';
                    valB = b.materialName || b.componentName || b.name || '';
                } else if (key === 'descriptions' || key === 'description') {
                    valA = getDescriptionValue(a);
                    valB = getDescriptionValue(b);
                } else if (key === 'currentStock' || key === 'quantity') {
                    valA = Number(a.currentStock ?? a.quantity ?? 0);
                    valB = Number(b.currentStock ?? b.quantity ?? 0);
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'wipStock') {
                    valA = getItemWipDetails(a).wipStock;
                    valB = getItemWipDetails(b).wipStock;
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'secondaryStock') {
                    const factorA = a.hasSecondaryUnit ? (Number(a.conversionFactor) || 1) : 0;
                    const factorB = b.hasSecondaryUnit ? (Number(b.conversionFactor) || 1) : 0;
                    valA = Number(a.currentStock ?? a.quantity ?? 0) * factorA;
                    valB = Number(b.currentStock ?? b.quantity ?? 0) * factorB;
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'unitPrice') {
                    valA = getItemPriceDetails(a, aIsFg).unitPrice;
                    valB = getItemPriceDetails(b, bIsFg).unitPrice;
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'valuation') {
                    valA = Number(a.currentStock ?? a.quantity ?? 0) * getItemPriceDetails(a, aIsFg).unitPrice;
                    valB = Number(b.currentStock ?? b.quantity ?? 0) * getItemPriceDetails(b, bIsFg).unitPrice;
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'reorderLevel') {
                    valA = Number(a.reorderLevel ?? a.minimumStock ?? 0);
                    valB = Number(b.reorderLevel ?? b.minimumStock ?? 0);
                    return direction === 'asc' ? valA - valB : valB - valA;
                } else if (key === 'allocatedQuantity') {
                    valA = String(a.allocatedQuantity ?? 0);
                    valB = String(b.allocatedQuantity ?? 0);
                } else if (key === 'unit') {
                    valA = a.unit || '';
                    valB = b.unit || '';
                } else if (key === 'type') {
                    valA = a.type || '';
                    valB = b.type || '';
                } else {
                    valA = String(a[key] || '');
                    valB = String(b[key] || '');
                }

                const numA = Number(valA);
                const numB = Number(valB);

                let cmp = 0;
                if (!isNaN(numA) && !isNaN(numB)) {
                    cmp = numA - numB;
                } else {
                    cmp = String(valA).localeCompare(String(valB), undefined, { numeric: true, sensitivity: 'base' });
                }

                return direction === 'asc' ? cmp : -cmp;
            });
        }

        return result;
    };

    const filteredData = useMemo(() => applyFiltersAndSort(data, false), [data, filters, debouncedSearch, sortConfig, stockStatusFilter, inventoryTypeFilter, isAllMode]);
    const filteredInHouseData = useMemo(() => applyFiltersAndSort(inHouseData, true), [inHouseData, filters, debouncedSearch, sortConfig, stockStatusFilter, inventoryTypeFilter, isAllMode]);

    const [currentPage, setCurrentPage] = useState(1);
    const [pageSize, setPageSize] = useState(isAllMode ? 50 : 25);

    // Active dataset based on subtab
    const activeData = activeSubTab === 'inhouse' ? filteredInHouseData : filteredData;
    const totalCount = activeData.length;
    const totalPages = Math.ceil(totalCount / pageSize) || 1;

    // Paginated datasets for high-performance rendering
    const paginatedData = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return filteredData.slice(start, start + pageSize);
    }, [filteredData, currentPage, pageSize]);

    const paginatedInHouseData = useMemo(() => {
        const start = (currentPage - 1) * pageSize;
        return filteredInHouseData.slice(start, start + pageSize);
    }, [filteredInHouseData, currentPage, pageSize]);

    const startEntry = totalCount === 0 ? 0 : ((currentPage - 1) * pageSize) + 1;
    const endEntry = Math.min(currentPage * pageSize, totalCount);

    // Reset pagination when filters, search, or subtab change
    useEffect(() => {
        setCurrentPage(1);
    }, [debouncedSearch, filters, sortConfig, activeSubTab, stockStatusFilter, inventoryTypeFilter]);

    const isFilterOrSortActive = Object.keys(filters).length > 0 || sortConfig !== null || debouncedSearch !== '' || (isAllMode && inventoryTypeFilter !== 'all');
    const activeFilterCount = Object.keys(filters).length + (isAllMode && inventoryTypeFilter !== 'all' ? 1 : 0);

    const currentDataset = useMemo(() => {
        return activeSubTab !== 'inhouse' ? (data || []) : (inHouseData || []);
    }, [activeSubTab, data, inHouseData]);

    const availableCategories = useMemo(() => {
        const set = new Set<string>();
        currentDataset.forEach((item: any) => {
            const cat = getCategoryValue(item);
            if (cat && cat !== '-') set.add(cat);
        });
        return Array.from(set).sort();
    }, [currentDataset]);

    const availableLocations = useMemo(() => {
        const set = new Set<string>();
        currentDataset.forEach((item: any) => {
            const loc = getLocationValue(item);
            if (loc && loc !== '-') set.add(loc);
        });
        return Array.from(set).sort();
    }, [currentDataset]);

    const focusedItem = useMemo(() => {
        if (!focusedItemId) return null;
        return currentDataset.find((i: any) => (i._id || i.id)?.toString() === focusedItemId) || null;
    }, [currentDataset, focusedItemId]);

    const isAnyFilterActive = Object.keys(filters).length > 0 || debouncedSearch.trim() !== '' || stockStatusFilter !== 'all' || (isAllMode && inventoryTypeFilter !== 'all');

    // Strictly Lazy Executive KPIs (zero computation while Dashboard is closed)
    const inventoryKpis = useMemo(() => {
        if (!showDashboard && !showMobileDashboard) return null;
        const isFg = activeSubTab === 'inhouse';
        const tabTitle = activeSubTab === 'all'
            ? 'All Inventory'
            : activeSubTab === 'bo' 
            ? 'Bought Out (BO)' 
            : activeSubTab === 'consumable' 
            ? 'Consumable Items' 
            : activeSubTab === 'inhouse' 
            ? 'Finished Goods (FG)' 
            : 'Raw Materials (RM)';

        // 1. Single Item Focus Mode
        if (focusedItem) {
            const focusedIsFg = isFg || getInventoryTypeCode(focusedItem) === 'fg';
            const stock = Number(focusedItem.currentStock ?? focusedItem.quantity ?? 0);
            const priceInfo = getItemPriceDetails(focusedItem, focusedIsFg);
            const valuation = stock * priceInfo.unitPrice;
            const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(focusedItem);
            const wipValuation = wipStock * priceInfo.unitPrice;
            const minStock = Number(focusedItem.reorderLevel ?? focusedItem.minimumStock ?? 0);
            const isLowStock = minStock > 0 && stock <= minStock;
            const inward = Number(focusedItem.monthlyData?.totalInwardQuantity || focusedItem.monthlyData?.received || 0);
            const outward = Number(focusedItem.monthlyData?.totalOutwardQuantity || focusedItem.monthlyData?.issued || 0);
            const netFlow = inward - outward;
            const itemName = focusedItem.materialName || focusedItem.componentName || focusedItem.name || 'Unnamed Item';
            const itemDesc = focusedItem.descriptions || focusedItem.description || '';
            const hasSec = Boolean(focusedItem.hasSecondaryUnit && focusedItem.secondaryUnit && (focusedItem.conversionFactor || 0) > 0);
            const secStock = hasSec ? Math.round(stock * (focusedItem.conversionFactor || 1)) : 0;
            const secWipStock = hasSec ? Math.round(wipStock * (focusedItem.conversionFactor || 1)) : 0;

            return {
                isFocused: true,
                isFiltered: false,
                focusedItem,
                itemName,
                itemDesc,
                tabTitle,
                totalItems: 1,
                totalDatasetCount: currentDataset.length,
                filteredItemsCount: activeData.length,
                pricedItemsCount: priceInfo.unitPrice > 0 ? 1 : 0,
                stock,
                formattedStock: `${formatQty(stock)} ${focusedItem.unit || 'PCS'}`,
                hasSec,
                secStock,
                formattedSecStock: hasSec ? `${formatSecQty(secStock)} ${focusedItem.secondaryUnit}` : null,
                wipStock,
                formattedWipStock: `${formatQty(wipStock)} ${focusedItem.unit || 'PCS'}`,
                secWipStock,
                formattedSecWipStock: hasSec ? `${formatSecQty(secWipStock)} ${focusedItem.secondaryUnit}` : null,
                shopfloorWip,
                jobWorkWip,
                totalWipStockUnits: wipStock,
                formattedTotalWipStockUnits: `${formatQty(wipStock)} ${focusedItem.unit || 'PCS'}`,
                totalWipValuation: wipValuation,
                formattedTotalWipValuation: `₹${wipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                unitPrice: priceInfo.unitPrice,
                formattedUnitPrice: priceInfo.unitPrice > 0 ? (
                    `₹${priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${priceInfo.primaryUnit}` +
                    (priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 ? ` (₹${priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${priceInfo.secondaryUnit})` : '')
                ) : 'Unpriced',
                priceSource: priceInfo.source,
                priceBadgeColor: priceInfo.badgeColor,
                vendorName: priceInfo.vendorName,
                totalValuation: valuation,
                formattedTotalValuation: `₹${valuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                minStock,
                formattedMinStock: `${formatQty(minStock)} ${focusedItem.unit || 'PCS'}`,
                isLowStock,
                lowStockCount: isLowStock ? 1 : 0,
                inward,
                formattedInward: formatQty(inward),
                outward,
                formattedOutward: formatQty(outward),
                netFlow,
                formattedNetFlow: `${netFlow >= 0 ? '+' : ''}${formatQty(netFlow)} ${focusedItem.unit || 'PCS'}`,
                formattedTotalStockUnits: `${formatQty(stock)} ${focusedItem.unit || 'PCS'}`
            };
        }

        // 2. Aggregate Mode (Dynamically computed on activeData, responding in real-time to all filters)
        let totalValuation = 0;
        let totalStockUnits = 0;
        let totalWipStockUnits = 0;
        let totalShopfloorWip = 0;
        let totalJobWorkWip = 0;
        let totalWipValuation = 0;
        let lowStockCount = 0;
        let totalInward = 0;
        let totalOutward = 0;
        let pricedItemsCount = 0;

        activeData.forEach((item: any) => {
            const stock = Number(item.currentStock ?? item.quantity ?? 0);
            const rowIsFg = isFg || getInventoryTypeCode(item) === 'fg';
            const priceInfo = getItemPriceDetails(item, rowIsFg);
            const minStock = Number(item.reorderLevel ?? item.minimumStock ?? 0);
            const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);

            if (priceInfo.unitPrice > 0) {
                pricedItemsCount++;
            }

            if (stock > 0) {
                totalStockUnits += stock;
                totalValuation += (stock * priceInfo.unitPrice);
            }

            if (wipStock > 0) {
                totalWipStockUnits += wipStock;
                totalShopfloorWip += shopfloorWip;
                totalJobWorkWip += jobWorkWip;
                totalWipValuation += (wipStock * priceInfo.unitPrice);
            }

            if (minStock > 0 && stock <= minStock) {
                lowStockCount += 1;
            }

            if (item.monthlyData) {
                totalInward += Number(item.monthlyData.totalInwardQuantity || item.monthlyData.received || 0);
                totalOutward += Number(item.monthlyData.totalOutwardQuantity || item.monthlyData.issued || 0);
            }
        });

        const netFlow = totalInward - totalOutward;

        return {
            isFocused: false,
            isFiltered: isAnyFilterActive,
            focusedItem: null,
            itemName: '',
            itemDesc: '',
            hasSec: false,
            secStock: 0,
            formattedSecStock: null,
            totalItems: activeData.length,
            totalDatasetCount: currentDataset.length,
            filteredItemsCount: activeData.length,
            pricedItemsCount,
            tabTitle,
            totalStockUnits,
            formattedTotalStockUnits: totalStockUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            totalValuation,
            formattedTotalValuation: `₹${totalValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            totalWipStockUnits,
            formattedTotalWipStockUnits: totalWipStockUnits.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            totalShopfloorWip,
            totalJobWorkWip,
            totalWipValuation,
            formattedTotalWipValuation: `₹${totalWipValuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            wipStock: 0,
            formattedWipStock: '',
            secWipStock: 0,
            formattedSecWipStock: null,
            shopfloorWip: 0,
            jobWorkWip: 0,
            lowStockCount,
            totalInward,
            formattedInward: totalInward.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            totalOutward,
            formattedOutward: totalOutward.toLocaleString('en-IN', { maximumFractionDigits: 2 }),
            netFlow,
            formattedNetFlow: `${netFlow >= 0 ? '+' : ''}${netFlow.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
            unitPrice: 0,
            formattedUnitPrice: '',
            priceSource: 'Price List',
            priceBadgeColor: '',
            vendorName: undefined,
            isLowStock: lowStockCount > 0,
            formattedMinStock: ''
        };
    }, [showDashboard, showMobileDashboard, activeData, currentDataset, activeSubTab, vendorPriceMap, salesPriceMap, focusedItem, isAnyFilterActive, wipLookupMap]);

    const exportToExcel = () => {
        const currentData = activeSubTab !== 'inhouse' ? filteredData : filteredInHouseData;
        const isFg = activeSubTab === 'inhouse';
        const exportData = currentData.map((item, idx) => {
            const rowIsFg = isFg || getInventoryTypeCode(item) === 'fg';
            const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
            const factor = Number(item.conversionFactor) || 1;
            const currentStock = Number(item.currentStock ?? item.quantity ?? 0);
            const reorderLevel = Number(item.reorderLevel ?? item.minimumStock ?? 0);
            const inward = Number(item.monthlyData?.totalInwardQuantity || item.monthlyData?.received || 0);
            const outward = Number(item.monthlyData?.totalOutwardQuantity || item.monthlyData?.issued || 0);
            const priceInfo = getItemPriceDetails(item, rowIsFg);
            const valuation = currentStock * priceInfo.unitPrice;
            const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
            const wipValuation = wipStock * priceInfo.unitPrice;
            const combinedValuation = valuation + wipValuation;

            const baseRow: Record<string, any> = {
                'S.No': idx + 1,
                'Item Name': item.materialName || item.componentName || item.name || '-',
                'Description': item.descriptions || item.description || '-',
            };
            if (isAllMode) {
                baseRow['Inventory Type'] = getInventoryTypeLabel(item);
            }
            return {
                ...baseRow,
                'Category': getCategoryValue(item),
                'Location': getLocationValue(item),
                'Primary Stock': Number(currentStock.toFixed(2)),
                'Primary Unit': item.unit || 'PCS',
                'Total WIP Stock': Number(wipStock.toFixed(2)),
                'Shopfloor WIP': Number(shopfloorWip.toFixed(2)),
                'Job Work WIP': Number(jobWorkWip.toFixed(2)),
                'Secondary Stock': hasSec ? formatSecQty(currentStock * factor) : '-',
                'Secondary Unit': hasSec ? item.secondaryUnit : '-',
                'Conversion Factor': hasSec ? `1 ${item.unit || 'Unit'} = ${factor} ${item.secondaryUnit}` : '-',
                'Unit Price (INR)': priceInfo.unitPrice,
                'Price Source': priceInfo.source,
                'Store Valuation (INR)': Number(valuation.toFixed(2)),
                'WIP Valuation (INR)': Number(wipValuation.toFixed(2)),
                'Combined Total Valuation (INR)': Number(combinedValuation.toFixed(2)),
                'Monthly Inward (Primary)': Number(inward.toFixed(2)),
                'Monthly Outward (Primary)': Number(outward.toFixed(2)),
                'Monthly Inward (Secondary)': hasSec ? formatSecQty(inward * factor) : '-',
                'Monthly Outward (Secondary)': hasSec ? formatSecQty(outward * factor) : '-',
                'Min Stock (Primary)': Number(reorderLevel.toFixed(2)),
                'Min Stock (Secondary)': hasSec ? formatSecQty(reorderLevel * factor) : '-',
            };
        });

        const ws = XLSX.utils.json_to_sheet(exportData);
        const wb = XLSX.utils.book_new();
        const sheetName = activeSubTab === 'all' ? 'All Inventory' : (activeSubTab === 'bo' ? 'BO Items' : (activeSubTab === 'consumable' ? 'Consumables' : (activeSubTab === 'inhouse' ? 'FG Items' : 'RM Items')));
        XLSX.utils.book_append_sheet(wb, ws, sheetName);

        const fileName = `${sheetName.replace(/\s+/g, '_')}_Inventory_${new Date().toISOString().split('T')[0]}.xlsx`;
        XLSX.writeFile(wb, fileName);
    };

    return (
        <div className="w-full h-full bg-white dark:bg-slate-900 rounded-xl shadow-xs border border-slate-200/80 dark:border-slate-800 flex flex-col overflow-hidden">
            {/* Executive KPI Dashboard Header & Cards (Desktop Only, Lazy-computed on demand) */}
            {showDashboard && inventoryKpis && (
                <div className="hidden md:block p-3 sm:p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50 shrink-0">
                    <div className="space-y-3">
                        {/* Dynamic Dashboard Control Bar (Item Focus Selector & Mode Badges) */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-1 border-b border-slate-200/60 dark:border-slate-800/60">
                            {/* Left: Mode Title */}
                            <div className="flex items-center gap-2 flex-wrap">
                                {inventoryKpis.isFocused ? (
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                            <Crosshair size={13} className="text-indigo-600 dark:text-indigo-400 animate-pulse" />
                                            <span>Action Focus Analysis</span>
                                        </span>
                                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                            {inventoryKpis.itemName}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setFocusedItemId(null)}
                                            className="text-[11px] font-bold text-rose-600 hover:text-rose-700 flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                                            title="Exit Single Item Focus and return to overview"
                                        >
                                            <X size={11} />
                                            <span>Exit Focus</span>
                                        </button>
                                    </div>
                                ) : inventoryKpis.isFiltered ? (
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 flex items-center gap-1.5 border border-amber-300 dark:border-amber-800 shadow-2xs">
                                            <Filter size={13} className="text-amber-600 dark:text-amber-400" />
                                            <span>Filtered Scope</span>
                                        </span>
                                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                                            Showing {inventoryKpis.totalItems} of {inventoryKpis.totalDatasetCount} Items
                                        </span>
                                        <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 font-mono">
                                            ({inventoryKpis.pricedItemsCount} Priced via Price List)
                                        </span>
                                        {/* Active Filter Chips */}
                                        {searchQuery.trim() && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                                                Search: &quot;{searchQuery}&quot;
                                            </span>
                                        )}
                                        {stockStatusFilter !== 'all' && (
                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-purple-50 text-purple-700 border border-purple-200">
                                                Status: {stockStatusFilter === 'low' ? 'Low Stock' : stockStatusFilter === 'out' ? 'Out of Stock' : 'Healthy'}
                                            </span>
                                        )}
                                        {Object.entries(filters).map(([col, vals]) => (
                                            <span key={col} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200">
                                                {col}: {vals.join(', ')}
                                            </span>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={clearAllFilters}
                                            className="text-[11px] font-bold text-rose-600 hover:text-rose-700 flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 border border-rose-200 hover:bg-rose-100 transition-colors cursor-pointer"
                                            title="Clear all active filters"
                                        >
                                            <RotateCcw size={11} />
                                            <span>Clear Filters</span>
                                        </button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-extrabold text-slate-800 dark:text-slate-200 flex items-center gap-1.5 uppercase tracking-wide">
                                            <LayoutGrid size={14} className="text-indigo-600 dark:text-indigo-400" />
                                            <span>{inventoryKpis.tabTitle} Executive Overview</span>
                                        </span>
                                        <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 font-mono">
                                            ({inventoryKpis.totalItems} Items &bull; {inventoryKpis.pricedItemsCount} Priced via Price List)
                                        </span>
                                    </div>
                                )}
                            </div>

                            {/* Right: Item Focus Selector & Reset */}
                            <div className="flex items-center gap-2 shrink-0">
                                <label htmlFor="inventory-item-focus-select" className="text-xs font-bold text-slate-600 dark:text-slate-400 flex items-center gap-1 shrink-0">
                                    <Crosshair size={13} className="text-indigo-500" />
                                    <span>Focus Item:</span>
                                </label>
                                <select
                                    id="inventory-item-focus-select"
                                    value={focusedItemId || ''}
                                    onChange={(e) => setFocusedItemId(e.target.value ? e.target.value : null)}
                                    className="text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 max-w-[210px] sm:max-w-[300px] truncate shadow-2xs cursor-pointer font-medium"
                                >
                                    <option value="">{inventoryKpis.isFiltered ? `Filtered Scope (${activeData.length} items)` : 'All Items (Overview Mode)'}</option>
                                    {inventoryKpis.isFiltered ? (
                                        <>
                                            <optgroup label={`Matching Filtered Items (${activeData.length})`}>
                                                {activeData.map((item: any) => {
                                                    const id = (item._id || item.id)?.toString();
                                                    const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                                    const desc = item.descriptions || item.description;
                                                    const label = desc ? `${name} — ${desc}` : name;
                                                    return (
                                                        <option key={id} value={id}>
                                                            {label}
                                                        </option>
                                                    );
                                                })}
                                            </optgroup>
                                            <optgroup label={`All Sub-Tab Items (${currentDataset.length})`}>
                                                {currentDataset.map((item: any) => {
                                                    const id = (item._id || item.id)?.toString();
                                                    const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                                    const desc = item.descriptions || item.description;
                                                    const label = desc ? `${name} — ${desc}` : name;
                                                    return (
                                                        <option key={id} value={id}>
                                                            {label}
                                                        </option>
                                                    );
                                                })}
                                            </optgroup>
                                        </>
                                    ) : (
                                        currentDataset.map((item: any) => {
                                            const id = (item._id || item.id)?.toString();
                                            const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                            const desc = item.descriptions || item.description;
                                            const label = desc ? `${name} — ${desc}` : name;
                                            return (
                                                <option key={id} value={id}>
                                                    {label}
                                                </option>
                                            );
                                        })
                                    )}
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
                                    className="text-xs font-bold px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                                    title="Hide Dashboard and maximize table view"
                                >
                                    <span>Hide</span>
                                    <ChevronUp size={13} />
                                </button>
                            </div>
                        </div>

                        {/* 5 Dynamic KPI Cards */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                            {/* Card 1: Stock Quantity & SKUs */}
                            <div className="bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {inventoryKpis.isFocused ? "In-Stock Quantity" : inventoryKpis.tabTitle}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center">
                                        <Boxes size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
                                    {inventoryKpis.isFocused ? (
                                        <span>{inventoryKpis.formattedStock}</span>
                                    ) : (
                                        <>
                                            {inventoryKpis.totalItems} <span className="text-xs font-semibold text-slate-500 font-sans">SKUs</span>
                                        </>
                                    )}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    {inventoryKpis.isFocused ? (
                                        <>
                                            <span>Secondary Stock</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                {inventoryKpis.formattedSecStock || "N/A"}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Total In-Stock Units</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">{inventoryKpis.formattedTotalStockUnits}</span>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Card 2: Store Stock Valuation (INR) */}
                            <div className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {inventoryKpis.isFocused ? "Item Store Value" : "Store Stock Valuation"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center">
                                        <IndianRupee size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {inventoryKpis.formattedTotalValuation}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    {inventoryKpis.isFocused ? (
                                        <>
                                            <span>Rate: <strong className="font-mono text-slate-800 dark:text-slate-200">{inventoryKpis.formattedUnitPrice}</strong></span>
                                            <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${inventoryKpis.priceBadgeColor}`}>
                                                {inventoryKpis.priceSource}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Valuation Source</span>
                                            <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono">
                                                {activeSubTab === 'inhouse' ? 'Sales Price List' : 'Vendor Price List'}
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Card 3: WIP Inventory Valuation (INR) */}
                            <div className="bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {inventoryKpis.isFocused ? "Item WIP Value" : "WIP Stock Valuation"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center">
                                        <Factory size={15} />
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                    {inventoryKpis.formattedTotalWipValuation}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    {inventoryKpis.isFocused ? (
                                        <>
                                            <span>WIP Units</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                {inventoryKpis.formattedWipStock}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Total WIP Units</span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                {inventoryKpis.formattedTotalWipStockUnits}
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Card 4: Reorder & Low Stock Alerts */}
                            <div className="bg-gradient-to-br from-amber-50/90 via-white to-slate-50 dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {inventoryKpis.isFocused ? "Inventory Health" : "Low Stock Alerts"}
                                    </span>
                                    <div className="w-7 h-7 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center">
                                        {inventoryKpis.isFocused && !inventoryKpis.isLowStock ? (
                                            <CheckCircle2 size={15} className="text-emerald-600 dark:text-emerald-400" />
                                        ) : (
                                            <AlertTriangle size={15} />
                                        )}
                                    </div>
                                </div>
                                <div className="text-xl font-black text-slate-900 dark:text-white font-mono tracking-tight">
                                    {inventoryKpis.isFocused ? (
                                        <span className={inventoryKpis.isLowStock ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}>
                                            {inventoryKpis.isLowStock ? "Low Stock Alert" : "Healthy Stock"}
                                        </span>
                                    ) : (
                                        <>
                                            {inventoryKpis.lowStockCount} <span className="text-xs font-semibold text-slate-500 font-sans">Items</span>
                                        </>
                                    )}
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>{inventoryKpis.isFocused ? "Reorder Threshold" : "Reorder Level Reached"}</span>
                                    <span className="font-bold text-amber-600 dark:text-amber-400 font-mono">
                                        {inventoryKpis.isFocused 
                                            ? inventoryKpis.formattedMinStock 
                                            : (inventoryKpis.lowStockCount > 0 ? "Action Required" : "All Healthy")}
                                    </span>
                                </div>
                            </div>

                            {/* Card 5: Monthly Flow Dynamics */}
                            <div className="bg-gradient-to-br from-purple-50/90 via-white to-slate-50 dark:from-purple-950/30 dark:via-slate-900 dark:to-slate-900 p-3.5 rounded-2xl border border-purple-100 dark:border-purple-900/40 shadow-2xs relative overflow-hidden">
                                <div className="flex items-center justify-between text-purple-600 dark:text-purple-400 mb-1.5">
                                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Monthly Flow</span>
                                    <div className="w-7 h-7 rounded-xl bg-purple-100 dark:bg-purple-900/50 flex items-center justify-center">
                                        <ArrowUpDown size={15} />
                                    </div>
                                </div>
                                <div className="text-base font-black text-slate-900 dark:text-white font-mono tracking-tight flex items-center gap-2">
                                    <span className="text-emerald-600">+{inventoryKpis.formattedInward}</span>
                                    <span className="text-slate-400 font-normal">/</span>
                                    <span className="text-rose-600">-{inventoryKpis.formattedOutward}</span>
                                </div>
                                <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                                    <span>Net Monthly Movement</span>
                                    <span className="font-bold text-purple-600 dark:text-purple-400 font-mono">
                                        {inventoryKpis.formattedNetFlow}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Top Toolbar (Desktop Only) */}
            <div className="hidden md:flex px-3.5 py-2.5 sm:px-4 border-b border-slate-200 dark:border-slate-800 flex-col xl:flex-row justify-between items-stretch xl:items-center gap-2.5 bg-slate-50/60 dark:bg-slate-900/50 shrink-0">
                {/* Left side: Count, Reset Filters & Dashboard Toggle */}
                <div className="flex items-center flex-wrap gap-2.5">
                    <span className="text-xs sm:text-sm font-medium text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-800 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm">
                        Showing <span className="font-bold text-gray-900 dark:text-gray-100">{startEntry}</span>–<span className="font-bold text-gray-900 dark:text-gray-100">{endEntry}</span> of <span className="font-bold text-indigo-600 dark:text-indigo-400">{totalCount}</span> items
                    </span>

                    {/* Reset Filters Chip */}
                    {isFilterOrSortActive && (
                        <button
                            type="button"
                            onClick={clearAllFilters}
                            className="px-2.5 py-1.5 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-100 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                            title="Reset all column filters and sorting"
                        >
                            <RotateCcw size={13} />
                            <span>Reset Filters</span>
                            {activeFilterCount > 0 && (
                                <span className="bg-amber-200 dark:bg-amber-800 text-amber-900 dark:text-amber-100 px-1.5 py-0.2 rounded-full text-[10px]">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>
                    )}

                    {/* Inventory Type Filter Dropdown (All Inventory Mode) */}
                    {isAllMode && (
                        <select
                            value={inventoryTypeFilter}
                            onChange={(e) => setInventoryTypeFilter(e.target.value as 'all' | 'rm' | 'bo' | 'consumable' | 'fg')}
                            className="px-2.5 py-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-200 shadow-2xs outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                            title="Filter by Inventory Type"
                        >
                            <option value="all">All Types ({inventoryTypeCounts.all})</option>
                            <option value="rm">Raw Material ({inventoryTypeCounts.rm})</option>
                            <option value="bo">Bought Out ({inventoryTypeCounts.bo})</option>
                            <option value="consumable">Consumable ({inventoryTypeCounts.consumable})</option>
                            <option value="fg">Finished Good ({inventoryTypeCounts.fg})</option>
                        </select>
                    )}

                    {/* Dashboard Show/Hide Toggle */}
                    <button
                        type="button"
                        onClick={() => setShowDashboard(!showDashboard)}
                        className="px-2.5 sm:px-3 py-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/60 text-gray-700 dark:text-gray-200 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
                        title={showDashboard ? "Hide executive dashboard" : "Show executive dashboard"}
                    >
                        {showDashboard ? <LayoutGrid size={13} className="text-indigo-600" /> : <Eye size={13} className="text-gray-500" />}
                        <span>{showDashboard ? "Hide Dashboard" : "Show Dashboard"}</span>
                    </button>
                </div>

                {/* Right side: Search, Create GRN, Excel Actions */}
                <div className="flex flex-wrap items-center gap-2.5 justify-end">
                    {/* Search Bar with Clear Button */}
                    <div className="relative flex-1 sm:w-80 lg:w-96 xl:w-[440px] min-w-[260px]">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                        <input
                            type="text"
                            placeholder="Search by Name or Description..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-8 py-2 text-xs bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 shadow-sm text-gray-900 dark:text-gray-100 placeholder-gray-400"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                                title="Clear search"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    {/* Refresh Data Button */}
                    {refetch && (
                        <button
                            type="button"
                            onClick={handleRefresh}
                            disabled={isRefreshing}
                            className="px-2.5 sm:px-3.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 border border-slate-200/60 dark:border-slate-700 shadow-sm"
                            title="Refresh latest inventory data"
                        >
                            <RefreshCw size={13} className={isRefreshing ? "animate-spin text-indigo-600 dark:text-indigo-400" : "text-slate-500 dark:text-slate-400"} />
                            <span className="hidden sm:inline">Refresh Data</span>
                        </button>
                    )}

                    {/* Create GRN Button */}
                    {onCreateGRN && (
                        <button
                            onClick={onCreateGRN}
                            className="flex items-center gap-1.5 px-3 sm:px-3.5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition-all font-bold text-xs active:scale-95 whitespace-nowrap cursor-pointer shrink-0"
                            title="Create a new Goods Receipt Note (GRN)"
                        >
                            <Package size={15} />
                            <span className="hidden xs:inline">Create </span><span>GRN</span>
                        </button>
                    )}

                    {/* Single Excel Actions Dropdown Button (Desktop only) */}
                    <div className="relative hidden md:block shrink-0" ref={excelMenuRef}>
                        <button
                            onClick={() => setIsExcelMenuOpen(!isExcelMenuOpen)}
                            className="flex items-center gap-2 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                            title="Excel Import, Export, and Template options"
                        >
                            <FileSpreadsheet size={15} />
                            <span>Excel Actions</span>
                            <ChevronDown size={14} className={`transition-transform duration-200 ${isExcelMenuOpen ? 'rotate-180' : ''}`} />
                        </button>

                        {/* Dropdown Options Menu */}
                        {isExcelMenuOpen && (
                            <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-gray-800 rounded-xl shadow-xl border border-gray-100 dark:border-gray-700 py-1.5 z-30 animate-in fade-in slide-in-from-top-2 duration-150">
                                <button
                                    onClick={() => {
                                        exportToExcel();
                                        setIsExcelMenuOpen(false);
                                    }}
                                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 transition-colors text-left cursor-pointer"
                                >
                                    <Download size={15} className="text-emerald-600" />
                                    <span>Export List (Excel)</span>
                                </button>
                                <button
                                    onClick={() => {
                                        setIsImportModalOpen(true);
                                        setIsExcelMenuOpen(false);
                                    }}
                                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-700 transition-colors text-left cursor-pointer"
                                >
                                    <FileSpreadsheet size={15} className="text-blue-600" />
                                    <span>Import Excel</span>
                                </button>
                                <div className="my-1 border-t border-gray-100 dark:border-gray-700" />
                                <button
                                    onClick={() => {
                                        downloadMasterExcelTemplate(activeSubTab === 'consumable' ? 'consumable-item' : activeSubTab === 'bo' ? 'rm-bo-item' : 'inhouse-items');
                                        setIsExcelMenuOpen(false);
                                    }}
                                    className="w-full flex items-center gap-2.5 px-4 py-2.5 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-indigo-700 transition-colors text-left cursor-pointer"
                                >
                                    <FileDown size={15} className="text-indigo-600" />
                                    <span>Download Template</span>
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Mobile App Bar (< md screens) */}
            <div className="md:hidden p-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shrink-0 flex flex-col gap-2">
                {/* Main Action Bar: Left GRN, Center Search, Right Dashboard & Filter Icons */}
                <div className="flex items-center gap-2">
                    {/* Left Corner: GRN Button */}
                    {onCreateGRN && (
                        <button
                            type="button"
                            onClick={onCreateGRN}
                            className="flex items-center gap-1.5 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl shadow-xs transition-all font-bold text-xs whitespace-nowrap cursor-pointer shrink-0"
                            title="Create GRN"
                        >
                            <Plus size={15} />
                            <span>GRN</span>
                        </button>
                    )}

                    {/* Search Input in Center */}
                    <div className="relative flex-1 min-w-0">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                        <input
                            type="text"
                            placeholder="Search items..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-8 pr-7 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 text-gray-900 dark:text-gray-100 placeholder-gray-400"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5 cursor-pointer"
                            >
                                <X size={13} />
                            </button>
                        )}
                    </div>

                    {/* Small Icon: Dashboard */}
                    <button
                        type="button"
                        onClick={() => setShowMobileDashboard(true)}
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer shrink-0 active:scale-95 ${
                            focusedItem
                                ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                                : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750"
                        }`}
                        title="View KPI Dashboard"
                    >
                        <BarChart3 size={16} />
                    </button>

                    {/* Small Icon: Filter & Sort */}
                    <button
                        type="button"
                        onClick={() => setShowMobileFilter(true)}
                        className={`relative w-9 h-9 rounded-xl border flex items-center justify-center transition-all cursor-pointer shrink-0 active:scale-95 ${
                            isFilterOrSortActive || stockStatusFilter !== 'all'
                                ? "bg-amber-500 text-white border-amber-500 shadow-xs"
                                : "bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-750"
                        }`}
                        title="Filter & Sort"
                    >
                        <SlidersHorizontal size={15} />
                        {(activeFilterCount > 0 || stockStatusFilter !== 'all' || sortConfig !== null) && (
                            <span className="absolute -top-1 -right-1 w-4 h-4 bg-rose-500 text-white text-[9px] font-bold rounded-full flex items-center justify-center ring-2 ring-white dark:ring-slate-900">
                                {activeFilterCount + (stockStatusFilter !== 'all' ? 1 : 0) + (sortConfig ? 1 : 0)}
                            </span>
                        )}
                    </button>
                </div>

                {/* Sub-row: Count & Active Filters Indicator */}
                <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5 gap-2">
                    <div className="flex items-center gap-1.5 truncate">
                        <span>Showing <strong className="text-slate-900 dark:text-slate-100">{totalCount}</strong> items</span>
                        {focusedItem && (
                            <span className="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-0.5 truncate">
                                &bull; Focused: {focusedItem.materialName || focusedItem.componentName || focusedItem.name}
                            </span>
                        )}
                    </div>

                    {isAllMode && (
                        <select
                            value={inventoryTypeFilter}
                            onChange={(e) => setInventoryTypeFilter(e.target.value as 'all' | 'rm' | 'bo' | 'consumable' | 'fg')}
                            className="px-2 py-0.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-bold text-slate-700 dark:text-slate-200 outline-none shrink-0"
                        >
                            <option value="all">All ({inventoryTypeCounts.all})</option>
                            <option value="rm">RM ({inventoryTypeCounts.rm})</option>
                            <option value="bo">BO ({inventoryTypeCounts.bo})</option>
                            <option value="consumable">Cons ({inventoryTypeCounts.consumable})</option>
                            <option value="fg">FG ({inventoryTypeCounts.fg})</option>
                        </select>
                    )}

                    {(isFilterOrSortActive || stockStatusFilter !== 'all') && (
                        <button
                            type="button"
                            onClick={() => {
                                clearAllFilters();
                                setStockStatusFilter('all');
                            }}
                            className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 active:scale-95 shrink-0 cursor-pointer"
                        >
                            <RotateCcw size={11} />
                            <span>Clear</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Sub Tabs (if not hidden by parent) */}
            {!hideTabs && (
                <div className="flex border-b border-gray-200 px-6">
                    <button
                        onClick={() => {
                            onSubTabChange('bo');
                            clearAllFilters();
                        }}
                        className={`flex items-center gap-2 py-4 px-4 text-sm font-medium border-b-2 transition-colors ${activeSubTab === 'bo'
                            ? 'border-indigo-600 text-indigo-600'
                            : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                            }`}
                    >
                        <Package size={18} />
                        BO
                    </button>
                    <button
                        onClick={() => {
                            onSubTabChange('inhouse');
                            clearAllFilters();
                        }}
                        className={`flex items-center gap-2 py-4 px-4 text-sm font-medium border-b-2 transition-colors ${activeSubTab === 'inhouse'
                            ? 'border-indigo-600 text-indigo-600'
                            : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                            }`}
                    >
                        <Factory size={18} />
                        In-House
                    </button>
                </div>
            )}

            {/* Display Content */}
            {activeSubTab !== 'inhouse' ? (
                // Inventory Table (RM/BO & Consumables)
                <>
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[350px] flex-1 relative border-b border-gray-200 dark:border-slate-800">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-gray-50 dark:bg-slate-800/80 border-b border-gray-200 dark:border-slate-700 text-xs text-gray-700 dark:text-gray-300 uppercase sticky top-0 z-10">
                                <tr>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="materialName"
                                            title="Item Details"
                                            data={data}
                                            currentFilters={filters['materialName'] || []}
                                            onFilterChange={(vals) => handleFilterChange('materialName', vals)}
                                            getValue={(item) => item.materialName || item.name || '-'}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    {isAllMode && (
                                        <th className="px-4 py-2 text-left">
                                            <ColumnFilter
                                                column="inventoryType"
                                                title="Type"
                                                data={data}
                                                currentFilters={filters['inventoryType'] || []}
                                                onFilterChange={(vals) => handleFilterChange('inventoryType', vals)}
                                                getValue={getInventoryTypeLabel}
                                                sortConfig={sortConfig}
                                                onSortChange={handleSortChange}
                                            />
                                        </th>
                                    )}
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="category"
                                            title="Category"
                                            data={data}
                                            currentFilters={filters['category'] || []}
                                            onFilterChange={(vals) => handleFilterChange('category', vals)}
                                            getValue={getCategoryValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="location"
                                            title="Location"
                                            data={data}
                                            currentFilters={filters['location'] || []}
                                            onFilterChange={(vals) => handleFilterChange('location', vals)}
                                            getValue={getLocationValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="currentStock"
                                            title="Store Stock"
                                            data={data}
                                            currentFilters={filters['currentStock'] || []}
                                            onFilterChange={(vals) => handleFilterChange('currentStock', vals)}
                                            getValue={getPrimaryStockValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="wipStock"
                                            title="Total WIP Stock"
                                            data={data}
                                            currentFilters={filters['wipStock'] || []}
                                            onFilterChange={(vals) => handleFilterChange('wipStock', vals)}
                                            getValue={getWipStockValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="unitPrice"
                                            title="Unit Price"
                                            data={data}
                                            currentFilters={filters['unitPrice'] || []}
                                            onFilterChange={(vals) => handleFilterChange('unitPrice', vals)}
                                            getValue={(item) => {
                                                const p = getItemPriceDetails(item, getInventoryTypeCode(item) === 'fg').unitPrice;
                                                return p > 0 ? `₹${p.toLocaleString('en-IN')}` : 'Unpriced';
                                            }}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="valuation"
                                            title="Valuation"
                                            data={data}
                                            currentFilters={[]}
                                            onFilterChange={() => {}}
                                            getValue={() => ''}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="monthlyFlow"
                                            title="Monthly Flow"
                                            data={data}
                                            currentFilters={filters['monthlyFlow'] || []}
                                            onFilterChange={(vals) => handleFilterChange('monthlyFlow', vals)}
                                            getValue={getMonthlyFlowValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="reorderLevel"
                                            title="Min Stock"
                                            data={data}
                                            currentFilters={filters['reorderLevel'] || []}
                                            onFilterChange={(vals) => handleFilterChange('reorderLevel', vals)}
                                            getValue={getMinStockValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-slate-800 text-xs">
                                {paginatedData.length === 0 ? (
                                    <tr>
                                        <td colSpan={isAllMode ? 10 : 9} className="px-6 py-12 text-center text-gray-500 dark:text-gray-400">
                                            No inventory items match the current filters.
                                        </td>
                                    </tr>
                                ) : (
                                    paginatedData.map((item, index) => {
                                        const isLowStock = (item.currentStock || 0) < (item.reorderLevel || 0);
                                        const hasSec = item.hasSecondaryUnit && item.secondaryUnit && (item.conversionFactor || 0) > 0;
                                        const secStock = hasSec ? (item.currentStock || 0) * (item.conversionFactor || 1) : 0;
                                        const inward = item.monthlyData?.totalInwardQuantity || item.monthlyData?.received || 0;
                                        const outward = item.monthlyData?.totalOutwardQuantity || item.monthlyData?.issued || 0;
                                        const rowIsFg = getInventoryTypeCode(item) === 'fg';
                                        const priceInfo = getItemPriceDetails(item, rowIsFg);
                                        const currentStockNum = Number(item.currentStock || 0);
                                        const valuation = currentStockNum * priceInfo.unitPrice;
                                        const isFocusedRow = focusedItemId === (item._id || item.id)?.toString();

                                        return (
                                            <tr
                                                key={`${item._id}-${index}`}
                                                onClick={() => onItemClick && onItemClick(item)}
                                                className={`hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition-colors cursor-pointer ${
                                                    isFocusedRow ? "bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-inset ring-indigo-500/30" : ""
                                                }`}
                                            >
                                                {/* 1. Item Details */}
                                                <td className="px-4 py-2.5 sm:py-3 max-w-xs">
                                                    <ItemNameAndDescription
                                                        name={item.materialName || item.name || '-'}
                                                        description={item.descriptions || item.description || ''}
                                                    />
                                                </td>

                                                {/* Inventory Type Badge (All Inventory mode) */}
                                                {isAllMode && (
                                                    <td className="px-4 py-2.5 sm:py-3">
                                                        {renderInventoryTypeBadge(item)}
                                                    </td>
                                                )}

                                                {/* 2. Category */}
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300">
                                                    {getCategoryValue(item)}
                                                </td>

                                                {/* 3. Location */}
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300">
                                                    {getLocationValue(item)}
                                                </td>

                                                {/* 4. Store Stock (Primary & Secondary Unified) */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    <div className="flex flex-col">
                                                        <span className={`font-bold ${isLowStock ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                                                            {formatQty(item.currentStock)} {item.unit || ''}
                                                            {Number(item.qcPendingStock) > 0 ? (
                                                                <span className="text-amber-600 dark:text-amber-400 text-xs ml-1 font-semibold" title="Quantity awaiting QC inspection">
                                                                    (+{formatQty(item.qcPendingStock)} QC)
                                                                </span>
                                                            ) : null}
                                                            {Number(item.rejectedStock) > 0 ? (
                                                                <span className="text-rose-600 dark:text-rose-400 text-xs ml-1 font-semibold" title="Quarantined / Rejected in QC (MRB)">
                                                                    ({formatQty(item.rejectedStock)} QC Rej)
                                                                </span>
                                                            ) : null}
                                                        </span>
                                                        {hasSec && (
                                                            <span className="text-[10px] text-indigo-500/80 dark:text-indigo-400/80 font-mono font-medium" title={formatUomConversionTooltip(item) || `1 ${item.unit} = ${item.conversionFactor} ${item.secondaryUnit}`}>
                                                                ({formatSecQty(secStock)} {item.secondaryUnit})
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* 5. Total WIP Stock */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    {(() => {
                                                        const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
                                                        const secWip = hasSec ? wipStock * (item.conversionFactor || 1) : 0;
                                                        return (
                                                            <div className="flex flex-col">
                                                                <span className={`font-bold ${wipStock > 0 ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400 dark:text-slate-500"}`}>
                                                                    {formatQty(wipStock)} {item.unit || ''}
                                                                </span>
                                                                {hasSec && wipStock > 0 && (
                                                                    <span className="text-[10px] text-indigo-500/80 dark:text-indigo-400/80 font-mono font-medium">
                                                                        ({formatSecQty(secWip)} {item.secondaryUnit})
                                                                    </span>
                                                                )}
                                                                {(shopfloorWip > 0 || jobWorkWip > 0) && (
                                                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-sans mt-0.5" title={`Shopfloor WIP: ${formatQty(shopfloorWip)} | Job Work WIP: ${formatQty(jobWorkWip)}`}>
                                                                        SF: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(shopfloorWip)}</span> | JW: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(jobWorkWip)}</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </td>

                                                {/* 7. Unit Price (Price List) */}
                                                <td className="px-4 py-2.5 sm:py-3">
                                                    <div className="flex flex-col gap-0.5">
                                                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                            {priceInfo.unitPrice > 0 ? (
                                                                <>
                                                                    ₹{priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    <span className="text-[10px] font-normal text-slate-500 ml-0.5">/{priceInfo.primaryUnit}</span>
                                                                </>
                                                            ) : '-'}
                                                        </span>
                                                        {priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 && (
                                                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                                                (₹{priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/{priceInfo.secondaryUnit})
                                                            </span>
                                                        )}
                                                        <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border w-fit ${priceInfo.badgeColor}`}>
                                                            {priceInfo.source}
                                                        </span>
                                                    </div>
                                                </td>

                                                {/* 8. Stock Valuation */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                                        ₹{valuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </td>

                                                {/* 9. Monthly Flow */}
                                                <td className="px-4 py-2.5 sm:py-3">
                                                    {item.monthlyData ? (
                                                        <div className="flex flex-col gap-0.5">
                                                            <div className="flex items-center gap-1 font-medium text-xs font-mono">
                                                                <span className="text-emerald-600 font-bold" title="Inward">
                                                                    (+{formatQty(inward)})
                                                                </span>
                                                                <span className="text-rose-600 font-bold" title="Outward">
                                                                    (-{formatQty(outward)})
                                                                </span>
                                                                <span className="text-gray-500 text-[11px] font-normal">{item.unit || ''}</span>
                                                            </div>
                                                            {hasSec && (
                                                                <div className="flex items-center gap-1 text-[11px] font-mono text-gray-500 dark:text-gray-400">
                                                                    <span className="text-emerald-500" title="Secondary Inward">
                                                                        (+{formatSecQty(inward * (item.conversionFactor || 1))})
                                                                    </span>
                                                                    <span className="text-rose-500" title="Secondary Outward">
                                                                        (-{formatSecQty(outward * (item.conversionFactor || 1))})
                                                                    </span>
                                                                    <span className="text-[10px]">{item.secondaryUnit}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-gray-400">-</span>
                                                    )}
                                                </td>

                                                {/* 10. Min Stock */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    <div className="font-bold text-gray-700 dark:text-gray-300">
                                                        {formatQty(item.reorderLevel || 0)} {item.unit || ''}
                                                    </div>
                                                    {hasSec && (
                                                        <div className="text-[11px] text-gray-400 font-normal">
                                                            {formatSecQty((item.reorderLevel || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Card View */}
                    <div className="md:hidden flex-1 overflow-y-auto max-h-[calc(100vh-270px)] flex flex-col gap-3 p-3 sm:p-4 pb-20">
                        {paginatedData.length === 0 ? (
                            <div className="text-center text-gray-500 py-8">No inventory items found.</div>
                        ) : (
                            paginatedData.map((item, index) => {
                                const isLowStock = (item.currentStock || 0) <= (item.reorderLevel || 0);
                                const hasSec = item.hasSecondaryUnit && item.secondaryUnit && (item.conversionFactor || 0) > 0;
                                const inward = item.monthlyData?.totalInwardQuantity || item.monthlyData?.received || 0;
                                const outward = item.monthlyData?.totalOutwardQuantity || item.monthlyData?.issued || 0;
                                const rowIsFg = getInventoryTypeCode(item) === 'fg';
                                const priceInfo = getItemPriceDetails(item, rowIsFg);
                                const currentStockNum = Number(item.currentStock || 0);
                                const valuation = currentStockNum * priceInfo.unitPrice;
                                const isFocusedRow = focusedItemId === (item._id || item.id)?.toString();

                                return (
                                    <div
                                        key={`${item._id}-${index}`}
                                        onClick={() => onItemClick && onItemClick(item)}
                                        className={`bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border flex flex-col gap-2.5 active:scale-95 transition-transform ${
                                            isFocusedRow 
                                                ? "border-indigo-500 ring-2 ring-indigo-500/20" 
                                                : "border-gray-100 dark:border-gray-700"
                                        }`}
                                    >
                                        <div className="flex justify-between items-start gap-2">
                                            <div className="flex-1 space-y-1">
                                                {isAllMode && (
                                                    <div>{renderInventoryTypeBadge(item)}</div>
                                                )}
                                                <ItemNameAndDescription
                                                    name={item.materialName || item.name || '-'}
                                                    description={item.descriptions || item.description || ''}
                                                />
                                            </div>
                                            <div className="flex flex-col items-end gap-1 shrink-0">
                                                <span className={`px-2 py-1 rounded-full text-xs font-bold font-mono ${isLowStock ? "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"}`}>
                                                    {formatQty(item.currentStock)} {Number(item.qcPendingStock) > 0 ? `(+${formatQty(item.qcPendingStock)} QC)` : ''} {Number(item.rejectedStock) > 0 ? `(${formatQty(item.rejectedStock)} QC Rej)` : ''} {item.unit}
                                                </span>
                                                {(() => {
                                                    const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
                                                    if (wipStock <= 0) return null;
                                                    return (
                                                        <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono text-right">
                                                            WIP: {formatQty(wipStock)} {item.unit || ''}
                                                            {(shopfloorWip > 0 || jobWorkWip > 0) && (
                                                                <span className="text-[10px] text-slate-400 font-sans font-normal ml-1">
                                                                    (SF: {formatQty(shopfloorWip)}, JW: {formatQty(jobWorkWip)})
                                                                </span>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                                {hasSec && (
                                                    <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono" title={formatUomConversionTooltip(item)}>
                                                        ({formatSecQty((item.currentStock || 0) * (item.conversionFactor || 1))} {item.secondaryUnit})
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Rate & Valuation */}
                                        <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-700/30 p-2 rounded-lg border border-slate-100 dark:border-slate-700 text-xs">
                                            <div className="flex flex-col">
                                                <div className="flex items-center gap-1.5 flex-wrap">
                                                    <span className="text-gray-500 dark:text-gray-400 font-medium">Rate:</span>
                                                    <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                                                        {priceInfo.unitPrice > 0 ? (
                                                            <>
                                                                ₹{priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                <span className="text-[10px] font-normal text-slate-500 ml-0.5">/{priceInfo.primaryUnit}</span>
                                                            </>
                                                        ) : '-'}
                                                    </span>
                                                    {priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 && (
                                                        <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                                            (₹{priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/{priceInfo.secondaryUnit})
                                                        </span>
                                                    )}
                                                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${priceInfo.badgeColor}`}>
                                                        {priceInfo.source}
                                                    </span>
                                                </div>
                                                <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono">
                                                    Store Valuation: <strong className="text-emerald-600 dark:text-emerald-400">₹{valuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                                </div>
                                            </div>
                                        </div>

                                        {/* Monthly Flow (Both Units) */}
                                        {item.monthlyData && (
                                            <div className="flex flex-col gap-1 bg-gray-50 dark:bg-gray-700/40 p-2 rounded-lg border border-gray-100 dark:border-gray-700 text-xs">
                                                <div className="flex items-center justify-between">
                                                    <span className="text-gray-500 dark:text-gray-400 font-medium">Monthly Flow:</span>
                                                    <div className="flex items-center gap-1 font-mono">
                                                        <span className="text-emerald-600 font-bold" title="Inward">(+{formatQty(inward)})</span>
                                                        <span className="text-rose-600 font-bold" title="Outward">(-{formatQty(outward)})</span>
                                                        <span className="text-gray-500 text-[10px]">{item.unit}</span>
                                                    </div>
                                                </div>
                                                {hasSec && (
                                                    <div className="flex items-center justify-end gap-1 font-mono text-[11px] text-gray-500">
                                                        <span className="text-emerald-500">(+{formatSecQty(inward * (item.conversionFactor || 1))})</span>
                                                        <span className="text-rose-500">(-{formatSecQty(outward * (item.conversionFactor || 1))})</span>
                                                        <span className="text-[10px]">{item.secondaryUnit}</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div className="grid grid-cols-3 gap-2 mt-1 pt-2 border-t border-gray-50 dark:border-gray-700 text-xs">
                                            <div>
                                                <span className="text-gray-500 dark:text-gray-400 block text-[10px] uppercase font-bold">Category</span>
                                                <span className="text-gray-700 dark:text-gray-200 font-medium truncate block">
                                                    {getCategoryValue(item)}
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-gray-500 dark:text-gray-400 block text-[10px] uppercase font-bold">Location</span>
                                                <span className="text-gray-700 dark:text-gray-200 font-medium truncate block">
                                                    {getLocationValue(item)}
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-gray-500 dark:text-gray-400 block text-[10px] uppercase font-bold">Min Stock</span>
                                                <span className="text-gray-700 dark:text-gray-200 font-medium font-mono block">
                                                    {formatQty(item.reorderLevel || 0)} {item.unit}
                                                    {hasSec && (
                                                        <span className="block text-[10px] text-gray-400 font-normal">
                                                            {formatSecQty((item.reorderLevel || 0) * (item.conversionFactor || 1))} {item.secondaryUnit}
                                                        </span>
                                                    )}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </>
            ) : (
                // InHouse Table (FG Components)
                <>
                    {/* Desktop Table View */}
                    <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] min-h-[350px] flex-1 relative border-b border-gray-200 dark:border-slate-800">
                        <table className="w-full text-sm text-left">
                            <thead className="bg-gray-50 dark:bg-slate-800/80 border-b border-gray-200 dark:border-slate-700 text-xs text-gray-700 dark:text-gray-300 uppercase sticky top-0 z-10">
                                <tr>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="name"
                                            title="Product Name"
                                            data={inHouseData}
                                            currentFilters={filters['name'] || []}
                                            onFilterChange={(vals) => handleFilterChange('name', vals)}
                                            getValue={(item) => item.name || item.componentName || '-'}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="description"
                                            title="Description"
                                            data={inHouseData}
                                            currentFilters={filters['description'] || []}
                                            onFilterChange={(vals) => handleFilterChange('description', vals)}
                                            getValue={(item) => item.description || '-'}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="type"
                                            title="Classification"
                                            data={inHouseData}
                                            currentFilters={filters['type'] || []}
                                            onFilterChange={(vals) => handleFilterChange('type', vals)}
                                            getValue={(item) => item.type || '-'}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    {isAllMode && (
                                        <th className="px-4 py-2 text-left">
                                            <ColumnFilter
                                                column="inventoryType"
                                                title="Type"
                                                data={data}
                                                currentFilters={filters['inventoryType'] || []}
                                                onFilterChange={(vals) => handleFilterChange('inventoryType', vals)}
                                                getValue={getInventoryTypeLabel}
                                                sortConfig={sortConfig}
                                                onSortChange={handleSortChange}
                                            />
                                        </th>
                                    )}
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="category"
                                            title="Category"
                                            data={inHouseData}
                                            currentFilters={filters['category'] || []}
                                            onFilterChange={(vals) => handleFilterChange('category', vals)}
                                            getValue={getCategoryValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="quantity"
                                            title="Store Stock"
                                            data={inHouseData}
                                            currentFilters={filters['quantity'] || []}
                                            onFilterChange={(vals) => handleFilterChange('quantity', vals)}
                                            getValue={getPrimaryStockValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="wipStock"
                                            title="Total WIP Stock"
                                            data={inHouseData}
                                            currentFilters={filters['wipStock'] || []}
                                            onFilterChange={(vals) => handleFilterChange('wipStock', vals)}
                                            getValue={getWipStockValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="unitPrice"
                                            title="Unit Price"
                                            data={inHouseData}
                                            currentFilters={filters['unitPrice'] || []}
                                            onFilterChange={(vals) => handleFilterChange('unitPrice', vals)}
                                            getValue={(item) => {
                                                const p = getItemPriceDetails(item, true).unitPrice;
                                                return p > 0 ? `₹${p.toLocaleString('en-IN')}` : 'Unpriced';
                                            }}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="valuation"
                                            title="Valuation"
                                            data={inHouseData}
                                            currentFilters={[]}
                                            onFilterChange={() => {}}
                                            getValue={() => ''}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="monthlyFlow"
                                            title="Monthly Flow"
                                            data={inHouseData}
                                            currentFilters={filters['monthlyFlow'] || []}
                                            onFilterChange={(vals) => handleFilterChange('monthlyFlow', vals)}
                                            getValue={getMonthlyFlowValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="unit"
                                            title="Unit"
                                            data={inHouseData}
                                            currentFilters={filters['unit'] || []}
                                            onFilterChange={(vals) => handleFilterChange('unit', vals)}
                                            getValue={(item) => item.unit || '-'}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                    <th className="px-4 py-2 text-left">
                                        <ColumnFilter
                                            column="location"
                                            title="Location"
                                            data={inHouseData}
                                            currentFilters={filters['location'] || []}
                                            onFilterChange={(vals) => handleFilterChange('location', vals)}
                                            getValue={getLocationValue}
                                            sortConfig={sortConfig}
                                            onSortChange={handleSortChange}
                                        />
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-slate-800 text-xs">
                                {paginatedInHouseData.length === 0 ? (
                                    <tr>
                                        <td colSpan={11} className="px-6 py-12 text-center text-gray-500 dark:text-gray-400">
                                            No In-House components found matching current filters.
                                        </td>
                                    </tr>
                                ) : (
                                    paginatedInHouseData.map((item, index) => {
                                        const priceInfo = getItemPriceDetails(item, true);
                                        const currentQty = Number(item.quantity || 0);
                                        const valuation = currentQty * priceInfo.unitPrice;
                                        const isFocusedRow = focusedItemId === (item._id || item.id)?.toString();

                                        return (
                                            <tr
                                                key={`${item._id}-${index}`}
                                                onClick={() => onItemClick && onItemClick(item)}
                                                className={`hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition-colors cursor-pointer ${
                                                    isFocusedRow ? "bg-indigo-50/70 dark:bg-indigo-950/40 ring-1 ring-inset ring-indigo-500/30" : ""
                                                }`}
                                            >
                                                <td className="px-4 py-2.5 sm:py-3 font-bold text-gray-900 dark:text-white">{item.name || item.componentName || '-'}</td>
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300 truncate max-w-xs" title={item.description}>{item.description || '-'}</td>
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300">
                                                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold border bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800">
                                                        {item.type || 'Component'}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300">
                                                    {(() => {
                                                        const cat = getCategoryValue(item);
                                                        return cat && cat !== '-' ? (
                                                            <span className="px-2 py-0.5 rounded-full text-xs font-medium border bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800">
                                                                {cat}
                                                            </span>
                                                        ) : (
                                                            <span className="text-gray-400">-</span>
                                                        );
                                                    })()}
                                                </td>
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    <div className="flex flex-col">
                                                        <span className={`font-bold ${item.quantity <= (item.reorderLevel || 0) ? "text-rose-600 dark:text-rose-400" : "text-emerald-600 dark:text-emerald-400"}`}>
                                                            {formatQty(item.quantity)} {item.unit || 'Nos'}
                                                            {Number(item.qcPendingStock) > 0 ? (
                                                                <span className="text-amber-600 dark:text-amber-400 text-xs ml-1 font-semibold" title="Quantity awaiting FG QC inspection">
                                                                    (+{formatQty(item.qcPendingStock)} QC)
                                                                </span>
                                                            ) : null}
                                                            {Number(item.rejectedStock) > 0 ? (
                                                                <span className="text-rose-600 dark:text-rose-400 text-xs ml-1 font-semibold" title="Quarantined / Rejected in FG QC (MRB)">
                                                                    ({formatQty(item.rejectedStock)} QC Rej)
                                                                </span>
                                                            ) : null}
                                                        </span>
                                                        {item.hasSecondaryUnit && item.secondaryUnit && (item.conversionFactor || 0) > 0 && (
                                                            <span className="text-[10px] text-indigo-500/80 dark:text-indigo-400/80 font-mono font-medium" title={formatUomConversionTooltip(item) || `1 ${item.unit || 'Nos'} = ${item.conversionFactor} ${item.secondaryUnit}`}>
                                                                ({formatSecQty((item.quantity || 0) * (item.conversionFactor || 1))} {item.secondaryUnit})
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                {/* Total WIP Stock */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    {(() => {
                                                        const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
                                                        const secWip = item.hasSecondaryUnit && item.secondaryUnit && (item.conversionFactor || 0) > 0
                                                            ? (wipStock * (item.conversionFactor || 1))
                                                            : 0;
                                                        return (
                                                            <div className="flex flex-col">
                                                                <span className={`font-bold ${wipStock > 0 ? "text-indigo-600 dark:text-indigo-400" : "text-slate-400 dark:text-slate-500"}`}>
                                                                    {formatQty(wipStock)} {item.unit || 'Nos'}
                                                                </span>
                                                                {secWip > 0 && (
                                                                    <span className="text-[10px] text-indigo-500/80 dark:text-indigo-400/80 font-mono font-medium">
                                                                        ({formatSecQty(secWip)} {item.secondaryUnit})
                                                                    </span>
                                                                )}
                                                                {(shopfloorWip > 0 || jobWorkWip > 0) && (
                                                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 font-sans mt-0.5" title={`Shopfloor WIP: ${formatQty(shopfloorWip)} | Job Work WIP: ${formatQty(jobWorkWip)}`}>
                                                                        SF: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(shopfloorWip)}</span> | JW: <span className="font-semibold text-slate-700 dark:text-slate-300">{formatQty(jobWorkWip)}</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        );
                                                    })()}
                                                </td>
                                                {/* Unit Price (Price List) */}
                                                <td className="px-4 py-2.5 sm:py-3">
                                                    <div className="flex flex-col gap-0.5">
                                                        <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                            {priceInfo.unitPrice > 0 ? (
                                                                <>
                                                                    ₹{priceInfo.unitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                    <span className="text-[10px] font-normal text-slate-500 ml-0.5">/{priceInfo.primaryUnit}</span>
                                                                </>
                                                            ) : '-'}
                                                        </span>
                                                        {priceInfo.hasSecondaryUnit && priceInfo.secondaryUnitPrice > 0 && (
                                                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                                                (₹{priceInfo.secondaryUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/{priceInfo.secondaryUnit})
                                                            </span>
                                                        )}
                                                        <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border w-fit ${priceInfo.badgeColor}`}>
                                                            {priceInfo.source}
                                                        </span>
                                                    </div>
                                                </td>
                                                {/* Stock Valuation */}
                                                <td className="px-4 py-2.5 sm:py-3 font-mono">
                                                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                                        ₹{valuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-2.5 sm:py-3">
                                                    {item.monthlyData ? (
                                                        <div className="flex flex-col gap-0.5">
                                                            <div className="flex items-center gap-1 font-medium text-gray-700 dark:text-gray-300 text-xs">
                                                                <span className="text-emerald-600 font-bold" title="Inward">(+{formatQty(item.monthlyData.totalInwardQuantity || 0)})</span>
                                                                <span className="text-rose-600 font-bold" title="Outward">(-{formatQty(item.monthlyData.totalOutwardQuantity || 0)})</span>
                                                                <span className="text-gray-400 text-[10px]">{item.unit || 'Nos'}</span>
                                                            </div>
                                                            {item.hasSecondaryUnit && item.secondaryUnit && (
                                                                <div className="flex items-center gap-1 text-[10px] text-gray-500 font-mono">
                                                                    <span className="text-emerald-500">(+{formatSecQty((item.monthlyData.totalInwardQuantity || 0) * (item.conversionFactor || 1))})</span>
                                                                    <span className="text-rose-500">(-{formatSecQty((item.monthlyData.totalOutwardQuantity || 0) * (item.conversionFactor || 1))})</span>
                                                                    <span>{item.secondaryUnit}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="text-gray-400">-</span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-2.5 sm:py-3 text-gray-600 dark:text-gray-300">
                                                    <div className="flex flex-col">
                                                        <span className="font-semibold">{item.unit || '-'}</span>
                                                        {item.hasSecondaryUnit && item.secondaryUnit && (
                                                            <span className="text-[10px] text-purple-600 dark:text-purple-400 font-mono" title={`1 ${item.unit} = ${item.conversionFactor} ${item.secondaryUnit}`}>
                                                                1 = {item.conversionFactor} {item.secondaryUnit}
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td className="px-5 py-3.5 text-gray-600 dark:text-gray-300">
                                                    {getLocationValue(item)}
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Card View */}
                    <div className="md:hidden flex-1 overflow-y-auto max-h-[calc(100vh-270px)] flex flex-col gap-3 p-3 sm:p-4 pb-20">
                        {paginatedInHouseData.length === 0 ? (
                            <div className="text-center text-gray-500 py-8">No In-House components found.</div>
                        ) : (
                            paginatedInHouseData.map((item, index) => {
                                const priceInfo = getItemPriceDetails(item, true);
                                const currentQty = Number(item.quantity || 0);
                                const valuation = currentQty * priceInfo.unitPrice;
                                const isFocusedRow = focusedItemId === (item._id || item.id)?.toString();

                                return (
                                    <div
                                        key={`${item._id}-${index}`}
                                        onClick={() => onItemClick && onItemClick(item)}
                                        className={`bg-white dark:bg-gray-800 p-4 rounded-xl shadow-sm border flex flex-col gap-2 active:scale-95 transition-transform ${
                                            isFocusedRow 
                                                ? "border-indigo-500 ring-2 ring-indigo-500/20" 
                                                : "border-gray-100 dark:border-gray-700"
                                        }`}
                                    >
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <h4 className="font-bold text-gray-900 dark:text-white text-sm">{item.name || item.componentName}</h4>
                                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800 inline-block">
                                                        {item.type || "Component"}
                                                    </span>
                                                    {(() => {
                                                        const cat = getCategoryValue(item);
                                                        return cat && cat !== '-' ? (
                                                            <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800 inline-block">
                                                                {cat}
                                                            </span>
                                                        ) : null;
                                                    })()}
                                                </div>
                                            </div>
                                            <div className="flex flex-col items-end gap-1">
                                                <span className={`px-2 py-1 rounded-full text-xs font-bold ${item.quantity <= (item.reorderLevel || 0) ? "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"}`}>
                                                    {formatQty(item.quantity)} {Number(item.qcPendingStock) > 0 ? `(+${formatQty(item.qcPendingStock)} QC)` : ''} {Number(item.rejectedStock) > 0 ? `(${formatQty(item.rejectedStock)} QC Rej)` : ''} {item.unit || ''}
                                                </span>
                                                {(() => {
                                                    const { wipStock, shopfloorWip, jobWorkWip } = getItemWipDetails(item);
                                                    if (wipStock <= 0) return null;
                                                    return (
                                                        <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono text-right">
                                                            WIP: {formatQty(wipStock)} {item.unit || 'Nos'}
                                                            {(shopfloorWip > 0 || jobWorkWip > 0) && (
                                                                <span className="text-[10px] text-slate-400 font-sans font-normal ml-1">
                                                                    (SF: {formatQty(shopfloorWip)}, JW: {formatQty(jobWorkWip)})
                                                                </span>
                                                            )}
                                                        </div>
                                                    );
                                                })()}
                                                {item.hasSecondaryUnit && item.secondaryUnit && (item.conversionFactor || 0) > 0 && (
                                                    <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                                                        ({formatSecQty((item.quantity || 0) * (item.conversionFactor || 1))} {item.secondaryUnit})
                                                    </span>
                                                )}
                                            </div>
                                        </div>

                                        {/* Rate & Valuation */}
                                        <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-700/30 p-2 rounded-lg border border-slate-100 dark:border-slate-700 text-xs">
                                            <div className="flex flex-col">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-gray-500 dark:text-gray-400 font-medium">Rate:</span>
                                                    <span className="font-bold text-slate-800 dark:text-slate-200 font-mono">
                                                        {priceInfo.unitPrice > 0 ? `₹${priceInfo.unitPrice.toLocaleString('en-IN')}` : '-'}
                                                    </span>
                                                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded border ${priceInfo.badgeColor}`}>
                                                        {priceInfo.source}
                                                    </span>
                                                </div>
                                                <div className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono">
                                                    Store Valuation: <strong className="text-emerald-600 dark:text-emerald-400">₹{valuation.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                                </div>
                                            </div>
                                        </div>

                                        {item.monthlyData && (
                                            <div className="flex flex-col gap-0.5 text-xs mt-1 bg-gray-50 dark:bg-gray-700/40 p-1.5 rounded-lg border border-gray-100 dark:border-gray-700 w-fit">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-emerald-600 font-medium">(+{formatQty(item.monthlyData.totalInwardQuantity || 0)})</span>
                                                    <span className="text-rose-600 font-medium">(-{formatQty(item.monthlyData.totalOutwardQuantity || 0)})</span>
                                                    <span className="text-gray-400 text-[10px]">{item.unit || 'Nos'}</span>
                                                </div>
                                                {item.hasSecondaryUnit && item.secondaryUnit && (
                                                    <div className="flex items-center gap-1 text-[10px] text-gray-500 font-mono">
                                                        <span className="text-emerald-500">(+{formatSecQty((item.monthlyData.totalInwardQuantity || 0) * (item.conversionFactor || 1))})</span>
                                                        <span className="text-rose-500">(-{formatSecQty((item.monthlyData.totalOutwardQuantity || 0) * (item.conversionFactor || 1))})</span>
                                                        <span>{item.secondaryUnit}</span>
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        <div className="grid grid-cols-2 gap-2 mt-2 pt-2 border-t border-gray-50 dark:border-gray-700 text-xs">
                                            <div>
                                                <span className="text-gray-500 dark:text-gray-400 block text-[10px] uppercase font-bold">Description</span>
                                                <span className="text-gray-700 dark:text-gray-200 font-medium truncate" title={item.description}>
                                                    {item.description || '-'}
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-gray-500 dark:text-gray-400 block text-[10px] uppercase font-bold">Location</span>
                                                <span className="text-gray-700 dark:text-gray-200 font-medium">
                                                    {getLocationValue(item)}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </>
            )}

            {/* Unified Bottom Sticky Pagination Toolbar */}
            <div className="px-3 py-2 sm:px-4 sm:py-3 border-t border-gray-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 select-none z-10">
                {/* Mobile View (< sm) */}
                <div className="flex sm:hidden items-center justify-between gap-2 text-xs">
                    <div className="text-gray-500 dark:text-slate-400 font-semibold truncate text-[11px]">
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">{startEntry}–{endEntry}</span> / {totalCount}
                    </div>

                    <div className="flex items-center gap-1.5">
                        <button
                            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                            disabled={currentPage <= 1}
                            type="button"
                            className="p-1.5 px-2.5 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-white dark:disabled:hover:bg-slate-800 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer active:scale-95"
                            title="Previous Page"
                        >
                            <ChevronLeft size={14} />
                            <span>Prev</span>
                        </button>

                        <span className="px-2 py-1 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold rounded-md text-[11px]">
                            {currentPage}/{totalPages}
                        </span>

                        <button
                            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                            disabled={currentPage >= totalPages}
                            type="button"
                            className="p-1.5 px-2.5 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-white dark:disabled:hover:bg-slate-800 rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer active:scale-95"
                            title="Next Page"
                        >
                            <span>Next</span>
                            <ChevronRight size={14} />
                        </button>

                        <select
                            value={pageSize}
                            onChange={(e) => {
                                setPageSize(Number(e.target.value));
                                setCurrentPage(1);
                            }}
                            className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 text-[11px] font-bold rounded-lg px-1.5 py-1.5 shadow-2xs focus:outline-none cursor-pointer ml-1"
                            title="Rows per page"
                        >
                            <option value={10}>10</option>
                            <option value={25}>25</option>
                            <option value={50}>50</option>
                            <option value={100}>100</option>
                        </select>
                    </div>
                </div>

                {/* Desktop View (>= sm) */}
                <div className="hidden sm:flex items-center justify-between gap-3 text-xs">
                    {/* Left: Entries Info */}
                    <div className="text-gray-500 dark:text-slate-400 font-medium">
                        Showing <span className="font-bold text-gray-900 dark:text-white">{startEntry}</span> to <span className="font-bold text-gray-900 dark:text-white">{endEntry}</span> of <span className="font-bold text-indigo-600 dark:text-indigo-400">{totalCount}</span> items
                    </div>

                    {/* Center: Pagination Buttons */}
                    <div className="flex items-center gap-1">
                        <button
                            onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                            disabled={currentPage <= 1}
                            type="button"
                            className="px-2.5 py-1.5 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-white dark:disabled:hover:bg-slate-800 disabled:cursor-not-allowed rounded-lg font-medium transition-colors flex items-center gap-1 cursor-pointer"
                            title="Previous Page"
                        >
                            <ChevronLeft size={15} />
                            <span className="hidden sm:inline">Prev</span>
                        </button>

                        {/* Dynamic Page Number Buttons */}
                        <div className="flex items-center gap-1">
                            {getPageNumbers(currentPage, totalPages).map((pageNum, idx) => {
                                if (pageNum === '...') {
                                    return (
                                        <span key={`ellipsis-${idx}`} className="px-1.5 py-1 text-gray-400 dark:text-slate-500 font-bold">
                                            ...
                                        </span>
                                    );
                                }
                                const isCurrent = currentPage === pageNum;
                                return (
                                    <button
                                        key={`page-${pageNum}`}
                                        type="button"
                                        onClick={() => setCurrentPage(Number(pageNum))}
                                        className={`min-w-[30px] h-7.5 px-2 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                                            isCurrent
                                                ? 'bg-indigo-600 text-white shadow-xs'
                                                : 'border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700'
                                        }`}
                                    >
                                        {pageNum}
                                    </button>
                                );
                            })}
                        </div>

                        <button
                            onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                            disabled={currentPage >= totalPages}
                            type="button"
                            className="px-2.5 py-1.5 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 bg-white dark:bg-slate-800 hover:bg-gray-100 dark:hover:bg-slate-700 disabled:opacity-30 disabled:hover:bg-white dark:disabled:hover:bg-slate-800 disabled:cursor-not-allowed rounded-lg font-medium transition-colors flex items-center gap-1 cursor-pointer"
                            title="Next Page"
                        >
                            <span className="hidden sm:inline">Next</span>
                            <ChevronRight size={15} />
                        </button>
                    </div>

                    {/* Right: Page Size Selector */}
                    <div className="flex items-center gap-2">
                        <span className="text-gray-500 dark:text-slate-400 font-medium hidden sm:inline">Per page:</span>
                        <select
                            value={pageSize}
                            onChange={(e) => {
                                setPageSize(Number(e.target.value));
                                setCurrentPage(1);
                            }}
                            className="bg-white dark:bg-slate-800 border border-gray-200 dark:border-slate-700 text-gray-700 dark:text-gray-200 text-xs font-semibold rounded-lg px-2.5 py-1.5 shadow-2xs focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                            title="Rows per page"
                        >
                            <option value={10}>10 / page</option>
                            <option value={25}>25 / page</option>
                            <option value={50}>50 / page</option>
                            <option value={100}>100 / page</option>
                            <option value={250}>250 / page</option>
                        </select>
                    </div>
                </div>
            </div>

            <MasterExcelImportModal
                isOpen={isImportModalOpen}
                masterTab={activeSubTab === 'consumable' ? 'consumable-item' : activeSubTab === 'bo' ? 'rm-bo-item' : 'inhouse-items'}
                onClose={() => setIsImportModalOpen(false)}
                onSuccess={() => {
                    if (refetch) refetch();
                }}
            />


            {/* Mobile KPI Dashboard Bottom Sheet Drawer (Lazy-computed on demand) */}
            {showMobileDashboard && inventoryKpis && (
                <div 
                    className="fixed inset-0 z-[250] flex flex-col justify-end bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 md:hidden"
                    onClick={() => setShowMobileDashboard(false)}
                >
                    <div 
                        className="bg-white dark:bg-slate-900 rounded-t-3xl max-h-[85vh] flex flex-col shadow-2xl border-t border-slate-200 dark:border-slate-800 overflow-hidden animate-in slide-in-from-bottom duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Drag Handle */}
                        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
                            <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full" />
                        </div>

                        {/* Header */}
                        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                            <div className="flex items-center gap-2">
                                <BarChart3 size={16} className="text-indigo-600" />
                                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                                    {inventoryKpis.tabTitle} Dashboard
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowMobileDashboard(false)}
                                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-full cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Body */}
                        <div className="p-4 overflow-y-auto space-y-3.5 flex-1">
                            {/* Focus Item Selector */}
                            <div className="bg-slate-50 dark:bg-slate-850 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-750 space-y-1.5">
                                <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                                    <span className="flex items-center gap-1.5">
                                        <Crosshair size={13} className="text-indigo-600 dark:text-indigo-400" />
                                        Focus Single Item Analysis
                                    </span>
                                    {inventoryKpis.isFocused && (
                                        <button
                                            type="button"
                                            onClick={() => setFocusedItemId(null)}
                                            className="text-[11px] text-rose-500 font-bold hover:underline cursor-pointer"
                                        >
                                            Reset Focus
                                        </button>
                                    )}
                                </div>
                                <select
                                    value={focusedItemId || ''}
                                    onChange={(e) => setFocusedItemId(e.target.value ? e.target.value : null)}
                                    className="w-full text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 font-medium cursor-pointer"
                                >
                                    <option value="">{inventoryKpis.isFiltered ? `Filtered Scope (${activeData.length} items)` : 'All Items (Executive Overview Mode)'}</option>
                                    {inventoryKpis.isFiltered ? (
                                        <>
                                            <optgroup label={`Matching Filtered Items (${activeData.length})`}>
                                                {activeData.map((item: any) => {
                                                    const id = (item._id || item.id)?.toString();
                                                    const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                                    const desc = item.descriptions || item.description;
                                                    const label = desc ? `${name} — ${desc}` : name;
                                                    return (
                                                        <option key={id} value={id}>
                                                            {label}
                                                        </option>
                                                    );
                                                })}
                                            </optgroup>
                                            <optgroup label={`All Sub-Tab Items (${currentDataset.length})`}>
                                                {currentDataset.map((item: any) => {
                                                    const id = (item._id || item.id)?.toString();
                                                    const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                                    const desc = item.descriptions || item.description;
                                                    const label = desc ? `${name} — ${desc}` : name;
                                                    return (
                                                        <option key={id} value={id}>
                                                            {label}
                                                        </option>
                                                    );
                                                })}
                                            </optgroup>
                                        </>
                                    ) : (
                                        currentDataset.map((item: any) => {
                                            const id = (item._id || item.id)?.toString();
                                            const name = item.materialName || item.componentName || item.name || 'Unnamed Item';
                                            return (
                                                <option key={id} value={id}>
                                                    {name}
                                                </option>
                                            );
                                        })
                                    )}
                                </select>
                            </div>

                            {/* 5 Cards Grid */}
                            <div className="grid grid-cols-2 gap-2.5">
                                {/* Total Units */}
                                <div className="bg-gradient-to-br from-indigo-50/70 to-white dark:from-indigo-950/30 dark:to-slate-900 p-3 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 shadow-2xs">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">In-Stock</span>
                                        <Package size={14} className="text-indigo-600 dark:text-indigo-400" />
                                    </div>
                                    <div className="text-sm font-black text-slate-900 dark:text-white font-mono">
                                        {inventoryKpis.formattedTotalStockUnits}
                                    </div>
                                    {inventoryKpis.formattedSecStock && (
                                        <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5 font-mono">
                                            ({inventoryKpis.formattedSecStock})
                                        </div>
                                    )}
                                </div>

                                {/* Store Valuation */}
                                <div className="bg-gradient-to-br from-emerald-50/70 to-white dark:from-emerald-950/30 dark:to-slate-900 p-3 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 shadow-2xs">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Store Valuation</span>
                                        <IndianRupee size={14} className="text-emerald-600 dark:text-emerald-400" />
                                    </div>
                                    <div className="text-sm font-black text-emerald-600 font-mono">
                                        {inventoryKpis.formattedTotalValuation}
                                    </div>
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                        {inventoryKpis.isFocused ? inventoryKpis.formattedUnitPrice : `${inventoryKpis.pricedItemsCount} Priced Items`}
                                    </div>
                                </div>

                                {/* WIP Valuation */}
                                <div className="bg-gradient-to-br from-cyan-50/70 to-white dark:from-cyan-950/30 dark:to-slate-900 p-3 rounded-2xl border border-cyan-100 dark:border-cyan-900/40 shadow-2xs">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">WIP Valuation</span>
                                        <Layers size={14} className="text-cyan-600 dark:text-cyan-400" />
                                    </div>
                                    <div className="text-sm font-black text-cyan-600 font-mono">
                                        {inventoryKpis.formattedTotalWipValuation}
                                    </div>
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate font-mono">
                                        {inventoryKpis.isFocused ? inventoryKpis.formattedWipStock : `${inventoryKpis.formattedTotalWipStockUnits} WIP Units`}
                                    </div>
                                </div>

                                {/* Reorder Alert */}
                                <div className="bg-gradient-to-br from-amber-50/70 to-white dark:from-amber-950/30 dark:to-slate-900 p-3 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-2xs">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Reorder Alert</span>
                                        <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400" />
                                    </div>
                                    <div className="text-sm font-black text-amber-600 font-mono">
                                        {inventoryKpis.lowStockCount} {inventoryKpis.lowStockCount === 1 ? 'Item' : 'Items'}
                                    </div>
                                    <div className="text-[10px] font-medium text-slate-500 dark:text-slate-400 mt-0.5">
                                        {inventoryKpis.lowStockCount > 0 ? "⚠️ Threshold reached" : "✅ Stock healthy"}
                                    </div>
                                </div>

                                {/* Monthly Flow */}
                                <div className="col-span-2 bg-gradient-to-br from-purple-50/70 to-white dark:from-purple-950/30 dark:to-slate-900 p-3 rounded-2xl border border-purple-100 dark:border-purple-900/40 shadow-2xs">
                                    <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Monthly Net</span>
                                        <ArrowUpDown size={14} className="text-purple-600 dark:text-purple-400" />
                                    </div>
                                    <div className="text-sm font-black text-purple-600 font-mono">
                                        {inventoryKpis.formattedNetFlow}
                                    </div>
                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
                                        +{inventoryKpis.formattedInward} / -{inventoryKpis.formattedOutward}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Footer */}
                        <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
                            <button
                                type="button"
                                onClick={() => setShowMobileDashboard(false)}
                                className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer"
                            >
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Mobile Filter & Sort Bottom Sheet Drawer */}
            {showMobileFilter && (
                <div 
                    className="fixed inset-0 z-[250] flex flex-col justify-end bg-black/60 backdrop-blur-xs animate-in fade-in duration-150 md:hidden"
                    onClick={() => setShowMobileFilter(false)}
                >
                    <div 
                        className="bg-white dark:bg-slate-900 rounded-t-3xl max-h-[85vh] flex flex-col shadow-2xl border-t border-slate-200 dark:border-slate-800 overflow-hidden animate-in slide-in-from-bottom duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        {/* Drag Handle */}
                        <div className="flex justify-center pt-2.5 pb-1 shrink-0">
                            <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full" />
                        </div>

                        {/* Header */}
                        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between shrink-0">
                            <div className="flex items-center gap-2">
                                <SlidersHorizontal size={16} className="text-amber-500" />
                                <h3 className="font-extrabold text-sm text-slate-900 dark:text-white">
                                    Filter & Sort Items
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowMobileFilter(false)}
                                className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-full cursor-pointer"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Content */}
                        <div className="p-4 overflow-y-auto space-y-4 flex-1">
                            {/* Stock Health Status */}
                            <div>
                                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
                                    Stock Health Status
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    {[
                                        { id: 'all', label: 'All Items' },
                                        { id: 'low', label: '⚠️ Reorder Alert' },
                                        { id: 'out', label: '❌ Out of Stock' },
                                        { id: 'healthy', label: '✅ Healthy Stock' }
                                    ].map((status) => (
                                        <button
                                            key={status.id}
                                            type="button"
                                            onClick={() => setStockStatusFilter(status.id as any)}
                                            className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-left cursor-pointer ${
                                                stockStatusFilter === status.id
                                                    ? "bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-700 dark:text-indigo-300 shadow-2xs font-extrabold"
                                                    : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                                            }`}
                                        >
                                            {status.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Sort Options */}
                            <div>
                                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
                                    Sort Order
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    {[
                                        { key: 'materialName', dir: 'asc', label: 'Name (A to Z)' },
                                        { key: 'materialName', dir: 'desc', label: 'Name (Z to A)' },
                                        { key: 'currentStock', dir: 'desc', label: 'Stock (Highest)' },
                                        { key: 'currentStock', dir: 'asc', label: 'Stock (Lowest)' },
                                        { key: 'valuation', dir: 'desc', label: 'Valuation (Highest)' },
                                        { key: 'reorderLevel', dir: 'desc', label: 'Min Level (Highest)' }
                                    ].map((opt, i) => {
                                        const isSelected = sortConfig?.key === opt.key && sortConfig?.direction === opt.dir;
                                        return (
                                            <button
                                                key={i}
                                                type="button"
                                                onClick={() => {
                                                    if (isSelected) setSortConfig(null);
                                                    else setSortConfig({ key: opt.key, direction: opt.dir as any });
                                                }}
                                                className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all text-left cursor-pointer ${
                                                    isSelected
                                                        ? "bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-700 dark:text-indigo-300 shadow-2xs font-extrabold"
                                                        : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300"
                                                }`}
                                            >
                                                {opt.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Category Filter */}
                            {availableCategories.length > 0 && (
                                <div>
                                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
                                        Category ({availableCategories.length})
                                    </label>
                                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-1 border border-slate-200/60 dark:border-slate-800 rounded-xl">
                                        {availableCategories.map((cat) => {
                                            const isSelected = (filters['category'] || []).includes(cat);
                                            return (
                                                <button
                                                    key={cat}
                                                    type="button"
                                                    onClick={() => {
                                                        const current = filters['category'] || [];
                                                        const updated = isSelected 
                                                            ? current.filter(c => c !== cat)
                                                            : [...current, cat];
                                                        handleFilterChange('category', updated);
                                                    }}
                                                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                                                        isSelected
                                                            ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
                                                            : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                                                    }`}
                                                >
                                                    {cat}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Location Filter */}
                            {availableLocations.length > 0 && (
                                <div>
                                    <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-2">
                                        Storage Location ({availableLocations.length})
                                    </label>
                                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-1 border border-slate-200/60 dark:border-slate-800 rounded-xl">
                                        {availableLocations.map((loc) => {
                                            const isSelected = (filters['location'] || []).includes(loc);
                                            return (
                                                <button
                                                    key={loc}
                                                    type="button"
                                                    onClick={() => {
                                                        const current = filters['location'] || [];
                                                        const updated = isSelected 
                                                            ? current.filter(l => l !== loc)
                                                            : [...current, loc];
                                                        handleFilterChange('location', updated);
                                                    }}
                                                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                                                        isSelected
                                                            ? "bg-indigo-600 text-white border-indigo-600 shadow-2xs"
                                                            : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                                                    }`}
                                                >
                                                    {loc}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="p-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={() => {
                                    clearAllFilters();
                                    setStockStatusFilter('all');
                                }}
                                className="flex-1 py-2.5 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                            >
                                Reset All
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowMobileFilter(false)}
                                className="flex-1 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer"
                            >
                                Apply Filters
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
