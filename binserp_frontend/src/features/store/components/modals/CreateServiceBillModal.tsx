import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Plus,
  Trash2,
  FileText,
  AlertCircle,
  Wrench,
  RefreshCw,
  Briefcase,
  Package,
  Link2,
  Truck,
  CheckCircle2
} from 'lucide-react';
import SearchableSelect from '../SearchableSelect';
import { getItemDescription } from '@/src/utils/itemDisplayHelper';
import { API_BASE_URL } from '@/src/utils/config';

type BillModalTab = 'material' | 'job-work-service' | 'other-service';

interface CreateServiceBillModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  vendors?: any[];
  defaultBillType?: BillModalTab;
}

interface BillLineItem {
  id: string;
  material?: string;
  name: string;
  description: string;
  sacCode: string;
  quantity: number;
  unit: string;
  rate: number;
  amount: number;
  taxRate: number;
  taxAmount: number;
  processType?: string;
}

const SERVICE_CATEGORIES = [
  'Subcontract Job Work',
  'Freight & Logistics',
  'Machinery Repair & Maintenance',
  'Electricity & Utilities',
  'QC Calibration & Testing',
  'Tooling & Die Maintenance',
  'Consulting & Professional Services',
  'Security & Housekeeping',
  'IT & Software Subscription',
  'General Service & Miscellaneous'
];

const PAYMENT_TERMS_OPTIONS = [
  'Immediate',
  'Advance',
  '15 Days Net',
  '30 Days Net',
  '45 Days Net',
  '60 Days Net',
  'Against Delivery'
];

const ALL_UOM_OPTIONS = [
  'Nos',
  'PCS',
  'Kg',
  'Gm',
  'Mtr',
  'Cm',
  'Mm',
  'Ltr',
  'Ml',
  'Sq.Mtr',
  'Sq.Ft',
  'Box',
  'Set',
  'Pair',
  'Roll',
  'Sheet',
  'Bag',
  'Bottle',
  'Pack',
  'Hours',
  'Trips',
  'Days',
  'Months',
  'Lot / Job'
];

const formatLocalYMD = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const createEmptyLineItem = (tab: BillModalTab, taxRate: number): BillLineItem => ({
  id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '',
  description: '',
  sacCode: tab === 'job-work-service' ? '9988' : tab === 'other-service' ? '9965' : '',
  quantity: 1,
  unit: tab === 'other-service' ? 'Nos' : 'PCS',
  rate: 0,
  amount: 0,
  taxRate,
  taxAmount: 0,
  processType: tab === 'job-work-service' ? 'Machining' : undefined
});

