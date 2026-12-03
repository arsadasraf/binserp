import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import { X, Calendar, User, FileText, ShoppingCart, Layers, Package, Boxes, ShieldCheck, Edit3, Printer, Lock, CheckCircle2 } from 'lucide-react';
import { formatDateTime } from '../tables/MaterialIssueHistoryTable';
import { useStoreApprovalSettings } from '@/src/hooks/useStoreApprovalSettings';
import { generateSingleMaterialRequestSlipPDF } from '@/src/utils/generateMaterialRequestReportPDF';
import { API_BASE_URL } from '@/src/utils/config';
import { evaluateItemStock } from '@/src/utils/stockValidationHelper';
import { showWarningDialog, showErrorDialog, showSuccessToast } from '@/src/features/store/utils/storeDialogHelper';
import { formatPrimaryQty, convertPrimaryToSecondaryQty, convertSecondaryToPrimaryQty } from '@/src/utils/dualUomHelper';

interface MaterialRequestDetailsModalProps {
    isOpen: boolean;
    onClose: () => void;
    request: any;
    onApprove?: (requestId: string) => Promise<void>;
    onIssue?: (request: any) => void;
    storeData?: any;
}

export default function MaterialRequestDetailsModal({ isOpen, onClose, request, onApprove, onIssue, storeData }: MaterialRequestDetailsModalProps) {
    const [currentRequest, setCurrentRequest] = useState<any>(request);
    const [isApproving, setIsApproving] = useState(false);

    useEffect(() => {
        setCurrentRequest(request);
    }, [request]);

    const { isApprovalRequired, canUserApprove, getApproverNames, getApproverDisplay } = useStoreApprovalSettings();
    const currentUser = useMemo(() => {
        try {
            const raw = typeof window !== 'undefined' ? localStorage.getItem('userInfo') : null;
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null;
        }
    }, []);
    const userType = useMemo(() => {
        return typeof window !== 'undefined' ? (localStorage.getItem('userType') || 'user') : 'user';
    }, []);

    if (!isOpen || !currentRequest) return null;

    const approvalRequired = isApprovalRequired('materialRequest');
    const isApproved =
        currentRequest.status === 'Approved' ||
        currentRequest.status === 'Issued' ||
        Boolean(currentRequest.isApproved || currentRequest.approvedByName || currentRequest.approvedAt);
    const isPdfLocked = approvalRequired && !isApproved;
    const userCanApprove = canUserApprove('materialRequest', currentUser, userType);
    const approverDisplay = getApproverDisplay('materialRequest');

    const handleApproveAction = async () => {
        if (!userCanApprove) {
            await showWarningDialog(
                "Approval Restricted",
                `Only ${approverDisplay} can approve this Material Request. Please ask ${approverDisplay} to approve it.`
            );
            return;
        }

        try {
            setIsApproving(true);
            const reqId = currentRequest._id || currentRequest.id;
            if (onApprove) {
                await onApprove(reqId);
            } else {
                const token = typeof window !== 'undefined' ? getSessionAuthFlag() : '';
                const res = await fetch(`${API_BASE_URL}/api/store/material-request/${reqId}`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${token}`
                    },
                    body: JSON.stringify({ status: 'Approved', bypassTimeLock: true })
                });
                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.message || 'Failed to approve requisition');
                }
            }
            setCurrentRequest((prev: any) => ({
                ...prev,
                status: 'Approved',
                isApproved: true,
                approvedByName: prev?.approvedByName || currentUser?.name || 'You',
                approvedAt: prev?.approvedAt || new Date().toISOString()
            }));
            showSuccessToast('Material Request approved successfully! PDF generation is now unlocked.');
        } catch (e: any) {
            console.error("Approve error:", e);
            await showErrorDialog("Approval Failed", e.message || "Failed to approve requisition");
        } finally {
            setIsApproving(false);
        }
    };

    const renderTypeBadge = (type?: string) => {
        const norm = (type || 'rm').toLowerCase();
        if (norm === 'consumable') {
            return (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    <Package size={13} /> Consumables
                </span>
            );
        }
        if (norm === 'fg' || norm === 'inhouse') {
            return (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                    <Boxes size={13} /> Finished Goods (FG)
                </span>
            );
        }
        if (norm === 'bo' || norm === 'bought-out') {
            return (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    <ShoppingCart size={13} /> Bought Out (BO)
                </span>
            );
        }
        return (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                <Layers size={13} /> Raw Material (RM)
            </span>
        );
    };

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white dark:bg-gray-900 rounded-3xl w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-2xl border border-gray-200 dark:border-gray-800">
                
                {/* Header */}
                <div className="p-6 border-b border-gray-100 dark:border-gray-800 flex justify-between items-start bg-gray-50/80 dark:bg-gray-800/80 sticky top-0 z-10 backdrop-blur-md">
                    <div>
                        <div className="flex items-center gap-3">
                            <h2 className="text-xl font-black text-gray-900 dark:text-white">Material Request Details</h2>
                            <span className={`px-3 py-0.5 rounded-full text-xs font-bold
                                ${currentRequest.status === 'Approved' ? 'bg-green-100 text-green-700' :
                                    currentRequest.status === 'Rejected' ? 'bg-red-100 text-red-700' :
                                        currentRequest.status === 'Issued' ? 'bg-purple-100 text-purple-700' :
                                            'bg-yellow-100 text-yellow-700'}`}>
                                {currentRequest.status}
                            </span>
                        </div>
                        <div className="flex items-center gap-2 mt-1.5">
                            <span className="text-gray-500 dark:text-gray-400 font-mono text-xs font-bold">{currentRequest.requestNumber}</span>
                            {renderTypeBadge(currentRequest.type)}
                        </div>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors text-gray-500">
                        <X size={20} />
                    </button>
                </div>

                <div className="p-6 space-y-6">
                    {/* Approval Status Banner if approval workflow is active */}
                    {approvalRequired && (
                        <div className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                            isApproved
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                : userCanApprove
                                    ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-300'
                                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                        }`}>
                            <div className="flex items-center gap-2.5 text-xs">
                                <ShieldCheck size={18} className={isApproved ? 'text-emerald-600' : userCanApprove ? 'text-indigo-600' : 'text-amber-600'} />
                                <div>
                                    <div className="font-bold text-sm">
                                        {isApproved ? 'Material Request Approved' : 'Approval Workflow Active'}
                                    </div>
                                    <div className="text-[11px] opacity-90 mt-0.5">
                                        {isApproved ? (
                                            <span>Approved by <strong>{currentRequest.approvedByName || currentRequest.approvedBy?.name || 'Authorized Approver'}</strong></span>
                                        ) : (
                                            <span>Designated Approver: <strong className="underline">{approverDisplay}</strong>. Only this user is authorized to approve this request.</span>
                                        )}
                                    </div>
                                </div>
                            </div>
                            {!isApproved && (
                                <span className={`text-[11px] font-bold px-2.5 py-1 rounded-full shrink-0 ${
                                    userCanApprove
                                        ? 'bg-indigo-200/70 dark:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200'
                                        : 'bg-amber-200/70 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200'
                                }`}>
                                    {userCanApprove ? 'You can approve this request' : `Pending: ${approverDisplay}`}
                                </span>
                            )}
                        </div>
                    )}

                    {/* Metadata Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="p-3.5 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-100 dark:border-gray-800">
                            <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider font-bold mb-1">
                                <Calendar size={14} /> Created Date & Time
                            </div>
                            <div className="text-gray-900 dark:text-gray-100 font-bold text-xs font-mono">
                                {formatDateTime(currentRequest.createdAt)}
                            </div>
                        </div>

                        <div className="p-3.5 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-100 dark:border-gray-800">
                            <div className="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider font-bold mb-1">
                                <User size={14} /> Requested By
                            </div>
                            <div className="text-gray-900 dark:text-gray-100 font-bold text-sm truncate" title={currentRequest.requestedBy?.name || currentRequest.createdByName || 'Store Admin'}>
                                {currentRequest.requestedBy?.name || currentRequest.createdByName || 'Store Admin'}
                            </div>
                        </div>

                        <div className="p-3.5 rounded-2xl border bg-indigo-50/60 dark:bg-indigo-950/40 border-indigo-100 dark:border-indigo-900/60">
                            <div className="flex items-center gap-2 text-xs uppercase tracking-wider font-bold mb-1 text-indigo-700 dark:text-indigo-300">
                                <ShoppingCart size={14} /> Order / MRP Plan
                            </div>
                            <div className="font-bold font-mono text-sm text-indigo-900 dark:text-indigo-200">
                                {currentRequest.mrpNumber ? `MRP: ${currentRequest.mrpNumber}` : (currentRequest.soNumber || currentRequest.salesOrder?.orderNumber || 'General Store Request')}
                            </div>
                            {currentRequest.targetFgItemName && (
                                <div className="mt-1 text-[11px] font-bold text-purple-700 dark:text-purple-300 truncate" title={`${currentRequest.targetFgItemName}${currentRequest.targetFgItemDescription ? ` — ${currentRequest.targetFgItemDescription}` : ''}`}>
                                    FG: {currentRequest.targetFgItemName}{currentRequest.targetFgQuantity > 0 ? ` (${currentRequest.targetFgQuantity})` : ''}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Items List */}
                    <div>
                        <h3 className="text-xs font-bold text-gray-900 dark:text-gray-100 uppercase tracking-wider mb-3 flex items-center gap-2">
                            <FileText size={15} className="text-blue-500" />
                            Requested Materials & Items ({currentRequest.items?.length || 0})
                        </h3>
                        <div className="border border-gray-200 dark:border-gray-800 rounded-2xl overflow-hidden shadow-sm">
                            <table className="w-full text-left text-xs">
                                <thead className="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-800">
                                    <tr>
                                        <th className="px-4 py-3 font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider">Material Name & Description</th>
                                        <th className="px-4 py-3 font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider text-center">Category</th>
                                        <th className="px-4 py-3 font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider text-center">Requested Qty</th>
                                        <th className="px-4 py-3 font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider">Purpose</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                                    {(currentRequest.items || []).map((item: any, idx: number) => {
                                        const desc = item.materialDescription || item.description || item.specification || item.grade || '';
                                        const stockEval = storeData ? evaluateItemStock(item, storeData) : null;
                                        return (
                                            <tr key={idx} className="hover:bg-gray-50/50 dark:hover:bg-gray-800/40 transition-colors">
                                                <td className="px-4 py-3">
                                                    <div className="font-bold text-gray-900 dark:text-gray-100">{item.materialName || item.name}</div>
                                                    {desc && (
                                                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                                            {desc}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300">
                                                        {item.itemType || (currentRequest.type === 'consumable' ? 'Consumable' : currentRequest.type === 'fg' ? 'FG Item' : currentRequest.type === 'bo' ? 'Bought Out' : 'Raw Material')}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    <div>
                                                        <span className="font-bold text-gray-900 dark:text-white text-sm">
                                                            {item.selectedUnit === item.secondaryUnit 
                                                                ? formatPrimaryQty(Number(item.secondaryQuantity) || convertPrimaryToSecondaryQty(item.quantity, item.conversionFactor || 1))
                                                                : formatPrimaryQty(item.quantity)}
                                                        </span>
                                                        <span className="text-xs text-gray-500 ml-1 font-semibold">
                                                            {item.selectedUnit || item.unit || 'PCS'}
                                                        </span>
                                                        {item.hasSecondaryUnit && item.selectedUnit === item.secondaryUnit && (
                                                            <span className="ml-1 px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold">2nd</span>
                                                        )}
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold mt-0.5">
                                                            {item.selectedUnit === item.secondaryUnit ? (
                                                                <span>↳ = {formatPrimaryQty(item.quantity || convertSecondaryToPrimaryQty(item.secondaryQuantity, item.conversionFactor || 1))} {item.unit}</span>
                                                            ) : (
                                                                <span>↳ = {formatPrimaryQty(item.secondaryQuantity != null && !isNaN(Number(item.secondaryQuantity)) && Number(item.secondaryQuantity) > 0 ? Number(item.secondaryQuantity) : convertPrimaryToSecondaryQty(item.quantity, item.conversionFactor || 1))} {item.secondaryUnit}</span>
                                                            )}
                                                        </div>
                                                    )}
                                                    {stockEval && (
                                                        <div className="mt-1 flex items-center justify-center">
                                                            {stockEval.status === 'out-of-stock' && (
                                                                <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900/60 inline-flex items-center gap-1">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse" /> Out of Stock (0 {stockEval.unit})
                                                                </span>
                                                            )}
                                                            {stockEval.status === 'partial' && (
                                                                <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 inline-flex items-center gap-1">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> Shortage ({stockEval.availableStock}/{stockEval.requestedQuantity} {stockEval.unit})
                                                                </span>
                                                            )}
                                                            {stockEval.status === 'in-stock' && (
                                                                <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/60 inline-flex items-center gap-1">
                                                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> In Stock ({stockEval.availableStock} {stockEval.unit})
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-gray-600 dark:text-gray-400 max-w-[220px]" title={item.purpose}>
                                                    {item.purpose || '-'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* Audit & Tracking Information */}
                    <div className="p-4 rounded-2xl bg-gray-50 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-800">
                        <div className="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                            <ShieldCheck size={15} className="text-indigo-600 dark:text-indigo-400" /> Audit & Fulfillment Tracking
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700">
                                <div className="p-1.5 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                                    <User size={13} />
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase font-bold text-gray-400">Created By</div>
                                    <div className="font-bold text-gray-900 dark:text-gray-100 text-xs">{currentRequest.createdByName || currentRequest.requestedBy?.name || 'System'}</div>
                                    <div className="text-[10px] text-gray-500">
                                        {currentRequest.createdAt ? new Date(currentRequest.createdAt).toLocaleDateString() : '-'}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700">
                                <div className="p-1.5 rounded-lg bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                                    <ShieldCheck size={13} />
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase font-bold text-gray-400">Approved By</div>
                                    <div className="font-bold text-gray-900 dark:text-gray-100 text-xs">{currentRequest.approvedByName || currentRequest.approvedBy?.name || '-'}</div>
                                    <div className="text-[10px] text-gray-500">
                                        {currentRequest.status === 'Approved' || currentRequest.status === 'Issued' ? 'Approved' : 'Pending'}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700">
                                <div className="p-1.5 rounded-lg bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300">
                                    <Package size={13} />
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase font-bold text-gray-400">Issued By</div>
                                    <div className="font-bold text-gray-900 dark:text-gray-100 text-xs">{currentRequest.issuedByName || currentRequest.issuedBy?.name || '-'}</div>
                                    <div className="text-[10px] text-gray-500">
                                        {currentRequest.issuedAt ? new Date(currentRequest.issuedAt).toLocaleDateString() : '-'}
                                    </div>
                                </div>
                            </div>

                            <div className="flex items-start gap-2.5 p-2.5 rounded-xl bg-white dark:bg-gray-800 border border-gray-150 dark:border-gray-700">
                                <div className="p-1.5 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300">
                                    <Edit3 size={13} />
                                </div>
                                <div>
                                    <div className="text-[10px] uppercase font-bold text-gray-400">Last Modified</div>
                                    <div className="font-bold text-gray-900 dark:text-gray-100 text-xs">{currentRequest.updatedByName || currentRequest.createdByName || 'System'}</div>
                                    <div className="text-[10px] text-gray-500">
                                        {currentRequest.updatedAt ? new Date(currentRequest.updatedAt).toLocaleDateString() : '-'}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer Controls: Close, Approve (if permitted), and PDF button (locked if approval required) */}
                <div className="p-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-800/80 rounded-b-3xl flex flex-wrap justify-between items-center gap-3 sticky bottom-0 backdrop-blur-md">
                    <button
                        onClick={onClose}
                        className="px-5 py-2.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 shadow-sm text-gray-700 dark:text-gray-300 font-bold text-xs rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors cursor-pointer"
                    >
                        Close
                    </button>

                    <div className="flex items-center gap-2">
                        {/* Approve Requisition Button */}
                        {currentRequest.status === 'Pending' && (
                            userCanApprove ? (
                                <button
                                    type="button"
                                    onClick={handleApproveAction}
                                    disabled={isApproving}
                                    className="px-4 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white shadow-emerald-600/20"
                                    title="Approve Material Requisition"
                                >
                                    <CheckCircle2 size={15} />
                                    <span>{isApproving ? 'Approving...' : 'Approve Requisition'}</span>
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    onClick={handleApproveAction}
                                    className="px-4 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
                                    title={`Only ${approverDisplay} can approve. Click to view instructions.`}
                                >
                                    <Lock size={14} className="text-amber-600 dark:text-amber-400" />
                                    <span>Ask {approverDisplay} to Approve</span>
                                </button>
                            )
                        )}

                        {/* PDF Generator Button */}
                        {isPdfLocked ? (
                            <button
                                type="button"
                                onClick={() => showWarningDialog("Approval Required", "This Material Request must be approved by an authorized user before generating or downloading the official PDF.")}
                                className="px-4 py-2.5 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer shadow-2xs"
                                title="Requisition must be approved before generating PDF"
                            >
                                <Lock size={14} className="text-amber-500" />
                                <span>PDF Locked (Pending Approval)</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => generateSingleMaterialRequestSlipPDF(currentRequest)}
                                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center gap-1.5 cursor-pointer"
                            >
                                <Printer size={15} />
                                <span>Print / Save PDF Slip</span>
                            </button>
                        )}

                        {onIssue && (currentRequest.status === 'Approved' || currentRequest.status === 'Pending') && (() => {
                            const isIssueLocked = approvalRequired && currentRequest.status !== 'Approved';
                            return (
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (isIssueLocked) {
                                            showWarningDialog(
                                                "Approval Required",
                                                `Material Request #${currentRequest.requestNumber} must be approved by ${approverDisplay} before materials can be issued. Please ask ${approverDisplay} to approve it first.`
                                            );
                                            return;
                                        }
                                        onIssue(currentRequest);
                                    }}
                                    className={`px-4 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all flex items-center gap-1.5 cursor-pointer ${
                                        isIssueLocked
                                            ? 'bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 dark:hover:bg-amber-900 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                                            : 'bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white shadow-blue-600/20'
                                    }`}
                                    title={isIssueLocked ? `Ask ${approverDisplay} to approve before issuing materials` : "Issue materials for this request"}
                                >
                                    {isIssueLocked ? <Lock size={14} className="text-amber-600 dark:text-amber-400" /> : <Package size={15} />}
                                    <span>{isIssueLocked ? 'Ask to Approve' : 'Issue Material'}</span>
                                </button>
                            );
                        })()}
                    </div>
                </div>
            </div>
        </div>
    );
}

