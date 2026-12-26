import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import { 
    X, CheckCircle2, Calendar, FileText, Printer, Download, Clock, 
    Truck, Building2, ShieldCheck, ArrowRight, AlertCircle 
} from "lucide-react";
import { apiPost } from "@/src/lib/api";
import { 
    generateFrontendOrderAcknowledgementPDF, 
    downloadOrderAcknowledgementJsPDF 
} from "@/src/utils/generateOrderAcknowledgementPDF";
import { getCurrencySymbol } from "@/src/utils/currencyHelper";
import { getPoOaNumber } from "@/src/utils/oaHelper";

interface OrderAcknowledgementModalProps {
    isOpen: boolean;
    po: any;
    companyInfo?: any;
    token: string | null;
    onClose: () => void;
    onSuccess: (updatedPo: any) => void;
    onError: (msg: string) => void;
}

export default function OrderAcknowledgementModal({
    isOpen,
    po,
    companyInfo,
    token,
    onClose,
    onSuccess,
    onError
}: OrderAcknowledgementModalProps) {
    // Safe local YYYY-MM-DD formatter (avoids UTC off-by-one shifts & RangeError on invalid dates)
    const toSafeDateInputValue = useCallback((raw: any): string => {
        if (!raw) return "";
        if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
            return raw.trim();
        }
        const d = new Date(raw);
        if (isNaN(d.getTime())) return "";
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, "0");
        const dd = String(d.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }, []);

    // Helper to calculate default date (+14 days from PO date or today)
    const getDefaultCommitDate = useCallback((daysAhead: number = 14, basePo: any = po) => {
        const parsedBase = basePo?.date ? new Date(basePo.date) : new Date();
        const baseDate = isNaN(parsedBase.getTime()) ? new Date() : parsedBase;
        const future = new Date(baseDate.getTime() + daysAhead * 24 * 60 * 60 * 1000);
        return toSafeDateInputValue(future);
    }, [po, toSafeDateInputValue]);

    const getRowKey = (item: any, idx: number): string => {
        return item?._id ? String(item._id) : `item-${idx}`;
    };

    // Always declare hooks unconditionally BEFORE any early return (React Rules of Hooks)
    const [globalDispatchDate, setGlobalDispatchDate] = useState<string>("");
    const [itemsCommitments, setItemsCommitments] = useState<{ [key: string]: string }>({});
    const [acknowledgementRemarks, setAcknowledgementRemarks] = useState<string>("");
    const [submitting, setSubmitting] = useState(false);

    // Initialize ONCE per modal open / PO ID so background refreshes never wipe the user's selected dates
    useEffect(() => {
        if (!isOpen || !po) return;

        setAcknowledgementRemarks(po.acknowledgementRemarks || "");
        const existingGlobal = toSafeDateInputValue(po.committedDispatchDate);
        setGlobalDispatchDate(existingGlobal || getDefaultCommitDate(14, po));

        if (Array.isArray(po.items)) {
            const initialMap: { [key: string]: string } = {};
            po.items.forEach((item: any, idx: number) => {
                const key = getRowKey(item, idx);
                initialMap[key] = toSafeDateInputValue(item.committedDeliveryDate);
            });
            setItemsCommitments(initialMap);
        } else {
            setItemsCommitments({});
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, po?._id]);

    if (!isOpen || !po) return null;

    const openNativeDatePicker = (e: React.MouseEvent<HTMLInputElement>) => {
        try {
            const inputEl = e.currentTarget as HTMLInputElement & { showPicker?: () => void };
            if (typeof inputEl.showPicker === "function") {
                inputEl.showPicker();
            }
        } catch {
            // Browser may ignore showPicker if already open or unsupported; native click still works
        }
    };

    const handleItemDateChange = (key: string, dateVal: string) => {
        setItemsCommitments(prev => ({
            ...prev,
            [key]: dateVal
        }));
    };

    const handleQuickShortcut = (days: number) => {
        const newDate = getDefaultCommitDate(days, po);
        setGlobalDispatchDate(newDate);
    };

    const handleSaveAndAccept = async (triggerPrint: boolean = false) => {
        setSubmitting(true);
        try {
            // Build items payload
            const updatedItems = (po.items || []).map((item: any, idx: number) => {
                const key = getRowKey(item, idx);
                const itemSpecificDate = itemsCommitments[key];
                return {
                    _id: item._id,
                    fgItem: item.fgItem?._id || item.fgItem,
                    productName: item.productName || item.fgItem?.name,
                    committedDeliveryDate: itemSpecificDate || globalDispatchDate
                };
            });

            const oaNum = getPoOaNumber(po);

            const payload = {
                committedDispatchDate: globalDispatchDate,
                acknowledgementRemarks: acknowledgementRemarks,
                items: updatedItems,
                acknowledgementNumber: oaNum
            };

            const res = await apiPost(`/api/sales/incoming-po/${po._id}/acknowledge`, payload, token);
            const updatedPo = res.incomingPO || res.data || res;

            onSuccess(updatedPo);

            if (triggerPrint) {
                generateFrontendOrderAcknowledgementPDF({ po: updatedPo, companyInfo });
            }

            onClose();
        } catch (err: any) {
            console.error("Save OA Error:", err);
            onError(err.message || "Failed to save Order Acknowledgement");
        } finally {
            setSubmitting(false);
        }
    };

    const handleDirectPrintPreview = () => {
        // Construct preview PO with active modal dates and modern OA number
        const previewPo = {
            ...po,
            acknowledgementNumber: getPoOaNumber(po),
            committedDispatchDate: globalDispatchDate,
            acknowledgementRemarks: acknowledgementRemarks,
            acknowledgementDate: po.acknowledgementDate || new Date(),
            items: (po.items || []).map((item: any, idx: number) => {
                const key = getRowKey(item, idx);
                const itemSpecificDate = itemsCommitments[key];
                return {
                    ...item,
                    committedDeliveryDate: itemSpecificDate || globalDispatchDate
                };
            })
        };
        generateFrontendOrderAcknowledgementPDF({ po: previewPo, companyInfo });
    };

    const modalContent = (
        <div
            className="fixed inset-0 z-[220] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-slate-950/75 backdrop-blur-xs"
            onClick={(e) => e.stopPropagation()}
        >
            <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-[98vw] xl:max-w-6xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh]">
                
                {/* Header */}
                <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-white flex justify-between items-center flex-shrink-0 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-950/60 rounded-2xl flex items-center justify-center border border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 shrink-0">
                            <FileText size={20} />
                        </div>
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-base sm:text-lg font-black tracking-tight truncate">Order Acknowledgement & Acceptance (OA)</h2>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                    Commitment Scheduler
                                </span>
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                Customer PO: <strong className="font-mono text-indigo-600 dark:text-indigo-400">{po.poNumber}</strong> &nbsp;|&nbsp; Buyer: <strong className="text-slate-800 dark:text-slate-200">{po.customerName || po.customer?.name || 'Customer'}</strong> &nbsp;|&nbsp; OA #: <strong className="font-mono text-emerald-600 dark:text-emerald-400">{getPoOaNumber(po)}</strong>
                            </p>
                        </div>
                    </div>
                    <button 
                        type="button"
                        onClick={onClose} 
                        className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 ml-2"
                        title="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Body Content */}
                <div className="p-3.5 sm:p-6 overflow-y-auto flex-1 space-y-4 sm:space-y-6">
                    
                    {/* 1. Global Promised Dispatch Date & Quick Shortcuts */}
                    <div className="bg-gradient-to-r from-blue-50/70 via-indigo-50/50 to-blue-50/70 dark:from-slate-800/80 dark:via-indigo-950/30 dark:to-slate-800/80 p-5 rounded-2xl border border-blue-200 dark:border-blue-900/50 space-y-3">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                            <div>
                                <label className="block text-xs font-extrabold text-blue-900 dark:text-blue-200 uppercase tracking-wider">
                                    Overall PO Committed Dispatch Date *
                                </label>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    Standard promised delivery date for all items (individual items can override this below).
                                </p>
                            </div>

                            <div className="flex items-center gap-2">
                                <input
                                    type="date"
                                    value={globalDispatchDate}
                                    onClick={openNativeDatePicker}
                                    onChange={(e) => setGlobalDispatchDate(e.target.value)}
                                    className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 rounded-xl text-xs font-bold text-blue-900 dark:text-blue-200 outline-none focus:ring-2 focus:ring-blue-500/20 shadow-sm cursor-pointer"
                                />
                            </div>
                        </div>

                        {/* Quick Shortcut Buttons */}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mr-1">Quick Commit:</span>
                            {[
                                { label: "+7 Days (1 Week)", days: 7 },
                                { label: "+14 Days (2 Weeks)", days: 14 },
                                { label: "+21 Days (3 Weeks)", days: 21 },
                                { label: "+30 Days (1 Month)", days: 30 }
                            ].map((btn) => (
                                <button
                                    key={btn.days}
                                    type="button"
                                    onClick={() => handleQuickShortcut(btn.days)}
                                    className="px-2.5 py-1 bg-white dark:bg-slate-900 hover:bg-blue-100 dark:hover:bg-blue-950/80 text-blue-700 dark:text-blue-300 text-[11px] font-bold rounded-lg border border-blue-200 dark:border-blue-800 transition-colors shadow-2xs"
                                >
                                    {btn.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* 2. Line Items Commitment Scheduler Table */}
                    <div className="space-y-3">
                        <div className="flex justify-between items-center">
                            <div>
                                <h3 className="text-xs font-extrabold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                                    Item-Wise Commitment Schedule
                                </h3>
                                <p className="text-[11px] text-slate-500">
                                    Individual item dates are <strong>optional</strong>. If left blank, the item automatically adopts the overall committed dispatch date.
                                </p>
                            </div>
                        </div>

                        <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[10px]">
                                    <tr>
                                        <th className="p-3.5 text-center w-10">#</th>
                                        <th className="p-3.5">Item Name & Description</th>
                                        <th className="p-3.5 text-center">Ordered Qty</th>
                                        <th className="p-3.5 text-right">Unit Rate ({po.currency || 'INR'})</th>
                                        <th className="p-3.5 text-center">Requested Date</th>
                                        <th className="p-3.5 text-center w-56">Committed Dispatch Date</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                                    {(po.items || []).map((item: any, idx: number) => {
                                        const key = getRowKey(item, idx);
                                        const itemVal = itemsCommitments[key] || "";
                                        const pName = item.productName || item.fgItem?.name || 'Product Item';
                                        const pDesc = item.description || item.fgItem?.description || item.fgItem?.descriptions || '';
                                        const qty = Number(item.quantity || 1);
                                        const rate = Number(item.rate || 0);
                                        const reqDate = item.expectedDeliveryDate ? new Date(item.expectedDeliveryDate).toLocaleDateString('en-GB') : '-';

                                        return (
                                            <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                                                <td className="p-3.5 text-center font-bold text-slate-400">{idx + 1}</td>
                                                <td className="p-3.5">
                                                    <div className="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-200">
                                                        {pName}
                                                    </div>
                                                    {pDesc && (
                                                        <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                                            {pDesc}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="p-3.5 text-center font-bold text-blue-600 dark:text-blue-400">
                                                    {qty} {item.unit || 'PCS'}
                                                </td>
                                                <td className="p-3.5 text-right font-mono font-bold text-slate-700 dark:text-slate-300">
                                                    {getCurrencySymbol(po.currency)}{rate.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-3.5 text-center text-slate-500 font-medium">
                                                    {reqDate}
                                                </td>
                                                <td className="p-3.5">
                                                    <div className="flex items-center gap-1.5 justify-center">
                                                        <input
                                                            type="date"
                                                            value={itemVal}
                                                            onClick={openNativeDatePicker}
                                                            onChange={(e) => handleItemDateChange(key, e.target.value)}
                                                            placeholder="Use Global Date"
                                                            className={`px-3 py-1.5 rounded-xl border text-xs font-bold outline-none transition-all cursor-pointer ${
                                                                itemVal 
                                                                    ? "border-indigo-400 bg-indigo-50/60 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-extrabold" 
                                                                    : "border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-500 font-normal"
                                                            }`}
                                                        />
                                                        {itemVal && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleItemDateChange(key, "")}
                                                                title="Reset to default global date"
                                                                className="text-[10px] text-rose-500 hover:underline font-bold px-1"
                                                            >
                                                                Reset
                                                            </button>
                                                        )}
                                                    </div>
                                                    <span className="block text-[9px] text-center text-slate-400 mt-0.5">
                                                        {itemVal ? "Item-specific commitment" : `Inherits: ${globalDispatchDate || 'Global Date'}`}
                                                    </span>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* 3. Acceptance Remarks & Notes */}
                    <div className="space-y-2">
                        <div className="flex justify-between items-center">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                                Order Acceptance Remarks & Notes <span className="text-slate-400 font-normal">(Optional - Printed on OA Document)</span>
                            </label>
                            {acknowledgementRemarks && (
                                <button
                                    type="button"
                                    onClick={() => setAcknowledgementRemarks("")}
                                    className="text-[10px] font-bold text-rose-500 hover:text-rose-700 hover:underline"
                                >
                                    Clear
                                </button>
                            )}
                        </div>
                        <textarea
                            rows={3}
                            value={acknowledgementRemarks}
                            onChange={(e) => setAcknowledgementRemarks(e.target.value)}
                            placeholder="Optional: Add commercial acceptance remarks, inspection guidelines, or customer delivery conditions..."
                            className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-2xl text-xs font-medium text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
                        />
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider mr-1">Quick Templates:</span>
                            <button
                                type="button"
                                onClick={() => setAcknowledgementRemarks("We acknowledge and accept your order. Delivery will be executed strictly as per committed dates.")}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-medium rounded-lg transition-colors cursor-pointer"
                            >
                                + Standard Acceptance
                            </button>
                            <button
                                type="button"
                                onClick={() => setAcknowledgementRemarks("Material dispatch is subject to raw material inspection & force majeure conditions.")}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-medium rounded-lg transition-colors cursor-pointer"
                            >
                                + Inspection Terms
                            </button>
                            <button
                                type="button"
                                onClick={() => setAcknowledgementRemarks("Partial dispatches permitted against advance intimation.")}
                                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-[10px] font-medium rounded-lg transition-colors cursor-pointer"
                            >
                                + Partial Dispatch
                            </button>
                        </div>
                    </div>

                </div>

                {/* Footer Controls */}
                <div className="p-4 sm:p-5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row justify-between items-center gap-3 flex-shrink-0">
                    <div className="flex items-center gap-2 w-full sm:w-auto justify-start">
                        <button
                            type="button"
                            onClick={handleDirectPrintPreview}
                            className="px-4 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 rounded-xl text-slate-700 dark:text-slate-300 font-bold text-xs transition-colors inline-flex items-center gap-1.5 shadow-2xs"
                        >
                            <Printer size={14} /> Preview Printable OA
                        </button>
                    </div>

                    <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                        <button 
                            type="button" 
                            onClick={onClose} 
                            className="px-5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 font-semibold text-xs hover:bg-slate-100 transition-colors"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={() => handleSaveAndAccept(true)}
                            disabled={submitting}
                            className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs rounded-xl transition-all shadow-md shadow-blue-600/20 flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <CheckCircle2 size={15} />
                            {submitting ? 'Accepting...' : 'Accept PO & Print OA Document'}
                        </button>
                    </div>
                </div>

            </div>
        </div>
    );

    return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
}
