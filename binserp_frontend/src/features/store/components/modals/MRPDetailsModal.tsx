import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, Layers, Calendar, User, FileText, CheckCircle2, 
  Package, Clock, Check, Building2, Truck, ShieldCheck,
  RefreshCw, ChevronRight, ChevronDown, Download, Boxes, AlertTriangle, Cpu, Wrench,
  Wallet, TrendingUp, IndianRupee, ReceiptIndianRupee, FileSpreadsheet, Loader2, Edit2
} from 'lucide-react';
import { apiGet, apiPost, apiPut } from '@/src/lib/api';
import { getCurrencySymbol } from '@/src/utils/currencyHelper';
import { generateNestedBOMPDF } from '@/src/utils/generateNestedBOMPDF';
import { exportMrpPlanPreviewToExcel } from '@/src/utils/mrpMatrixExcelHelper';
import { ItemNameAndDescription, getItemDescription } from '@/src/utils/itemDisplayHelper';
import LinkedCustomerPOsModal from '@/src/features/store/components/modals/LinkedCustomerPOsModal';
import MRPBudgetModal from '@/src/features/store/components/modals/MRPBudgetModal';

interface MRPDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  mrpPlan: any;
  onStatusChange?: (id: string, newStatus: string) => void;
  onPlanUpdated?: (updatedPlan: any) => void;
}

