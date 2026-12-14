"use client";
import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { Edit2, Trash2, Search, Tag, Info, Image as ImageIcon, Plus, Filter, Check, Globe, X, User, Clock, FileSpreadsheet } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { getCurrencySymbol } from "@/src/utils/currencyHelper";
import { getItemDescription } from "@/src/utils/itemDisplayHelper";
import { isSpaceFreeMatch } from "@/src/utils/spaceFreeSearchHelper";
import ColumnFilter from "./ColumnFilter";
import TablePaginationBar from "@/src/components/TablePaginationBar";
import { exportFgPriceListToExcel } from "@/src/utils/salesTabsExcelHelper";
import { showSuccessToast } from "@/src/features/store/utils/storeDialogHelper";

export type FgTypeFilter = "all" | "assembly" | "subassembly" | "component";

interface PriceListTableProps {
  priceLists: any[];
  fgItems: any[];
  categories?: any[];
  onAddPriceList?: () => void;
  onEdit: (item: any) => void;
  onDelete: (id: string) => void;
}

export const normalizeFgType = (typeStr?: string): "assembly" | "subassembly" | "component" | "other" => {
  if (!typeStr) return "other";
  const clean = typeStr.toLowerCase().replace(/[\s\-_]/g, "");
  if (clean.includes("subassembly") || clean.includes("subassemblies")) return "subassembly";
  if (clean.includes("assembly") || clean.includes("assemblies")) return "assembly";
  if (clean.includes("component")) return "component";
  return "other";
};

