"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import { 
  X, Plus, Trash2, Truck, FileCheck2, Calculator, IndianRupee, 
  Calendar, Hash, User, AlertCircle, Percent, Clock, CheckCircle2,
  Layers, ArrowRight, Search
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import { ItemNameAndDescription } from '@/src/utils/itemDisplayHelper';
import { matchesAnyField } from '@/src/utils/spaceFreeSearchHelper';
import { API_BASE_URL } from '@/src/utils/config';
import { apiGet, apiPost } from '@/src/lib/api';

const COMMON_PROCESSES = [
  "CNC Turning & Milling",
  "Heat Treatment & Annealing",
  "Powder Coating & Painting",
  "Zinc / Chrome / Nickel Plating",
  "Anodizing (Hard / Natural)",
  "Surface Grinding & Lapping",
  "Laser Cutting & CNC Bending",
  "TIG / MIG Welding & Fabrication",
  "Shot Blasting & Sanding",
  "Wire EDM & Spark Erosion",
  "Assembly & Testing"
];

interface JobWorkBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  vendors?: any[];
}

interface BillLineItem {
  id: string;
  name: string;
  description: string;
  processType?: string;
  sacCode: string;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
  taxRate: number;
  taxAmount: number;
  sourceChallanId?: string;
  sourceChallanNumber?: string;
  sourcePoId?: string;
  sourcePoNumber?: string;
}