export default function MRPDetailsModal({ isOpen, onClose, mrpPlan, onPlanUpdated }: MRPDetailsModalProps) {
  const [currentPlan, setCurrentPlan] = useState(mrpPlan);
  const [isEditingName, setIsEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [syncingBOM, setSyncingBOM] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [loadingGRN, setLoadingGRN] = useState(false);
  const [fgGrnHistory, setFgGrnHistory] = useState<any[]>([]);
  const [loadingOutwardPOs, setLoadingOutwardPOs] = useState(false);
  const [linkedOutwardPOs, setLinkedOutwardPOs] = useState<any[]>([]);
  const [activeOutwardPoTab, setActiveOutwardPoTab] = useState<'all' | 'standard' | 'jobwork'>('all');
  const [expandedOutwardPOs, setExpandedOutwardPOs] = useState<Record<string, boolean>>({});
  const [activeMaterialTab, setActiveMaterialTab] = useState<'all' | 'rm' | 'bo'>('all');
  const [expandedFgBoms, setExpandedFgBoms] = useState<Record<number, boolean>>({});

  // Linked Customer POs Popup Modal State
  const [isLinkedPoModalOpen, setIsLinkedPoModalOpen] = useState(false);
  const [isBudgetModalOpen, setIsBudgetModalOpen] = useState(false);
  const [linkedPoModalData, setLinkedPoModalData] = useState<{
    mrpNumber: string;
    planTitle?: string;
    customerName?: string;
    customerPOs?: any[];
    fgItemName?: string;
    sourceBreakdown?: any[];
  } | null>(null);

  const openLinkedPoModal = (data: {
    mrpNumber: string;
    planTitle?: string;
    customerName?: string;
    customerPOs?: any[];
    fgItemName?: string;
    sourceBreakdown?: any[];
  }) => {
    setLinkedPoModalData(data);
    setIsLinkedPoModalOpen(true);
  };

  const toggleFgBom = (index: number) => {
    setExpandedFgBoms(prev => ({ ...prev, [index]: !prev[index] }));
  };

  const toggleOutwardPO = (poKey: string) => {
    setExpandedOutwardPOs(prev => ({ ...prev, [poKey]: !prev[poKey] }));
  };

  const handleExportNestedBOMPDF = () => {
    if (!currentPlan) return;
    try {
      generateNestedBOMPDF({
        mrpNumber: currentPlan.mrpNumber,
        customerName: currentPlan.customerName,
        customerPoNumber: currentPlan.customerPoNumber,
        targetDate: currentPlan.targetDate,
        status: currentPlan.status,
        fgItems: (currentPlan.fgItems || []).map((fg: any) => ({
          fgItemName: fg.fgItem?.name || fg.fgItemName || "FG Item",
          fgItemCode: fg.fgItem?.code || fg.fgItemCode,
          bomNumber: fg.bomNumber,
          quantity: Number(fg.quantity) || 1,
          receivedQuantity: Number(fg.receivedQuantity) || 0,
          unit: fg.unit || "PCS",
          nestedMaterials: fg.nestedMaterials || []
        }))
      });
    } catch (err) {
      console.error("Failed to generate nested BOM PDF:", err);
    }
  };

  useEffect(() => {
    setCurrentPlan(mrpPlan);
  }, [mrpPlan]);

  const refreshPlanData = async () => {
    if (!currentPlan?._id) return;
    const token = localStorage.getItem('token') || '';
    try {
      const res = await apiGet(`/api/purchase/mrp/plan/${currentPlan._id}`, token);
      const updated = res?.mrpPlan || res?.plan || res?.data;
      if (updated) {
        setCurrentPlan(updated);
        fetchLinkedOutwardPOs(updated);
        if (onPlanUpdated) onPlanUpdated(updated);
      }
    } catch (e) {
      fetchLinkedOutwardPOs(currentPlan);
    }
  };

  useEffect(() => {
    const handleUpdate = () => {
      if (isOpen && currentPlan?._id) {
        refreshPlanData();
      }
    };
    window.addEventListener('mrpPlanUpdated', handleUpdate);
    return () => window.removeEventListener('mrpPlanUpdated', handleUpdate);
  }, [isOpen, currentPlan?._id]);

  useEffect(() => {
    if (isOpen && currentPlan) {
      fetchFGGRNHistory();
      fetchLinkedOutwardPOs(currentPlan);
    }
  }, [isOpen, currentPlan?._id, currentPlan?.mrpNumber]);

  const handleSyncBOM = async () => {
    if (!currentPlan?._id) return;
    const token = localStorage.getItem('token') || '';
    try {
      setSyncingBOM(true);
      const res = await apiPost(`/api/purchase/mrp/plan/${currentPlan._id}/sync-bom`, {}, token);
      if (res?.success && res?.mrpPlan) {
        setCurrentPlan(res.mrpPlan);
        fetchLinkedOutwardPOs(res.mrpPlan);
        if (onPlanUpdated) {
          onPlanUpdated(res.mrpPlan);
        }
      }
    } catch (err: any) {
      console.error("Failed to sync BOM:", err);
    } finally {
      setSyncingBOM(false);
    }
  };

  const fetchLinkedOutwardPOs = async (planObj: any) => {
    if (!planObj) return;
    setLoadingOutwardPOs(true);
    try {
      const token = localStorage.getItem('token') || '';
      const res = await apiGet('/api/purchase/po', token);
      const allPos: any[] = res?.pos || res?.purchaseOrders || [];

      const planIdStr = String(planObj._id || '').trim();
      const planMrpNum = String(planObj.mrpNumber || '').trim().toLowerCase();

      // Collect all PO numbers referenced on requirement lines or nested BOM lines
      const reqPoNumbers = new Set<string>();
      const collectFromReqs = (list?: any[]) => {
        (list || []).forEach((r: any) => {
          if (r?.poNumber) {
            String(r.poNumber)
              .split(',')
              .map((s) => s.trim().toLowerCase())
              .filter(Boolean)
              .forEach((n) => reqPoNumbers.add(n));
          }
        });
      };
      collectFromReqs(planObj.rmRequirements);
      collectFromReqs(planObj.boRequirements);
      collectFromReqs(planObj.componentRequirements);
      collectFromReqs(planObj.subAssemblyRequirements);
      collectFromReqs(planObj.consumableRequirements);
      (planObj.fgItems || []).forEach((fg: any) => collectFromReqs(fg?.nestedMaterials));

      const matchedMap = new Map<string, any>();

      // Include any pre-populated linkedPOs on the plan first
      (planObj.linkedPOs || []).forEach((po: any) => {
        const key = String(po._id || po.poNumber || '');
        if (key) matchedMap.set(key, po);
      });

      // Match against full PO list (includes linkedGrns from /api/purchase/po)
      allPos.forEach((po: any) => {
        const poIdStr = String(po.mrpPlanId?._id || po.mrpPlanId || '').trim();
        const poNumLower = String(po.poNumber || '').trim().toLowerCase();
        const poMrpRaw = String(po.mrpNumber || '').trim().toLowerCase();
        const poMrpTokens = poMrpRaw.split(',').map((s) => s.trim()).filter(Boolean);

        const isIdMatch = Boolean(planIdStr && poIdStr && planIdStr === poIdStr);
        const isMrpNumMatch = Boolean(
          planMrpNum && (poMrpRaw === planMrpNum || poMrpTokens.includes(planMrpNum))
        );
        const isReqPoMatch = Boolean(poNumLower && reqPoNumbers.has(poNumLower));

        if (isIdMatch || isMrpNumMatch || isReqPoMatch) {
          const key = String(po._id || po.poNumber || '');
          if (key) matchedMap.set(key, po);
        }
      });

      setLinkedOutwardPOs(Array.from(matchedMap.values()));
    } catch (err) {
      console.warn("Could not fetch linked outward POs:", err);
      if (Array.isArray(planObj?.linkedPOs)) {
        setLinkedOutwardPOs(planObj.linkedPOs);
      }
    } finally {
      setLoadingOutwardPOs(false);
    }
  };

  const fetchFGGRNHistory = async () => {
    setLoadingGRN(true);
    try {
      const token = localStorage.getItem('token') || '';
      const res = await apiGet('/api/store/fg-grn', token);
      const allGrns = res?.grns || [];
      
      // Filter GRNs matching this MRP number or Customer PO
      const matching = allGrns.filter((g: any) => {
        const gMrp = (g.mrpNumber || '').trim();
        const gPo = (g.customerPoNumber || g.poNumber || '').trim();
        return (gMrp && gMrp === currentPlan.mrpNumber) || 
               (currentPlan.customerPoNumber && gPo && gPo === currentPlan.customerPoNumber);
      });

      setFgGrnHistory(matching);
    } catch (err) {
      console.warn("Could not fetch FG GRN history:", err);
    } finally {
      setLoadingGRN(false);
    }
  };

  const handleSavePlanName = async () => {
    if (!currentPlan?._id || savingName) return;
    const token = localStorage.getItem('token') || '';
    try {
      setSavingName(true);
      const trimmed = nameDraft.trim();
      const res = await apiPut(`/api/purchase/mrp/plan/${currentPlan._id}/name`, { planName: trimmed }, token);
      const updatedPlan = res?.mrpPlan ? { ...currentPlan, planName: res.mrpPlan.planName } : { ...currentPlan, planName: trimmed };
      setCurrentPlan(updatedPlan);
      setIsEditingName(false);
      if (onPlanUpdated) onPlanUpdated(updatedPlan);
      window.dispatchEvent(new CustomEvent('mrpPlanUpdated', { detail: { planId: currentPlan._id, planName: updatedPlan.planName } }));
    } catch (err) {
      console.error('Failed to rename MRP plan:', err);
    } finally {
      setSavingName(false);
    }
  };

  if (!isOpen || !currentPlan) return null;

  const deduplicateReqs = (list: any[]) => {
    const map = new Map<string, any>();
    (list || []).forEach(item => {
      const key = (item.material ? String(item.material) : '') ||
                  (item.materialCode ? item.materialCode.toLowerCase().trim() : '') ||
                  (item.materialName || item.name || '').toLowerCase().trim();
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, { ...item });
      } else {
        const existing = map.get(key)!;
        existing.requiredQuantity = (Number(existing.requiredQuantity || existing.quantity || 0)) + (Number(item.requiredQuantity || item.quantity || 0));
        existing.shortage = Math.max(0, (Number(existing.requiredQuantity || 0)) - (Number(existing.stockQuantity || existing.currentStock || 0)));
        if (!existing.description && (item.description || item.descriptions)) {
          existing.description = item.description || item.descriptions;
        }
      }
    });
    return Array.from(map.values());
  };

  const fgItems = useMemo(() => {
    const raw = currentPlan.fgItems || [];
    const map = new Map<string, any>();
    raw.forEach((fg: any) => {
      const key = (fg.fgItem?._id || fg.fgItem || fg.fgItemCode || fg.fgItemName || '').toString().toLowerCase().trim();
      if (!key) return;
      if (!map.has(key)) {
        map.set(key, { ...fg });
      } else {
        const existing = map.get(key);
        existing.quantity = (Number(existing.quantity) || 0) + (Number(fg.quantity) || 0);
        existing.receivedQuantity = (Number(existing.receivedQuantity) || 0) + (Number(fg.receivedQuantity) || 0);
        if (Array.isArray(fg.sourceBreakdown)) {
          if (!existing.sourceBreakdown) existing.sourceBreakdown = [];
          fg.sourceBreakdown.forEach((b: any) => existing.sourceBreakdown.push(b));
        }
      }
    });
    return Array.from(map.values());
  }, [currentPlan.fgItems]);

  const totalFGTarget = fgItems.reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0);
  const totalFGReceived = fgItems.reduce((sum: number, f: any) => sum + (Number(f.receivedQuantity) || 0), 0);
  const totalFGBalance = Math.max(0, totalFGTarget - totalFGReceived);
  const overallPercent = totalFGTarget > 0 ? Math.min(100, Math.round((totalFGReceived / totalFGTarget) * 100)) : 0;

  const rmRequirements = useMemo(() => deduplicateReqs(currentPlan.rmRequirements || []), [currentPlan.rmRequirements]);
  const boRequirements = useMemo(() => deduplicateReqs(currentPlan.boRequirements || []), [currentPlan.boRequirements]);
  const allChildMats = useMemo(() => deduplicateReqs([...(currentPlan.rmRequirements || []), ...(currentPlan.boRequirements || [])]), [currentPlan.rmRequirements, currentPlan.boRequirements]);
  const hasShortages = allChildMats.some((m: any) => (m.shortage || 0) > 0);
  const isProcurementFulfilled = !hasShortages;

  const totalIncome = Number(currentPlan.totalIncome || (currentPlan.fgItems || []).reduce((sum: number, f: any) => sum + (Number(f.totalPrice) || (Number(f.quantity || 0) * Number(f.sellingPrice || 0))), 0));
  const committedExpense = Number(currentPlan.committedExpense || 0);
  const totalEstimatedExpense = Number(currentPlan.totalEstimatedExpense || currentPlan.totalGrossMaterialCost || 0);
  const targetExpense = Number(currentPlan.targetExpense || 0);
  const effectiveExpense = committedExpense > 0 ? committedExpense : totalEstimatedExpense;
  const budgetStatus = currentPlan.budgetStatus || (
    targetExpense > 0
      ? (effectiveExpense > targetExpense ? 'Over Budget' : effectiveExpense >= targetExpense * 0.85 ? 'Near Limit' : 'Within Budget')
      : 'Unset'
  );
  const projectedGrossProfit = Number(currentPlan.projectedGrossProfit != null ? currentPlan.projectedGrossProfit : (totalIncome - effectiveExpense));
  const projectedMarginPercentage = currentPlan.projectedMarginPercentage != null
    ? Number(currentPlan.projectedMarginPercentage)
    : (totalIncome > 0 ? Math.round((projectedGrossProfit / totalIncome) * 10000) / 100 : 0);

  const handleExportPlanExcel = async () => {
    if (!currentPlan || exportingExcel) return;
    try {
      setExportingExcel(true);
      await exportMrpPlanPreviewToExcel({
        mrpPlan: currentPlan,
        fgItems,
        rmRequirements,
        boRequirements,
        linkedOutwardPOs,
      });
    } catch (err) {
      console.error("Failed to export MRP Demand Plan to Excel:", err);
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3 md:p-4 lg:p-5 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl w-full max-w-[96vw] 2xl:max-w-[1750px] xl:max-w-[1600px] lg:max-w-7xl max-h-[95vh] flex flex-col shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        
        {/* Modal Header */}
        <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-white flex justify-between items-start shrink-0 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              {isEditingName ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSavePlanName();
                      if (e.key === 'Escape') setIsEditingName(false);
                    }}
                    placeholder="Enter MRP Plan Name..."
                    className="w-52 px-2.5 py-1 text-xs font-bold rounded-lg border border-indigo-400 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={savingName}
                    onClick={handleSavePlanName}
                    className="p-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:opacity-50"
                    title="Save Name"
                  >
                    <Check size={12} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingName(false)}
                    className="p-1 rounded-lg bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    title="Cancel"
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <>
                  {currentPlan.planName && (
                    <span className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                      {currentPlan.planName}
                    </span>
                  )}
                  <span className="px-2.5 py-0.5 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg text-xs font-mono font-bold">
                    {currentPlan.mrpNumber}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(currentPlan.planName || '');
                      setIsEditingName(true);
                    }}
                    className="p-1 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 transition-colors cursor-pointer"
                    title={currentPlan.planName ? 'Rename MRP Plan' : 'Add MRP Plan Name'}
                  >
                    <Edit2 size={12} />
                  </button>
                </>
              )}
              {currentPlan.isBOMOutdated && (
                <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 flex items-center gap-1 animate-pulse">
                  <RefreshCw size={10} /> BOM Changed
                </span>
              )}
              {currentPlan.isConsolidated && (
                <span className="px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 flex items-center gap-1">
                  <Layers size={12} />
                  <span>Consolidated ({currentPlan.customerPOs?.length || 2} Customer POs)</span>
                </span>
              )}
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                currentPlan.status === 'Completed' ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' :
                currentPlan.status === 'In Production' ? 'bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800' :
                currentPlan.status === 'Partially Completed' ? 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-800' :
                'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
              }`}>
                {currentPlan.status}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-1.5 flex items-center gap-2 truncate">
              <Package className="text-teal-600 dark:text-teal-400 w-5 h-5 shrink-0" />
              <span>MRP Demand Plan & FG Inward Progress</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Customer: <strong className="text-slate-800 dark:text-slate-200">{currentPlan.customerName || "Internal Production"}</strong>
              {currentPlan.customerPoNumber && <span> • PO: <strong className="text-slate-800 dark:text-slate-200">{currentPlan.customerPoNumber}</strong></span>}
              {currentPlan.poDate && <span> • PO Date: <strong className="text-slate-800 dark:text-slate-200">{new Date(currentPlan.poDate).toLocaleDateString()}</strong></span>}
              {currentPlan.targetDate && <span> • Committed: <strong className="text-slate-800 dark:text-slate-200">{new Date(currentPlan.targetDate).toLocaleDateString()}</strong></span>}
              <span className="ml-2 pl-2 border-l border-slate-300 dark:border-slate-700">
                Created by: <strong className="text-slate-800 dark:text-slate-200">{currentPlan.createdByName || "Planner"}</strong>
                {currentPlan.updatedByName && (
                  <span className="text-amber-600 dark:text-amber-400 ml-2">
                    • Edited by: <strong>{currentPlan.updatedByName}</strong>
                  </span>
                )}
              </span>
            </p>
            {currentPlan.isConsolidated && currentPlan.customerPOs && currentPlan.customerPOs.length > 0 && (
              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                <span className="text-slate-600 dark:text-slate-400 font-semibold">Consolidated POs:</span>
                <button
                  type="button"
                  onClick={() => openLinkedPoModal({
                    mrpNumber: currentPlan.mrpNumber,
                    planTitle: currentPlan.planTitle,
                    customerName: currentPlan.customerName,
                    customerPOs: currentPlan.customerPOs,
                  })}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors shadow-2xs cursor-pointer"
                  title="Click to view all linked customer POs"
                >
                  <FileText size={11} className="text-indigo-600 dark:text-indigo-400" />
                  <span>View Linked Customer POs ({currentPlan.customerPOs.length})</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 ml-2">
            {/* Budget & Financial Intelligence Popup Button */}
            {(() => {
              const committedExpense = Number(currentPlan.committedExpense || 0);
              const targetExpense = Number(currentPlan.targetExpense || 0);
              const budgetStatus = currentPlan.budgetStatus || (
                targetExpense > 0 
                  ? (committedExpense > targetExpense ? 'Over Budget' : committedExpense >= targetExpense * 0.85 ? 'Near Limit' : 'Within Budget')
                  : 'Unset'
              );

              return (
                <button
                  type="button"
                  onClick={() => setIsBudgetModalOpen(true)}
                  className={`px-3 py-1.5 rounded-xl border font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer shadow-2xs ${
                    budgetStatus === 'Over Budget'
                      ? 'bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/70 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800'
                      : budgetStatus === 'Near Limit'
                      ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/70 dark:hover:bg-amber-900 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                      : budgetStatus === 'Within Budget'
                      ? 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/70 dark:hover:bg-emerald-900 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                      : 'bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                  title="View Financial Intelligence & Target Budget Guard Dashboard"
                >
                  <IndianRupee size={13} className="shrink-0" />
                  <span>Budget: {targetExpense > 0 ? `₹${targetExpense.toLocaleString('en-IN')}` : 'Unset'}</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-md font-extrabold ${
                    budgetStatus === 'Over Budget' ? 'bg-rose-200/80 dark:bg-rose-900 text-rose-900 dark:text-rose-100' :
                    budgetStatus === 'Near Limit' ? 'bg-amber-200/80 dark:bg-amber-900 text-amber-900 dark:text-amber-100' :
                    budgetStatus === 'Within Budget' ? 'bg-emerald-200/80 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-100' :
                    'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                  }`}>
                    {budgetStatus === 'Over Budget' ? '🚨 Over Budget' :
                     budgetStatus === 'Near Limit' ? '⚠️ Near Limit' :
                     budgetStatus === 'Within Budget' ? '✅ In Budget' : 'Unset'}
                  </span>
                </button>
              );
            })()}

            <button
              type="button"
              onClick={handleExportPlanExcel}
              disabled={exportingExcel}
              className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold text-xs rounded-xl border border-emerald-200 dark:border-emerald-800 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Download 3-Sheet Excel (Planned Items Summary, PO-Wise Complete Details & BOM Material Requirements)"
            >
              {exportingExcel ? (
                <Loader2 size={13} className="animate-spin text-emerald-600 dark:text-emerald-400" />
              ) : (
                <FileSpreadsheet size={13} className="text-emerald-600 dark:text-emerald-400" />
              )}
              <span>{exportingExcel ? "Exporting..." : "Export Excel"}</span>
            </button>

            <button
              type="button"
              onClick={handleExportNestedBOMPDF}
              className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold text-xs rounded-xl border border-indigo-200 dark:border-indigo-800 transition-all flex items-center gap-1.5 cursor-pointer"
              title="Download Full Multi-Level Nested BOM PDF"
            >
              <Download size={13} className="text-indigo-600 dark:text-indigo-400" />
              <span>Export Nested BOM</span>
            </button>

            <button
              type="button"
              onClick={handleSyncBOM}
              disabled={syncingBOM}
              className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-bold text-xs rounded-xl border border-amber-200 dark:border-amber-800 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Synchronize latest BOM configurations, Customer PO quantities & prices, and Sales Price Lists"
            >
              <RefreshCw size={13} className={syncingBOM ? "animate-spin text-amber-600" : ""} />
              <span>{syncingBOM ? "Syncing..." : "Sync Plan (BOM & PO)"}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              title="Close"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-5 text-xs sm:text-sm">
          
          {/* Outdated BOM Alert Banner */}
          {currentPlan.isBOMOutdated && (
            <div className="p-3 bg-amber-500/10 border border-amber-400/30 rounded-xl flex items-center justify-between gap-3 text-amber-800 dark:text-amber-300 text-xs">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} className="text-amber-600 shrink-0" />
                <span><strong>Finished Goods BOM Changed:</strong> The BOM for items in this plan was updated in the catalog. Click <strong>Sync Latest BOM</strong> to refresh Raw Material, Bought-Out quantities, and cost estimates.</span>
              </div>
              <button
                type="button"
                onClick={handleSyncBOM}
                disabled={syncingBOM}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white font-semibold rounded-lg text-xs transition-colors shrink-0 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={12} className={syncingBOM ? "animate-spin" : ""} />
                Sync Now
              </button>
            </div>
          )}
          
          {/* 1. Top KPI Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/60">
              <span className="text-[10px] font-extrabold uppercase text-slate-400">Target Order Qty</span>
              <div className="text-xl font-black text-slate-900 dark:text-white mt-0.5">
                {totalFGTarget} <span className="text-xs font-semibold text-slate-400">units</span>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/60">
              <span className="text-[10px] font-extrabold uppercase text-teal-600">FG GRN Received</span>
              <div className="text-xl font-black text-teal-600 mt-0.5">
                {totalFGReceived} <span className="text-xs font-semibold text-slate-400">({overallPercent}%)</span>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/60">
              <span className="text-[10px] font-extrabold uppercase text-amber-600">Balance Units Left</span>
              <div className="text-xl font-black text-amber-600 mt-0.5">
                {totalFGBalance} <span className="text-xs font-semibold text-slate-400">units</span>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/60">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-extrabold uppercase text-slate-400">Procurement & Linked POs</span>
                <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400">
                  {linkedOutwardPOs.length} PO{linkedOutwardPOs.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 flex-wrap">
                {isProcurementFulfilled ? (
                  <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 font-bold rounded-md text-[10px] border border-emerald-200">
                    ✅ Fulfilled
                  </span>
                ) : (
                  <span className="px-2 py-0.5 bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-bold rounded-md text-[10px] border border-amber-200">
                    ⏳ Shortages Pending
                  </span>
                )}
                {linkedOutwardPOs.length > 0 && (
                  <span className="text-xs font-black font-mono text-slate-800 dark:text-slate-200">
                    ₹{Math.round(
                      linkedOutwardPOs.reduce(
                        (s, p) => s + (Number(p.grandTotal ?? p.totalAmount ?? 0) || 0),
                        0
                      )
                    ).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 2. Finished Goods Order Line Items */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
              <Package size={14} className="text-indigo-600" />
              Finished Goods (FG) Items Demand
            </h3>

            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto shadow-xs">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 dark:bg-slate-800/60 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="p-3">FG Item Name & Description</th>
                    <th className="p-3 text-center">BOM Ref</th>
                    <th className="p-3 text-center">Order Target</th>
                    <th className="p-3 text-right">PO Price & Revenue</th>
                    <th className="p-3 text-right">RM / BOM Cost</th>
                    <th className="p-3 text-center">PO Date</th>
                    <th className="p-3 text-center">Committed Date</th>
                    <th className="p-3 text-center">FG GRN Received</th>
                    <th className="p-3 text-center">Balance Qty</th>
                    <th className="p-3 text-center">Completion %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {fgItems.map((fg: any, idx: number) => {
                    const fgQty = Number(fg.quantity) || 1;
                    const recQty = Number(fg.receivedQuantity) || 0;
                    const balQty = Math.max(0, fgQty - recQty);
                    const pct = Math.min(100, Math.round((recQty / fgQty) * 100));
                    const itemName = fg.fgItem?.name || fg.fgItemName || "FG Item";
                    const itemDesc = fg.fgItem?.description || fg.fgItem?.descriptions || fg.description;
                    const hasNested = Array.isArray(fg.nestedMaterials) && fg.nestedMaterials.length > 0;
                    const isExpanded = Boolean(expandedFgBoms[idx]);

                    // Compute or read per-FG-line-item RM/BOM cost
                    const computedNestedTotal = hasNested
                      ? fg.nestedMaterials.reduce((acc: number, nMat: any, nIdx: number) => {
                          const nextMat = fg.nestedMaterials[nIdx + 1];
                          const isParentExploded = Boolean(nextMat && Number(nextMat.level || 1) > Number(nMat.level || 1));
                          if (isParentExploded) return acc;
                          const gCost = Number(nMat.grossCost || (Number(nMat.totalRequired || 0) * Number(nMat.unitCost || 0)) || 0);
                          return acc + gCost;
                        }, 0)
                      : 0;
                    const lineRmTotalCost = Number(fg.rmTotalCost || 0) > 0 ? Number(fg.rmTotalCost) : Math.round(computedNestedTotal * 100) / 100;
                    const lineRmUnitCost = Number(fg.rmUnitCost || 0) > 0 ? Number(fg.rmUnitCost) : (fgQty > 0 ? Math.round((lineRmTotalCost / fgQty) * 100) / 100 : 0);
                    const lineRmOnly = Number(fg.rmOnlyCost || 0);
                    const lineBoOnly = Number(fg.boOnlyCost || 0);

                    return (
                      <React.Fragment key={idx}>
                        <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                          <td className="p-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <strong className="text-slate-900 dark:text-white block font-bold text-xs sm:text-sm">{itemName}</strong>
                              {fg.sourceBreakdown && fg.sourceBreakdown.length > 1 ? (
                                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => openLinkedPoModal({
                                      mrpNumber: currentPlan.mrpNumber,
                                      fgItemName: itemName,
                                      sourceBreakdown: fg.sourceBreakdown,
                                    })}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 hover:bg-blue-100 dark:bg-blue-950 dark:hover:bg-blue-900 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 transition-colors shadow-2xs cursor-pointer"
                                    title="View customer PO allocation breakdown"
                                  >
                                    <span>📄 {fg.sourceBreakdown.length} Linked POs</span>
                                  </button>
                                </div>
                              ) : fg.customerPoNumber ? (
                                <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold font-mono bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300 border border-blue-200">
                                    PO: {fg.customerPoNumber}
                                  </span>
                                  {fg.currency && fg.currency !== 'INR' && Number(fg.originalSellingPrice || 0) > 0 && (
                                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold font-mono bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300">
                                      {getCurrencySymbol(fg.currency)}{Number(fg.originalSellingPrice).toLocaleString()} {fg.currency} @ ₹{Number(fg.exchangeRate || 1)}
                                    </span>
                                  )}
                                  {fg.customerName && (
                                    <span className="text-[10px] text-slate-400 font-medium">({fg.customerName})</span>
                                  )}
                                </div>
                              ) : null}
                            </div>
                            {itemDesc && <span className="block text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">{itemDesc}</span>}
                            
                            {/* Nested BOM Accordion Trigger */}
                            <div className="mt-1.5">
                              {hasNested ? (
                                <button
                                  type="button"
                                  onClick={() => toggleFgBom(idx)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                                >
                                  {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                  <span>{isExpanded ? "Hide Nested BOM" : `View Nested BOM (${fg.nestedMaterials.length} components)`}</span>
                                </button>
                              ) : (
                                <span className="text-[9.5px] text-slate-400 italic block">
                                  No nested BOM attached (Click &quot;Sync Plan&quot; to explode)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="p-3 text-center font-mono text-[10px] text-slate-500">
                            {fg.bomNumber || "BOM-Active"}
                          </td>
                          <td className="p-3 text-center font-bold text-slate-800 dark:text-slate-200">
                            {fgQty} {fg.unit || 'PCS'}
                          </td>
                          <td className="p-3 text-right font-mono">
                            <div className="font-bold text-slate-800 dark:text-slate-200">
                              ₹{(Number(fg.totalPrice) || (fgQty * Number(fg.sellingPrice || 0))).toLocaleString('en-IN')}
                            </div>
                            {Number(fg.sellingPrice || 0) > 0 && (
                              <div className="text-[10px] text-slate-400">
                                @ ₹{Number(fg.sellingPrice).toLocaleString('en-IN')}/{fg.unit || 'PCS'}
                              </div>
                            )}
                            {fg.currency && fg.currency !== 'INR' && Number(fg.originalSellingPrice || 0) > 0 && (
                              <div className="text-[9.5px] text-amber-600 dark:text-amber-400 font-bold">
                                Orig: {getCurrencySymbol(fg.currency)}{Number(fg.originalSellingPrice).toLocaleString()} (@ ₹{Number(fg.exchangeRate || 1)})
                              </div>
                            )}
                            {fg.priceSource && (
                              <span className="inline-block text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 mt-0.5">
                                {fg.priceSource.includes('Customer PO') ? fg.priceSource : 'Customer PO Agreed'}
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-right font-mono" title={lineRmTotalCost > 0 ? `RM: ₹${lineRmOnly.toLocaleString('en-IN')} | BO: ₹${lineBoOnly.toLocaleString('en-IN')}` : undefined}>
                            <div className="font-bold text-amber-700 dark:text-amber-400">
                              ₹{lineRmTotalCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              @ ₹{lineRmUnitCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/{fg.unit || 'PCS'}
                            </div>
                            {(lineRmOnly > 0 || lineBoOnly > 0) && (
                              <div className="text-[9px] text-slate-400 mt-0.5">
                                RM: ₹{Math.round(lineRmOnly).toLocaleString('en-IN')} • BO: ₹{Math.round(lineBoOnly).toLocaleString('en-IN')}
                              </div>
                            )}
                          </td>
                          <td className="p-3 text-center text-[11px] text-slate-500">
                            {fg.poDeliveryDate ? new Date(fg.poDeliveryDate).toLocaleDateString() : "-"}
                          </td>
                          <td className="p-3 text-center text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                            {fg.targetDate ? new Date(fg.targetDate).toLocaleDateString() : "-"}
                          </td>
                          <td className="p-3 text-center font-bold text-teal-600">
                            {recQty} {fg.unit || 'PCS'}
                          </td>
                          <td className="p-3 text-center">
                            {balQty > 0 ? (
                              <span className="font-bold text-amber-600">{balQty} {fg.unit || 'PCS'}</span>
                            ) : (
                              <span className="font-bold text-emerald-600">0 (Fulfilled)</span>
                            )}
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <div className="w-16 bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
                                <div className="bg-teal-500 h-full rounded-full" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="font-bold text-[10px] text-slate-600 dark:text-slate-400">{pct}%</span>
                            </div>
                          </td>
                        </tr>

                        {/* Hierarchical Nested BOM Breakdown for this FG item */}
                        {isExpanded && hasNested && (
                          <tr className="bg-indigo-50/20 dark:bg-indigo-950/20">
                            <td colSpan={10} className="p-3 pl-6 pr-6">
                              <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-800/60 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
                                <div className="p-2.5 bg-indigo-50/70 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between flex-wrap gap-2">
                                  <span className="font-bold text-xs text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                                    <Layers size={13} className="text-indigo-600" />
                                    Exploded Nested BOM: {itemName} ({fg.bomNumber || "BOM-Active"})
                                  </span>
                                  <div className="flex items-center gap-3 text-[10px] font-mono">
                                    <span className="text-slate-500">
                                      {fg.nestedMaterials.length} Component{fg.nestedMaterials.length > 1 ? 's' : ''} Exploded
                                    </span>
                                    <span className="font-bold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                                      Total BOM Cost: ₹{lineRmTotalCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (₹{lineRmUnitCost.toLocaleString('en-IN')}/{fg.unit || 'PCS'})
                                    </span>
                                  </div>
                                </div>
                                <table className="w-full text-xs text-left">
                                  <thead className="bg-slate-50/80 dark:bg-slate-800/50 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-800 text-[10.5px]">
                                    <tr>
                                      <th className="p-2">Component Name & Description</th>
                                      <th className="p-2 text-center">Level</th>
                                      <th className="p-2 text-center">Type</th>
                                      <th className="p-2 text-center">Qty / FG</th>
                                      <th className="p-2 text-center">Gross Required</th>
                                      <th className="p-2 text-right">Unit Rate</th>
                                      <th className="p-2 text-right">Total Cost</th>
                                      <th className="p-2 text-center">Stock in Hand</th>
                                      <th className="p-2 text-center">Shortage</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                    {fg.nestedMaterials.map((nMat: any, nIdx: number) => {
                                      const indent = nMat.level ? (nMat.level - 1) * 16 : 0;
                                      const nUnitCost = Number(nMat.unitCost || 0);
                                      const nGrossReq = Number(nMat.totalRequired || nMat.requiredQuantity || 0);
                                      const nGrossCost = Number(nMat.grossCost || (nGrossReq * nUnitCost) || 0);
                                      return (
                                        <tr key={nIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                                          <td className="p-2">
                                            <div style={{ paddingLeft: `${indent}px` }} className="flex items-center gap-1.5">
                                              {nMat.level > 1 && <span className="text-slate-300 font-mono">↳</span>}
                                              <div>
                                                <span className="font-bold text-slate-800 dark:text-slate-200 block">{nMat.materialName}</span>
                                                {nMat.description && (
                                                  <span className="text-[10px] text-slate-500 italic block mt-0.5 line-clamp-1">{nMat.description}</span>
                                                )}
                                              </div>
                                            </div>
                                          </td>
                                          <td className="p-2 text-center font-mono text-[10px] text-slate-500">
                                            Level {nMat.level || 1}
                                          </td>
                                          <td className="p-2 text-center">
                                            <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                                              nMat.itemType === 'SubAssembly' ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' :
                                              nMat.itemType === 'Component' ? 'bg-purple-100 text-purple-700 dark:bg-purple-950 dark:text-purple-300' :
                                              nMat.itemType === 'BO' ? 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300' :
                                              nMat.itemType === 'Assembly' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' :
                                              'bg-cyan-100 text-cyan-700 dark:bg-cyan-950 dark:text-cyan-300'
                                            }`}>
                                              {nMat.itemType || "RM"}
                                            </span>
                                          </td>
                                          <td className="p-2 text-center font-mono text-slate-600 dark:text-slate-400">
                                            {nMat.quantityPerFG || 1} {nMat.unit || 'PCS'}
                                          </td>
                                          <td className="p-2 text-center font-mono font-bold text-slate-800 dark:text-slate-200">
                                            {nGrossReq} {nMat.unit || 'PCS'}
                                          </td>
                                          <td className="p-2 text-right font-mono text-slate-700 dark:text-slate-300">
                                            {nUnitCost > 0 ? `₹${nUnitCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}
                                          </td>
                                          <td className="p-2 text-right font-mono font-bold text-amber-700 dark:text-amber-400">
                                            {nGrossCost > 0 ? `₹${nGrossCost.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}
                                          </td>
                                          <td className="p-2 text-center font-mono text-slate-600 dark:text-slate-400">
                                            {nMat.currentStock || nMat.currentPhysicalStock || 0} {nMat.unit || 'PCS'}
                                          </td>
                                          <td className="p-2 text-center">
                                            {(nMat.shortage || nMat.netShortage || 0) > 0 ? (
                                              <span className="font-bold font-mono text-rose-600 dark:text-rose-400">
                                                {nMat.shortage || nMat.netShortage} {nMat.unit || 'PCS'}
                                              </span>
                                            ) : (
                                              <span className="font-bold text-[10px] text-emerald-600">Available</span>
                                            )}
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
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2.5 Material Requirements Breakdown (RM & BO as per Latest BOM) */}
          <div className="space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Boxes size={14} className="text-cyan-600" />
                Material Requirements (As per Latest BOM)
              </h3>
              
              <div className="flex bg-slate-100 dark:bg-slate-800 p-0.5 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveMaterialTab('all')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeMaterialTab === 'all'
                      ? 'bg-white dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  All ({allChildMats.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMaterialTab('rm')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeMaterialTab === 'rm'
                      ? 'bg-white dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Raw Materials ({rmRequirements.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveMaterialTab('bo')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    activeMaterialTab === 'bo'
                      ? 'bg-white dark:bg-slate-900 text-cyan-600 dark:text-cyan-400 shadow-xs'
                      : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Bought-Out ({boRequirements.length})
                </button>
              </div>
            </div>

            {/* Materials Table */}
            {allChildMats.length === 0 ? (
              <div className="p-4 text-center bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-400">
                No material requirements exploded for this plan.
              </div>
            ) : (
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                <div className="max-h-64 overflow-y-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 text-slate-500 font-bold border-b border-slate-200 dark:border-slate-700">
                      <tr>
                        <th className="p-2.5">Item Name & Technical Description</th>
                        <th className="p-2.5 text-center">Type</th>
                        <th className="p-2.5 text-center">Required Qty</th>
                        <th className="p-2.5 text-center">Stock in Hand</th>
                        <th className="p-2.5 text-center">Shortage Qty</th>
                        <th className="p-2.5 text-right">Unit Rate & Cost</th>
                        <th className="p-2.5 text-center">Procurement Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {(activeMaterialTab === 'all'
                        ? allChildMats
                        : activeMaterialTab === 'rm'
                        ? rmRequirements
                        : boRequirements
                      ).map((item: any, mIdx: number) => {
                        const itemName = item.materialName || item.name || "Material";
                        const itemDesc = item.descriptions || item.description || item.specification || "";
                        const reqQty = Number(item.requiredQuantity || item.quantity || 0);
                        const stockQty = Number(item.stockQuantity || item.currentStock || 0);
                        const shortageQty = Number(item.shortage || 0);
                        const isShortage = shortageQty > 0;
                        const unit = item.unit || "NOS";
                        const itemType = item.itemType || (item.isBoughtOut ? "Bought-Out" : "Raw Material");

                        return (
                          <tr key={mIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                            {/* Item Name & Description (Strict rule compliance: AGENTS.md) */}
                            <td className="p-2.5">
                              <div className="font-bold text-xs text-slate-900 dark:text-white">
                                {itemName}
                              </div>
                              {itemDesc ? (
                                <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">
                                  {itemDesc}
                                </div>
                              ) : null}
                            </td>

                            <td className="p-2.5 text-center">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                itemType.toLowerCase().includes('bought')
                                  ? 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200'
                                  : 'bg-cyan-50 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border border-cyan-200'
                              }`}>
                                {itemType}
                              </span>
                            </td>

                            <td className="p-2.5 text-center font-bold text-slate-800 dark:text-slate-200">
                              <div>{reqQty} {unit}</div>
                              {Boolean(item.hasSecondaryUnit && item.secondaryUnit && Number(item.secondaryRequiredQuantity) > 0) && (
                                <div className="text-[10px] text-slate-500 font-normal mt-0.5">({item.secondaryRequiredQuantity} {item.secondaryUnit})</div>
                              )}
                            </td>

                            <td className="p-2.5 text-center font-medium text-slate-600 dark:text-slate-300">
                              <div>{stockQty} {unit}</div>
                              {Boolean(item.hasSecondaryUnit && item.secondaryUnit && Number(item.secondaryCurrentStock) > 0) && (
                                <div className="text-[10px] text-slate-500 font-normal mt-0.5">({item.secondaryCurrentStock} {item.secondaryUnit})</div>
                              )}
                            </td>

                            <td className="p-2.5 text-center">
                              {isShortage ? (
                                <div>
                                  <span className="font-bold text-rose-600 dark:text-rose-400">
                                    {shortageQty} {unit}
                                  </span>
                                  {Boolean(item.hasSecondaryUnit && item.secondaryUnit && Number(item.secondaryShortage) > 0) && (
                                    <div className="text-[10px] text-rose-500/80 font-normal mt-0.5">({item.secondaryShortage} {item.secondaryUnit})</div>
                                  )}
                                </div>
                              ) : (
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                  0 (In Stock)
                                </span>
                              )}
                            </td>

                            <td className="p-2.5 text-right font-mono text-slate-700 dark:text-slate-300">
                              <div>₹{(Number(item.grossCost || item.estimatedCost || (reqQty * Number(item.unitCost || 0))) || 0).toLocaleString('en-IN')}</div>
                              {Number(item.unitCost || 0) > 0 && (
                                <div className="text-[10px] text-slate-400">@ ₹{Number(item.unitCost).toLocaleString('en-IN')}/{unit}</div>
                              )}
                              {item.costSource && (
                                <span className={`inline-block text-[9px] font-semibold px-1 py-0.2 rounded mt-0.5 ${
                                  item.costSource.includes('Contracted')
                                    ? 'bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800'
                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                                }`} title={item.costSource}>
                                  {item.costSource.includes('Contracted') ? 'PO Contracted' : item.costSource}
                                </span>
                              )}
                            </td>

                            <td className="p-2.5 text-center">
                              {item.poNumber ? (
                                <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                  PO: {item.poNumber}
                                </span>
                              ) : item.status === 'PO Raised' ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                  PO Raised
                                </span>
                              ) : isShortage ? (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                                  Needs Purchase
                                </span>
                              ) : (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Stock Covered
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* 2.75 Linked Outward Purchase Orders (Material & Job Work POs) */}
          <div className="space-y-2">
            {(() => {
              const materialPOs = linkedOutwardPOs.filter(
                (p) => (p.poType || 'standard').toLowerCase() !== 'jobwork'
              );
              const jobworkPOs = linkedOutwardPOs.filter(
                (p) => (p.poType || '').toLowerCase() === 'jobwork'
              );
              const displayedPOs =
                activeOutwardPoTab === 'standard'
                  ? materialPOs
                  : activeOutwardPoTab === 'jobwork'
                  ? jobworkPOs
                  : linkedOutwardPOs;

              const fmtPrimary = (val: any) => {
                const n = Number(val);
                if (!Number.isFinite(n)) return '0';
                return Number(n.toFixed(2)).toString();
              };
              const fmtSecondary = (val: any) => {
                const n = Number(val);
                if (!Number.isFinite(n)) return '0';
                return Math.round(n).toString();
              };

              return (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                        <Truck size={14} className="text-indigo-600" />
                        Linked Outward Purchase Orders ({linkedOutwardPOs.length} POs)
                      </h3>
                      {loadingOutwardPOs && (
                        <RefreshCw size={12} className="animate-spin text-indigo-600" />
                      )}
                    </div>

                    {/* Segmented Floating Pill Filter Tabs (Rule 7) */}
                    <div className="flex overflow-x-auto max-w-full no-scrollbar bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs gap-1.5 scroll-smooth shrink-0 w-fit">
                      <button
                        type="button"
                        onClick={() => setActiveOutwardPoTab('all')}
                        className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                          activeOutwardPoTab === 'all'
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <FileText size={15} className={activeOutwardPoTab === 'all' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
                        <span>All Outward POs ({linkedOutwardPOs.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveOutwardPoTab('standard')}
                        className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                          activeOutwardPoTab === 'standard'
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <Package size={15} className={activeOutwardPoTab === 'standard' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
                        <span>Material POs ({materialPOs.length})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveOutwardPoTab('jobwork')}
                        className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                          activeOutwardPoTab === 'jobwork'
                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <Wrench size={15} className={activeOutwardPoTab === 'jobwork' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
                        <span>Job Work POs ({jobworkPOs.length})</span>
                      </button>
                    </div>
                  </div>

                  {displayedPOs.length === 0 ? (
                    <div className="p-6 text-center bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800">
                      <Truck className="w-8 h-8 text-slate-300 mx-auto mb-1.5 opacity-60" />
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        No Linked Outward POs Found
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        When Material POs or Job Work Outward POs are raised against MRP #{currentPlan.mrpNumber}, they will appear here with ordered &amp; received quantities.
                      </p>
                    </div>
                  ) : (
                    <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                      <div className="max-h-80 overflow-y-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-700">
                            <tr>
                              <th className="p-3 whitespace-nowrap">PO Number &amp; Type</th>
                              <th className="p-3 whitespace-nowrap">Vendor</th>
                              <th className="p-3 min-w-[260px]">Item Name &amp; Technical Description</th>
                              <th className="p-3 text-center whitespace-nowrap">Ordered vs Received</th>
                              <th className="p-3 whitespace-nowrap">Store GRN Receipts</th>
                              <th className="p-3 text-right whitespace-nowrap">PO Amount</th>
                              <th className="p-3 text-center whitespace-nowrap">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {displayedPOs.map((po: any, poIdx: number) => {
                              const poKey = String(po._id || po.poNumber || poIdx);
                              const isJobWork = (po.poType || '').toLowerCase() === 'jobwork';
                              const vendorName =
                                (typeof po.vendor === 'object' ? po.vendor?.name : '') ||
                                po.vendorName ||
                                'Vendor';
                              const vendorSub =
                                (typeof po.vendor === 'object' ? po.vendor?.gst || po.vendor?.phone : '') || '';
                              const poDate = po.orderDate || po.createdAt;
                              const formattedPoDate = poDate
                                ? new Date(poDate).toLocaleDateString('en-GB', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                  })
                                : '-';
                              const items: any[] = Array.isArray(po.items) ? po.items : [];
                              const firstItem = items[0];
                              const firstItemName =
                                firstItem?.material?.name ||
                                firstItem?.materialName ||
                                firstItem?.name ||
                                'PO Item';
                              const firstItemDesc =
                                getItemDescription(firstItem?.material) ||
                                getItemDescription(firstItem) ||
                                '';
                              const isExpanded = Boolean(expandedOutwardPOs[poKey]);

                              const totalOrdered = items.reduce(
                                (s, i) => s + (Number(i.quantity) || 0),
                                0
                              );
                              const totalReceived = items.reduce(
                                (s, i) => s + (Number(i.receivedQuantity) || 0),
                                0
                              );
                              const primaryUnit = firstItem?.unit || 'NOS';
                              const linkedGrns: any[] = Array.isArray(po.linkedGrns) ? po.linkedGrns : [];
                              const grandTotal = Number(po.grandTotal ?? po.totalAmount ?? 0) || 0;
                              const poStatus = po.status || 'Released';

                              return (
                                <React.Fragment key={poKey}>
                                  <tr className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 align-top">
                                    {/* PO Number & Type */}
                                    <td className="p-3 whitespace-nowrap">
                                      <div className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                        {po.poNumber || `PO-${poIdx + 1}`}
                                      </div>
                                      <div className="text-[10px] text-slate-500 mt-0.5">
                                        {formattedPoDate}
                                      </div>
                                      <div className="mt-1 flex items-center gap-1 flex-wrap">
                                        {isJobWork ? (
                                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                                            Job Work PO
                                          </span>
                                        ) : (
                                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                            Material PO
                                          </span>
                                        )}
                                        {po.challanNumber && (
                                          <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                                            Challan: {po.challanNumber}
                                          </span>
                                        )}
                                      </div>
                                    </td>

                                    {/* Vendor */}
                                    <td className="p-3">
                                      <div className="font-bold text-slate-800 dark:text-slate-200">
                                        {vendorName}
                                      </div>
                                      {vendorSub && (
                                        <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                                          {vendorSub}
                                        </div>
                                      )}
                                      {po.processType && (
                                        <div className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold mt-0.5">
                                          Process: {po.processType}
                                        </div>
                                      )}
                                    </td>

                                    {/* Item Name & Technical Description (Strict Rule 1 compliance) */}
                                    <td className="p-3 min-w-[260px]">
                                      {firstItem ? (
                                        <div>
                                          <ItemNameAndDescription
                                            name={firstItemName}
                                            description={firstItemDesc}
                                          />
                                          {items.length > 1 && (
                                            <button
                                              type="button"
                                              onClick={() => toggleOutwardPO(poKey)}
                                              className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                                            >
                                              {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                                              <span>
                                                {isExpanded
                                                  ? `Hide ${items.length} Line Items`
                                                  : `+${items.length - 1} more item${items.length - 1 > 1 ? 's' : ''} (View all ${items.length})`}
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      ) : (
                                        <span className="text-slate-400 italic">No items listed</span>
                                      )}
                                    </td>

                                    {/* Ordered vs Received Qty */}
                                    <td className="p-3 text-center whitespace-nowrap">
                                      <div className="font-bold text-slate-800 dark:text-slate-200">
                                        Ord: {fmtPrimary(totalOrdered)} {primaryUnit}
                                      </div>
                                      {Boolean(
                                        items.length === 1 &&
                                          firstItem?.hasSecondaryUnit &&
                                          firstItem?.secondaryUnit &&
                                          Number(firstItem?.secondaryQuantity) > 0
                                      ) && (
                                        <div className="text-[10px] text-slate-500">
                                          ({fmtSecondary(firstItem.secondaryQuantity)} {firstItem.secondaryUnit})
                                        </div>
                                      )}
                                      <div
                                        className={`text-[11px] font-bold mt-0.5 ${
                                          totalReceived >= totalOrdered && totalOrdered > 0
                                            ? 'text-emerald-600 dark:text-emerald-400'
                                            : totalReceived > 0
                                            ? 'text-teal-600 dark:text-teal-400'
                                            : 'text-amber-600 dark:text-amber-400'
                                        }`}
                                      >
                                        Rec: {fmtPrimary(totalReceived)} {primaryUnit}
                                      </div>
                                    </td>

                                    {/* Linked Store GRN Receipts */}
                                    <td className="p-3">
                                      {linkedGrns.length > 0 ? (
                                        <div className="flex flex-col gap-1">
                                          {linkedGrns.map((g: any, gIdx: number) => (
                                            <div
                                              key={gIdx}
                                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-[10px] font-semibold w-fit"
                                            >
                                              <span className="font-mono font-bold">{g.grnNumber}</span>
                                              {g.receivedDate && (
                                                <span className="text-slate-400">
                                                  • {new Date(g.receivedDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
                                                </span>
                                              )}
                                              {Number(g.totalReceivedQty) > 0 && (
                                                <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                                                  ({fmtPrimary(g.totalReceivedQty)})
                                                </span>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="text-[11px] text-slate-400 italic">Pending GRN</span>
                                      )}
                                    </td>

                                    {/* PO Amount */}
                                    <td className="p-3 text-right font-mono whitespace-nowrap">
                                      <div className="font-bold text-slate-900 dark:text-white">
                                        ₹{grandTotal.toLocaleString('en-IN')}
                                      </div>
                                      {Number(po.taxAmount || 0) > 0 && (
                                        <div className="text-[10px] text-slate-400">
                                          Incl. Tax ₹{Number(po.taxAmount).toLocaleString('en-IN')}
                                        </div>
                                      )}
                                    </td>

                                    {/* Status */}
                                    <td className="p-3 text-center whitespace-nowrap">
                                      <span
                                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                          poStatus === 'Completed' || poStatus === 'Received'
                                            ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                            : poStatus === 'Partially Received'
                                            ? 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800'
                                            : poStatus === 'Cancelled'
                                            ? 'bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                                            : 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800'
                                        }`}
                                      >
                                        {poStatus}
                                      </span>
                                    </td>
                                  </tr>

                                  {/* Expandable Multi-Item Breakdown for this Outward PO */}
                                  {isExpanded && items.length > 1 && (
                                    <tr className="bg-indigo-50/20 dark:bg-indigo-950/20">
                                      <td colSpan={7} className="p-3 pl-6 pr-6">
                                        <div className="rounded-xl border border-indigo-200/70 dark:border-indigo-800/60 bg-white dark:bg-slate-900 overflow-hidden shadow-xs">
                                          <div className="p-2 bg-indigo-50/70 dark:bg-indigo-950/40 border-b border-indigo-100 dark:border-indigo-900/50 flex items-center justify-between">
                                            <span className="font-bold text-xs text-indigo-900 dark:text-indigo-200">
                                              Line Items in {po.poNumber} ({items.length} Items)
                                            </span>
                                          </div>
                                          <table className="w-full text-xs text-left">
                                            <thead className="bg-slate-50/80 dark:bg-slate-800/50 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-800 text-[10.5px]">
                                              <tr>
                                                <th className="p-2">Item Name &amp; Technical Description</th>
                                                <th className="p-2 text-center">Ordered Qty</th>
                                                <th className="p-2 text-center">Received Qty</th>
                                                <th className="p-2 text-center">Pending Qty</th>
                                                <th className="p-2 text-right">Rate</th>
                                                <th className="p-2 text-right">Line Amount</th>
                                              </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                              {items.map((line: any, lIdx: number) => {
                                                const lName =
                                                  line?.material?.name ||
                                                  line?.materialName ||
                                                  line?.name ||
                                                  'Item';
                                                const lDesc =
                                                  getItemDescription(line?.material) ||
                                                  getItemDescription(line) ||
                                                  '';
                                                const ordQ = Number(line.quantity) || 0;
                                                const recQ = Number(line.receivedQuantity) || 0;
                                                const pendQ = Math.max(0, ordQ - recQ);
                                                const u = line.unit || 'NOS';

                                                return (
                                                  <tr key={lIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                                                    <td className="p-2">
                                                      <ItemNameAndDescription
                                                        name={lName}
                                                        description={lDesc}
                                                      />
                                                    </td>
                                                    <td className="p-2 text-center font-bold text-slate-800 dark:text-slate-200">
                                                      <div>{fmtPrimary(ordQ)} {u}</div>
                                                      {Boolean(line.hasSecondaryUnit && line.secondaryUnit && Number(line.secondaryQuantity) > 0) && (
                                                        <div className="text-[10px] text-slate-500 font-normal">
                                                          ({fmtSecondary(line.secondaryQuantity)} {line.secondaryUnit})
                                                        </div>
                                                      )}
                                                    </td>
                                                    <td className="p-2 text-center font-bold text-teal-600">
                                                      {fmtPrimary(recQ)} {u}
                                                    </td>
                                                    <td className="p-2 text-center font-bold text-amber-600">
                                                      {fmtPrimary(pendQ)} {u}
                                                    </td>
                                                    <td className="p-2 text-right font-mono text-slate-600 dark:text-slate-400">
                                                      ₹{Number(line.rate || 0).toLocaleString('en-IN')}/{line.selectedUnit || u}
                                                    </td>
                                                    <td className="p-2 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                                                      ₹{Number(line.amount || ordQ * Number(line.rate || 0)).toLocaleString('en-IN')}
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
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </div>

          {/* 2.8 Linked Purchase Bills (Directly linked to MRP or via Linked POs) */}
          {(() => {
            const linkedBills: any[] = Array.isArray(currentPlan?.linkedBills) ? currentPlan.linkedBills : [];
            const totalBilled = linkedBills.reduce((s, b) => s + (Number(b.grandTotal) || 0), 0);
            const totalPaid = linkedBills.reduce((s, b) => s + (Number(b.paidAmount) || 0), 0);
            const totalBalance = Math.max(0, totalBilled - totalPaid);

            return (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                    <ReceiptIndianRupee size={14} className="text-emerald-600" />
                    Linked Purchase Bills ({linkedBills.length} Bill{linkedBills.length === 1 ? '' : 's'})
                  </h3>
                  {linkedBills.length > 0 && (
                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        Billed: <strong className="text-indigo-600 dark:text-indigo-400">₹{Math.round(totalBilled).toLocaleString('en-IN')}</strong>
                      </span>
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        Paid: <strong className="text-emerald-600 dark:text-emerald-400">₹{Math.round(totalPaid).toLocaleString('en-IN')}</strong>
                      </span>
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        Bal: <strong className="text-amber-600 dark:text-amber-400">₹{Math.round(totalBalance).toLocaleString('en-IN')}</strong>
                      </span>
                    </div>
                  )}
                </div>

                {linkedBills.length === 0 ? (
                  <div className="p-5 text-center bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800">
                    <ReceiptIndianRupee className="w-7 h-7 text-slate-300 mx-auto mb-1.5 opacity-60" />
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No Purchase Bills Linked Yet</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Link a Purchase Bill from Store &gt; Purchase &gt; Purchase Bills to MRP #{currentPlan.mrpNumber} to track actual billed &amp; paid amounts here.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto shadow-xs">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-slate-800/60 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-700">
                        <tr>
                          <th className="p-3">Bill # / Inv #</th>
                          <th className="p-3">Date</th>
                          <th className="p-3">Vendor</th>
                          <th className="p-3">PO / GRN Ref</th>
                          <th className="p-3 text-right">Bill Amount (₹)</th>
                          <th className="p-3 text-right">Paid (₹)</th>
                          <th className="p-3 text-right">Balance (₹)</th>
                          <th className="p-3 text-center">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {linkedBills.map((b: any, bIdx: number) => {
                          const bDate = b.date ? new Date(b.date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';
                          const vName = b.vendorName || (typeof b.vendor === 'object' ? b.vendor?.name : '') || 'Vendor';
                          const pStatus = b.paymentStatus || 'Unpaid';
                          return (
                            <tr key={b._id || bIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                              <td className="p-3">
                                <div className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{b.billNumber || '-'}</div>
                                {b.supplierInvoiceNumber && (
                                  <div className="text-[10px] font-mono text-slate-400">Inv: {b.supplierInvoiceNumber}</div>
                                )}
                              </td>
                              <td className="p-3 whitespace-nowrap text-slate-700 dark:text-slate-300 font-medium">{bDate}</td>
                              <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">{vName}</td>
                              <td className="p-3 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                                {b.poNumber && <div>PO: {b.poNumber}</div>}
                                {b.grnNumber && <div className="text-[10px] text-slate-400">GRN: {b.grnNumber}</div>}
                                {!b.poNumber && !b.grnNumber && <span>-</span>}
                              </td>
                              <td className="p-3 text-right font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                ₹{Number(b.grandTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                ₹{Number(b.paidAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-3 text-right font-mono font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                                ₹{Number(b.balanceAmount ?? Math.max(0, Number(b.grandTotal || 0) - Number(b.paidAmount || 0))).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </td>
                              <td className="p-3 text-center">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  pStatus === 'Paid'
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    : pStatus === 'Partially Paid'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                      : pStatus === 'Overdue'
                                        ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}>
                                  {pStatus}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          {/* 3. FG GRN Receipts & Inward Dates History Table */}
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                <Calendar size={14} className="text-teal-600" />
                FG GRN Inward History & Dates ({fgGrnHistory.length} Receipts)
              </h3>
              {loadingGRN && <RefreshCw size={12} className="animate-spin text-teal-600" />}
            </div>

            {fgGrnHistory.length === 0 ? (
              <div className="p-6 text-center bg-slate-50 dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800">
                <Calendar className="w-8 h-8 text-slate-300 mx-auto mb-1.5 opacity-60" />
                <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No FG GRN Inwards Recorded Yet</p>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  When Finished Goods are inspected and inwarded via Store &gt; FG GRN with MRP #{currentPlan.mrpNumber}, receipt dates will appear here.
                </p>
              </div>
            ) : (
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 dark:bg-slate-800/60 font-bold text-slate-500 border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="p-3">FG GRN Number</th>
                      <th className="p-3">Receipt Date</th>
                      <th className="p-3">Item Received</th>
                      <th className="p-3 text-center">Inward Qty</th>
                      <th className="p-3">Received By / Shift</th>
                      <th className="p-3">Remarks / Batch</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {fgGrnHistory.map((grn: any, gIdx: number) => {
                      const recDate = grn.date || grn.createdAt;
                      const formattedDate = recDate ? new Date(recDate).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : "-";
                      const firstItem = (grn.items || [])[0];

                      return (
                        <tr key={gIdx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                          <td className="p-3 font-mono font-bold text-teal-600 dark:text-teal-400">
                            {grn.grnNumber || grn.fgGrnNumber || `FG-GRN-${gIdx + 1}`}
                          </td>

                          <td className="p-3 font-semibold text-slate-800 dark:text-slate-200">
                            {formattedDate}
                          </td>

                          <td className="p-3 font-medium text-slate-700 dark:text-slate-300">
                            {firstItem?.materialName || firstItem?.itemName || "Finished Goods"}
                            {(grn.items || []).length > 1 && (
                              <span className="text-[10px] text-slate-400 ml-1">+{grn.items.length - 1} more</span>
                            )}
                          </td>

                          <td className="p-3 text-center font-bold text-emerald-600">
                            {(grn.items || []).reduce((s: number, i: any) => s + (Number(i.quantity || i.acceptedQuantity) || 0), 0)} PCS
                          </td>

                          <td className="p-3 text-slate-600 dark:text-slate-400">
                            {grn.receivedBy?.name || grn.shift || "Shopfloor Assembly"}
                          </td>

                          <td className="p-3 text-slate-500 text-[11px] truncate max-w-[150px]">
                            {grn.remarks || grn.batchNumber || "Production inward clearance"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

        </div>

        {/* Modal Footer */}
        <div className="p-3.5 sm:p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end bg-slate-50 dark:bg-slate-900/80">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white font-bold text-xs rounded-xl transition-colors cursor-pointer"
          >
            Close Preview
          </button>
        </div>
      </div>

      {/* Linked Customer POs Popup Modal */}
      {isLinkedPoModalOpen && linkedPoModalData && (
        <LinkedCustomerPOsModal
          isOpen={isLinkedPoModalOpen}
          onClose={() => {
            setIsLinkedPoModalOpen(false);
            setLinkedPoModalData(null);
          }}
          mrpNumber={linkedPoModalData.mrpNumber}
          planTitle={linkedPoModalData.planTitle}
          customerName={linkedPoModalData.customerName}
          customerPOs={linkedPoModalData.customerPOs}
          fgItemName={linkedPoModalData.fgItemName}
          sourceBreakdown={linkedPoModalData.sourceBreakdown}
        />
      )}

      {/* MRP Budget & Financial Dashboard Modal */}
      {isBudgetModalOpen && currentPlan && (
        <MRPBudgetModal
          isOpen={isBudgetModalOpen}
          onClose={() => setIsBudgetModalOpen(false)}
          plan={currentPlan}
          onPlanUpdated={(updatedPlan) => {
            setCurrentPlan(updatedPlan);
            if (onPlanUpdated) {
              onPlanUpdated(updatedPlan);
            }
          }}
        />
      )}
    </div>
  );
}