export default function PriceListTable({
  priceLists,
  fgItems = [],
  categories = [],
  onAddPriceList,
  onEdit,
  onDelete,
}: PriceListTableProps) {
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedType, setSelectedType] = useState<FgTypeFilter>("all");
  const [selectedCurrency, setSelectedCurrency] = useState<string>("all");
  const [isTypeFilterOpen, setIsTypeFilterOpen] = useState(false);
  const [subCategoryFilters, setSubCategoryFilters] = useState<string[]>([]);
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
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const typeFilterRef = useRef<HTMLTableCellElement>(null);

  const handleSortChange = (key: string, direction: 'asc' | 'desc') => {
    setSortConfig(prev => {
      if (prev?.key === key && prev?.direction === direction) return null;
      return { key, direction };
    });
  };

  // Map of categories for fast ID resolution
  const categoriesMap = useMemo(() => {
    const map = new Map<string, string>();
    (categories || []).forEach((c: any) => {
      const id = c._id?.toString() || c.id?.toString();
      if (id && c.name) {
        map.set(id, c.name);
      }
    });
    return map;
  }, [categories]);

  // Robust Sub-Category resolver
  const getSubCategoryName = useCallback((item: any): string => {
    if (!item) return '-';
    if (item.categoryId && typeof item.categoryId === 'object') {
      return item.categoryId.name || item.categoryId.code || '-';
    }
    if (item.category && typeof item.category === 'object') {
      return item.category.name || item.category.code || '-';
    }
    if (typeof item.category === 'string' && item.category.trim() && !/^[0-9a-fA-F]{24}$/.test(item.category)) {
      return item.category.trim();
    }
    const idStr = (item.categoryId || item.category)?.toString();
    if (idStr && categoriesMap.has(idStr)) {
      return categoriesMap.get(idStr)!;
    }
    return '-';
  }, [categoriesMap]);

  // Close type filter dropdown when clicking outside
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (typeFilterRef.current && !typeFilterRef.current.contains(event.target as Node)) {
        setIsTypeFilterOpen(false);
      }
    }
    if (isTypeFilterOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isTypeFilterOpen]);

  // Map to easily find assigned price configs for each FG Item
  const priceListMap = (priceLists || []).reduce((acc, curr) => {
    const fgItemId = (curr.fgItem?._id || curr.fgItem)?.toString();
    if (fgItemId) acc[fgItemId] = curr;
    return acc;
  }, {} as Record<string, any>);

  // Compute available currencies for filter
  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    (priceLists || []).forEach((p: any) => {
      if (p.currency) set.add(p.currency.toUpperCase());
    });
    if (set.size === 0) set.add('INR');
    return Array.from(set);
  }, [priceLists]);

  // Compute category counts
  const typeCounts = {
    all: fgItems.length,
    assembly: fgItems.filter((i) => normalizeFgType(i.type) === "assembly").length,
    subassembly: fgItems.filter((i) => normalizeFgType(i.type) === "subassembly").length,
    component: fgItems.filter((i) => normalizeFgType(i.type) === "component").length,
  };

  const baseFilteredItems = useMemo(() => {
    return fgItems.filter((item) => {
      if (selectedType !== "all") {
        if (normalizeFgType(item.type) !== selectedType) return false;
      }

      const p = priceListMap[item._id?.toString()];
      if (selectedCurrency !== "all") {
        const itemCurrency = (p?.currency || item.currency || "INR").toUpperCase();
        if (itemCurrency !== selectedCurrency) return false;
      }

      if (!searchTerm.trim()) return true;

      const subCat = getSubCategoryName(item);
      const normType = normalizeFgType(item.type);
      const typeLabel =
        normType === "assembly"
          ? "Assembly"
          : normType === "subassembly"
          ? "Sub-Assembly SubAssembly"
          : `${item.type || "Component"}`;
      const combinedSearchText = [
        item.name || "",
        getItemDescription(item),
        subCat !== "-" ? subCat : "",
        typeLabel,
        item.hsnCode || p?.hsnCode || "",
        p?.currency || item.currency || "",
        p?.price ?? "",
        p?.remarks || "",
      ].join(" ");

      return isSpaceFreeMatch(combinedSearchText, searchTerm);
    });
  }, [fgItems, searchTerm, selectedType, selectedCurrency, priceListMap, getSubCategoryName]);

  const getPriceListColVal = useCallback((item: any, col: string): string => {
    const cfg = priceListMap[item._id?.toString()];
    switch (col) {
      case 'name': return item.name || 'N/A';
      case 'hsn': return item.hsnCode || cfg?.hsnCode || '-';
      case 'price': return cfg ? Number(cfg.price || 0).toFixed(2) : 'Unassigned';
      case 'taxRate': return cfg ? `${cfg.taxRate ?? 0}%` : '-';
      case 'updatedBy': return cfg ? getAuditUserName(cfg, item) : '-';
      default: return '-';
    }
  }, [priceListMap]);

  const filteredItems = useMemo(() => {
    let result = baseFilteredItems.filter((item) => {
      if (subCategoryFilters.length > 0) {
        const subCat = getSubCategoryName(item);
        if (!subCategoryFilters.includes(subCat)) return false;
      }
      for (const [col, selected] of Object.entries(colFilters)) {
        if (selected && selected.length > 0) {
          if (!selected.includes(getPriceListColVal(item, col))) return false;
        }
      }
      return true;
    });

    if (sortConfig) {
      const { key, direction } = sortConfig;
      const mult = direction === 'asc' ? 1 : -1;
      result = [...result].sort((a, b) => {
        if (key === 'price') {
          const pa = Number(priceListMap[a._id?.toString()]?.price ?? -1);
          const pb = Number(priceListMap[b._id?.toString()]?.price ?? -1);
          return (pa - pb) * mult;
        }
        if (key === 'taxRate') {
          const ta = Number(priceListMap[a._id?.toString()]?.taxRate ?? -1);
          const tb = Number(priceListMap[b._id?.toString()]?.taxRate ?? -1);
          return (ta - tb) * mult;
        }
        let valA = '';
        let valB = '';

        if (key === 'subCategory') {
          valA = getSubCategoryName(a);
          valB = getSubCategoryName(b);
        } else {
          valA = getPriceListColVal(a, key);
          valB = getPriceListColVal(b, key);
        }

        return valA.localeCompare(valB, undefined, { numeric: true }) * mult;
      });
    }

    return result;
  }, [baseFilteredItems, subCategoryFilters, colFilters, getSubCategoryName, getPriceListColVal, priceListMap, sortConfig]);

  const renderTypeBadge = (type?: string) => {
    const norm = normalizeFgType(type);
    if (norm === "assembly") {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 border border-purple-200/70 dark:border-purple-800/60">
          Assembly
        </span>
      );
    }
    if (norm === "subassembly") {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/60">
          Sub-Assembly
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60">
        {type || "Component"}
      </span>
    );
  };

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedType, selectedCurrency, subCategoryFilters, sortConfig, pageSize]);

  const paginatedItems = useMemo(() => {
    if (pageSize <= 0) return filteredItems;
    const start = (currentPage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, currentPage, pageSize]);

  const getAuditUserName = (config: any, item?: any): string => {
    if (!config) return "";
    const resolveObj = (u: any) => {
      if (!u || typeof u !== "object") return "";
      const full = [u.firstName, u.lastName].filter(Boolean).join(" ").trim();
      return full || u.name || u.username || u.email || "";
    };
    return (
      config.updatedByName ||
      resolveObj(config.updatedBy) ||
      config.createdByName ||
      resolveObj(config.createdBy) ||
      item?.updatedByName ||
      item?.createdByName ||
      "Admin"
    );
  };

  const formatAuditDateTime = (dateVal: any): string => {
    if (!dateVal) return "";
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden">
      {/* Search Bar, Type Tabs & Actions */}
      <div className="p-3.5 border-b border-gray-100 dark:border-gray-800 flex flex-col gap-3 bg-gray-50/50 dark:bg-gray-800/50 shrink-0">
        <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-4 w-4 text-gray-400" />
            </div>
            <input
              type="text"
              placeholder="Search FG item name, description, HSN, sub-category..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              className="w-full pl-10 pr-8 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all font-medium"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer"
                title="Clear search"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 flex-wrap">
            {/* Currency Filter Dropdown */}
            <div className="flex items-center gap-1.5">
              <select
                value={selectedCurrency}
                onChange={(e) => setSelectedCurrency(e.target.value)}
                className="px-2.5 py-2 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-1 focus:ring-indigo-500 cursor-pointer shadow-2xs"
                title="Filter by Currency"
              >
                <option value="all">All Currencies</option>
                {availableCurrencies.map((c) => (
                  <option key={c} value={c}>
                    {c} ({getCurrencySymbol(c).trim()})
                  </option>
                ))}
              </select>
            </div>

            <div className="text-xs text-gray-500 hidden lg:flex items-center gap-1.5 font-medium">
              <Info size={14} /> Showing {filteredItems.length} of {fgItems.length} Items
            </div>

            <button
              type="button"
              disabled={isExportingExcel || filteredItems.length === 0}
              onClick={async () => {
                if (filteredItems.length === 0) return;
                setIsExportingExcel(true);
                try {
                  await exportFgPriceListToExcel({
                    items: filteredItems,
                    priceListMap,
                    getSubCategoryName,
                    getAuditUserName,
                    filters: {
                      searchTerm,
                      type: selectedType,
                      currency: selectedCurrency,
                      subCategories: subCategoryFilters,
                    },
                  });
                  showSuccessToast(`Exported ${filteredItems.length} FG Price List item(s) to Excel`);
                } catch (err) {
                  console.error('Failed to export FG Price List:', err);
                } finally {
                  setIsExportingExcel(false);
                }
              }}
              title={`Export ${filteredItems.length} filtered FG item(s) to Excel`}
              className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs rounded-xl shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet size={14} />
              <span className="hidden sm:inline">{isExportingExcel ? 'Exporting...' : 'Export Excel'}</span>
            </button>

            {onAddPriceList && (
              <button
                type="button"
                onClick={onAddPriceList}
                className="px-3 sm:px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus size={14} /> <span className="hidden sm:inline">Add Price & Tax Rate</span><span className="sm:hidden">Add Price</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Active Filter Indicator Bar */}
      {subCategoryFilters.length > 0 && (
        <div className="px-4 py-2 bg-purple-50/70 dark:bg-purple-950/30 border-b border-purple-100 dark:border-purple-900/40 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-purple-900 dark:text-purple-200">
              Active Sub-Category Filter:
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full font-bold bg-purple-100 text-purple-900 dark:bg-purple-900/60 dark:text-purple-200 border border-purple-300 dark:border-purple-700 text-[11px]">
              {subCategoryFilters.join(', ')}
              <button
                type="button"
                onClick={() => setSubCategoryFilters([])}
                className="hover:bg-purple-200 dark:hover:bg-purple-800 rounded-full p-0.5 ml-1 cursor-pointer"
                title="Remove sub-category filter"
              >
                <X size={12} />
              </button>
            </span>
            <span className="text-gray-500 text-[11px]">
              ({filteredItems.length} {filteredItems.length === 1 ? 'item' : 'items'})
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSubCategoryFilters([])}
            className="text-[11px] font-bold text-purple-700 dark:text-purple-300 hover:underline cursor-pointer"
          >
            Clear Filter
          </button>
        </div>
      )}

      {/* Desktop Table View - Single Scrollable List with Sticky Column & Row Headers */}
      <div className="hidden md:block flex-1 min-h-0 overflow-auto">
        <table className="w-full text-left border-collapse relative">
          <thead className="sticky top-0 z-20 bg-gray-50 dark:bg-gray-800 shadow-2xs">
            <tr className="text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider border-b border-gray-200 dark:border-gray-700">
              <th className="p-4 font-medium first:pl-6 w-16">Photo</th>
              <th className="p-4 font-medium sticky top-0 left-0 z-30 bg-gray-50 dark:bg-gray-800 border-r border-gray-200/80 dark:border-gray-700/80">
                <ColumnFilter column="name" title="Item Details" data={baseFilteredItems} currentFilters={colFilters.name || []} onFilterChange={(v) => handleColFilterChange('name', v)} getValue={(item) => getPriceListColVal(item, 'name')} sortConfig={sortConfig} onSortChange={handleSortChange} />
              </th>
              <th className="p-4 font-medium relative" ref={typeFilterRef}>
                <div className="flex items-center gap-1.5">
                  <span>Type</span>
                  <button
                    type="button"
                    onClick={() => setIsTypeFilterOpen((prev) => !prev)}
                    className={`p-1 rounded-md transition-colors ${
                      selectedType !== "all"
                        ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300 ring-1 ring-indigo-400"
                        : "text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                    }`}
                    title="Filter by Type classification"
                  >
                    <Filter size={13} />
                  </button>
                </div>

                {/* Filter Popover Dropdown */}
                <AnimatePresence>
                  {isTypeFilterOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      transition={{ duration: 0.15 }}
                      className="absolute left-0 top-full mt-1.5 z-40 w-52 bg-white dark:bg-gray-800 rounded-xl shadow-xl border border-gray-200 dark:border-gray-700 p-2 text-xs font-normal normal-case"
                    >
                      <div className="px-2 py-1.5 font-bold text-gray-700 dark:text-gray-200 border-b border-gray-100 dark:border-gray-700 flex justify-between items-center">
                        <span className="flex items-center gap-1.5">
                          <Filter size={12} className="text-indigo-600" />
                          Filter by Type
                        </span>
                        {selectedType !== "all" && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedType("all");
                              setIsTypeFilterOpen(false);
                            }}
                            className="text-[10px] text-indigo-600 hover:underline font-semibold"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      <div className="py-1 space-y-0.5">
                        {[
                          { id: "all", label: "All Items", count: typeCounts.all },
                          { id: "assembly", label: "Assembly", count: typeCounts.assembly },
                          { id: "subassembly", label: "Sub-Assembly", count: typeCounts.subassembly },
                          { id: "component", label: "Component", count: typeCounts.component },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setSelectedType(opt.id as FgTypeFilter);
                              setIsTypeFilterOpen(false);
                            }}
                            className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-left transition-colors ${
                              selectedType === opt.id
                                ? "bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold"
                                : "hover:bg-gray-50 dark:hover:bg-gray-700/50 text-gray-700 dark:text-gray-300"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              {selectedType === opt.id ? (
                                <Check size={12} className="text-indigo-600" />
                              ) : (
                                <span className="w-3" />
                              )}
                              {opt.label}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400">
                              {opt.count}
                            </span>
                          </button>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </th>
              
              {/* Dedicated Sub-Category Column with Excel-Style ColumnFilter */}
              <th className="p-4 font-medium w-44">
                <ColumnFilter
                  column="subCategory"
                  title="Sub-Category"
                  data={baseFilteredItems}
                  currentFilters={subCategoryFilters}
                  onFilterChange={setSubCategoryFilters}
                  getValue={(item) => getSubCategoryName(item)}
                  sortConfig={sortConfig}
                  onSortChange={handleSortChange}
                />
              </th>
              
              <th className="p-4 font-medium">
                <ColumnFilter column="hsn" title="HSN Code (Master)" data={baseFilteredItems} currentFilters={colFilters.hsn || []} onFilterChange={(v) => handleColFilterChange('hsn', v)} getValue={(item) => getPriceListColVal(item, 'hsn')} sortConfig={sortConfig} onSortChange={handleSortChange} />
              </th>
              <th className="p-4 font-medium text-right">
                <ColumnFilter column="price" title="Selling Price" data={baseFilteredItems} currentFilters={colFilters.price || []} onFilterChange={(v) => handleColFilterChange('price', v)} getValue={(item) => getPriceListColVal(item, 'price')} isNumeric sortConfig={sortConfig} onSortChange={handleSortChange} />
              </th>
              <th className="p-4 font-medium text-right">
                <ColumnFilter column="taxRate" title="Tax Rate (%)" data={baseFilteredItems} currentFilters={colFilters.taxRate || []} onFilterChange={(v) => handleColFilterChange('taxRate', v)} getValue={(item) => getPriceListColVal(item, 'taxRate')} isNumeric sortConfig={sortConfig} onSortChange={handleSortChange} />
              </th>
              <th className="p-4 font-medium w-44">
                <ColumnFilter column="updatedBy" title="Last Updated" data={baseFilteredItems} currentFilters={colFilters.updatedBy || []} onFilterChange={(v) => handleColFilterChange('updatedBy', v)} getValue={(item) => getPriceListColVal(item, 'updatedBy')} sortConfig={sortConfig} onSortChange={handleSortChange} />
              </th>
              <th className="p-4 font-medium text-right last:pr-6 w-48">Actions</th>
            </tr>
          </thead>
          <tbody className="text-sm divide-y divide-gray-100 dark:divide-gray-800">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-gray-500">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <Tag className="w-8 h-8 text-gray-300" />
                    <p>No finished goods found matching filter.</p>
                  </div>
                </td>
              </tr>
            ) : (
              paginatedItems.map((item, index) => {
                const priceConfig = priceListMap[item._id?.toString()];
                const isAssigned = !!priceConfig;
                // Single source of truth: prioritize master HSN code
                const hsnDisplay = item.hsnCode || priceConfig?.hsnCode || "-";
                const description = item.description || item.descriptions;

                return (
                  <motion.tr
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, delay: Math.min(index * 0.02, 0.5) }}
                    key={item._id}
                    className="hover:bg-blue-50/50 dark:hover:bg-blue-900/10 transition-colors group"
                  >
                    <td className="p-4 first:pl-6">
                      {item.photos && item.photos.length > 0 ? (
                        <img
                          src={item.photos[0]}
                          alt={item.name}
                          className="w-10 h-10 rounded-lg object-cover border border-gray-200 dark:border-gray-700"
                        />
                      ) : (
                        <div className="w-10 h-10 bg-gray-100 dark:bg-gray-800 rounded-lg flex items-center justify-center text-gray-400">
                          <ImageIcon size={18} />
                        </div>
                      )}
                    </td>
                    <td className="p-4 font-medium text-gray-900 dark:text-white sticky left-0 z-10 bg-white dark:bg-gray-900 border-r border-gray-100 dark:border-gray-800">
                      <div>
                        <div className="font-bold text-xs sm:text-sm text-gray-900 dark:text-white">
                          {item.name || "N/A"}
                        </div>
                        {description && (
                          <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2 max-w-sm">
                            {description}
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="p-4 text-gray-600 dark:text-gray-300">
                      {renderTypeBadge(item.type)}
                    </td>
                    <td className="p-4">
                      {(() => {
                        const subCat = getSubCategoryName(item);
                        return subCat !== '-' ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                            {subCat}
                          </span>
                        ) : (
                          <span className="text-slate-400 text-xs">-</span>
                        );
                      })()}
                    </td>
                    <td className="p-4 text-gray-700 dark:text-gray-300 font-mono text-xs font-semibold">
                      <span className="px-2.5 py-1 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 rounded-md border border-blue-200 dark:border-blue-800 inline-flex items-center gap-1">
                        {hsnDisplay}
                      </span>
                    </td>
                    <td className="p-4 text-right font-medium">
                      {isAssigned ? (
                        <div className="flex items-center justify-end gap-1.5 font-bold font-mono">
                          <span className="text-emerald-600 dark:text-emerald-400 text-sm">
                            {getCurrencySymbol(priceConfig.currency)}{Number(priceConfig.price || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {priceConfig.currency || "INR"}
                          </span>
                        </div>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                    <td className="p-4 text-right">
                      {isAssigned ? (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          {priceConfig.taxRate}%
                        </span>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                    <td className="p-4">
                      {isAssigned ? (
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1 text-xs font-bold text-slate-800 dark:text-slate-200 truncate max-w-[160px]" title={getAuditUserName(priceConfig, item)}>
                            <User size={11} className="text-indigo-500 shrink-0" />
                            <span className="truncate">{getAuditUserName(priceConfig, item)}</span>
                          </div>
                          {(priceConfig.updatedAt || priceConfig.createdAt) && (
                            <div className="flex items-center gap-1 text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              <Clock size={10} className="text-slate-400 shrink-0" />
                              <span>{formatAuditDateTime(priceConfig.updatedAt || priceConfig.createdAt)}</span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-gray-400">-</span>
                      )}
                    </td>
                    <td className="p-4 text-right last:pr-6">
                      <div className="flex justify-end items-center gap-3">
                        {isAssigned ? (
                          <>
                            <span className="px-2 py-0.5 text-[10px] font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 rounded border border-emerald-200 dark:border-emerald-800">
                              Assigned
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                onClick={() => onEdit({ ...priceConfig, fgItem: item })}
                                className="px-3 py-1.5 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 border border-blue-200 dark:border-blue-800/50 dark:text-blue-400 dark:bg-blue-900/20 dark:hover:bg-blue-900/50 rounded-lg transition-colors cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                onClick={() => onDelete(priceConfig._id)}
                                className="p-1.5 text-red-600 hover:bg-red-100 dark:text-red-400 dark:hover:bg-red-900/50 rounded-lg transition-colors cursor-pointer"
                                title="Delete Configuration"
                              >
                                <Trash2 size={16} />
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <span className="px-2 py-0.5 text-[10px] font-medium bg-amber-50 text-amber-600 dark:bg-amber-900/20 dark:text-amber-400 rounded border border-amber-200 dark:border-amber-800/50">
                              Unassigned
                            </span>
                            <button
                              onClick={() => onEdit({ fgItem: item, isNewAssignment: true })}
                              className="px-3 py-1.5 text-xs font-medium text-indigo-600 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800/50 dark:text-indigo-400 dark:bg-indigo-900/20 dark:hover:bg-indigo-900/50 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
                            >
                              Assign <Tag size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Mobile Card View - Scrollable */}
      <div className="block md:hidden flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-gray-50/50 dark:bg-gray-900/40">
        {filteredItems.length === 0 ? (
          <div className="text-center py-10 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
            <Tag className="w-8 h-8 mx-auto mb-2 text-gray-300 dark:text-gray-600" />
            <p className="font-semibold text-xs text-gray-500">No Finished Goods found matching filter.</p>
          </div>
        ) : (
          paginatedItems.map((item) => {
            const priceConfig = priceListMap[item._id?.toString()];
            const isAssigned = !!priceConfig;
            const hsnDisplay = item.hsnCode || priceConfig?.hsnCode || "-";
            const description = item.description || item.descriptions;

            return (
              <div
                key={item._id}
                className="bg-white dark:bg-gray-800 p-4 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-3 border-b border-gray-100 dark:border-gray-700 pb-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.photos && item.photos.length > 0 ? (
                      <img
                        src={item.photos[0]}
                        alt={item.name}
                        className="w-11 h-11 rounded-lg object-cover border border-gray-200 dark:border-gray-700 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 bg-gray-100 dark:bg-gray-700 rounded-lg flex items-center justify-center text-gray-400 shrink-0">
                        <ImageIcon size={18} />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h4 className="font-bold text-gray-900 dark:text-white text-sm truncate">
                        {item.name || "N/A"}
                      </h4>
                      {description && (
                        <p className="text-[11px] text-slate-500 italic truncate mt-0.5">{description}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`px-2 py-0.5 text-[10px] font-bold rounded border ${
                        isAssigned
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:border-emerald-800"
                          : "bg-amber-50 text-amber-600 border-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:border-amber-800"
                      }`}
                    >
                      {isAssigned ? "Assigned" : "Unassigned"}
                    </span>
                    {renderTypeBadge(item.type)}
                    {(() => {
                      const subCat = getSubCategoryName(item);
                      return subCat !== '-' ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600">
                          {subCat}
                        </span>
                      ) : null;
                    })()}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="text-[10px] font-bold text-gray-400 uppercase">HSN Code (Master)</span>
                    <p className="font-mono text-gray-700 dark:text-gray-300 font-semibold">{hsnDisplay}</p>
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-gray-400 uppercase">Tax Rate</span>
                    <p className="font-semibold text-gray-700 dark:text-gray-300">
                      {isAssigned ? `${priceConfig.taxRate}%` : "—"}
                    </p>
                  </div>
                  <div className="col-span-2">
                    <span className="text-[10px] font-bold text-gray-400 uppercase">Selling Price</span>
                    {isAssigned ? (
                      <div className="flex items-center gap-1.5 font-mono mt-0.5">
                        <p className="font-extrabold text-sm text-emerald-600 dark:text-emerald-400">
                          {getCurrencySymbol(priceConfig.currency)}{Number(priceConfig.price || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600">
                          {priceConfig.currency || "INR"}
                        </span>
                      </div>
                    ) : (
                      <p className="font-semibold text-xs text-gray-400 mt-0.5">Price Not Configured</p>
                    )}
                  </div>
                  {isAssigned && (
                    <div className="col-span-2 pt-1.5 border-t border-gray-100 dark:border-gray-700 flex items-center justify-between text-[11px]">
                      <span className="text-gray-400 font-bold uppercase text-[10px]">Last Updated</span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300 text-right">
                        {getAuditUserName(priceConfig, item)}
                        {(priceConfig.updatedAt || priceConfig.createdAt) ? ` • ${formatAuditDateTime(priceConfig.updatedAt || priceConfig.createdAt)}` : ""}
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-gray-100 dark:border-gray-700">
                  {isAssigned ? (
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => onEdit({ ...priceConfig, fgItem: item })}
                        className="flex-1 py-1.5 text-xs font-bold text-blue-600 bg-blue-50 dark:bg-blue-900/30 hover:bg-blue-100 rounded-lg border border-blue-200 dark:border-blue-800 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Edit2 size={13} /> Edit Price Config
                      </button>
                      <button
                        onClick={() => onDelete(priceConfig._id)}
                        className="py-1.5 px-3 text-xs font-bold text-red-600 bg-red-50 dark:bg-red-900/30 hover:bg-red-100 rounded-lg border border-red-200 dark:border-red-800 transition-colors cursor-pointer"
                        title="Delete Configuration"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => onEdit({ fgItem: item, isNewAssignment: true })}
                      className="w-full py-2 text-xs font-bold text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-100 rounded-lg border border-indigo-200 dark:border-indigo-800 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Tag size={13} /> Assign Price & Tax Rate
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Pagination Bar (Default 50) */}
      <TablePaginationBar
        totalItems={filteredItems.length}
        currentPage={currentPage}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setCurrentPage(1);
        }}
        itemLabel="items"
      />
    </div>
  );
}
