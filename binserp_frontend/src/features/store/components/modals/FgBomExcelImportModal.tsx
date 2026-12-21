"use client";

import React, { useState, useRef } from "react";
import {
  X,
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  PlusCircle,
  RefreshCw,
} from "lucide-react";
import { getSessionAuthFlag } from "@/src/lib/session";
import { apiPost } from "@/src/lib/api";
import {
  downloadFgBomExcelTemplate,
  parseFgBomExcelFile,
  ParsedBomExcelResult,
  ParsedBomExcelRow,
} from "@/src/utils/fgBomExcelHelper";
import { ItemNameAndDescription } from "@/src/utils/itemDisplayHelper";

interface FgBomExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  rawMaterials: any[];
  boughtOuts: any[];
  fgItems: any[];
  parentFgId?: string;
  parentFgName?: string;
  existingBomCount: number;
  onImportComplete: (
    resolvedBomItems: any[],
    options: { mode: "append" | "replace"; mergeDuplicates: boolean; summary: any }
  ) => void;
}

export default function FgBomExcelImportModal({
  isOpen,
  onClose,
  rawMaterials,
  boughtOuts,
  fgItems,
  parentFgId,
  parentFgName,
  existingBomCount,
  onImportComplete,
}: FgBomExcelImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [parsing, setParsing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsedResult, setParsedResult] = useState<ParsedBomExcelResult | null>(null);
  const [filterTab, setFilterTab] = useState<"all" | "matched" | "new" | "invalid">("all");
  const [importMode, setImportMode] = useState<"append" | "replace">("append");
  const [mergeDuplicates, setMergeDuplicates] = useState<boolean>(true);

  if (!isOpen) return null;

  const resetState = () => {
    setFile(null);
    setParsedResult(null);
    setErrorMsg(null);
    setFilterTab("all");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const handleFileSelect = async (selectedFile: File | null) => {
    if (!selectedFile) return;
    setFile(selectedFile);
    setErrorMsg(null);
    setParsing(true);
    try {
      const result = await parseFgBomExcelFile(selectedFile, {
        rawMaterials,
        boughtOuts,
        fgItems,
        parentFgName,
      });
      if (result.allRows.length === 0) {
        setErrorMsg("The uploaded Excel file has no data rows. Please download the template and fill in BOM materials.");
        setParsedResult(null);
      } else {
        setParsedResult(result);
        setFilterTab(result.invalidRows.length > 0 && result.validRows.length === 0 ? "invalid" : "all");
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to parse Excel file. Please upload a valid .xlsx, .xls, or .csv file.");
      setParsedResult(null);
    } finally {
      setParsing(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedResult || parsedResult.validRows.length === 0) return;

    const token = typeof window !== "undefined" ? getSessionAuthFlag() : null;
    if (!token) {
      setErrorMsg("Session expired. Please sign in again.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const payloadRows = parsedResult.validRows.map((r) => ({
        rowNumber: r.rowNumber,
        itemType: r.itemType,
        itemName: r.itemName,
        quantity: r.quantity,
        unit: r.unit,
        description: r.description,
        category: r.category,
        hsnCode: r.hsnCode,
        secondaryUnit: r.secondaryUnit,
        conversionFactor: r.conversionFactor,
        fgType: r.fgType,
      }));

      const res = await apiPost(
        "/api/store/fg-item/bom-excel-resolve",
        {
          rows: payloadRows,
          parentFgId: parentFgId || "",
          parentFgName: parentFgName || "",
        },
        token
      );

      const resolvedItems = Array.isArray(res?.resolvedBomItems) ? res.resolvedBomItems : [];
      if (resolvedItems.length === 0) {
        setErrorMsg("No BOM items could be resolved from the uploaded file.");
        return;
      }

      onImportComplete(resolvedItems, {
        mode: importMode,
        mergeDuplicates,
        summary: res?.summary || {
          totalRows: resolvedItems.length,
          matchedCount: parsedResult.matchedRows.length,
          createdCount: parsedResult.newMasterRows.length,
        },
      });
      handleClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to import BOM materials from Excel.");
    } finally {
      setSubmitting(false);
    }
  };

  const visibleRows: ParsedBomExcelRow[] = parsedResult
    ? filterTab === "matched"
      ? parsedResult.matchedRows
      : filterTab === "new"
        ? parsedResult.newMasterRows
        : filterTab === "invalid"
          ? parsedResult.invalidRows
          : parsedResult.allRows
    : [];

  return (
    <div className="fixed inset-0 z-[220] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-5xl max-h-[92vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header (AGENTS.md Rule 8) */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
              <FileSpreadsheet size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 truncate">
                Import BOM Materials from Excel
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                Existing masters are linked automatically; missing RM / BO / FG masters are created for you.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-95"
            title="Close"
          >
            <X size={18} />
          </button>
        </div>

        {/* Pinned Error Banner */}
        {errorMsg && (
          <div className="px-6 pt-3 shrink-0">
            <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-xl flex items-start justify-between gap-2 text-rose-800 dark:text-rose-200 text-xs font-semibold">
              <div className="flex items-start gap-2">
                <AlertTriangle size={15} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-rose-500 hover:text-rose-700 p-0.5 rounded cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {/* Step 1: Template Download & File Upload */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-700/70 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  1. Download Template & Upload Sheet
                </span>
              </div>

              <button
                type="button"
                onClick={downloadFgBomExcelTemplate}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 rounded-xl transition-all cursor-pointer active:scale-95"
              >
                <Download size={14} />
                <span>Download Excel Template (.xlsx)</span>
              </button>
            </div>

            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) handleFileSelect(dropped);
              }}
              className="relative flex flex-col items-center justify-center gap-2 p-5 border-2 border-dashed border-slate-300 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 rounded-2xl bg-white dark:bg-slate-900/60 transition-colors text-center"
            >
              <Upload size={22} className="text-indigo-500" />
              <div className="text-xs sm:text-sm font-bold text-slate-700 dark:text-slate-200">
                {file ? file.name : "Drag & drop your BOM Excel file here, or click to browse"}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Supports <span className="font-semibold">.xlsx, .xls, .csv</span> • Required columns:{" "}
                <span className="font-semibold">Item Type (RM / BO / FG), Item Name, Quantity, Unit</span>
              </div>
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800 rounded-xl cursor-pointer transition-colors"
                >
                  {file ? "Choose Different File" : "Browse Excel File"}
                </button>
                {file && (
                  <button
                    type="button"
                    onClick={resetState}
                    className="px-3 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer transition-colors"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => handleFileSelect(e.target.files?.[0] || null)}
              />
            </div>
          </div>

          {parsing && (
            <div className="flex items-center justify-center gap-2 py-6 text-xs font-bold text-indigo-600 dark:text-indigo-400">
              <RefreshCw size={15} className="animate-spin" />
              <span>Parsing Excel & checking against Master records...</span>
            </div>
          )}

          {/* Step 2: Live Preview & Import Options */}
          {parsedResult && !parsing && (
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-700/70 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                  <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                    2. Review Master Matching Preview
                  </span>
                </div>

                {/* Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterTab("all")}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                      filterTab === "all"
                        ? "bg-indigo-600 text-white shadow-xs"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    All ({parsedResult.allRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("matched")}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                      filterTab === "matched"
                        ? "bg-emerald-600 text-white shadow-xs"
                        : "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                    }`}
                  >
                    Existing Master ({parsedResult.matchedRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterTab("new")}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                      filterTab === "new"
                        ? "bg-amber-600 text-white shadow-xs"
                        : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
                    }`}
                  >
                    Will Create Master ({parsedResult.newMasterRows.length})
                  </button>
                  {parsedResult.invalidRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterTab("invalid")}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                        filterTab === "invalid"
                          ? "bg-rose-600 text-white shadow-xs"
                          : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                      }`}
                    >
                      Invalid ({parsedResult.invalidRows.length})
                    </button>
                  )}
                </div>
              </div>

              {/* Append / Replace Selector when existing BOM has rows */}
              {existingBomCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center gap-3 text-xs">
                    <span className="font-bold text-slate-700 dark:text-slate-300">
                      Existing BOM ({existingBomCount} items):
                    </span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
                      <input
                        type="radio"
                        name="bomImportMode"
                        checked={importMode === "append"}
                        onChange={() => setImportMode("append")}
                        className="accent-indigo-600"
                      />
                      <span>Append to BOM</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
                      <input
                        type="radio"
                        name="bomImportMode"
                        checked={importMode === "replace"}
                        onChange={() => setImportMode("replace")}
                        className="accent-indigo-600"
                      />
                      <span>Replace Current BOM</span>
                    </label>
                  </div>

                  {importMode === "append" && (
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-slate-600 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={mergeDuplicates}
                        onChange={(e) => setMergeDuplicates(e.target.checked)}
                        className="accent-indigo-600 rounded"
                      />
                      <span>Merge quantities if item already exists in BOM</span>
                    </label>
                  )}
                </div>
              )}

              {/* Preview Table */}
              <div className="overflow-x-auto max-h-[320px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 z-10">
                    <tr>
                      <th className="px-3 py-2.5 w-12">Row</th>
                      <th className="px-3 py-2.5 w-28">Type</th>
                      <th className="px-3 py-2.5 min-w-[240px]">Item Name & Description</th>
                      <th className="px-3 py-2.5 w-28 text-right">Qty & Unit</th>
                      <th className="px-3 py-2.5 w-44">Master Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {visibleRows.map((row) => (
                      <tr
                        key={`bom-row-${row.rowNumber}`}
                        className={
                          row.matchStatus === "invalid"
                            ? "bg-rose-50/50 dark:bg-rose-950/20"
                            : row.matchStatus === "new"
                              ? "bg-amber-50/30 dark:bg-amber-950/10"
                              : ""
                        }
                      >
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400">#{row.rowNumber}</td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${
                              row.itemType === "RawMaterial"
                                ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800"
                                : row.itemType === "BoughtOut"
                                  ? "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                            }`}
                          >
                            {row.itemTypeLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <ItemNameAndDescription
                            name={row.matchedMaster?.name || row.itemName || "N/A"}
                            description={row.matchedMaster?.description || row.description || ""}
                            nameClassName="font-bold text-xs text-slate-900 dark:text-white"
                            descClassName="text-[11px] text-slate-500 dark:text-slate-400 italic mt-0.5 line-clamp-2"
                          />
                          {row.errors.length > 0 && (
                            <div className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 mt-1">
                              {row.errors.join(" • ")}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {row.quantity} {row.unit}
                          {row.secondaryUnit && row.conversionFactor && (
                            <div className="text-[10px] font-normal text-indigo-500">
                              1:{row.conversionFactor} {row.secondaryUnit}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {row.matchStatus === "matched" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                              <CheckCircle2 size={11} /> Existing Master
                            </span>
                          ) : row.matchStatus === "new" ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                              <PlusCircle size={11} /> Will Create {row.itemType === "RawMaterial" ? "RM" : row.itemType === "BoughtOut" ? "BO" : "FG"}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800">
                              <AlertTriangle size={11} /> Invalid
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer (AGENTS.md Rule 8) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
          <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            {parsedResult ? (
              <span>
                Ready to add <strong className="text-slate-800 dark:text-white">{parsedResult.validRows.length}</strong> valid item(s)
                {parsedResult.newMasterRows.length > 0 && (
                  <>
                    {" "}
                    (<strong className="text-amber-700 dark:text-amber-400">{parsedResult.newMasterRows.length} new master{parsedResult.newMasterRows.length === 1 ? "" : "s"}</strong> will be created)
                  </>
                )}
              </span>
            ) : (
              <span>Download the template, fill in your BOM items, and upload it above.</span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer active:scale-95"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!parsedResult || parsedResult.validRows.length === 0 || submitting}
              onClick={handleConfirmImport}
              className="px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 hover:shadow-lg hover:shadow-indigo-500/35 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? (
                <>
                  <RefreshCw size={15} className="animate-spin" />
                  <span>Creating Masters & Adding...</span>
                </>
              ) : (
                <>
                  <Sparkles size={15} />
                  <span>Confirm & Add to BOM</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