export default function JobWorkBillModal({
  isOpen,
  onClose,
  onSuccess,
  vendors = []
}: JobWorkBillModalProps) {
  const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';

  // Linkage Mode: 'challan' (From Returnable Challan) | 'po' (From Job Work PO) | 'direct' (Direct Service Bill)
  const [linkMode, setLinkMode] = useState<'challan' | 'po' | 'direct'>('challan');

  // Common Bill States
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [selectedVendorObj, setSelectedVendorObj] = useState<any>(null);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState<string>('');
  const [billDate, setBillDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [paymentTerms, setPaymentTerms] = useState<string>('30 Days Net');
  const [creditDays, setCreditDays] = useState<number>(30);
  const [dueDate, setDueDate] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');

  // Linked Docs (Multi-select supported for consolidated vendor bills)
  const [unbilledChallans, setUnbilledChallans] = useState<any[]>([]);
  const [selectedChallanIds, setSelectedChallanIds] = useState<string[]>([]);

  const [activePOs, setActivePOs] = useState<any[]>([]);
  const [selectedPOIds, setSelectedPOIds] = useState<string[]>([]);
  const [docSearchTerm, setDocSearchTerm] = useState<string>('');

  // Taxes
  const [gstRate, setGstRate] = useState<number>(18);

  // Default Process & SAC Code
  const [defaultProcessType, setDefaultProcessType] = useState<string>(COMMON_PROCESSES[0]);
  const [defaultSacCode, setDefaultSacCode] = useState<string>('9988');

  // Items
  const [items, setItems] = useState<BillLineItem[]>([
    {
      id: 'jw-bill-1',
      name: '',
      description: '',
      processType: COMMON_PROCESSES[0],
      sacCode: '9988',
      quantity: 1,
      unit: 'PCS',
      rate: 0,
      amount: 0,
      taxRate: 18,
      taxAmount: 0
    }
  ]);

  const [loadingDocs, setLoadingDocs] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Auto-calculate Due Date
  useEffect(() => {
    if (billDate) {
      const bDate = new Date(billDate);
      if (!isNaN(bDate.getTime())) {
        const calculated = new Date(bDate.getTime() + (Number(creditDays) || 0) * 24 * 60 * 60 * 1000);
        setDueDate(calculated.toISOString().slice(0, 10));
      }
    }
  }, [billDate, creditDays]);

  // Vendor options for SearchableSelect
  const vendorOptions = useMemo(() => {
    return vendors.map(v => {
      const id = v._id || v.id;
      const name = v.name || v.vendorName || 'Vendor';
      return {
        value: id,
        label: name
      };
    });
  }, [vendors]);

  // Process options for SearchableSelect
  const processOptions = useMemo(() => {
    return COMMON_PROCESSES.map(p => ({
      value: p,
      label: p
    }));
  }, []);

  // Fetch unbilled Challans and active Job Work POs when Vendor changes
  useEffect(() => {
    if (!token || !selectedVendorId) {
      setUnbilledChallans([]);
      setSelectedChallanIds([]);
      setActivePOs([]);
      setSelectedPOIds([]);
      setDocSearchTerm('');
      return;
    }

    setLoadingDocs(true);
    setSelectedChallanIds([]);
    setSelectedPOIds([]);
    setDocSearchTerm('');

    // Fetch unbilled Challans AND unbilled Job Work POs in one call
    apiGet(`/api/purchase/bill/unbilled-docs?vendorId=${selectedVendorId}`, token)
      .then(res => {
        const jwList = res?.data?.unbilledJobWorks || [];
        const jwPoList = res?.data?.unbilledJobWorkPOs || [];
        setUnbilledChallans(jwList);
        setActivePOs(jwPoList);
      })
      .catch(err => {
        console.error("Failed to fetch unbilled Job Work documents:", err);
        setUnbilledChallans([]);
        setActivePOs([]);
      })
      .finally(() => {
        setLoadingDocs(false);
      });
  }, [token, selectedVendorId]);

  const selectedChallanDocs = useMemo(
    () => unbilledChallans.filter(c => selectedChallanIds.includes(c._id)),
    [unbilledChallans, selectedChallanIds]
  );

  const selectedPODocs = useMemo(
    () => activePOs.filter(p => selectedPOIds.includes(p._id)),
    [activePOs, selectedPOIds]
  );

  const filteredChallans = useMemo(() => {
    if (!docSearchTerm.trim()) return unbilledChallans;
    return unbilledChallans.filter(c =>
      matchesAnyField(
        c,
        ['challanNumber', 'poNumber', 'purpose', 'processType', 'billingStatus'],
        docSearchTerm
      )
    );
  }, [unbilledChallans, docSearchTerm]);

  const filteredPOs = useMemo(() => {
    if (!docSearchTerm.trim()) return activePOs;
    return activePOs.filter(p =>
      matchesAnyField(
        p,
        ['poNumber', 'challanNumber', 'processType', 'billingStatus'],
        docSearchTerm
      )
    );
  }, [activePOs, docSearchTerm]);

  // Build consolidated bill items from one or more selected Challans
  const buildItemsFromChallans = (challans: any[]): BillLineItem[] => {
    const built: BillLineItem[] = [];
    challans.forEach((challan, cIdx) => {
      const linkedPoNumber = challan.poNumber || '';
      const matchedPo = linkedPoNumber
        ? activePOs.find(p => p.poNumber === linkedPoNumber)
        : undefined;
      const linkedPoId = matchedPo?._id;

      if (Array.isArray(challan.items) && challan.items.length > 0) {
        challan.items.forEach((it: any, idx: number) => {
          const qty = Number(it.quantity || it.receivedQuantity || 1);
          const rate = Number(it.processRate || it.rate || it.jobWorkRate || 0);
          const amt = Number((qty * rate).toFixed(2));
          built.push({
            id: `challan-${challan._id}-${cIdx}-${idx}`,
            name: it.itemName || it.materialName || it.material?.name || 'Job Work Processing',
            description: it.description || it.descriptions || `Job Work Service against Challan ${challan.challanNumber}`,
            processType: it.processType || challan.processType || defaultProcessType || COMMON_PROCESSES[0],
            sacCode: it.sacCode || challan.sacCode || defaultSacCode || '9988',
            quantity: qty,
            unit: it.unit || 'PCS',
            rate,
            amount: amt,
            taxRate: gstRate,
            taxAmount: Number((amt * (gstRate / 100)).toFixed(2)),
            sourceChallanId: challan._id,
            sourceChallanNumber: challan.challanNumber,
            sourcePoId: linkedPoId,
            sourcePoNumber: linkedPoNumber || undefined
          });
        });
      } else {
        const totalCharge = Number(challan.totalJobWorkCharges || 0);
        built.push({
          id: `challan-total-${challan._id}-${cIdx}`,
          name: `Job Work Processing Service (${challan.purpose || 'Job Work'})`,
          description: `Processing charges against Returnable Challan: ${challan.challanNumber}`,
          processType: challan.processType || defaultProcessType || COMMON_PROCESSES[0],
          sacCode: challan.sacCode || defaultSacCode || '9988',
          quantity: 1,
          unit: 'JOB',
          rate: totalCharge,
          amount: totalCharge,
          taxRate: gstRate,
          taxAmount: Number((totalCharge * (gstRate / 100)).toFixed(2)),
          sourceChallanId: challan._id,
          sourceChallanNumber: challan.challanNumber,
          sourcePoId: linkedPoId,
          sourcePoNumber: linkedPoNumber || undefined
        });
      }
    });
    return built;
  };

  // Build consolidated bill items from one or more selected Job Work POs
  const buildItemsFromPOs = (pos: any[]): BillLineItem[] => {
    const built: BillLineItem[] = [];
    pos.forEach((po, pIdx) => {
      const linkedChallanId = po.jobWorkChallan
        ? (typeof po.jobWorkChallan === 'object' ? po.jobWorkChallan._id : po.jobWorkChallan)
        : undefined;
      const linkedChallanNumber = po.challanNumber || undefined;

      if (Array.isArray(po.items) && po.items.length > 0) {
        po.items.forEach((it: any, idx: number) => {
          const qty = Number(it.quantity || 1);
          const rate = Number(it.rate || 0);
          const amt = Number((qty * rate).toFixed(2));
          built.push({
            id: `po-${po._id}-${pIdx}-${idx}`,
            name: it.itemName || it.materialName || it.material?.name || po.processType || 'Job Work Process',
            description: it.description || it.processNote || `Job Work Operation (${po.processType || 'SAC 9988'})`,
            processType: it.processType || po.processType || defaultProcessType || COMMON_PROCESSES[0],
            sacCode: po.sacCode || it.sacCode || defaultSacCode || '9988',
            quantity: qty,
            unit: it.unit || 'PCS',
            rate,
            amount: amt,
            taxRate: gstRate,
            taxAmount: Number((amt * (gstRate / 100)).toFixed(2)),
            sourcePoId: po._id,
            sourcePoNumber: po.poNumber,
            sourceChallanId: linkedChallanId,
            sourceChallanNumber: linkedChallanNumber
          });
        });
      }
    });
    return built;
  };

  const applySelectedChallans = (nextIds: string[]) => {
    setSelectedChallanIds(nextIds);
    const chosen = unbilledChallans.filter(c => nextIds.includes(c._id));
    if (chosen.length === 0) {
      setItems([{
        id: `jw-bill-${Date.now()}`,
        name: '',
        description: '',
        processType: defaultProcessType || COMMON_PROCESSES[0],
        sacCode: defaultSacCode || '9988',
        quantity: 1,
        unit: 'PCS',
        rate: 0,
        amount: 0,
        taxRate: gstRate,
        taxAmount: 0
      }]);
      return;
    }
    const built = buildItemsFromChallans(chosen);
    if (built.length > 0) setItems(built);
  };

  const applySelectedPOs = (nextIds: string[]) => {
    setSelectedPOIds(nextIds);
    const chosen = activePOs.filter(p => nextIds.includes(p._id));
    if (chosen.length === 0) {
      setItems([{
        id: `jw-bill-${Date.now()}`,
        name: '',
        description: '',
        processType: defaultProcessType || COMMON_PROCESSES[0],
        sacCode: defaultSacCode || '9988',
        quantity: 1,
        unit: 'PCS',
        rate: 0,
        amount: 0,
        taxRate: gstRate,
        taxAmount: 0
      }]);
      return;
    }
    const built = buildItemsFromPOs(chosen);
    if (built.length > 0) setItems(built);
  };

  const handleToggleChallan = (challanId: string) => {
    const nextIds = selectedChallanIds.includes(challanId)
      ? selectedChallanIds.filter(id => id !== challanId)
      : [...selectedChallanIds, challanId];
    applySelectedChallans(nextIds);
  };

  const handleTogglePO = (poId: string) => {
    const nextIds = selectedPOIds.includes(poId)
      ? selectedPOIds.filter(id => id !== poId)
      : [...selectedPOIds, poId];
    applySelectedPOs(nextIds);
  };

  // Update item
  const handleUpdateItem = (index: number, field: keyof BillLineItem, value: any) => {
    setItems(prev => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: value };

      if (field === 'quantity' || field === 'rate') {
        const qty = field === 'quantity' ? Number(value) || 0 : Number(item.quantity) || 0;
        const rate = field === 'rate' ? Number(value) || 0 : Number(item.rate) || 0;
        item.amount = Number((qty * rate).toFixed(2));
        item.taxAmount = Number((item.amount * ((item.taxRate || 18) / 100)).toFixed(2));
      }

      updated[index] = item;
      return updated;
    });
  };

  // Add Item
  const handleAddItem = () => {
    setItems(prev => [
      ...prev,
      {
        id: `jw-bill-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        name: '',
        description: '',
        processType: defaultProcessType || COMMON_PROCESSES[0],
        sacCode: defaultSacCode || '9988',
        quantity: 1,
        unit: 'PCS',
        rate: 0,
        amount: 0,
        taxRate: gstRate,
        taxAmount: 0
      }
    ]);
  };

  // Insert Item Below specific row
  const handleInsertItemBelow = (index: number) => {
    const newItem: BillLineItem = {
      id: `jw-bill-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      name: '',
      description: '',
      processType: defaultProcessType || COMMON_PROCESSES[0],
      sacCode: defaultSacCode || '9988',
      quantity: 1,
      unit: 'PCS',
      rate: 0,
      amount: 0,
      taxRate: gstRate,
      taxAmount: 0
    };
    setItems(prev => {
      const copy = [...prev];
      copy.splice(index + 1, 0, newItem);
      return copy;
    });
  };

  // Apply default process to all items
  const handleApplyProcessToAll = () => {
    if (!defaultProcessType) return;
    setItems(prev => prev.map(it => ({
      ...it,
      processType: defaultProcessType,
      sacCode: it.sacCode || defaultSacCode || '9988'
    })));
  };

  // Remove Item
  const handleRemoveItem = (index: number) => {
    if (items.length <= 1) return;
    setItems(prev => prev.filter((_, i) => i !== index));
  };

  // Calculations
  const subtotal = useMemo(() => {
    return items.reduce((acc, it) => acc + (Number(it.amount) || 0), 0);
  }, [items]);

  const totalTax = useMemo(() => {
    return Number((subtotal * (gstRate / 100)).toFixed(2));
  }, [subtotal, gstRate]);

  const grandTotal = useMemo(() => {
    return Number((subtotal + totalTax).toFixed(2));
  }, [subtotal, totalTax]);

  const netPayableAmount = grandTotal;

  // Submit Bill
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!selectedVendorId) {
      setErrorMsg('Please select a subcontractor / vendor');
      return;
    }

    if (!supplierInvoiceNumber.trim()) {
      setErrorMsg('Please enter the Subcontractor Invoice / Bill Number');
      return;
    }

    const validItems = items.filter(it => it.name.trim() && it.quantity > 0);
    if (validItems.length === 0) {
      setErrorMsg('Please add at least one valid job work line item');
      return;
    }

    const payload: any = {
      billType: 'job-work-service',
      serviceCategory: 'Subcontract Job Work',
      supplierInvoiceNumber: supplierInvoiceNumber.trim(),
      date: billDate,
      vendor: selectedVendorId,
      vendorName: selectedVendorObj?.name || selectedVendorObj?.vendorName || '',
      sacCode: defaultSacCode || '9988',
      items: validItems.map(it => ({
        materialName: it.name,
        serviceName: it.name,
        description: it.description,
        processType: it.processType || defaultProcessType || COMMON_PROCESSES[0],
        sacCode: it.sacCode || defaultSacCode || '9988',
        quantity: it.quantity,
        unit: it.unit,
        rate: it.rate,
        amount: it.amount,
        taxRate: gstRate,
        taxAmount: Number((it.amount * (gstRate / 100)).toFixed(2)),
        ...(it.sourceChallanId ? { sourceChallanId: it.sourceChallanId } : {}),
        ...(it.sourceChallanNumber ? { sourceChallanNumber: it.sourceChallanNumber } : {}),
        ...(it.sourcePoId ? { sourcePoId: it.sourcePoId } : {}),
        ...(it.sourcePoNumber ? { sourcePoNumber: it.sourcePoNumber } : {})
      })),
      subtotal,
      taxRate: gstRate,
      taxAmount: totalTax,
      totalTax,
      grandTotal,
      tdsApplicable: false,
      tdsSection: '',
      tdsRate: 0,
      tdsAmount: 0,
      netPayableAmount,
      paymentTerms,
      creditDays,
      dueDate,
      remarks: remarks.trim()
    };

    if (linkMode === 'challan' && selectedChallanDocs.length > 0) {
      const challanIds = selectedChallanDocs.map(c => c._id);
      const challanNums = selectedChallanDocs.map(c => c.challanNumber).filter(Boolean);
      const linkedPoNums = Array.from(new Set(selectedChallanDocs.map(c => c.poNumber).filter(Boolean)));
      const linkedPoIds = Array.from(
        new Set(
          linkedPoNums
            .map(num => activePOs.find(p => p.poNumber === num)?._id)
            .filter(Boolean)
        )
      );

      payload.jobWorkChallans = challanIds;
      payload.jobWorkChallanNumbers = challanNums;
      payload.jobWorkChallan = challanIds[0];
      payload.jobWorkChallanNumber = challanNums.join(', ');

      if (linkedPoIds.length > 0) {
        payload.poReferences = linkedPoIds;
        payload.poReference = linkedPoIds[0];
      }
      if (linkedPoNums.length > 0) {
        payload.poNumbers = linkedPoNums;
        payload.poNumber = linkedPoNums.join(', ');
      }
    } else if (linkMode === 'po' && selectedPODocs.length > 0) {
      const poIds = selectedPODocs.map(p => p._id);
      const poNums = selectedPODocs.map(p => p.poNumber).filter(Boolean);
      const linkedChallanIds = Array.from(
        new Set(
          selectedPODocs
            .map(p => (p.jobWorkChallan ? (typeof p.jobWorkChallan === 'object' ? p.jobWorkChallan._id : p.jobWorkChallan) : null))
            .filter(Boolean)
        )
      );
      const linkedChallanNums = Array.from(new Set(selectedPODocs.map(p => p.challanNumber).filter(Boolean)));

      payload.poReferences = poIds;
      payload.poNumbers = poNums;
      payload.poReference = poIds[0];
      payload.poNumber = poNums.join(', ');

      if (linkedChallanIds.length > 0) {
        payload.jobWorkChallans = linkedChallanIds;
        payload.jobWorkChallan = linkedChallanIds[0];
      }
      if (linkedChallanNums.length > 0) {
        payload.jobWorkChallanNumbers = linkedChallanNums;
        payload.jobWorkChallanNumber = linkedChallanNums.join(', ');
      }
    }

    setSubmitting(true);
    try {
      await apiPost('/api/purchase/bill', payload, token);
      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to record Job Work Bill');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-6xl xl:max-w-7xl 2xl:max-w-[1550px] max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25">
              <IndianRupee size={20} />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                <span>Record Job Work Service Bill</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  Dual Linkage
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Invoice against returned Challans, Job Work Outward POs, or direct subcontract services
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Error Alert */}
        {errorMsg && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/50 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          
          {/* Linkage Mode Switcher Tabs */}
          <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl gap-1">
            <button
              type="button"
              onClick={() => {
                setLinkMode('challan');
                setSelectedPOIds([]);
                setDocSearchTerm('');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                linkMode === 'challan'
                  ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Truck size={14} />
              <span>Link Returnable Challan(s)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setLinkMode('po');
                setSelectedChallanIds([]);
                setDocSearchTerm('');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                linkMode === 'po'
                  ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileCheck2 size={14} />
              <span>Link Job Work PO(s)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setLinkMode('direct');
                setSelectedChallanIds([]);
                setSelectedPOIds([]);
                setDocSearchTerm('');
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                linkMode === 'direct'
                  ? 'bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <IndianRupee size={14} />
              <span>Direct Process Invoice</span>
            </button>
          </div>

          {/* Top Form Grid: Vendor, Invoice Number, Bill Date, Linked Doc */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            
            {/* Vendor Selector */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Subcontractor / Vendor <span className="text-rose-500">*</span>
              </label>
              <SearchableSelect
                options={vendorOptions}
                value={selectedVendorId}
                onChange={val => {
                  setSelectedVendorId(val);
                  const found = vendors.find(v => (v._id || v.id) === val);
                  setSelectedVendorObj(found);
                }}
                placeholder="Select subcontractor..."
                className="text-xs"
              />
            </div>

            {/* Supplier Invoice Number */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Vendor Bill / Invoice # <span className="text-rose-500">*</span>
              </label>
              <div className="relative">
                <Hash size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={supplierInvoiceNumber}
                  onChange={e => setSupplierInvoiceNumber(e.target.value)}
                  placeholder="e.g. INV-2026-904"
                  className="w-full pl-8 pr-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  required
                />
              </div>
            </div>

            {/* Bill Date */}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                Invoice Date
              </label>
              <div className="relative">
                <Calendar size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="date"
                  value={billDate}
                  onChange={e => setBillDate(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {/* Linked Document Summary Indicator */}
            <div>
              {linkMode === 'challan' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Linked Challans (Multi-Select)
                  </label>
                  <div className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between">
                    <span className="truncate">
                      {!selectedVendorId
                        ? 'Select vendor first'
                        : loadingDocs
                          ? 'Loading challans...'
                          : selectedChallanIds.length > 0
                            ? `${selectedChallanIds.length} Challan${selectedChallanIds.length > 1 ? 's' : ''} selected`
                            : `${unbilledChallans.length} unbilled available`}
                    </span>
                    {selectedChallanIds.length > 0 && (
                      <span className="ml-2 px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300 text-[10px]">
                        Multi
                      </span>
                    )}
                  </div>
                </div>
              )}

              {linkMode === 'po' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Linked Job Work POs (Multi-Select)
                  </label>
                  <div className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-between">
                    <span className="truncate">
                      {!selectedVendorId
                        ? 'Select vendor first'
                        : loadingDocs
                          ? 'Loading POs...'
                          : selectedPOIds.length > 0
                            ? `${selectedPOIds.length} PO${selectedPOIds.length > 1 ? 's' : ''} selected`
                            : `${activePOs.length} unbilled available`}
                    </span>
                    {selectedPOIds.length > 0 && (
                      <span className="ml-2 px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 text-[10px]">
                        Multi
                      </span>
                    )}
                  </div>
                </div>
              )}

              {linkMode === 'direct' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Process Category
                  </label>
                  <div className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    Subcontract Job Work (SAC 9988)
                  </div>
                </div>
              )}
            </div>

          </div>

          {/* Multi-Select Linked Challans / Job Work POs Picker Panel */}
          {selectedVendorId && (linkMode === 'challan' || linkMode === 'po') && (
            <div className="p-3.5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/80 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                  <span className="text-xs font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                    {linkMode === 'challan'
                      ? `Select One or More Unbilled Challans (${selectedChallanIds.length}/${unbilledChallans.length})`
                      : `Select One or More Job Work POs (${selectedPOIds.length}/${activePOs.length})`}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={docSearchTerm}
                      onChange={e => setDocSearchTerm(e.target.value)}
                      placeholder={linkMode === 'challan' ? 'Filter challan / PO...' : 'Filter PO / challan...'}
                      className="pl-7 pr-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 w-44 sm:w-52"
                    />
                  </div>
                  {linkMode === 'challan' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => applySelectedChallans(filteredChallans.map(c => c._id))}
                        disabled={filteredChallans.length === 0}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => applySelectedChallans([])}
                        disabled={selectedChallanIds.length === 0}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                      >
                        Clear
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => applySelectedPOs(filteredPOs.map(p => p._id))}
                        disabled={filteredPOs.length === 0}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-indigo-600 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => applySelectedPOs([])}
                        disabled={selectedPOIds.length === 0}
                        className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 disabled:opacity-40 cursor-pointer"
                      >
                        Clear
                      </button>
                    </>
                  )}
                </div>
              </div>

              {loadingDocs ? (
                <div className="py-4 text-center text-xs text-slate-500 font-semibold">
                  Loading unbilled documents for this vendor...
                </div>
              ) : linkMode === 'challan' ? (
                filteredChallans.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-400 font-medium">
                    No unbilled Job Work Challans found for this vendor.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                    {filteredChallans.map(c => {
                      const isChecked = selectedChallanIds.includes(c._id);
                      const isPartial = c.billingStatus === 'Partially Billed';
                      return (
                        <label
                          key={c._id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-700 shadow-2xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 hover:border-indigo-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleChallan(c._id)}
                            className="mt-0.5 accent-emerald-600 rounded cursor-pointer"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                                {c.challanNumber}
                              </span>
                              {isPartial && (
                                <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 shrink-0">
                                  Part. Billed
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                              <span className="truncate">{c.purpose || 'Job Work'}</span>
                              <span>•</span>
                              <span>{(c.items || []).length} item{(c.items || []).length === 1 ? '' : 's'}</span>
                              {c.poNumber && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 font-bold">
                                  PO: {c.poNumber}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )
              ) : (
                filteredPOs.length === 0 ? (
                  <div className="py-4 text-center text-xs text-slate-400 font-medium">
                    No unbilled Job Work POs found for this vendor.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                    {filteredPOs.map(p => {
                      const isChecked = selectedPOIds.includes(p._id);
                      const isPartial = p.billingStatus === 'Partially Billed';
                      return (
                        <label
                          key={p._id}
                          className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-all ${
                            isChecked
                              ? 'bg-indigo-50/90 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 shadow-2xs'
                              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 hover:border-indigo-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleTogglePO(p._id)}
                            className="mt-0.5 accent-indigo-600 rounded cursor-pointer"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-black text-slate-900 dark:text-white truncate">
                                {p.poNumber}
                              </span>
                              {isPartial && (
                                <span className="px-1.5 py-0.5 text-[9px] font-bold rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300 shrink-0">
                                  Part. Billed
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                              <span className="truncate">{p.processType || 'Job Work'}</span>
                              <span>•</span>
                              <span className="font-bold text-slate-700 dark:text-slate-300">
                                ₹{Number(p.grandTotal || 0).toLocaleString('en-IN')}
                              </span>
                              {p.challanNumber && (
                                <span className="px-1.5 py-0.2 rounded bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 font-bold">
                                  JW: {p.challanNumber}
                                </span>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )
              )}
            </div>
          )}

          {/* Default Process / Operation Type Header Bar */}
          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-50/80 via-teal-50/50 to-indigo-50/60 dark:from-slate-800/90 dark:to-slate-800/50 border border-emerald-200/70 dark:border-slate-700 shadow-2xs space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <label className="block text-xs font-black text-emerald-950 dark:text-emerald-200">
                    Default Process / Operation Type
                  </label>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    Auto-fills New Lines
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Select default job work operation or click "Apply to All" below
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleApplyProcessToAll}
                  className="px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800 rounded-xl hover:bg-emerald-50 dark:hover:bg-slate-700 transition-all shadow-2xs active:scale-95 cursor-pointer"
                  title="Apply this process type to all bill line items"
                >
                  ⚡ Apply to All Items
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">SAC Code:</span>
                  <input
                    type="text"
                    value={defaultSacCode}
                    onChange={e => setDefaultSacCode(e.target.value)}
                    className="w-20 px-2 py-1 text-xs font-bold text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            </div>

            {/* Searchable Dropdown for Default Process */}
            <div className="max-w-md">
              <SearchableSelect
                options={processOptions}
                value={defaultProcessType}
                onChange={val => setDefaultProcessType(val)}
                allowCustom={true}
                customActionLabel={(q) => `Use "${q}" as process`}
                placeholder="Search or select default process type (e.g. CNC, Plating, Annealing)..."
                className="text-xs"
              />
            </div>
          </div>

          {/* Line Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Service Line Items ({items.length})
              </h3>
              <button
                type="button"
                onClick={handleAddItem}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 rounded-xl hover:bg-emerald-100 transition-colors cursor-pointer"
              >
                <Plus size={14} />
                <span>Add Service Item</span>
              </button>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3 w-8 text-center">#</th>
                    <th className="py-2.5 px-3 min-w-[220px]">Service Item & Description</th>
                    <th className="py-2.5 px-3 min-w-[200px]">Process / Operation Type</th>
                    <th className="py-2.5 px-3 w-20 text-center">SAC</th>
                    <th className="py-2.5 px-3 w-24">Quantity</th>
                    <th className="py-2.5 px-3 w-20">Unit</th>
                    <th className="py-2.5 px-3 w-28">Process Rate (₹)</th>
                    <th className="py-2.5 px-3 w-28 text-right">Amount (₹)</th>
                    <th className="py-2.5 px-2 w-16 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {items.map((item, index) => (
                    <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-3 text-center text-slate-400 font-bold">{index + 1}</td>
                      
                      {/* Name & Description */}
                      <td className="py-2.5 px-3">
                        <div className="space-y-1">
                          {(item.sourceChallanNumber || item.sourcePoNumber) && (
                            <div className="flex flex-wrap items-center gap-1">
                              {item.sourceChallanNumber && (
                                <span className="px-1.5 py-0.2 rounded bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300 text-[10px] font-bold">
                                  Challan: {item.sourceChallanNumber}
                                </span>
                              )}
                              {item.sourcePoNumber && (
                                <span className="px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 text-[10px] font-bold">
                                  PO: {item.sourcePoNumber}
                                </span>
                              )}
                            </div>
                          )}
                          <input
                            type="text"
                            value={item.name}
                            onChange={e => handleUpdateItem(index, 'name', e.target.value)}
                            placeholder="e.g. CNC Turning & Milling Charges"
                            className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                          />
                          <input
                            type="text"
                            value={item.description}
                            onChange={e => handleUpdateItem(index, 'description', e.target.value)}
                            placeholder="Technical description / drawing ref..."
                            className="w-full px-2.5 py-1 text-[11px] text-slate-500 rounded-lg border border-slate-100 dark:border-slate-700/60 bg-slate-50 dark:bg-slate-800"
                          />
                        </div>
                      </td>

                      {/* Process / Operation Type (Searchable) */}
                      <td className="py-2.5 px-3 min-w-[200px]">
                        <SearchableSelect
                          options={processOptions}
                          value={item.processType || defaultProcessType || COMMON_PROCESSES[0]}
                          onChange={val => handleUpdateItem(index, 'processType', val)}
                          allowCustom={true}
                          customActionLabel={(q) => `Use "${q}" as process`}
                          placeholder="Search or type process..."
                          className="text-xs"
                        />
                      </td>

                      {/* SAC */}
                      <td className="py-2.5 px-3">
                        <input
                          type="text"
                          value={item.sacCode}
                          onChange={e => handleUpdateItem(index, 'sacCode', e.target.value)}
                          className="w-full px-2 py-1.5 text-xs text-center font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>

                      {/* Quantity */}
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min="0.001"
                          step="any"
                          value={item.quantity || ''}
                          onChange={e => handleUpdateItem(index, 'quantity', parseFloat(e.target.value) || 0)}
                          className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>

                      {/* Unit */}
                      <td className="py-2.5 px-3">
                        <select
                          value={item.unit}
                          onChange={e => handleUpdateItem(index, 'unit', e.target.value)}
                          className="w-full px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        >
                          <option value="PCS">PCS</option>
                          <option value="KG">KG</option>
                          <option value="SET">SET</option>
                          <option value="MTR">MTR</option>
                          <option value="NOS">NOS</option>
                          <option value="JOB">JOB</option>
                          <option value="LOT">LOT</option>
                        </select>
                      </td>

                      {/* Rate */}
                      <td className="py-2.5 px-3">
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.rate || ''}
                          onChange={e => handleUpdateItem(index, 'rate', parseFloat(e.target.value) || 0)}
                          className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>

                      {/* Amount */}
                      <td className="py-2.5 px-3 text-right font-black text-slate-900 dark:text-white">
                        ₹{item.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>

                      {/* Actions: Add Line Below & Delete */}
                      <td className="py-2.5 px-2 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleInsertItemBelow(index)}
                            title="Add line below"
                            className="p-1.5 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 rounded-lg transition-all active:scale-90 cursor-pointer"
                          >
                            <Plus size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(index)}
                            disabled={items.length <= 1}
                            title="Delete line item"
                            className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bottom Grid: Payment Terms and Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2">
            
            {/* Left Column: Payment Terms & Remarks */}
            <div className="space-y-4">

              {/* Payment Terms & Credit Days */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Payment Terms
                  </label>
                  <select
                    value={paymentTerms}
                    onChange={e => setPaymentTerms(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  >
                    <option value="Immediate">Immediate</option>
                    <option value="15 Days Net">15 Days Net</option>
                    <option value="30 Days Net">30 Days Net</option>
                    <option value="45 Days Net">45 Days Net</option>
                    <option value="60 Days Net">60 Days Net</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={e => setDueDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Remarks */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Bill Remarks
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={e => setRemarks(e.target.value)}
                  placeholder="Service verified, accepted in QA/QC."
                  className="w-full p-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

            </div>

            {/* Right Column: Financial Summary Card */}
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-2.5">
                <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>Job Work Subtotal:</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    ₹{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                <div className="flex justify-between items-center text-xs text-slate-600 dark:text-slate-400">
                  <span>GST Rate (SAC 9988):</span>
                  <select
                    value={gstRate}
                    onChange={e => setGstRate(Number(e.target.value))}
                    className="px-2 py-1 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                  >
                    <option value={18}>18% (Standard)</option>
                    <option value={12}>12%</option>
                    <option value={5}>5%</option>
                    <option value={0}>0% (Exempt)</option>
                  </select>
                </div>

                <div className="flex justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>Total GST ({gstRate}%):</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    ₹{totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>

                <div className="flex justify-between text-xs font-bold text-slate-800 dark:text-slate-200 pt-1 border-t border-slate-200 dark:border-slate-700">
                  <span>Gross Invoice Total:</span>
                  <span>₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                </div>
              </div>

              <div className="pt-3 border-t-2 border-slate-200 dark:border-slate-700 flex justify-between items-center">
                <span className="text-sm font-black text-slate-900 dark:text-white">Net Payable Amount:</span>
                <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                  ₹{netPayableAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

          </div>

          {/* Submit Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 hover:shadow-lg hover:shadow-indigo-500/35 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
              <span>Save & Record Job Work Bill</span>
            </button>
          </div>

        </form>
      </div>
    </div>
  );
}