export default function CreateServiceBillModal({
  isOpen,
  onClose,
  onSuccess,
  vendors = [],
  defaultBillType = 'material'
}: CreateServiceBillModalProps) {
  const [activeTab, setActiveTab] = useState<BillModalTab>(defaultBillType);
  const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';

  // Common Bill Header States
  const [selectedVendorId, setSelectedVendorId] = useState<string>('');
  const [customVendorName, setCustomVendorName] = useState<string>('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState<string>('');
  const [invoiceDate, setInvoiceDate] = useState<string>(() => formatLocalYMD(new Date()));
  const [paymentTerms, setPaymentTerms] = useState<string>('30 Days Net');
  const [creditDays, setCreditDays] = useState<number>(30);
  const [dueDate, setDueDate] = useState<string>('');
  const [remarks, setRemarks] = useState<string>('');

  // PO Linking States (all 3 types)
  const [allPOs, setAllPOs] = useState<any[]>([]);
  const [loadingPOs, setLoadingPOs] = useState<boolean>(false);
  const [selectedPoId, setSelectedPoId] = useState<string>('');
  const [poNumberInput, setPoNumberInput] = useState<string>('');

  // Purchase Bill (material) specific
  const [materialCategory, setMaterialCategory] = useState<'rm' | 'bo' | 'consumable'>('rm');
  const [unbilledGrns, setUnbilledGrns] = useState<any[]>([]);
  const [selectedGrnId, setSelectedGrnId] = useState<string>('');

  // Job Work specific
  const [unbilledChallans, setUnbilledChallans] = useState<any[]>([]);
  const [loadingUnbilled, setLoadingUnbilled] = useState<boolean>(false);
  const [selectedChallanId, setSelectedChallanId] = useState<string>('');
  const [selectedChallanDoc, setSelectedChallanDoc] = useState<any | null>(null);

  // Service specific
  const [serviceCategory, setServiceCategory] = useState<string>('Freight & Logistics');

  // Tax & Extra Charges
  const [globalTaxRate, setGlobalTaxRate] = useState<number>(18);
  const [transportationCharges, setTransportationCharges] = useState<number>(0);
  const [packingCharges, setPackingCharges] = useState<number>(0);

  // Line Items per Tab (so switching tabs doesn't wipe drafts)
  const [itemsByTab, setItemsByTab] = useState<Record<BillModalTab, BillLineItem[]>>({
    material: [createEmptyLineItem('material', 18)],
    'job-work-service': [createEmptyLineItem('job-work-service', 18)],
    'other-service': [createEmptyLineItem('other-service', 18)]
  });

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Sync default tab when modal opens
  useEffect(() => {
    if (isOpen) {
      setActiveTab(defaultBillType);
      setErrorMsg('');
    }
  }, [isOpen, defaultBillType]);

  // Fetch Outward POs once when modal opens
  useEffect(() => {
    if (!isOpen || !token) return;
    let active = true;
    setLoadingPOs(true);
    fetch(`${API_BASE_URL}/api/purchase/po`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        const list = json?.pos || json?.data?.pos || json?.data || (Array.isArray(json) ? json : []);
        setAllPOs(Array.isArray(list) ? list : []);
      })
      .catch((err) => {
        console.error('Failed to fetch Outward POs for bill linking:', err);
        if (active) setAllPOs([]);
      })
      .finally(() => {
        if (active) setLoadingPOs(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, token]);

  // Compute Due Date automatically
  useEffect(() => {
    if (invoiceDate) {
      const invDate = new Date(invoiceDate);
      if (!isNaN(invDate.getTime())) {
        const calc = new Date(invDate.getTime() + (Number(creditDays) || 0) * 24 * 60 * 60 * 1000);
        setDueDate(formatLocalYMD(calc));
      }
    }
  }, [invoiceDate, creditDays]);

  // Fetch unbilled GRNs & Job Work Challans when vendor changes
  useEffect(() => {
    if (!isOpen || !token || !selectedVendorId) {
      setUnbilledGrns([]);
      setUnbilledChallans([]);
      setSelectedGrnId('');
      setSelectedChallanId('');
      setSelectedChallanDoc(null);
      return;
    }

    let active = true;
    setLoadingUnbilled(true);
    fetch(`${API_BASE_URL}/api/purchase/bill/unbilled-docs?vendorId=${selectedVendorId}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((res) => res.json())
      .then((json) => {
        if (!active) return;
        setUnbilledGrns(json?.data?.unbilledGrns || []);
        setUnbilledChallans(json?.data?.unbilledJobWorks || []);
      })
      .catch((err) => {
        console.error('Failed to fetch unbilled docs:', err);
        if (active) {
          setUnbilledGrns([]);
          setUnbilledChallans([]);
        }
      })
      .finally(() => {
        if (active) setLoadingUnbilled(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, token, selectedVendorId]);

  // Helper to classify a PO into 'material' | 'job-work-service' | 'other-service'
  const classifyPoTab = (po: any): BillModalTab => {
    const rawType = String(po?.poType || '').toLowerCase();
    if (rawType === 'jobwork') return 'job-work-service';
    if (rawType === 'service') return 'other-service';
    const firstItemType = String(po?.items?.[0]?.itemType || '').toLowerCase();
    if (firstItemType === 'service') return 'other-service';
    return 'material';
  };

  // Vendor options
  const vendorOptions = useMemo(() => {
    const list = [{ value: '', label: '-- Select Vendor / Supplier --' }];
    vendors.forEach((v: any) => {
      const id = v._id || v.id;
      if (!id) return;
      const name = v.name || v.vendorName || 'Unknown Vendor';
      const type = v.vendorType ? ` (${v.vendorType})` : '';
      list.push({ value: String(id), label: `${name}${type}` });
    });
    return list;
  }, [vendors]);

  // POs matching the current bill type (and selected vendor if one is chosen)
  const matchingPOs = useMemo(() => {
    return allPOs.filter((po) => {
      if (String(po?.status || '').toLowerCase() === 'cancelled') return false;
      if (classifyPoTab(po) !== activeTab) return false;
      if (selectedVendorId) {
        const poVendorId = String(po?.vendor?._id || po?.vendor || '');
        if (poVendorId && poVendorId !== String(selectedVendorId)) return false;
      }
      return true;
    });
  }, [allPOs, activeTab, selectedVendorId]);

  const poOptions = useMemo(() => {
    const labelMap: Record<BillModalTab, string> = {
      material: '-- Link Purchase PO (Optional) --',
      'job-work-service': '-- Link Job Work Outward PO (Optional) --',
      'other-service': '-- Link Service PO (Optional) --'
    };
    const list = [{ value: '', label: labelMap[activeTab] }];
    matchingPOs.forEach((po) => {
      const poNum = po.poNumber || 'PO';
      const vName = po.vendor?.name || po.vendorName || 'Vendor';
      const total = Number(po.grandTotal || po.totalAmount || 0);
      const dateStr = po.date || po.createdAt ? new Date(po.date || po.createdAt).toLocaleDateString('en-IN') : '';
      list.push({
        value: String(po._id),
        label: `${poNum} — ${vName}${dateStr ? ` (${dateStr})` : ''} • ₹${total.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
      });
    });
    return list;
  }, [matchingPOs, activeTab]);

  // Switch tab cleanly (reset linked PO selection when switching bill types)
  const handleSwitchTab = (nextTab: BillModalTab) => {
    setActiveTab(nextTab);
    setSelectedPoId('');
    setPoNumberInput('');
    setSelectedGrnId('');
    setSelectedChallanId('');
    setSelectedChallanDoc(null);
    setErrorMsg('');
  };

  // Auto-populate form when an Outward PO is selected
  const handleSelectPO = (poId: string) => {
    setSelectedPoId(poId);
    if (!poId) {
      setPoNumberInput('');
      return;
    }

    const po = allPOs.find((p) => String(p._id) === String(poId));
    if (!po) return;

    setPoNumberInput(po.poNumber || '');

    // Auto-select vendor from PO
    const poVendorId = po.vendor?._id || (typeof po.vendor === 'string' ? po.vendor : '');
    if (poVendorId) {
      setSelectedVendorId(String(poVendorId));
    } else if (po.vendorName) {
      setCustomVendorName(po.vendorName);
    }

    // Auto-detect material category for Purchase POs
    if (activeTab === 'material') {
      const rawCat = String(po.materialType || po.items?.[0]?.itemType || po.category || 'rm').toLowerCase();
      if (rawCat.includes('bo') || rawCat.includes('bought')) setMaterialCategory('bo');
      else if (rawCat.includes('consumable')) setMaterialCategory('consumable');
      else setMaterialCategory('rm');
    }

    // Auto-fill transport/packing charges & payment terms if present
    if (po.transportationCharges !== undefined) setTransportationCharges(Number(po.transportationCharges) || 0);
    if (po.packingCharges !== undefined) setPackingCharges(Number(po.packingCharges) || 0);
    if (po.paymentTerms && PAYMENT_TERMS_OPTIONS.includes(po.paymentTerms)) {
      setPaymentTerms(po.paymentTerms);
    }

    const defaultTax = Number(po.taxRate ?? globalTaxRate) || 0;
    if (po.taxRate !== undefined) setGlobalTaxRate(defaultTax);

    // Populate line items from PO items (preserving Item Name & Technical Description per AGENTS.md Rule 1)
    const poItems = Array.isArray(po.items) && po.items.length > 0 ? po.items : [];
    if (poItems.length > 0) {
      const mapped: BillLineItem[] = poItems.map((it: any, idx: number) => {
        const matObj = typeof it.material === 'object' && it.material ? it.material : null;
        const name =
          it.serviceName ||
          it.materialName ||
          it.itemName ||
          matObj?.name ||
          (activeTab === 'other-service' ? 'Service' : 'Item');
        const desc =
          it.description ||
          it.descriptions ||
          getItemDescription(it) ||
          (matObj ? getItemDescription(matObj) : '') ||
          '';
        const qty = Number(it.quantity || 1);
        const rate = Number(it.rate || it.unitPrice || it.processRate || 0);
        const amt = Number((qty * rate).toFixed(2));
        const tRate = Number(it.taxRate ?? it.gstRate ?? defaultTax);
        const tAmt = Number(((amt * tRate) / 100).toFixed(2));
        const unit =
          it.selectedUnit ||
          it.unit ||
          matObj?.unit ||
          (activeTab === 'other-service' ? 'Nos' : 'PCS');

        return {
          id: `po-item-${idx}-${Date.now()}`,
          material: matObj?._id || (typeof it.material === 'string' ? it.material : undefined),
          name,
          description: desc,
          sacCode: it.sacCode || it.hsnCode || po.sacCode || (activeTab === 'job-work-service' ? '9988' : ''),
          quantity: qty,
          unit,
          rate,
          amount: amt,
          taxRate: tRate,
          taxAmount: tAmt,
          processType: it.processType || po.processType || (activeTab === 'job-work-service' ? 'Machining' : undefined)
        };
      });
      setItemsByTab((prev) => ({ ...prev, [activeTab]: mapped }));
    }
  };

  // Auto-populate from Unbilled GRN (Purchase Bill tab)
  const handleSelectGrn = (grnId: string) => {
    setSelectedGrnId(grnId);
    if (!grnId) return;
    const grn = unbilledGrns.find((g) => String(g._id) === String(grnId));
    if (!grn) return;

    if (grn.poNumber && !poNumberInput) setPoNumberInput(grn.poNumber);
    if (grn.invoiceNumber && !supplierInvoiceNumber) setSupplierInvoiceNumber(grn.invoiceNumber);

    const rawCat = String(grn.type || grn.category || 'rm').toLowerCase();
    if (rawCat.includes('bo') || rawCat.includes('bought')) setMaterialCategory('bo');
    else if (rawCat.includes('consumable')) setMaterialCategory('consumable');
    else setMaterialCategory('rm');

    const grnItems = Array.isArray(grn.items) ? grn.items : [];
    if (grnItems.length > 0) {
      const mapped: BillLineItem[] = grnItems.map((it: any, idx: number) => {
        const qty = Number(it.acceptedQuantity ?? it.receivedQuantity ?? it.quantity ?? 0);
        const rate = Number(it.rate || it.unitPrice || 0);
        const amt = Number((qty * rate).toFixed(2));
        const tRate = Number(it.taxRate ?? globalTaxRate);
        const tAmt = Number(((amt * tRate) / 100).toFixed(2));
        return {
          id: `grn-item-${idx}-${Date.now()}`,
          material: it.material?._id || (typeof it.material === 'string' ? it.material : undefined),
          name: it.materialName || it.itemName || it.material?.name || 'Material',
          description: it.description || getItemDescription(it) || '',
          sacCode: it.hsnCode || it.sacCode || '',
          quantity: qty,
          unit: it.unit || 'PCS',
          rate,
          amount: amt,
          taxRate: tRate,
          taxAmount: tAmt
        };
      });
      setItemsByTab((prev) => ({ ...prev, material: mapped }));
    }
  };

  // Auto-populate from Unbilled Job Work Challan (Job Work tab)
  const handleSelectChallan = (challanId: string) => {
    setSelectedChallanId(challanId);
    if (!challanId) {
      setSelectedChallanDoc(null);
      return;
    }

    const challan = unbilledChallans.find((c: any) => String(c._id) === String(challanId));
    if (!challan) return;
    setSelectedChallanDoc(challan);
    if (challan.poNumber && !poNumberInput) {
      setPoNumberInput(challan.poNumber);
    }

    const lineItems: BillLineItem[] = [];
    if (Array.isArray(challan.receiveHistory) && challan.receiveHistory.length > 0) {
      challan.receiveHistory.forEach((rec: any, idx: number) => {
        const qty = Number(rec.acceptedQuantity || rec.quantity || 0);
        const rate = Number(rec.rate || 0);
        const amt = Number(rec.amount || (qty * rate).toFixed(2));
        const taxAmt = Number(((amt * globalTaxRate) / 100).toFixed(2));
        lineItems.push({
          id: `rec-${idx}-${Date.now()}`,
          name: rec.itemName || 'Returned Subcontract Component',
          description: rec.batchNumber || rec.grnNumber ? `Batch: ${rec.batchNumber || '-'} | GRN: ${rec.grnNumber || '-'}` : 'Processed Job Work Component',
          sacCode: '9988',
          quantity: qty,
          unit: rec.unit || 'PCS',
          rate,
          amount: amt,
          taxRate: globalTaxRate,
          taxAmount: taxAmt,
          processType: rec.processType || 'Machining'
        });
      });
    }

    if (lineItems.length === 0 && Array.isArray(challan.items)) {
      challan.items.forEach((it: any, idx: number) => {
        const qty = Number(it.quantityReceived || it.quantitySent || 0);
        const rate = Number(it.processRate || 0);
        const amt = Number(it.processAmount || (qty * rate).toFixed(2));
        const taxAmt = Number(((amt * globalTaxRate) / 100).toFixed(2));
        lineItems.push({
          id: `jw-item-${idx}-${Date.now()}`,
          name: it.itemName || 'Job Work Service',
          description: getItemDescription(it) || it.purpose || `Process: ${it.processType || 'Machining'}`,
          sacCode: '9988',
          quantity: qty,
          unit: it.unit || 'PCS',
          rate,
          amount: amt,
          taxRate: globalTaxRate,
          taxAmount: taxAmt,
          processType: it.processType || 'Machining'
        });
      });
    }

    if (lineItems.length > 0) {
      setItemsByTab((prev) => ({ ...prev, 'job-work-service': lineItems }));
    }
  };

  // Line Item CRUD
  const currentItems = itemsByTab[activeTab] || [];

  const handleAddLineItem = () => {
    setItemsByTab((prev) => ({
      ...prev,
      [activeTab]: [...(prev[activeTab] || []), createEmptyLineItem(activeTab, globalTaxRate)]
    }));
  };

  const handleRemoveLineItem = (id: string) => {
    setItemsByTab((prev) => ({
      ...prev,
      [activeTab]: (prev[activeTab] || []).filter((it) => it.id !== id)
    }));
  };

  const handleUpdateLineItem = (id: string, field: keyof BillLineItem, value: any) => {
    setItemsByTab((prev) => ({
      ...prev,
      [activeTab]: (prev[activeTab] || []).map((it) => {
        if (it.id !== id) return it;
        const updated = { ...it, [field]: value };
        if (field === 'quantity' || field === 'rate' || field === 'taxRate') {
          const q = Number(field === 'quantity' ? value : updated.quantity) || 0;
          const r = Number(field === 'rate' ? value : updated.rate) || 0;
          const amt = Number((q * r).toFixed(2));
          const tRate = Number(field === 'taxRate' ? value : updated.taxRate) || 0;
          const tAmt = Number(((amt * tRate) / 100).toFixed(2));
          updated.amount = amt;
          updated.taxAmount = tAmt;
        }
        return updated;
      })
    }));
  };

  // Apply Global Tax Rate change to all rows in active tab
  const handleGlobalTaxChange = (newRate: number) => {
    setGlobalTaxRate(newRate);
    setItemsByTab((prev) => ({
      ...prev,
      [activeTab]: (prev[activeTab] || []).map((it) => {
        const tAmt = Number(((it.amount * newRate) / 100).toFixed(2));
        return { ...it, taxRate: newRate, taxAmount: tAmt };
      })
    }));
  };

  // Live Financial Summary
  const subtotal = useMemo(
    () => Number(currentItems.reduce((acc, it) => acc + (Number(it.amount) || 0), 0).toFixed(2)),
    [currentItems]
  );
  const totalTax = useMemo(
    () => Number(currentItems.reduce((acc, it) => acc + (Number(it.taxAmount) || 0), 0).toFixed(2)),
    [currentItems]
  );
  const grandTotal = useMemo(
    () => Number((subtotal + totalTax + (Number(transportationCharges) || 0) + (Number(packingCharges) || 0)).toFixed(2)),
    [subtotal, totalTax, transportationCharges, packingCharges]
  );

  // Submit Handler
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const selectedVendorObj = vendors.find((v: any) => String(v._id || v.id) === String(selectedVendorId));
    const effectiveVendorName = selectedVendorObj?.name || selectedVendorObj?.vendorName || customVendorName.trim();

    if (!effectiveVendorName) {
      setErrorMsg('Please select a Supplier / Vendor (or pick a PO to auto-fill the vendor).');
      return;
    }

    if (!supplierInvoiceNumber.trim()) {
      setErrorMsg('Please enter the Supplier Tax Invoice Number.');
      return;
    }

    if (currentItems.length === 0) {
      setErrorMsg('Please add at least one line item.');
      return;
    }

    const invalidItem = currentItems.find((it) => !it.name.trim() || Number(it.quantity) <= 0 || Number(it.rate) <= 0);
    if (invalidItem) {
      setErrorMsg('Every line item must have a Name, Quantity > 0, and Rate > 0.');
      return;
    }

    setSubmitting(true);
    try {
      const selectedGrnDoc = unbilledGrns.find((g) => String(g._id) === String(selectedGrnId));
      const payload: any = {
        supplierInvoiceNumber: supplierInvoiceNumber.trim(),
        date: invoiceDate ? new Date(invoiceDate) : new Date(),
        vendorName: effectiveVendorName,
        vendor: selectedVendorId || undefined,
        poNumber: poNumberInput.trim(),
        poReference: poNumberInput.trim(),
        billType: activeTab,
        grnCategory: activeTab === 'material' ? materialCategory : 'other',
        grn: activeTab === 'material' && selectedGrnDoc?._id ? selectedGrnDoc._id : undefined,
        grnReference: activeTab === 'material' && selectedGrnDoc?.grnNumber ? selectedGrnDoc.grnNumber : '',
        serviceCategory:
          activeTab === 'job-work-service'
            ? 'Subcontract Job Work'
            : activeTab === 'other-service'
            ? serviceCategory
            : '',
        sacCode: currentItems[0]?.sacCode || '',
        jobWorkChallan: activeTab === 'job-work-service' ? selectedChallanDoc?._id || undefined : undefined,
        jobWorkChallanNumber: activeTab === 'job-work-service' ? selectedChallanDoc?.challanNumber || undefined : undefined,
        jobWorkGrnNumber: activeTab === 'job-work-service' ? selectedChallanDoc?.receiveHistory?.[0]?.grnNumber || '' : '',
        items: currentItems.map((it) => ({
          material: it.material || undefined,
          materialName: it.name.trim(),
          serviceName: activeTab !== 'material' ? it.name.trim() : undefined,
          description: it.description.trim(),
          hsnCode: it.sacCode.trim(),
          sacCode: it.sacCode.trim(),
          processType: it.processType || undefined,
          quantity: Number(it.quantity),
          unit: it.unit || (activeTab === 'other-service' ? 'Nos' : 'PCS'),
          rate: Number(it.rate),
          amount: Number(it.amount),
          taxRate: Number(it.taxRate),
          taxAmount: Number(it.taxAmount)
        })),
        subtotal,
        taxRate: globalTaxRate,
        taxAmount: totalTax,
        totalTax,
        transportationCharges: Number(transportationCharges) || 0,
        packingCharges: Number(packingCharges) || 0,
        grandTotal,
        netPayableAmount: grandTotal,
        paymentTerms,
        creditDays: Number(creditDays) || 0,
        dueDate: dueDate ? new Date(dueDate) : undefined,
        remarks: remarks.trim()
      };

      const res = await fetch(`${API_BASE_URL}/api/purchase/bill`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        onSuccess();
        onClose();
      } else {
        setErrorMsg(json.message || 'Failed to record Purchase Bill.');
      }
    } catch (err: any) {
      console.error('Error creating purchase bill:', err);
      setErrorMsg(err.message || 'Error communicating with server.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-3 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-[96vw] 2xl:max-w-[1640px] max-h-[95vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header (AGENTS.md Rule 8) */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
              {activeTab === 'material' ? (
                <Package size={20} />
              ) : activeTab === 'job-work-service' ? (
                <Wrench size={20} />
              ) : (
                <Briefcase size={20} />
              )}
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 truncate">
                <span>Record New Purchase Bill</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                Create Purchase, Job Work, or Service Bills with direct Outward PO linking &amp; Supplier Invoice Number
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-95 shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Segmented Floating Pill 3-Type Switcher (AGENTS.md Rule 7) */}
        <div className="px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex overflow-x-auto max-w-full no-scrollbar bg-slate-50 dark:bg-slate-950 p-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs gap-1.5 scroll-smooth touch-pan-x shrink-0 w-fit">
            <button
              type="button"
              onClick={() => handleSwitchTab('material')}
              className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                activeTab === 'material'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Package size={15} className={activeTab === 'material' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Purchase Bill</span>
            </button>

            <button
              type="button"
              onClick={() => handleSwitchTab('job-work-service')}
              className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                activeTab === 'job-work-service'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Wrench size={15} className={activeTab === 'job-work-service' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Job Work Bill</span>
            </button>

            <button
              type="button"
              onClick={() => handleSwitchTab('other-service')}
              className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                activeTab === 'other-service'
                  ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Briefcase size={15} className={activeTab === 'other-service' ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Service Bill</span>
            </button>
          </div>

          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Link2 size={13} className="text-indigo-500" />
            <span>
              {activeTab === 'material'
                ? 'Matches Purchase POs (RM / BO / Consumables)'
                : activeTab === 'job-work-service'
                ? 'Matches Job Work Outward POs & Returnable DCs'
                : 'Matches Service POs & Direct Service Invoices'}
            </span>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 custom-scrollbar">
          {errorMsg && (
            <div className="p-3.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 rounded-2xl text-xs font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-2">
              <AlertCircle size={16} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section 1: PO Link, Vendor & Invoice Details */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-4">
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
              <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                1. PO Link, Supplier &amp; Invoice Details
              </span>
            </div>

            {/* Row 1: Vendor + Link PO Dropdown + Manual PO # + Supplier Invoice # */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Supplier / Vendor<span className="text-rose-500 ml-0.5">*</span>
                </label>
                <SearchableSelect
                  options={vendorOptions}
                  value={selectedVendorId}
                  onChange={(val) => setSelectedVendorId(val)}
                  placeholder="Select Vendor..."
                  className="w-full text-xs"
                  innerClassName="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>
                    Link {activeTab === 'material' ? 'Purchase' : activeTab === 'job-work-service' ? 'Job Work' : 'Service'} PO
                  </span>
                  {loadingPOs && <RefreshCw size={11} className="animate-spin text-indigo-500" />}
                </label>
                <SearchableSelect
                  options={poOptions}
                  value={selectedPoId}
                  onChange={(val) => handleSelectPO(val)}
                  placeholder={loadingPOs ? 'Loading POs...' : 'Select PO to auto-fill...'}
                  className="w-full text-xs"
                  innerClassName="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-800"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  PO Reference # (Manual / Linked)
                </label>
                <input
                  type="text"
                  value={poNumberInput}
                  onChange={(e) => setPoNumberInput(e.target.value)}
                  placeholder="e.g. PO-OUT-2026-001"
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Supplier Tax Invoice #<span className="text-rose-500 ml-0.5">*</span>
                </label>
                <input
                  type="text"
                  value={supplierInvoiceNumber}
                  onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                  placeholder="e.g. INV-2026-901"
                  required
                  className="w-full px-3 py-2 text-xs sm:text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all shadow-2xs"
                />
              </div>
            </div>

            {/* Row 2: Type-Specific Controls + Invoice Date + Payment Terms + Credit Days + Due Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
              {activeTab === 'material' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Material Type
                  </label>
                  <select
                    value={materialCategory}
                    onChange={(e) => setMaterialCategory(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  >
                    <option value="rm">Raw Material (RM)</option>
                    <option value="bo">Bought-Out (BO)</option>
                    <option value="consumable">Consumable</option>
                  </select>
                </div>
              )}

              {activeTab === 'other-service' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Service Category
                  </label>
                  <select
                    value={serviceCategory}
                    onChange={(e) => setServiceCategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  >
                    {SERVICE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
              )}

              {activeTab === 'job-work-service' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Default GST Rate (%)
                  </label>
                  <select
                    value={globalTaxRate}
                    onChange={(e) => handleGlobalTaxChange(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  >
                    <option value={0}>0% (Exempt)</option>
                    <option value={5}>5% GST</option>
                    <option value={12}>12% GST</option>
                    <option value={18}>18% GST</option>
                    <option value={28}>28% GST</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Invoice Date<span className="text-rose-500 ml-0.5">*</span>
                </label>
                <input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Payment Terms
                </label>
                <select
                  value={paymentTerms}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPaymentTerms(val);
                    const match = val.match(/(\d+)/);
                    if (match) setCreditDays(Number(match[1]));
                    else if (val === 'Immediate' || val === 'Advance') setCreditDays(0);
                  }}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                >
                  {PAYMENT_TERMS_OPTIONS.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Credit Days
                </label>
                <input
                  type="number"
                  min={0}
                  value={creditDays}
                  onChange={(e) => setCreditDays(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Due Date
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                />
              </div>
            </div>

            {/* Optional Unbilled GRN Link (Purchase Bill tab) */}
            {activeTab === 'material' && selectedVendorId && (
              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70 grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-end">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Link Unbilled GRN (Optional — auto-fills received items)
                  </label>
                  {loadingUnbilled ? (
                    <div className="text-xs text-slate-400 py-2 flex items-center gap-1.5">
                      <RefreshCw size={12} className="animate-spin text-indigo-500" />
                      <span>Checking unbilled GRNs...</span>
                    </div>
                  ) : (
                    <select
                      value={selectedGrnId}
                      onChange={(e) => handleSelectGrn(e.target.value)}
                      className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                    >
                      <option value="">
                        {unbilledGrns.length > 0 ? `-- Select Unbilled GRN (${unbilledGrns.length} available) --` : '-- No unbilled GRNs for this supplier --'}
                      </option>
                      {unbilledGrns.map((g: any) => (
                        <option key={g._id} value={g._id}>
                          {g.grnNumber} | {g.date ? new Date(g.date).toLocaleDateString('en-IN') : ''} | {g.items?.length || 0} item(s)
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    Default GST Rate (%)
                  </label>
                  <select
                    value={globalTaxRate}
                    onChange={(e) => handleGlobalTaxChange(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  >
                    <option value={0}>0% (Exempt)</option>
                    <option value={5}>5% GST</option>
                    <option value={12}>12% GST</option>
                    <option value={18}>18% GST</option>
                    <option value={28}>28% GST</option>
                  </select>
                </div>
              </div>
            )}

            {/* Optional Unbilled Job Work Challan Link (Job Work Bill tab) */}
            {activeTab === 'job-work-service' && (
              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Link Unbilled Returnable Job Work Challan / DC (Optional — auto-fills received qty &amp; charges)
                </label>
                {loadingUnbilled ? (
                  <div className="text-xs text-slate-400 py-1.5 flex items-center gap-1.5">
                    <RefreshCw size={12} className="animate-spin text-indigo-500" />
                    <span>Loading unbilled Job Work Challans...</span>
                  </div>
                ) : (
                  <select
                    value={selectedChallanId}
                    onChange={(e) => handleSelectChallan(e.target.value)}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  >
                    <option value="">
                      {!selectedVendorId
                        ? '-- Select a subcontractor above to view unbilled Challans --'
                        : unbilledChallans.length > 0
                        ? `-- Choose Returnable DC (${unbilledChallans.length} unbilled) --`
                        : '-- No unbilled Job Work Challans for this subcontractor --'}
                    </option>
                    {unbilledChallans.map((c: any) => (
                      <option key={c._id} value={c._id}>
                        {c.challanNumber} | {new Date(c.date).toLocaleDateString('en-IN')} | {c.jobWorkType || 'Conversion'} | {c.items?.length || 0} item(s)
                      </option>
                    ))}
                  </select>
                )}
                {selectedChallanDoc && (
                  <div className="mt-2 p-2.5 bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800 rounded-xl text-xs text-indigo-700 dark:text-indigo-300 flex items-center justify-between">
                    <span>
                      Linked DC: <strong>{selectedChallanDoc.challanNumber}</strong> ({selectedChallanDoc.receiveHistory?.length || 0} inward receipt record(s))
                    </span>
                    <span className="font-mono font-bold">
                      Challan Charges: ₹{Number(selectedChallanDoc.totalJobWorkCharges || 0).toFixed(2)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Section 2: Wide Line Items Table (AGENTS.md Rules 1 & 8) */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  2. {activeTab === 'material' ? 'Bill Line Items' : activeTab === 'job-work-service' ? 'Job Work Process Items' : 'Service Line Items'} ({currentItems.length})
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddLineItem}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 shadow-xs"
              >
                <Plus size={14} />
                <span>Add Line Item</span>
              </button>
            </div>

            <div className="border border-slate-200 dark:border-slate-700 rounded-2xl overflow-x-auto bg-white dark:bg-slate-900">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-bold border-b border-slate-200 dark:border-slate-700">
                    <th className="py-2.5 px-3 w-10 text-center">#</th>
                    <th className="py-2.5 px-3 min-w-[300px]">Item / Service Name &amp; Technical Description</th>
                    <th className="py-2.5 px-2.5 w-28 text-center">HSN / SAC</th>
                    <th className="py-2.5 px-2.5 w-24 text-center">Qty</th>
                    <th className="py-2.5 px-2.5 w-28 text-center">Unit (UOM)</th>
                    <th className="py-2.5 px-2.5 w-32 text-right">Rate (₹)</th>
                    <th className="py-2.5 px-2.5 w-24 text-center">GST %</th>
                    <th className="py-2.5 px-3 w-32 text-right">Amount (₹)</th>
                    <th className="py-2.5 px-2 w-12 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {currentItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-400 italic">
                        No items added yet. Link a PO above or click &ldquo;Add Line Item&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    currentItems.map((item, idx) => (
                      <tr key={item.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3 text-center text-slate-400 font-bold align-top pt-3.5">{idx + 1}</td>
                        <td className="py-2.5 px-3 align-top space-y-1.5">
                          <input
                            type="text"
                            value={item.name}
                            onChange={(e) => handleUpdateLineItem(item.id, 'name', e.target.value)}
                            placeholder={
                              activeTab === 'material'
                                ? 'Material / Component Name'
                                : activeTab === 'job-work-service'
                                ? 'Subcontract Component / Process Name'
                                : 'Service Name (e.g. Freight, Calibration, AMC)'
                            }
                            className="w-full px-2.5 py-1.5 text-xs sm:text-sm font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                          <input
                            type="text"
                            value={item.description}
                            onChange={(e) => handleUpdateLineItem(item.id, 'description', e.target.value)}
                            placeholder="Technical description / specifications..."
                            className="w-full px-2.5 py-1 text-[11px] italic rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <input
                            type="text"
                            value={item.sacCode}
                            onChange={(e) => handleUpdateLineItem(item.id, 'sacCode', e.target.value)}
                            placeholder={activeTab === 'material' ? 'HSN' : 'SAC'}
                            className="w-full px-2 py-1.5 text-xs font-mono text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <input
                            type="number"
                            step="any"
                            min={0}
                            value={item.quantity}
                            onChange={(e) => handleUpdateLineItem(item.id, 'quantity', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-mono font-bold text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <select
                            value={item.unit}
                            onChange={(e) => handleUpdateLineItem(item.id, 'unit', e.target.value)}
                            className="w-full px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            {!ALL_UOM_OPTIONS.includes(item.unit) && item.unit && (
                              <option value={item.unit}>{item.unit}</option>
                            )}
                            {ALL_UOM_OPTIONS.map((u) => (
                              <option key={u} value={u}>{u}</option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <input
                            type="number"
                            step="any"
                            min={0}
                            value={item.rate}
                            onChange={(e) => handleUpdateLineItem(item.id, 'rate', e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono font-bold text-right rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="py-2.5 px-2.5 align-top">
                          <select
                            value={item.taxRate}
                            onChange={(e) => handleUpdateLineItem(item.id, 'taxRate', Number(e.target.value))}
                            className="w-full px-1.5 py-1.5 text-xs font-semibold text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            <option value={0}>0%</option>
                            <option value={5}>5%</option>
                            <option value={12}>12%</option>
                            <option value={18}>18%</option>
                            <option value={28}>28%</option>
                          </select>
                        </td>
                        <td className="py-2.5 px-3 align-top text-right pt-3">
                          <div className="font-mono font-black text-slate-900 dark:text-slate-100">
                            ₹{Number(item.amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </div>
                          {item.taxAmount > 0 && (
                            <div className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                              +₹{Number(item.taxAmount).toFixed(2)} GST
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 align-top text-center pt-3">
                          <button
                            type="button"
                            onClick={() => handleRemoveLineItem(item.id)}
                            disabled={currentItems.length <= 1}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                            title="Remove Line Item"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Charges, Remarks & Financial Summary */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Left: Additional Charges & Remarks */}
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-3.5">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  3. Additional Charges &amp; Remarks
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1">
                    <Truck size={12} className="text-blue-500" />
                    <span>Transportation (₹)</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    value={transportationCharges}
                    onChange={(e) => setTransportationCharges(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1">
                    <Package size={12} className="text-amber-500" />
                    <span>Packing Charges (₹)</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    value={packingCharges}
                    onChange={(e) => setPackingCharges(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-3 py-2 text-xs sm:text-sm font-mono font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Notes / Remarks
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional invoice notes, LR #, or reference details..."
                  className="w-full px-3 py-2 text-xs sm:text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all shadow-2xs resize-none"
                />
              </div>
            </div>

            {/* Right: Live Financial Breakdown */}
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs flex flex-col justify-between space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-emerald-600 rounded-full shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Bill Financial Summary
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center text-slate-600 dark:text-slate-400">
                  <span>Items Subtotal (Actual):</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    ₹{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between items-center text-indigo-600 dark:text-indigo-400">
                  <span>Total GST (Tax):</span>
                  <span className="font-mono font-bold">
                    + ₹{totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
                {transportationCharges > 0 && (
                  <div className="flex justify-between items-center text-blue-600 dark:text-blue-400">
                    <span>Transportation Charges:</span>
                    <span className="font-mono font-bold">
                      + ₹{transportationCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                {packingCharges > 0 && (
                  <div className="flex justify-between items-center text-amber-600 dark:text-amber-400">
                    <span>Packing Charges:</span>
                    <span className="font-mono font-bold">
                      + ₹{packingCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center pt-2.5 border-t-2 border-slate-200 dark:border-slate-700">
                  <span className="text-sm font-black text-slate-900 dark:text-white">Grand Total Payable:</span>
                  <span className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400">
                    ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </form>

        {/* Footer Action Buttons (AGENTS.md Rule 8) */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4.5 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer active:scale-95"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 hover:shadow-lg hover:shadow-indigo-500/35 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {submitting ? <RefreshCw size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
            <span>
              {submitting
                ? 'Recording Bill...'
                : activeTab === 'material'
                ? 'Save Purchase Bill'
                : activeTab === 'job-work-service'
                ? 'Save Job Work Bill'
                : 'Save Service Bill'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
