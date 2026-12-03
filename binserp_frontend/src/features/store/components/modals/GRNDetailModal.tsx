import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useRef, useEffect } from 'react';
import { X, Download, FileText, Camera, IndianRupee, ArrowLeft, ChevronLeft, ChevronRight, Clock, Lock, ShieldCheck } from 'lucide-react';
import { generateFrontendGrnPDF } from '@/src/utils/frontendPdfHelper';
import { API_BASE_URL } from '@/src/utils/config';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { resolveGrnLineItemDisplay } from '@/src/utils/dualUomHelper';

interface GRNDetailModalProps {
    grn: any;
    isOpen: boolean;
    onClose: () => void;
}

export default function GRNDetailModal({ grn, isOpen, onClose }: GRNDetailModalProps) {
    const [viewingPhotos, setViewingPhotos] = useState<string[] | null>(null);
    const scrollContainerRef = useRef<HTMLDivElement>(null);
    const [companyInfo, setCompanyInfo] = useState<any>(null);

    // Live ticking timer for 24h window
    const [nowTime, setNowTime] = useState(Date.now());
    useEffect(() => {
        if (!isOpen) return;
        const timer = setInterval(() => setNowTime(Date.now()), 1000);
        return () => clearInterval(timer);
    }, [isOpen]);

    // Fetch company details for PDF printing
    useEffect(() => {
        if (!isOpen) return;
        try {
            const cached = localStorage.getItem("storeCompanyInfo") || localStorage.getItem("companyInfo");
            if (cached) setCompanyInfo(JSON.parse(cached));
        } catch (e) {}

        const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
        if (token) {
            fetch(`${API_BASE_URL}/api/store/company-info`, {
                headers: { 'Authorization': `Bearer ${token}` }
            })
            .then(res => res.json())
            .then(data => {
                if (data && (data.companyName || data.name)) {
                    setCompanyInfo(data);
                    try { localStorage.setItem("storeCompanyInfo", JSON.stringify(data)); } catch (e) {}
                }
            })
            .catch(() => {});
        }
    }, [isOpen]);

    if (!isOpen || !grn) return null;

    const { getPolicyHours } = useTimeLockPolicy();

    const getRemainingEditSeconds = (createdAt: string | Date | undefined) => {
        if (!createdAt) return 0;
        const policyHours = getPolicyHours('grn');
        if (policyHours === -1) return Infinity;
        if (policyHours <= 0) return 0;
        const created = new Date(createdAt).getTime();
        if (isNaN(created)) return 0;
        const elapsed = Math.floor((nowTime - created) / 1000);
        const limit = policyHours * 3600;
        return Math.max(0, limit - elapsed);
    };

    const isEditAllowed = (createdAt: string | Date | undefined) => {
        const policyHours = getPolicyHours('grn');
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

    const remainingSecs = getRemainingEditSeconds(grn.createdAt || grn.date);
    const isWithinLimit = isEditAllowed(grn.createdAt || grn.date);

    const getItemAmount = (item: any) => {
        const disp = resolveGrnLineItemDisplay(item);
        return disp.lineAmount;
    };

    const itemsSubtotal = grn.items?.reduce((sum: number, item: any) => {
        return sum + getItemAmount(item);
    }, 0) || 0;

    const grnTaxRate = Number(grn.taxRate) || 0;
    const isTransportationTaxable = grn.isTransportationTaxable === true || grn.isTransportationTaxable === 'true';
    const transportationTaxRate = grn.transportationTaxRate !== undefined ? Number(grn.transportationTaxRate) : (isTransportationTaxable ? grnTaxRate : 0);
    const transportationTaxAmount = grn.transportationTaxAmount !== undefined ? Number(grn.transportationTaxAmount) : (isTransportationTaxable ? Number(((Number(grn.transportationCharges || 0) * transportationTaxRate) / 100).toFixed(2)) : 0);

    const isPackingTaxable = grn.isPackingTaxable === true || grn.isPackingTaxable === 'true';
    const packingTaxRate = grn.packingTaxRate !== undefined ? Number(grn.packingTaxRate) : (isPackingTaxable ? grnTaxRate : 0);
    const packingTaxAmount = grn.packingTaxAmount !== undefined ? Number(grn.packingTaxAmount) : (isPackingTaxable ? Number(((Number(grn.packingCharges || 0) * packingTaxRate) / 100).toFixed(2)) : 0);

    const roundOff = grn.roundOff !== undefined ? Number(grn.roundOff) : 0;
    const isRoundOff = grn.isRoundOff !== undefined ? Boolean(grn.isRoundOff) : (roundOff !== 0);

    const itemsTaxTotal = grn.items?.reduce((sum: number, it: any) => {
        const itemTaxRate = it.taxRate !== undefined && it.taxRate !== null && !isNaN(Number(it.taxRate))
            ? Number(it.taxRate)
            : grnTaxRate;
        const itemTaxAmount = it.taxAmount !== undefined && it.taxAmount !== null && !isNaN(Number(it.taxAmount))
            ? Number(it.taxAmount)
            : Number(((getItemAmount(it) * itemTaxRate) / 100).toFixed(2));
        return sum + itemTaxAmount;
    }, 0) || 0;

    const transportationCharges = Number(grn.transportationCharges) || 0;
    const packingCharges = Number(grn.packingCharges) || 0;
    const totalTax = Number(grn.taxAmount) || Number((itemsTaxTotal + transportationTaxAmount + packingTaxAmount).toFixed(2));
    const hasAnyTax = grnTaxRate > 0 || itemsTaxTotal > 0 || totalTax > 0;
    const grandTotal = grn.totalAmount ? Number(grn.totalAmount) : (itemsSubtotal + totalTax + transportationCharges + packingCharges + (isRoundOff ? roundOff : 0));

    const scroll = (direction: 'left' | 'right') => {
        if (scrollContainerRef.current) {
            const { current } = scrollContainerRef;
            const scrollAmount = current.clientWidth;
            current.scrollBy({ left: direction === 'left' ? -scrollAmount : scrollAmount, behavior: 'smooth' });
        }
    };

    const handleDownloadGRN = () => {
        generateFrontendGrnPDF({ grn, companyInfo });
    };

    return (
        <>
            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
                <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                    {/* Header */}
                    <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 text-white px-6 py-4 flex justify-between items-center">
                        <div className="flex items-center gap-3">
                            <div>
                                <h2 className="text-2xl font-bold">GRN Details</h2>
                                <p className="text-indigo-100 text-sm font-mono">{grn.grnNumber}</p>
                            </div>
                            {isWithinLimit ? (
                                remainingSecs === Infinity ? (
                                    <span className="px-2.5 py-1 bg-emerald-400/20 text-emerald-100 rounded-lg font-mono text-xs font-bold border border-emerald-300/40 inline-flex items-center gap-1.5 ml-2">
                                        <ShieldCheck size={13} className="text-emerald-300" />
                                        Unlimited Window
                                    </span>
                                ) : (
                                    <span className="px-2.5 py-1 bg-amber-400/20 text-amber-100 rounded-lg font-mono text-xs font-bold border border-amber-300/40 inline-flex items-center gap-1.5 ml-2">
                                        <Clock size={13} className="text-amber-300 animate-pulse" />
                                        {formatRemainingTime(remainingSecs)} left to edit/delete
                                    </span>
                                )
                            ) : (
                                <span className="px-2.5 py-1 bg-white/10 text-indigo-100 rounded-lg font-mono text-xs font-semibold inline-flex items-center gap-1.5 ml-2 opacity-80" title={`Locked (${getPolicyHours('grn')}h limit)`}>
                                    <Lock size={13} /> Window Locked
                                </span>
                            )}
                        </div>
                        <button
                            onClick={onClose}
                            className="p-2 hover:bg-indigo-500 rounded-lg transition-colors"
                        >
                            <X size={24} />
                        </button>
                    </div>

                    {/* Content */}
                    <div className="flex-1 overflow-y-auto p-6">
                        {/* Basic Info Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
                            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Receipt Date</label>
                                <p className="text-base font-medium text-gray-900 dark:text-gray-100">{new Date(grn.date).toLocaleDateString()}</p>
                            </div>
                            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Created Date & Time</label>
                                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 font-mono">
                                    {grn.createdAt ? new Date(grn.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-'}
                                </p>
                            </div>
                            {grn.updatedAt && (new Date(grn.updatedAt).getTime() - new Date(grn.createdAt || grn.date).getTime() > 60000) && (
                                <div className="bg-amber-50 dark:bg-amber-950/40 p-4 rounded-xl border border-amber-200 dark:border-amber-800">
                                    <label className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase">Last Edited At</label>
                                    <p className="text-sm font-bold text-amber-900 dark:text-amber-200 font-mono">
                                        {new Date(grn.updatedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}
                                    </p>
                                </div>
                            )}
                            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                <label className="text-xs font-semibold text-gray-500 uppercase">Supplier / Source</label>
                                <p className="text-base font-medium text-gray-900 dark:text-gray-100">{grn.supplierName || grn.supplier?.name || 'N/A'}</p>
                            </div>
                            <div className="bg-indigo-50/80 dark:bg-indigo-950/40 p-4 rounded-xl border border-indigo-100 dark:border-indigo-900/60">
                                <label className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider">GRN Done By (Received By)</label>
                                <p className="text-base font-bold text-indigo-900 dark:text-indigo-200">
                                    {grn.receivedBy?.name || grn.receivedBy?.username || grn.receivedBy || 'Store Admin'}
                                </p>
                            </div>
                            {(grn.poNumber || grn.purchaseOrder?.poNumber || (grn.poReference && !grn.invoiceNumber)) && (
                                <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                    <label className="text-xs font-semibold text-gray-500 uppercase">PO Number</label>
                                    <p className="text-base font-medium text-gray-900 dark:text-gray-100 font-mono">
                                        {grn.poNumber || grn.purchaseOrder?.poNumber || grn.poReference}
                                    </p>
                                </div>
                            )}
                            {(grn.invoiceNumber || grn.invoiceNo || (grn.poReference && grn.poReference !== grn.poNumber)) && (
                                <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                    <label className="text-xs font-semibold text-gray-500 uppercase">Invoice Number</label>
                                    <p className="text-base font-medium text-gray-900 dark:text-gray-100 font-mono">
                                        {grn.invoiceNumber || grn.invoiceNo || grn.poReference}
                                    </p>
                                </div>
                            )}
                            {grn.mrpNumber && (
                                <div className="bg-purple-50 dark:bg-purple-950/40 p-4 rounded-xl border border-purple-100 dark:border-purple-900/60">
                                    <label className="text-xs font-bold text-purple-700 dark:text-purple-300 uppercase">MRP Plan Link</label>
                                    <p className="text-base font-bold text-purple-900 dark:text-purple-200 font-mono">MRP #{grn.mrpNumber}</p>
                                </div>
                            )}
                            <div className="bg-gray-50 dark:bg-gray-800 p-4 rounded-xl border border-gray-100 dark:border-gray-700">
                                <label className="text-xs font-semibold text-gray-500 uppercase">QC Status</label>
                                <div>
                                    <span className={`inline-block px-3 py-1 rounded-full text-xs font-bold ${grn.qcStatus === 'Completed' ? 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300' :
                                        grn.qcStatus === 'Pending' ? 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300' :
                                            grn.qcStatus === 'Partial' ? 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300' :
                                                'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300'
                                        }`}>
                                        {grn.qcStatus || 'N/A'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        {/* Files Section */}
                        {(grn.pdf || (grn.photos && grn.photos.length > 0)) && (
                            <div className="mb-6 p-4 bg-blue-50 rounded-lg border border-blue-200">
                                <h3 className="text-sm font-semibold text-blue-900 mb-3">Attached Files</h3>
                                <div className="flex flex-wrap gap-3">
                                    {grn.pdf && (
                                        <a
                                            href={grn.pdf}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                                        >
                                            <FileText size={16} />
                                            <span className="text-sm font-medium">View PDF</span>
                                        </a>
                                    )}
                                    {grn.photos && grn.photos.length > 0 && (
                                        <button
                                            onClick={() => setViewingPhotos(grn.photos)}
                                            className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                                        >
                                            <Camera size={16} />
                                            <span className="text-sm font-medium">View Photos ({grn.photos.length})</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Materials Section */}
                        <div className="mb-6">
                            <h3 className="text-lg font-semibold text-gray-900 mb-4">Materials</h3>

                            {/* Desktop Table */}
                            <div className="hidden md:block overflow-x-auto border border-gray-200 rounded-lg">
                                <table className="w-full">
                                    <thead className="bg-gray-50 border-b border-gray-200">
                                        <tr>
                                            <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">#</th>
                                            <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Material</th>
                                            <th className="px-4 py-3 text-center text-xs font-semibold text-gray-700 uppercase">HSN/SAC</th>
                                            <th className="px-4 py-3 text-center text-xs font-semibold text-gray-700 uppercase">Rcv</th>
                                            <th className="px-4 py-3 text-center text-xs font-semibold text-gray-700 uppercase">Acc</th>
                                            <th className="px-4 py-3 text-center text-xs font-semibold text-gray-700 uppercase">Rej</th>
                                            <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Unit</th>
                                            <th className="px-4 py-3 text-right text-xs font-semibold text-gray-700 uppercase">Rate (₹)</th>
                                            {hasAnyTax && (
                                                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-700 uppercase">GST %</th>
                                            )}
                                            <th className="px-4 py-3 text-right text-xs font-semibold text-gray-700 uppercase">Amount (₹)</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200">
                                        {grn.items?.map((item: any, index: number) => {
                                            const disp = resolveGrnLineItemDisplay(item);
                                            const desc = item.description || item.descriptions || (typeof item.material === 'object' ? (item.material?.descriptions || item.material?.description) : '');
                                            const hsn = item.hsnCode || item.material?.hsnCode || item.material?.hsn || item.fgItem?.hsnCode || item.fgItem?.hsn || '-';
                                            const itemTaxRate = item.taxRate !== undefined && item.taxRate !== null && !isNaN(Number(item.taxRate))
                                                ? Number(item.taxRate)
                                                : grnTaxRate;
                                            const itemTaxAmount = item.taxAmount !== undefined && item.taxAmount !== null && !isNaN(Number(item.taxAmount))
                                                ? Number(item.taxAmount)
                                                : Number(((disp.lineAmount * itemTaxRate) / 100).toFixed(2));

                                            return (
                                                <tr key={index} className="hover:bg-gray-50">
                                                    <td className="px-4 py-3 text-sm text-gray-900">{index + 1}</td>
                                                    <td className="px-4 py-3 text-sm font-medium text-gray-900">
                                                        <div>{item.materialName || 'N/A'}</div>
                                                        {desc && (
                                                            <div className="text-xs text-gray-500 font-normal italic mt-0.5">
                                                                📝 {desc}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-gray-600 text-center font-mono text-xs">
                                                        {hsn}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-gray-900 text-center font-mono">
                                                        <div className="font-bold">{disp.displayQty} {disp.displayUnit}</div>
                                                        {disp.hasSecondaryUnit && (
                                                            <div className="text-[11px] text-indigo-600 font-medium">
                                                                (≈ {disp.isSecondary ? `${disp.baseQty} ${disp.baseUnit}` : `${disp.secondaryQty} ${disp.secondaryUnit}`})
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-green-600 font-medium text-center font-mono">
                                                        <div className="font-bold">{disp.displayAcceptedQty} {disp.displayUnit}</div>
                                                        {disp.hasSecondaryUnit && (
                                                            <div className="text-[11px] text-green-700 font-medium">
                                                                (≈ {disp.isSecondary ? `${disp.baseAcceptedQty} ${disp.baseUnit}` : `${disp.secondaryAcceptedQty} ${disp.secondaryUnit}`})
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-red-600 font-bold text-center font-mono">
                                                        <div>{disp.displayRejectedQty > 0 ? `${disp.displayRejectedQty} ${disp.displayUnit}` : '-'}</div>
                                                        {disp.hasSecondaryUnit && disp.displayRejectedQty > 0 && (
                                                            <div className="text-[11px] text-red-700 font-medium">
                                                                (≈ {disp.isSecondary ? `${disp.baseRejectedQty} ${disp.baseUnit}` : `${disp.secondaryRejectedQty} ${disp.secondaryUnit}`})
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-gray-600">
                                                        <div className="font-bold">{disp.displayUnit}</div>
                                                        {disp.hasSecondaryUnit && (
                                                            <div className="text-[10px] text-indigo-600 font-medium">
                                                                1 {disp.baseUnit} = {disp.conversionFactor} {disp.secondaryUnit}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3 text-sm text-gray-900 text-right font-mono">
                                                        <div className="font-bold">₹{disp.displayRate.toFixed(2)}</div>
                                                        <div className="text-[10px] text-gray-400 font-sans">/ {disp.displayUnit}</div>
                                                        {disp.hasSecondaryUnit && disp.conversionFactor > 0 && disp.displayRate > 0 && (
                                                            <div className="text-[9.5px] text-indigo-600 font-medium">
                                                                {disp.isSecondary
                                                                    ? `(Eq: ₹${(disp.displayRate * disp.conversionFactor).toFixed(2)} / ${disp.baseUnit})`
                                                                    : `(Eq: ₹${(disp.displayRate / disp.conversionFactor).toFixed(2)} / ${disp.secondaryUnit})`
                                                                }
                                                            </div>
                                                        )}
                                                    </td>
                                                    {hasAnyTax && (
                                                        <td className="px-4 py-3 text-sm text-center font-mono">
                                                            <div className="font-bold text-indigo-600 dark:text-indigo-400">
                                                                {itemTaxRate > 0 ? `${itemTaxRate}%` : '0%'}
                                                            </div>
                                                            {itemTaxAmount > 0 && (
                                                                <div className="text-[10px] text-indigo-500 font-sans">
                                                                    (+₹{itemTaxAmount.toFixed(2)})
                                                                </div>
                                                            )}
                                                        </td>
                                                    )}
                                                    <td className="px-4 py-3 text-sm font-semibold text-gray-900 text-right font-mono">₹{disp.lineAmount.toFixed(2)}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                    <tfoot className="bg-green-50/60 border-t-2 border-green-200">
                                        <tr>
                                            <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-2.5 text-right text-xs font-semibold text-gray-600">
                                                Items Subtotal:
                                            </td>
                                            <td colSpan={2} className="px-4 py-2.5 text-right text-sm font-semibold text-gray-800">
                                                ₹{itemsSubtotal.toFixed(2)}
                                            </td>
                                        </tr>
                                        {itemsTaxTotal > 0 && (
                                            <tr>
                                                <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-1.5 text-right text-xs font-semibold text-indigo-600">
                                                    Items GST Amount:
                                                </td>
                                                <td colSpan={2} className="px-4 py-1.5 text-right text-sm font-semibold text-indigo-700">
                                                    + ₹{itemsTaxTotal.toFixed(2)}
                                                </td>
                                            </tr>
                                        )}
                                        {transportationCharges > 0 && (
                                            <tr>
                                                <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-1.5 text-right text-xs font-semibold text-blue-600">
                                                    Transportation Charges:
                                                    {isTransportationTaxable ? (
                                                        <span className="text-[11px] font-normal text-blue-800 ml-1.5">
                                                            (+{transportationTaxRate}% GST: ₹{transportationTaxAmount.toFixed(2)})
                                                        </span>
                                                    ) : (
                                                        <span className="text-[11px] font-normal text-slate-500 ml-1.5">(Exempt / No Tax)</span>
                                                    )}
                                                </td>
                                                <td colSpan={2} className="px-4 py-1.5 text-right text-sm font-semibold text-blue-700">
                                                    + ₹{transportationCharges.toFixed(2)}
                                                </td>
                                            </tr>
                                        )}
                                        {packingCharges > 0 && (
                                            <tr>
                                                <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-1.5 text-right text-xs font-semibold text-amber-600">
                                                    Packing Charges:
                                                    {isPackingTaxable ? (
                                                        <span className="text-[11px] font-normal text-amber-800 ml-1.5">
                                                            (+{packingTaxRate}% GST: ₹{packingTaxAmount.toFixed(2)})
                                                        </span>
                                                    ) : (
                                                        <span className="text-[11px] font-normal text-slate-500 ml-1.5">(Exempt / No Tax)</span>
                                                    )}
                                                </td>
                                                <td colSpan={2} className="px-4 py-1.5 text-right text-sm font-semibold text-amber-700">
                                                    + ₹{packingCharges.toFixed(2)}
                                                </td>
                                            </tr>
                                        )}
                                        {(isTransportationTaxable || isPackingTaxable) && totalTax > 0 && (
                                            <tr>
                                                <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-1.5 text-right text-xs font-semibold text-indigo-800">
                                                    Total GST (Items + Charges):
                                                </td>
                                                <td colSpan={2} className="px-4 py-1.5 text-right text-sm font-semibold text-indigo-800">
                                                    + ₹{totalTax.toFixed(2)}
                                                </td>
                                            </tr>
                                        )}
                                        {isRoundOff && roundOff !== 0 && (
                                            <tr>
                                                <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-1.5 text-right text-xs font-semibold text-emerald-600">
                                                    Round Off:
                                                </td>
                                                <td colSpan={2} className="px-4 py-1.5 text-right text-sm font-semibold text-emerald-700">
                                                    {roundOff >= 0 ? '+' : ''}₹{roundOff.toFixed(2)}
                                                </td>
                                            </tr>
                                        )}
                                        <tr className="border-t border-green-200 bg-green-100/70">
                                            <td colSpan={hasAnyTax ? 8 : 7} className="px-4 py-3.5 text-right text-base font-bold text-gray-900">
                                                Grand Total Amount:
                                            </td>
                                            <td colSpan={2} className="px-4 py-3.5 text-right">
                                                <div className="flex items-center justify-end gap-1.5 text-lg font-bold text-green-800">
                                                    <IndianRupee size={20} />
                                                    <span>₹{grandTotal.toFixed(2)}</span>
                                                </div>
                                            </td>
                                        </tr>
                                    </tfoot>
                                </table>
                            </div>

                            {/* Mobile Card View */}
                            <div className="md:hidden space-y-4">
                                {grn.items?.map((item: any, index: number) => {
                                    const disp = resolveGrnLineItemDisplay(item);
                                    const desc = item.description || item.descriptions || (typeof item.material === 'object' ? (item.material?.descriptions || item.material?.description) : '');
                                    const hsn = item.hsnCode || item.material?.hsnCode || item.material?.hsn || item.fgItem?.hsnCode || item.fgItem?.hsn;
                                    const itemTaxRate = item.taxRate !== undefined && item.taxRate !== null && !isNaN(Number(item.taxRate))
                                        ? Number(item.taxRate)
                                        : grnTaxRate;
                                    const itemTaxAmount = item.taxAmount !== undefined && item.taxAmount !== null && !isNaN(Number(item.taxAmount))
                                        ? Number(item.taxAmount)
                                        : Number(((disp.lineAmount * itemTaxRate) / 100).toFixed(2));
                                    return (
                                        <div key={index} className="bg-gray-50 p-4 rounded-xl border border-gray-200 shadow-sm">
                                            <div className="flex justify-between items-start mb-3">
                                                <div className="flex flex-col">
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        <span className="bg-indigo-100 text-indigo-800 text-xs font-bold px-2 py-0.5 rounded-full">#{index + 1}</span>
                                                        <span className="font-bold text-gray-900">{item.materialName || 'N/A'}</span>
                                                        {hsn && (
                                                            <span className="bg-slate-100 text-slate-700 text-[10px] font-mono px-1.5 py-0.5 rounded border border-slate-200">
                                                                HSN: {hsn}
                                                            </span>
                                                        )}
                                                    </div>
                                                    {desc && (
                                                        <span className="text-xs text-gray-500 italic mt-1 pl-1">📝 {desc}</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-3 gap-y-2 text-sm">
                                                <div className="text-gray-500 text-center font-mono">
                                                    Rcv<br />
                                                    <span className="text-gray-900 font-bold">
                                                        {disp.displayQty} {disp.displayUnit}
                                                    </span>
                                                    {disp.hasSecondaryUnit && (
                                                        <div className="text-[10px] text-indigo-600 font-medium">
                                                            (≈ {disp.isSecondary ? `${disp.baseQty} ${disp.baseUnit}` : `${disp.secondaryQty} ${disp.secondaryUnit}`})
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="text-gray-500 text-center font-mono">
                                                    Acc<br />
                                                    <span className="text-green-600 font-bold">
                                                        {disp.displayAcceptedQty} {disp.displayUnit}
                                                    </span>
                                                    {disp.hasSecondaryUnit && (
                                                        <div className="text-[10px] text-green-700 font-medium">
                                                            (≈ {disp.isSecondary ? `${disp.baseAcceptedQty} ${disp.baseUnit}` : `${disp.secondaryAcceptedQty} ${disp.secondaryUnit}`})
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="text-gray-500 text-center font-mono">
                                                    Rej<br />
                                                    <span className="text-red-600 font-bold">
                                                        {disp.displayRejectedQty > 0 ? `${disp.displayRejectedQty} ${disp.displayUnit}` : '-'}
                                                    </span>
                                                    {disp.hasSecondaryUnit && disp.displayRejectedQty > 0 && (
                                                        <div className="text-[10px] text-red-700 font-medium">
                                                            (≈ {disp.isSecondary ? `${disp.baseRejectedQty} ${disp.baseUnit}` : `${disp.secondaryRejectedQty} ${disp.secondaryUnit}`})
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="col-span-3 flex justify-between pt-2 border-t border-gray-100 mt-1 text-xs">
                                                    <span className="text-gray-500">Rate: <span className="text-gray-900 font-semibold font-mono">₹{disp.displayRate.toFixed(2)} / {disp.displayUnit}</span></span>
                                                    <span className="text-gray-500">Unit: <span className="text-gray-900 font-semibold">{disp.displayUnit}</span>{disp.hasSecondaryUnit ? ` (1 ${disp.baseUnit} = ${disp.conversionFactor} ${disp.secondaryUnit})` : ''}</span>
                                                </div>

                                                <div className="col-span-3 border-t border-gray-200 pt-2 mt-2 flex justify-between items-center bg-white p-2 rounded-lg">
                                                    <div>
                                                        <span className="font-semibold text-gray-700">Amount</span>
                                                        {hasAnyTax && (
                                                            <span className="text-xs text-indigo-600 font-medium ml-1.5">
                                                                (GST: {itemTaxRate > 0 ? `${itemTaxRate}%` : '0%'}{itemTaxAmount > 0 ? ` +₹${itemTaxAmount.toFixed(2)}` : ''})
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-1 font-bold text-green-700 font-mono">
                                                        <IndianRupee size={16} />
                                                        <span>₹{disp.lineAmount.toFixed(2)}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                                <div className="bg-green-50 p-4 rounded-xl border border-green-200 space-y-2">
                                    <div className="flex justify-between items-center text-xs text-gray-600 font-medium">
                                        <span>Items Subtotal:</span>
                                        <span className="font-semibold text-gray-800">₹{itemsSubtotal.toFixed(2)}</span>
                                    </div>
                                    {itemsTaxTotal > 0 && (
                                        <div className="flex justify-between items-center text-xs text-indigo-600 font-medium">
                                            <span>Items GST:</span>
                                            <span className="font-semibold">+ ₹{itemsTaxTotal.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {transportationCharges > 0 && (
                                        <div className="flex justify-between items-center text-xs text-blue-600 font-medium">
                                            <span>Transportation: {isTransportationTaxable ? `(+${transportationTaxRate}% GST)` : '(No Tax)'}</span>
                                            <span className="font-semibold">+ ₹{transportationCharges.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {packingCharges > 0 && (
                                        <div className="flex justify-between items-center text-xs text-amber-600 font-medium">
                                            <span>Packing: {isPackingTaxable ? `(+${packingTaxRate}% GST)` : '(No Tax)'}</span>
                                            <span className="font-semibold">+ ₹{packingCharges.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {(isTransportationTaxable || isPackingTaxable) && totalTax > 0 && (
                                        <div className="flex justify-between items-center text-xs text-indigo-800 font-medium">
                                            <span>Total GST (Items + Charges):</span>
                                            <span className="font-semibold">+ ₹{totalTax.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {isRoundOff && roundOff !== 0 && (
                                        <div className="flex justify-between items-center text-xs text-emerald-600 font-medium">
                                            <span>Round Off:</span>
                                            <span className="font-semibold">{roundOff >= 0 ? '+' : ''}₹{roundOff.toFixed(2)}</span>
                                        </div>
                                    )}
                                    <div className="border-t border-green-200 pt-2 flex justify-between items-center">
                                        <span className="font-bold text-gray-900">Grand Total</span>
                                        <div className="flex items-center gap-1 font-bold text-green-700 text-lg">
                                            <IndianRupee size={20} />
                                            <span>₹{grandTotal.toFixed(2)}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Footer Actions */}
                    <div className="border-t border-gray-200 px-6 py-4 bg-gray-50 flex justify-between items-center">
                        <p className="text-sm text-gray-500 hidden md:block">
                            Created: {new Date(grn.createdAt || grn.date).toLocaleString()}
                        </p>
                        <div className="flex gap-3 w-full md:w-auto">
                            <button
                                onClick={onClose}
                                className="flex-1 md:flex-none px-4 py-2 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors font-medium"
                            >
                                Close
                            </button>
                            <button
                                onClick={handleDownloadGRN}
                                className="flex-1 md:flex-none px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors font-medium flex items-center justify-center gap-2"
                            >
                                <Download size={18} />
                                <span className="hidden md:inline">Download/Print</span>
                                <span className="md:hidden">Download</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Photo Viewer Overlay */}
            {viewingPhotos && (
                <div className="fixed inset-0 z-[100] bg-black flex flex-col animate-in fade-in duration-200">
                    {/* Header */}
                    <div className="flex items-center justify-between p-4 bg-gradient-to-b from-black/80 to-transparent absolute top-0 left-0 right-0 z-20">
                        <button
                            onClick={() => setViewingPhotos(null)}
                            className="flex items-center gap-2 text-white bg-white/20 backdrop-blur-md px-4 py-2 rounded-full hover:bg-white/30 transition-all active:scale-95"
                        >
                            <ArrowLeft className="w-5 h-5 shadow-sm" />
                            <span className="font-semibold text-sm">Back</span>
                        </button>
                        <span className="text-white/90 font-medium text-sm bg-black/40 px-3 py-1 rounded-full backdrop-blur-sm border border-white/10">
                            / {viewingPhotos.length}
                        </span>
                    </div>

                    {/* Snap Carousel */}
                    <div className="flex-1 relative flex items-center w-full overflow-hidden">
                        {/* Desktop Navigation Buttons */}
                        <button
                            onClick={() => scroll('left')}
                            className="hidden md:flex absolute left-4 z-30 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all backdrop-blur-sm shadow-lg border border-white/20"
                        >
                            <ChevronLeft size={32} />
                        </button>

                        <div
                            ref={scrollContainerRef}
                            className="flex-1 overflow-x-auto overflow-y-hidden flex snap-x snap-mandatory scrollbar-hide touch-pan-x bg-black items-center h-full"
                        >
                            {viewingPhotos.map((url, i) => {
                                const isPdf = url.toLowerCase().includes('.pdf');
                                return (
                                <div key={i} className="flex-none w-full h-full flex flex-col items-center justify-center snap-center p-6 relative">
                                    {isPdf ? (
                                        <div className="w-full flex-1 max-h-full max-w-5xl flex flex-col items-center justify-center bg-white rounded-lg shadow-2xl overflow-hidden relative">
                                            <object
                                                data={url}
                                                type="application/pdf"
                                                className="w-full h-full"
                                            >
                                                <div className="flex flex-col items-center justify-center h-full p-8 text-center bg-gray-50">
                                                    <p className="text-gray-600 mb-4">Your browser does not support inline PDF viewing.</p>
                                                    <a href={url} target="_blank" rel="noopener noreferrer" className="px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors shadow-sm font-medium">
                                                        Open PDF in New Tab
                                                    </a>
                                                </div>
                                            </object>
                                            <a href={url} target="_blank" rel="noopener noreferrer" className="absolute top-4 right-4 px-4 py-2 bg-gray-900/80 backdrop-blur text-white text-sm rounded-lg hover:bg-black transition-colors shadow-lg font-medium flex items-center gap-2 z-10">
                                                Open in New Tab
                                            </a>
                                        </div>
                                    ) : (
                                        <img
                                            src={url}
                                            alt={`Photo ${i + 1}`}
                                            className="max-w-full max-h-full object-contain shadow-2xl rounded-lg"
                                            loading="lazy"
                                        />
                                    )}
                                </div>
                            )})}
                        </div>

                        <button
                            onClick={() => scroll('right')}
                            className="hidden md:flex absolute right-4 z-30 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-all backdrop-blur-sm shadow-lg border border-white/20"
                        >
                            <ChevronRight size={32} />
                        </button>
                    </div>

                    {/* Footer / Instructions */}
                    <div className="p-4 pb-8 bg-gradient-to-t from-black/80 to-transparent absolute bottom-0 left-0 right-0 z-20 flex justify-center">
                        <div className="flex gap-1.5">
                            {viewingPhotos.map((_, i) => (
                                <div key={i} className={`h-1.5 rounded-full transition-all duration-300 ${'bg-white/40 w-1.5'}`} />
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
