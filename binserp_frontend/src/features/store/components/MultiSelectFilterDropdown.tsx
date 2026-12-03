"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Search, Check, X } from "lucide-react";
import { isSpaceFreeMatch } from "@/src/utils/spaceFreeSearchHelper";

export interface MultiSelectFilterOption {
  value: string;
  label: string;
  description?: string;
}

interface MultiSelectFilterDropdownProps {
  options: MultiSelectFilterOption[];
  selectedValues: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  selectedLabelPrefix?: string;
  searchPlaceholder?: string;
  icon?: React.ReactNode;
  className?: string;
  triggerClassName?: string;
}

export default function MultiSelectFilterDropdown({
  options,
  selectedValues,
  onChange,
  placeholder,
  selectedLabelPrefix,
  searchPlaceholder = "Search...",
  icon,
  className = "",
  triggerClassName = "",
}: MultiSelectFilterDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const triggerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
    maxHeight: number;
  } | null>(null);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const avail = openUpward ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(180, Math.min(320, avail));
    const menuWidth = Math.max(rect.width, 240);
    const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);

    setMenuPos({
      top: openUpward ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(rect.left, maxLeft),
      width: menuWidth,
      openUpward,
      maxHeight,
    });
  };

  useEffect(() => {
    if (!isOpen) {
      setMenuPos(null);
      return;
    }
    updatePosition();
    const timer = setTimeout(() => searchInputRef.current?.focus(), 40);
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setIsOpen(false);
      }
    };
    const handleReposition = () => updatePosition();
    document.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isOpen]);

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return options;
    return options.filter(
      (opt) =>
        isSpaceFreeMatch(opt.label, q) ||
        (opt.description ? isSpaceFreeMatch(opt.description, q) : false)
    );
  }, [options, searchQuery]);

  const toggleValue = (val: string) => {
    if (selectedValues.includes(val)) {
      onChange(selectedValues.filter((v) => v !== val));
    } else {
      onChange([...selectedValues, val]);
    }
  };

  const allSelected = options.length > 0 && selectedValues.length === options.length;

  const handleToggleAll = () => {
    if (allSelected) {
      onChange([]);
    } else {
      onChange(options.map((o) => o.value));
    }
  };

  const displayLabel = useMemo(() => {
    if (selectedValues.length === 0) return placeholder;
    if (selectedValues.length === 1) {
      const match = options.find((o) => o.value === selectedValues[0]);
      return match ? match.label : selectedValues[0];
    }
    return `${selectedLabelPrefix || placeholder} (${selectedValues.length})`;
  }, [selectedValues, options, placeholder, selectedLabelPrefix]);

  return (
    <div ref={triggerRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => {
          setIsOpen((prev) => !prev);
          setSearchQuery("");
        }}
        className={
          triggerClassName ||
          `w-full flex items-center justify-between gap-1.5 px-2.5 py-2 text-xs font-bold rounded-xl border transition-all cursor-pointer truncate ${
            selectedValues.length > 0
              ? "bg-indigo-50 text-indigo-700 border-indigo-300 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800"
              : "bg-slate-100 text-slate-800 border-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-700 hover:bg-slate-200/70 dark:hover:bg-slate-700/70"
          }`
        }
        title={displayLabel}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {icon && <span className="shrink-0">{icon}</span>}
          <span className="truncate">{displayLabel}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {selectedValues.length > 0 && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange([]);
              }}
              className="p-0.5 rounded hover:bg-indigo-200/60 dark:hover:bg-indigo-900/60 text-indigo-600 dark:text-indigo-300"
              title="Clear selection"
            >
              <X size={11} />
            </span>
          )}
          <ChevronDown
            size={13}
            className={`text-slate-400 transition-transform duration-150 ${
              isOpen ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>

      {isOpen &&
        menuPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: menuPos.top,
              left: menuPos.left,
              width: menuPos.width,
              transform: menuPos.openUpward ? "translateY(-100%)" : undefined,
              zIndex: 9999,
            }}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col"
          >
            {/* Keyword Search */}
            <div className="p-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="relative">
                <Search
                  size={13}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Select All / Clear Header */}
            <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-800/60 shrink-0">
              <button
                type="button"
                onClick={handleToggleAll}
                className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
              >
                <span
                  className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                    allSelected
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600"
                  }`}
                >
                  {allSelected && <Check size={10} />}
                </span>
                <span>{allSelected ? "Deselect All" : "Select All"}</span>
              </button>
              {selectedValues.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-[11px] font-bold text-rose-500 hover:text-rose-700 cursor-pointer"
                >
                  Clear ({selectedValues.length})
                </button>
              )}
            </div>

            {/* Options List */}
            <div
              style={{ maxHeight: Math.max(120, menuPos.maxHeight - 88) }}
              className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  No matching options
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isChecked = selectedValues.includes(opt.value);
                  return (
                    <label
                      key={opt.value}
                      className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                        isChecked
                          ? "bg-indigo-50/60 dark:bg-indigo-950/40"
                          : "hover:bg-slate-50 dark:hover:bg-slate-800/50"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleValue(opt.value)}
                        className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                          {opt.label}
                        </div>
                        {opt.description && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 italic truncate">
                            {opt.description}
                          </div>
                        )}
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
