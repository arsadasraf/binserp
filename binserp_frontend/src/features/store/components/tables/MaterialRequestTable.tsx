import React, { useState, useEffect, useMemo } from 'react';
import { BadgeCheck, XCircle, Clock, Eye, Calendar, ArrowRight, FileText, Layers, ShoppingCart, Package, Boxes, User, AlertTriangle, Lock, Edit2, Trash2 } from 'lucide-react';
import { formatDateTime } from './MaterialIssueHistoryTable';
import { evaluateItemStock, evaluateRequestStock } from '@/src/utils/stockValidationHelper';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import { useTimeLockPolicy } from '@/src/hooks/useTimeLockPolicy';
import { formatPrimaryQty, convertPrimaryToSecondaryQty } from '@/src/utils/dualUomHelper';
import TablePaginationBar from '@/src/components/TablePaginationBar';
import { formatMrpDisplay } from '@/src/utils/mrpDisplayHelper';

interface MaterialRequestTableProps {
    requests: any[];
    onIssue: (request: any) => void;
    onReject: (request: any) => void;
    onView: (request: any) => void;
    onEdit?: (request: any) => void;
    onDelete?: (request: any) => void;
    token?: string | null;
    storeData?: any;
}

export default function MaterialRequestTable({ requests, onIssue, onReject, onView, onEdit, onDelete, token, storeData }: MaterialRequestTableProps) {
    const { isApprovalRequired, getApproverDisplay } = useStoreApprovalSettings();
    const { isTimeLockExpired, formatRemainingTime, getPolicyHours } = useTimeLockPolicy(token);
    const approvalRequired = isApprovalRequired('materialRequest');
    const approverDisplay = getApproverDisplay('materialRequest');
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(50);

    const totalPages = Math.max(1, Math.ceil((requests?.length || 0) / pageSize));
    useEffect(() => {
        if (currentPage > totalPages) {
            setCurrentPage(1);
        }
    }, [requests?.length, pageSize, totalPages, currentPage]);

    const paginatedRequests = useMemo(() => {
        if (!Array.isArray(requests) || requests.length === 0) return [];
        const safePage = Math.min(Math.max(1, currentPage), totalPages);
        const start = (safePage - 1) * pageSize;
        return requests.slice(start, start + pageSize);
    }, [requests, currentPage, pageSize, totalPages]);

    if (!requests || requests.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center p-12 bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 h-64">
                <div className="w-16 h-16 bg-gray-50 dark:bg-gray-800 rounded-full flex items-center justify-center mb-4">
                    <FileText className="text-gray-300 dark:text-gray-600" size={32} />
                </div>
                <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100">No New Requests</h3>
                <p className="text-gray-500 text-sm mt-1">Material requests across RM, BO, Consumables, and FG will appear here.</p>
            </div>
        );
    }

    const renderTypeBadge = (type?: string) => {
        const norm = (type || 'rm').toLowerCase();
        if (norm === 'consumable') {
            return (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60">
                    <Package size={12} /> Consumable
                </span>
            );
        }
        if (norm === 'fg' || norm === 'inhouse') {
            return (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-900/60">
                    <Boxes size={12} /> FG / Inhouse
                </span>
            );
        }
        if (norm === 'bo' || norm === 'bought-out') {
            return (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60">
                    <ShoppingCart size={12} /> Bought Out (BO)
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-900/60">
                <Layers size={12} /> Raw Material (RM)
            </span>
        );
    };

    return (
        <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-sm border border-gray-100 dark:border-gray-800 overflow-hidden flex flex-col flex-1 min-h-0">
            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto overflow-y-auto max-h-[calc(100vh-270px)] scrollbar-thin">
                <table className="w-full text-left border-collapse">
                    <thead className="sticky top-0 z-20 bg-gray-50/95 dark:bg-gray-800/95 backdrop-blur-xs border-b border-gray-100 dark:border-gray-800 shadow-2xs">
                        <tr>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500">Request #</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500">Target SO / MRP</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500">Inventory Type</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500">Date & Time</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500">Requester</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500 hidden md:table-cell">Items Summary</th>
                            <th className="p-4 text-xs font-semibold uppercase tracking-wider text-gray-500 text-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {paginatedRequests.map((request) => {
                            const isApproved =
                                request.status === 'Approved' ||
                                request.status === 'Issued' ||
                                Boolean(request.isApproved || request.approvedByName || request.approvedAt);
                            const isIssueLocked = approvalRequired && !isApproved;

                            return (
                                <tr
                                    key={request._id}
                                    className="hover:bg-gray-50/80 dark:hover:bg-gray-800/50 transition-colors group cursor-pointer"
                                    onClick={() => onView(request)}
                                >
                                    <td className="p-4">
                                        <div className="flex items-center gap-3">
                                            <div className="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 flex items-center justify-center text-blue-600 dark:text-blue-400 font-bold text-xs border border-blue-100 dark:border-blue-900/50">
                                                {request.items?.length || 0}
                                            </div>
                                            <div>
                                                <div className="font-bold text-gray-900 dark:text-white">{request.requestNumber}</div>
                                                <div className="flex items-center gap-1.5 mt-0.5">
                                                    <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                                        isApproved
                                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                                            : request.status === 'Rejected'
                                                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                                    }`}>
                                                        {request.status}
                                                    </span>
                                                    {isIssueLocked && (
                                                        <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold inline-flex items-center gap-0.5" title={`Ask ${approverDisplay} to approve`}>
                                                            <Lock size={10} /> Needs {approverDisplay}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </td>
                                <td className="p-4">
                                    {request.mrpNumber ? (
                                        <div className="flex flex-col items-start gap-1">
                                            <span className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-xs px-2.5 py-1 rounded-lg font-bold max-w-[220px] truncate" title={`MRP: ${formatMrpDisplay(request)}`}>
                                                MRP: {formatMrpDisplay(request)}
                                            </span>
                                            {request.targetFgItemName && (
                                                <span className="bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 text-[10px] px-2 py-0.5 rounded-md font-bold max-w-[200px] truncate" title={`Target FG: ${request.targetFgItemName}${request.targetFgItemDescription ? ` — ${request.targetFgItemDescription}` : ''}`}>
                                                    FG: {request.targetFgItemName}
                                                </span>
                                            )}
                                        </div>
                                    ) : request.soNumber || request.salesOrder?.orderNumber ? (
                                        <span className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-mono text-xs px-2.5 py-1 rounded-lg font-bold">
                                            {request.soNumber || request.salesOrder?.orderNumber}
                                        </span>
                                    ) : (
                                        <span className="text-gray-400 text-xs italic">General Store</span>
                                    )}
                                </td>
                                <td className="p-4">
                                    {renderTypeBadge(request.type)}
                                </td>
                                <td className="p-4 text-xs font-mono text-gray-600 dark:text-gray-300">
                                    <div className="flex items-center gap-1.5">
                                        <Calendar size={13} className="text-gray-400" />
                                        {formatDateTime(request.createdAt)}
                                    </div>
                                </td>
                                <td className="p-4">
                                    <div className="text-sm font-semibold text-gray-900 dark:text-gray-100">{request.requestedBy?.name || request.createdByName || 'Store Admin'}</div>
                                    <div className="text-xs text-gray-400">{request.requestedBy?.email || request.department || ''}</div>
                                </td>
                                <td className="p-4 hidden md:table-cell">
                                    <div className="flex flex-col gap-1.5 max-w-xs">
                                        {(request.items || []).slice(0, 2).map((item: any, i: number) => {
                                            const desc = item.materialDescription || item.description || item.descriptions;
                                            const stockEval = storeData ? evaluateItemStock(item, storeData) : null;
                                            const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
                                            const isOperatingInSec = Boolean(hasSec && item.selectedUnit === item.secondaryUnit);
                                            const priQty = formatPrimaryQty(item.quantity);
                                            const secQty = hasSec
                                                ? (item.secondaryQuantity != null && !isNaN(Number(item.secondaryQuantity)) && Number(item.secondaryQuantity) > 0
                                                    ? formatPrimaryQty(item.secondaryQuantity)
                                                    : convertPrimaryToSecondaryQty(priQty, item.conversionFactor || 1))
                                                : null;
                                            return (
                                                <div key={i} className="p-1.5 rounded-lg bg-gray-50 dark:bg-gray-800/80 border border-gray-200/80 dark:border-gray-700/80 text-xs">
                                                    <div className="flex items-start justify-between gap-1 font-bold text-gray-800 dark:text-gray-200">
                                                        <span className="truncate">{item.materialName || item.name || 'Unnamed Item'}</span>
                                                        <div className="shrink-0 text-right">
                                                            {isOperatingInSec ? (
                                                                <>
                                                                    <div className="text-indigo-600 dark:text-indigo-400 font-mono text-[11px] font-bold">
                                                                        {secQty} {item.secondaryUnit} <span className="text-[9px] px-1 py-0.2 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold">2nd</span>
                                                                    </div>
                                                                    <div className="text-[10px] text-gray-500 font-semibold font-mono">
                                                                        ↳ {priQty} {item.unit || 'PCS'}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <div className="text-blue-600 dark:text-blue-400 font-mono text-[11px]">
                                                                        {priQty} {item.unit || 'PCS'}
                                                                    </div>
                                                                    {hasSec && (
                                                                        <div className="text-[10px] text-indigo-500 font-semibold font-mono">
                                                                            ↳ {secQty} {item.secondaryUnit}
                                                                        </div>
                                                                    )}
                                                                </>
                                                            )}
                                                        </div>
                                                    </div>
                                                    {desc && (
                                                        <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">
                                                            {desc}
                                                        </div>
                                                    )}
                                                    {stockEval && (
                                                        <div className="mt-1 flex items-center justify-between gap-1 pt-1 border-t border-gray-200/60 dark:border-gray-700/60 text-[10px]">
                                                            {stockEval.status === 'out-of-stock' && (
                                                                <span className="inline-flex items-center gap-1 font-extrabold text-rose-600 dark:text-rose-400">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" /> Out of Stock (0 {stockEval.unit})
                                                                </span>
                                                            )}
                                                            {stockEval.status === 'partial' && (
                                                                <span className="inline-flex items-center gap-1 font-extrabold text-amber-600 dark:text-amber-400">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> Stock Shortage ({stockEval.availableStock}/{stockEval.requestedQuantity} {stockEval.unit})
                                                                </span>
                                                            )}
                                                            {stockEval.status === 'in-stock' && (
                                                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> In Stock ({stockEval.availableStock} {stockEval.unit})
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {(request.items || []).length > 2 && (
                                            <span className="text-[11px] font-semibold text-slate-400 px-1">
                                                +{request.items.length - 2} more item{(request.items.length - 2) > 1 ? 's' : ''}
                                            </span>
                                        )}
                                    </div>
                                </td>
                                <td className="p-4 text-right">
                                    <div className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
                                        <button
                                            onClick={() => onView(request)}
                                            className="p-1.5 text-gray-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/60 rounded-xl transition-colors cursor-pointer"
                                            title="View Details"
                                        >
                                            <Eye size={16} />
                                        </button>
                                        {(() => {
                                            const isLocked = isTimeLockExpired(request.createdAt, 'materialRequest');
                                            const remaining = formatRemainingTime(request.createdAt, 'materialRequest');

                                            if (isLocked) {
                                                return (
                                                    <div
                                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 dark:bg-gray-800 text-gray-400 border border-gray-200 dark:border-gray-700 cursor-not-allowed"
                                                        title={`Locked by company policy (${getPolicyHours('materialRequest')}h elapsed)`}
                                                    >
                                                        <Lock size={10} /> Locked
                                                    </div>
                                                );
                                            }

                                            return (
                                                <>
                                                    {onEdit && (
                                                        <button
                                                            onClick={() => onEdit(request)}
                                                            className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 rounded-xl transition-colors cursor-pointer"
                                                            title={`Edit Request (${remaining} left)`}
                                                        >
                                                            <Edit2 size={16} />
                                                        </button>
                                                    )}
                                                    {onDelete && (
                                                        <button
                                                            onClick={() => onDelete(request)}
                                                            className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/60 rounded-xl transition-colors cursor-pointer"
                                                            title={`Delete Request (${remaining} left)`}
                                                        >
                                                            <Trash2 size={16} />
                                                        </button>
                                                    )}
                                                </>
                                            );
                                        })()}
                                        <button
                                            onClick={() => onReject(request)}
                                            className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-xl transition-colors cursor-pointer"
                                            title="Reject"
                                        >
                                            <XCircle size={16} />
                                        </button>
                                        {(() => {
                                            if (isIssueLocked) {
                                                return (
                                                    <button
                                                        type="button"
                                                        onClick={() => onIssue(request)}
                                                        className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-xl shadow-2xs text-xs font-bold transition-all transform active:scale-95 cursor-pointer"
                                                        title={`Pending approval: Ask ${approverDisplay} to approve before issuing`}
                                                    >
                                                        <Lock size={13} className="text-amber-600 dark:text-amber-400" />
                                                        <span>Ask to Approve</span>
                                                    </button>
                                                );
                                            }
                                            const reqStockEval = storeData ? evaluateRequestStock(request, storeData) : null;
                                            const hasShortage = reqStockEval?.hasShortage || false;
                                            return (
                                                <button
                                                    onClick={() => onIssue(request)}
                                                    className={`flex items-center gap-1.5 px-3 py-1.5 text-white rounded-xl shadow-xs text-xs font-bold transition-all transform active:scale-95 cursor-pointer ${
                                                        hasShortage
                                                            ? 'bg-amber-600 hover:bg-amber-700 ring-2 ring-amber-400/40'
                                                            : 'bg-blue-600 hover:bg-blue-700'
                                                    }`}
                                                    title={hasShortage ? "Warning: Insufficient warehouse stock to fulfill this request" : "Issue Items"}
                                                >
                                                    {hasShortage && <AlertTriangle size={13} className="text-amber-200" />}
                                                    Issue Items <ArrowRight size={13} />
                                                </button>
                                            );
                                        })()}
                                    </div>
                                </td>
                            </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* Mobile Card View (Optimized for Mobile App Feel) */}
            <div className="md:hidden flex flex-col divide-y divide-gray-100 dark:divide-gray-800/80 max-h-[calc(100vh-240px)] overflow-y-auto overscroll-contain pb-24 sm:pb-8">
                {paginatedRequests.map((request) => {
                    const isApproved = request.status === 'Approved';
                    const isIssueLocked = approvalRequired && !isApproved;

                    return (
                        <div
                            key={request._id}
                            className="p-3.5 sm:p-4 flex flex-col gap-3 active:bg-gray-50 dark:active:bg-gray-800/40 transition-colors"
                            onClick={() => onView(request)}
                        >
                            {/* Top Meta Bar */}
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className="font-mono text-xs font-extrabold px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 shadow-2xs">
                                        {request.requestNumber}
                                    </span>
                                    {renderTypeBadge(request.type)}
                                </div>
                                <div className="flex items-center gap-1">
                                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold tracking-wide uppercase ${
                                        isApproved
                                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                            : request.status === 'Rejected'
                                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                    }`}>
                                        {request.status}
                                    </span>
                                    {isIssueLocked && (
                                        <span className="text-[10px] text-amber-700 dark:text-amber-400 font-bold px-1.5 py-0.5 bg-amber-50 dark:bg-amber-950/80 rounded border border-amber-200 dark:border-amber-800 flex items-center gap-0.5">
                                            <Lock size={10} /> Needs {approverDisplay}
                                        </span>
                                    )}
                                </div>
                            </div>

                        {/* Linked SO / MRP & Date Line */}
                        <div className="flex flex-wrap items-center justify-between text-xs text-gray-500 gap-1.5 pt-0.5">
                            <div>
                                {request.mrpNumber ? (
                                    <span className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] px-2 py-0.5 rounded-md font-bold inline-block max-w-[210px] truncate" title={`MRP: ${formatMrpDisplay(request)}`}>
                                        MRP: {formatMrpDisplay(request)}
                                    </span>
                                ) : request.soNumber || request.salesOrder?.orderNumber ? (
                                    <span className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-mono text-[11px] px-2 py-0.5 rounded-md font-bold">
                                        SO: {request.soNumber || request.salesOrder?.orderNumber}
                                    </span>
                                ) : (
                                    <span className="text-gray-400 text-[11px] italic">General Store</span>
                                )}
                            </div>
                            <div className="flex items-center gap-1 font-mono text-[11px] text-gray-400">
                                <Calendar size={12} />
                                <span>{formatDateTime(request.createdAt)}</span>
                            </div>
                        </div>

                        {/* Requester Row */}
                        <div className="flex items-center gap-2 text-xs bg-slate-50 dark:bg-slate-800/40 p-2 rounded-xl">
                            <div className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 flex items-center justify-center font-bold text-[10px] shrink-0">
                                {(request.requestedBy?.name || request.createdByName || 'SA').slice(0, 2).toUpperCase()}
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                                    {request.requestedBy?.name || request.createdByName || 'Store Admin'}
                                </div>
                                <div className="text-[10px] text-gray-400 truncate">
                                    {request.department || request.requestedBy?.email || 'Store & WIP'}
                                </div>
                            </div>
                            <div className="text-[11px] font-bold text-blue-600 dark:text-blue-400 bg-white dark:bg-slate-850 px-2 py-0.5 rounded-md border border-slate-200/60 dark:border-slate-700">
                                {request.items?.length || 0} Item{(request.items?.length || 0) !== 1 ? 's' : ''}
                            </div>
                        </div>

                        {/* Items Preview with Item Name & Technical Description (Rule Compliance) */}
                        <div className="space-y-1.5">
                            {(request.items || []).slice(0, 3).map((item: any, i: number) => {
                                const desc = item.materialDescription || item.description || item.descriptions;
                                const stockEval = storeData ? evaluateItemStock(item, storeData) : null;
                                const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
                                const priQty = formatPrimaryQty(item.quantity);
                                const secQty = hasSec
                                    ? (item.secondaryQuantity != null && !isNaN(Number(item.secondaryQuantity)) && Number(item.secondaryQuantity) > 0
                                        ? Math.round(Number(item.secondaryQuantity))
                                        : convertPrimaryToSecondaryQty(priQty, item.conversionFactor || 1))
                                    : null;
                                return (
                                    <div key={i} className="p-2 rounded-xl bg-white dark:bg-slate-850 border border-slate-100 dark:border-slate-800 shadow-2xs">
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="flex-1 min-w-0">
                                                <div className="font-bold text-xs text-gray-900 dark:text-gray-100 truncate">
                                                    {item.materialName || item.name || 'Unnamed Material'}
                                                </div>
                                                {desc && (
                                                    <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">
                                                        {desc}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="text-right shrink-0">
                                                <span className="font-bold text-xs text-blue-600 dark:text-blue-400">
                                                    {priQty} {item.unit || 'PCS'}
                                                </span>
                                                {hasSec && (
                                                    <div className="text-[10px] text-indigo-500 font-semibold">
                                                        ↳ {secQty} {item.secondaryUnit}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        {stockEval && (
                                            <div className="mt-1 flex items-center justify-between gap-1 pt-1 border-t border-gray-100 dark:border-gray-800 text-[10px]">
                                                {stockEval.status === 'out-of-stock' && (
                                                    <span className="inline-flex items-center gap-1 font-extrabold text-rose-600 dark:text-rose-400">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" /> Out of Stock (0 {stockEval.unit})
                                                    </span>
                                                )}
                                                {stockEval.status === 'partial' && (
                                                    <span className="inline-flex items-center gap-1 font-extrabold text-amber-600 dark:text-amber-400">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> Stock Shortage ({stockEval.availableStock}/{stockEval.requestedQuantity} {stockEval.unit})
                                                    </span>
                                                )}
                                                {stockEval.status === 'in-stock' && (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400">
                                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> In Stock ({stockEval.availableStock} {stockEval.unit})
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                            {(request.items || []).length > 3 && (
                                <div className="text-[11px] font-semibold text-slate-400 text-center py-0.5">
                                    + {(request.items || []).length - 3} more items in this request
                                </div>
                            )}
                        </div>

                        {/* Mobile Action Buttons */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-100 dark:border-gray-800" onClick={(e) => e.stopPropagation()}>
                            <button
                                onClick={() => onView(request)}
                                className="h-9 px-2.5 text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
                            >
                                <Eye size={13} />
                                <span>Details</span>
                            </button>
                            {(() => {
                                const isLocked = isTimeLockExpired(request.createdAt, 'materialRequest');
                                const remaining = formatRemainingTime(request.createdAt, 'materialRequest');

                                if (isLocked) {
                                    return (
                                        <span className="h-9 px-2 text-gray-400 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1">
                                            <Lock size={11} /> Locked
                                        </span>
                                    );
                                }

                                return (
                                    <>
                                        {onEdit && (
                                            <button
                                                onClick={() => onEdit(request)}
                                                className="h-9 px-2.5 text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
                                                title={`Edit (${remaining} left)`}
                                            >
                                                <Edit2 size={13} />
                                                <span>Edit</span>
                                            </button>
                                        )}
                                        {onDelete && (
                                            <button
                                                onClick={() => onDelete(request)}
                                                className="h-9 px-2.5 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 hover:bg-rose-100 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
                                                title={`Delete (${remaining} left)`}
                                            >
                                                <Trash2 size={13} />
                                                <span>Delete</span>
                                            </button>
                                        )}
                                    </>
                                );
                            })()}
                            <button
                                onClick={() => onReject(request)}
                                className="h-9 px-2 text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 rounded-xl text-xs font-bold flex items-center justify-center gap-1 transition-all active:scale-95 cursor-pointer"
                            >
                                <XCircle size={13} />
                                <span>Reject</span>
                            </button>
                            <div className="ml-auto">
                            {(() => {
                                if (isIssueLocked) {
                                    return (
                                        <button
                                            type="button"
                                            onClick={() => onIssue(request)}
                                            className="h-9 px-3 bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1 shadow-2xs transition-all active:scale-95 cursor-pointer"
                                            title={`Pending approval: Ask ${approverDisplay} to approve before issuing`}
                                        >
                                            <Lock size={12} className="text-amber-600 dark:text-amber-400" />
                                            <span>Ask to Approve</span>
                                        </button>
                                    );
                                }
                                const reqStockEval = storeData ? evaluateRequestStock(request, storeData) : null;
                                const hasShortage = reqStockEval?.hasShortage || false;
                                return (
                                    <button
                                        onClick={() => onIssue(request)}
                                        className={`h-9 px-3 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-1 shadow-sm transition-all active:scale-95 cursor-pointer ${
                                            hasShortage
                                                ? 'bg-amber-600 hover:bg-amber-700 ring-2 ring-amber-400/40'
                                                : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700'
                                        }`}
                                        title={hasShortage ? "Warning: Insufficient warehouse stock to fulfill this request" : "Issue Items"}
                                    >
                                        {hasShortage && <AlertTriangle size={12} className="text-amber-200" />}
                                        <span>Issue</span>
                                        <ArrowRight size={13} />
                                    </button>
                                );
                            })()}
                            </div>
                        </div>
                    </div>
                    );
                })}
            </div>

            {/* 50-Row Default Pagination Bar */}
            <TablePaginationBar
                currentPage={currentPage}
                pageSize={pageSize}
                totalItems={requests.length}
                onPageChange={setCurrentPage}
                onPageSizeChange={(size) => {
                    setPageSize(size);
                    setCurrentPage(1);
                }}
                itemLabel="requests"
            />
        </div>
    );
}
