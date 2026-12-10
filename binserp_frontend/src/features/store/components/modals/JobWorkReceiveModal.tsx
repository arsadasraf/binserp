import React, { useState, useEffect, useRef } from 'react';
import { 
  X, Check, ArrowRight, Truck, ShieldCheck, 
  ShieldAlert, Camera, Image as ImageIcon, Eye, 
  Sparkles, Plus, Minus, Package, FileText, Upload, 
  Trash2, ExternalLink, Download
} from 'lucide-react';
import { JobWorkChallan, JobWorkAssemblyGroup } from "@/src/features/store/types/store.types";
import { apiPut } from '@/src/lib/api';
import { compressImage } from '@/src/utils/imageCompressor';
import { showWarningToast, showErrorDialog } from '@/src/features/store/utils/storeDialogHelper';
import { getSafeBlobUrl, openSafeUrlInNewTab, downloadDataUrl } from '@/src/utils/dataUrlHelper';

interface JobWorkReceiveModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess: () => void;
    onError: (msg: string) => void;
    challan: JobWorkChallan;
    token: string | null;
}

interface AttachedPhoto {
    id: string;
    filename: string;
    url: string;
    sizeKb: number;
}

export default function JobWorkReceiveModal({ isOpen, onClose, onSuccess, onError, challan, token }: JobWorkReceiveModalProps) {
    const [loading, setLoading] = useState(false);
    const [isCompressing, setIsCompressing] = useState(false);

    // Logistics State
    const [grnNumber, setGrnNumber] = useState('');
    const [returnDocType, setReturnDocType] = useState<'dc' | 'invoice' | 'both'>('dc');
    const [customerDcNumber, setCustomerDcNumber] = useState('');
    const [customerDcDate, setCustomerDcDate] = useState('');
    const [invoiceNumber, setInvoiceNumber] = useState('');
    const [invoiceDate, setInvoiceDate] = useState('');
    const [vehicleNo, setVehicleNo] = useState('');
    const [qcRequired, setQcRequired] = useState(false);
    const [remarks, setRemarks] = useState('');
    const [autoCreateBill, setAutoCreateBill] = useState(false);
    const [billTaxRate, setBillTaxRate] = useState<number>(18);

    // Dedicated Return Document PDF State
    const [pdfDocument, setPdfDocument] = useState<{
        url: string;
        filename: string;
        sizeKb: number;
    } | null>(null);
    const [previewPdfModal, setPreviewPdfModal] = useState<{ url: string; filename: string } | null>(null);
    const pdfInputRef = useRef<HTMLInputElement>(null);

    // Document & Delivery Photos (Up to 5)
    const [photos, setPhotos] = useState<AttachedPhoto[]>([]);
    const [previewPhoto, setPreviewPhoto] = useState<string | null>(null);

    // Hidden File Input Refs
    const galleryInputRef = useRef<HTMLInputElement>(null);
    const cameraInputRef = useRef<HTMLInputElement>(null);

    // Item Receipt Data State
    const [receiveData, setReceiveData] = useState<{
        itemId: string;
        returningItemId?: string;
        quantity: number;
        rate?: number;
        rateEdited?: boolean;
    }[]>([]);

    const generateGrnNo = () => {
        const now = new Date();
        const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        return `JWGRN-${dateStr}-${randomNum}`;
    };

    useEffect(() => {
        if (isOpen) {
            setGrnNumber(generateGrnNo());
            setReturnDocType('dc');
            setCustomerDcNumber('');
            setCustomerDcDate(new Date().toISOString().slice(0, 10));
            setInvoiceNumber('');
            setInvoiceDate(new Date().toISOString().slice(0, 10));
            setVehicleNo('');
            setQcRequired(false);
            setRemarks('');
            setPdfDocument(null);
            setPhotos([]);
            setPreviewPhoto(null);
            setReceiveData([]);
            setAutoCreateBill(false);
            setBillTaxRate(18);
        }
    }, [isOpen]);

    // Handle PDF Upload via Native File Reader (up to 10MB)
    const handlePdfSelected = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        const file = files[0];

        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
            showWarningToast('Please upload a valid PDF document.');
            return;
        }

        const sizeKb = Math.round(file.size / 1024);
        if (sizeKb > 10 * 1024) { // 10MB limit
            showWarningToast('PDF size cannot exceed 10 MB.');
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result as string;
            setPdfDocument({
                url: result,
                filename: file.name || `Return_Doc_${Date.now()}.pdf`,
                sizeKb
            });
        };
        reader.onerror = () => {
            showWarningToast('Failed to read the selected PDF file.');
        };
        reader.readAsDataURL(file);
    };

    const handleRemovePdf = () => {
        setPdfDocument(null);
        if (pdfInputRef.current) {
            pdfInputRef.current.value = '';
        }
    };

    // Handle Image Files with Client-Side Canvas Compression
    const handleFilesSelected = async (files: FileList | null) => {
        if (!files || files.length === 0) return;

        const currentCount = photos.length;
        const availableSlots = 5 - currentCount;

        if (availableSlots <= 0) {
            showWarningToast('Maximum 5 document photos allowed.');
            return;
        }

        const filesToProcess = Array.from(files).slice(0, availableSlots);
        if (files.length > availableSlots) {
            showWarningToast(`Only ${availableSlots} more photo(s) can be attached (max limit: 5).`);
        }

        try {
            setIsCompressing(true);
            const newPhotos: AttachedPhoto[] = [];

            for (const file of filesToProcess) {
                if (!file.type.startsWith('image/')) continue;

                const compressedBase64 = await compressImage(file, {
                    maxWidth: 1280,
                    maxHeight: 1280,
                    quality: 0.8,
                    mimeType: 'image/jpeg'
                });

                const approxSizeKb = Math.round((compressedBase64.length * 3/4) / 1024);

                newPhotos.push({
                    id: `photo_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
                    filename: file.name || `JW_Delivery_${Date.now()}.jpg`,
                    url: compressedBase64,
                    sizeKb: approxSizeKb
                });
            }

            setPhotos(prev => [...prev, ...newPhotos]);
        } catch (err) {
            console.error('Error compressing image:', err);
            await showErrorDialog('Compression Error', 'Failed to process image compression.');
        } finally {
            setIsCompressing(false);
            if (galleryInputRef.current) galleryInputRef.current.value = '';
            if (cameraInputRef.current) cameraInputRef.current.value = '';
        }
    };

    const handleRemovePhoto = (id: string) => {
        setPhotos(prev => prev.filter(p => p.id !== id));
    };

    const handleItemChange = (
        itemId: string, 
        returningItemId: string | undefined, 
        value: any
    ) => {
        const existingIdx = receiveData.findIndex(d => (returningItemId ? d.returningItemId === returningItemId : d.itemId === itemId));
        const qtyNum = Math.max(0, Number(value) || 0);
        
        if (existingIdx >= 0) {
            const updated = [...receiveData];
            updated[existingIdx] = { ...updated[existingIdx], quantity: qtyNum };
            setReceiveData(updated);
        } else {
            setReceiveData([...receiveData, {
                itemId,
                returningItemId,
                quantity: qtyNum
            }]);
        }
    };

    const handleRateChange = (
        itemId: string,
        returningItemId: string | undefined,
        value: string
    ) => {
        const existingIdx = receiveData.findIndex(d => (returningItemId ? d.returningItemId === returningItemId : d.itemId === itemId));
        const rateNum = value === '' ? 0 : Math.max(0, Number(value) || 0);

        if (existingIdx >= 0) {
            const updated = [...receiveData];
            updated[existingIdx] = { ...updated[existingIdx], rate: rateNum, rateEdited: true };
            setReceiveData(updated);
        } else {
            setReceiveData([...receiveData, {
                itemId,
                returningItemId,
                quantity: 0,
                rate: rateNum,
                rateEdited: true
            }]);
        }
    };

    const getItemQuantity = (itemId: string, returningItemId?: string) => {
        const item = receiveData.find(d => (returningItemId ? d.returningItemId === returningItemId : d.itemId === itemId));
        return item ? item.quantity : 0;
    };

    const getItemRate = (itemId: string, returningItemId: string | undefined, defaultRate: number = 0) => {
        const item = receiveData.find(d => (returningItemId ? d.returningItemId === returningItemId : d.itemId === itemId));
        if (item && item.rateEdited && item.rate !== undefined) {
            return Number(item.rate) || 0;
        }
        return Number(defaultRate) || 0;
    };

    const handleFillAllPending = () => {
        const fullList: any[] = [];
        
        if (challan.operationMode === 'assembly') {
            const groups: JobWorkAssemblyGroup[] = (challan.assemblyGroups && challan.assemblyGroups.length > 0)
                ? challan.assemblyGroups
                : (challan.assemblyOutputItem ? [{ _id: challan._id, groupName: 'Assembly Line Item #1', items: challan.items, assemblyOutputItem: challan.assemblyOutputItem }] : []);

            groups.forEach((grp, gIdx) => {
                const out = grp.assemblyOutputItem;
                if (!out) return;
                const targetKey = (grp._id || out._id || out.item || `assembly_output_${gIdx}`) as string;
                const expectedQty = Number(out.quantityToBeReceived) || 0;
                const receivedQty = Number(out.quantityReceived) || 0;
                const pendingQty = Math.max(0, expectedQty - receivedQty);

                if (pendingQty > 0) {
                    fullList.push({
                        itemId: targetKey,
                        returningItemId: (out._id || grp._id) as string,
                        quantity: pendingQty
                    });
                }
            });
        } else {
            challan.items.forEach(sentItem => {
                const parentId = sentItem._id || sentItem.item || '';
                if (Array.isArray(sentItem.returningItems) && sentItem.returningItems.length > 0) {
                    sentItem.returningItems.forEach(ret => {
                        const retId = ret._id || '';
                        const expectedQty = Number(ret.quantityToBeReceived) || 0;
                        const receivedQty = Number(ret.quantityReceived) || 0;
                        const pendingQty = Math.max(0, expectedQty - receivedQty);

                        if (pendingQty > 0) {
                            fullList.push({
                                itemId: parentId,
                                returningItemId: retId,
                                quantity: pendingQty
                            });
                        }
                    });
                } else {
                    const expectedQty = Number(sentItem.quantityToBeReceived || sentItem.quantitySent) || 0;
                    const receivedQty = Number(sentItem.quantityReceived) || 0;
                    const pendingQty = Math.max(0, expectedQty - receivedQty);

                    if (pendingQty > 0) {
                        fullList.push({
                            itemId: parentId,
                            quantity: pendingQty
                        });
                    }
                }
            });
        }

        setReceiveData(prev => fullList.map(entry => {
            const existing = prev.find(d => (entry.returningItemId ? d.returningItemId === entry.returningItemId : d.itemId === entry.itemId));
            return existing?.rateEdited ? { ...entry, rate: existing.rate, rateEdited: true } : entry;
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        const activeItems = receiveData.filter(d => d.quantity > 0);
        if (activeItems.length === 0) {
            onError('Please enter received quantity for at least one item');
            return;
        }

        if ((returnDocType === 'dc' || returnDocType === 'both') && !customerDcNumber.trim()) {
            onError('Please enter Delivery Challan (DC) Number');
            return;
        }
        if ((returnDocType === 'invoice' || returnDocType === 'both') && !invoiceNumber.trim()) {
            onError('Please enter Invoice Number');
            return;
        }

        try {
            setLoading(true);

            const documentList: any[] = photos.map(p => ({
                filename: p.filename,
                fileType: 'image/jpeg',
                url: p.url
            }));

            if (pdfDocument) {
                documentList.unshift({
                    filename: pdfDocument.filename,
                    fileType: 'application/pdf',
                    url: pdfDocument.url
                });
            }

            const hasInvoiceSelected = returnDocType === 'invoice' || returnDocType === 'both';
            const payload = {
                grnNumber,
                returnDocType,
                customerDcNumber: customerDcNumber.trim(),
                vendorDcNumber: customerDcNumber.trim(),
                vendorInvoiceDate: customerDcDate ? new Date(customerDcDate) : undefined,
                invoiceNumber: invoiceNumber.trim(),
                invoiceDate: invoiceDate ? new Date(invoiceDate) : undefined,
                autoCreateBill: hasInvoiceSelected && autoCreateBill,
                taxRate: billTaxRate,
                poNumber: (challan as any).poNumber || '',
                pdfDocument: pdfDocument ? {
                    url: pdfDocument.url,
                    filename: pdfDocument.filename,
                    fileType: 'application/pdf',
                    sizeKb: pdfDocument.sizeKb
                } : undefined,
                vehicleNo,
                qcRequired,
                remarks,
                documents: documentList,
                photos: photos.map(p => p.url),
                items: activeItems.map(d => ({
                    itemId: d.itemId,
                    returningItemId: d.returningItemId,
                    quantity: d.quantity,
                    ...(d.rateEdited && d.rate !== undefined ? { rate: d.rate } : {})
                }))
            };

            await apiPut(`/api/store/jobwork/receive/${challan._id}`, payload, token!);
            onSuccess();
        } catch (err: any) {
            console.error(err);
            onError(err.message || 'Failed to process Job Work Inward receipt');
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen) return null;

    const totalReceivedCount = receiveData.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);

    const totalReceiptCharges = challan.operationMode === 'assembly'
        ? ((challan.assemblyGroups && challan.assemblyGroups.length > 0) ? challan.assemblyGroups : [{ assemblyOutputItem: challan.assemblyOutputItem }]).reduce((sum: number, grp: any) => {
            const out = grp?.assemblyOutputItem;
            if (!out) return sum;
            const targetKey = (grp._id || out._id || out.item || 'assembly_output_0') as string;
            const retKey = (out._id || grp._id) as string;
            const qty = getItemQuantity(targetKey, retKey);
            const effectiveRate = getItemRate(targetKey, retKey, Number(out.processRate) || 0);
            return sum + (qty * effectiveRate);
        }, 0)
        : challan.items.reduce((sum: number, sentItem: any, sentIdx: number) => {
            const parentId = sentItem._id || sentItem.item || `${sentIdx}`;
            const retList = Array.isArray(sentItem.returningItems) && sentItem.returningItems.length > 0 ? sentItem.returningItems : [sentItem];
            return sum + retList.reduce((subSum: number, ret: any) => {
                const qty = getItemQuantity(parentId, ret._id);
                const effectiveRate = getItemRate(parentId, ret._id, Number(ret.processRate) || 0);
                return subSum + (qty * effectiveRate);
            }, 0);
        }, 0);

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
            <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-[96vw] xl:max-w-7xl 2xl:max-w-[1550px] overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[94vh]">
                
                {/* Hidden Inputs */}
                <input
                    type="file"
                    ref={pdfInputRef}
                    onChange={(e) => handlePdfSelected(e.target.files)}
                    accept="application/pdf,.pdf"
                    className="hidden"
                />
                <input
                    type="file"
                    ref={galleryInputRef}
                    onChange={(e) => handleFilesSelected(e.target.files)}
                    multiple
                    accept="image/*"
                    className="hidden"
                />
                <input
                    type="file"
                    ref={cameraInputRef}
                    onChange={(e) => handleFilesSelected(e.target.files)}
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                />

                {/* Header */}
                <div className="p-4 sm:p-5 bg-slate-950 text-white flex justify-between items-center flex-shrink-0 border-b border-slate-800">
                    <div className="flex items-center gap-2.5 sm:gap-3">
                        <div className="w-9 h-9 sm:w-10 sm:h-10 bg-teal-950 text-teal-400 rounded-xl flex items-center justify-center border border-teal-800 flex-shrink-0">
                            <Truck size={18} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-base sm:text-lg font-black tracking-tight">Receive Job Work Return</h2>
                                <span className="bg-teal-950 text-teal-300 border border-teal-800/80 px-2 py-0.5 rounded-md text-[11px] font-mono font-bold">
                                    {grnNumber}
                                </span>
                            </div>
                            <p className="text-[11px] text-slate-400">
                                Challan: <span className="font-mono text-white font-bold">{challan.challanNumber}</span> • {challan.vendor?.name || 'Subcontractor'}
                            </p>
                        </div>
                    </div>

                    <button 
                        onClick={onClose} 
                        className="w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white transition-colors"
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body Form */}
                <form onSubmit={handleSubmit} className="p-3.5 sm:p-5 overflow-y-auto flex-1 space-y-4 text-xs sm:text-sm">
                    
                    {/* Section 1: Logistics & Return Documents */}
                    <div className="bg-slate-50 dark:bg-slate-800/40 p-3.5 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-3.5">
                        
                        {/* Document Type Selector (3-way toggle) */}
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-200/80 dark:border-slate-700/80 pb-3">
                            <div>
                                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">
                                    Return Document Selection
                                </label>
                                <p className="text-[10px] text-slate-400">
                                    Record delivery challan, tax invoice, or both for this return inward
                                </p>
                            </div>
                            
                            <div className="inline-flex p-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs self-start sm:self-auto">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setReturnDocType('dc');
                                        setAutoCreateBill(false);
                                    }}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        returnDocType === 'dc'
                                            ? 'bg-teal-600 text-white shadow-xs'
                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                >
                                    <span>📄 Delivery Challan (DC)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setReturnDocType('invoice');
                                        setAutoCreateBill(true);
                                    }}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        returnDocType === 'invoice'
                                            ? 'bg-teal-600 text-white shadow-xs'
                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                >
                                    <span>🧾 Tax Invoice</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setReturnDocType('both');
                                        setAutoCreateBill(true);
                                    }}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                                        returnDocType === 'both'
                                            ? 'bg-teal-600 text-white shadow-xs'
                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                    }`}
                                >
                                    <span>📑 Both (DC & Invoice)</span>
                                </button>
                            </div>
                        </div>

                        {/* Dynamic Input Fields Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                            {/* DC Number & Date */}
                            {(returnDocType === 'dc' || returnDocType === 'both') && (
                                <>
                                    <div className="col-span-1 sm:col-span-2">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Delivery Challan (DC) No *
                                        </label>
                                        <input
                                            type="text"
                                            value={customerDcNumber}
                                            onChange={(e) => setCustomerDcNumber(e.target.value)}
                                            placeholder="e.g. DC-102"
                                            required={returnDocType === 'dc'}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                                        />
                                    </div>
                                    <div className="col-span-1">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            DC Date
                                        </label>
                                        <input
                                            type="date"
                                            value={customerDcDate}
                                            onChange={(e) => setCustomerDcDate(e.target.value)}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                                        />
                                    </div>
                                </>
                            )}

                            {/* Invoice Number & Date */}
                            {(returnDocType === 'invoice' || returnDocType === 'both') && (
                                <>
                                    <div className="col-span-1 sm:col-span-2">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Invoice Number *
                                        </label>
                                        <input
                                            type="text"
                                            value={invoiceNumber}
                                            onChange={(e) => setInvoiceNumber(e.target.value)}
                                            placeholder="e.g. INV-2024-451"
                                            required={returnDocType === 'invoice'}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                                        />
                                    </div>
                                    <div className="col-span-1">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Invoice Date
                                        </label>
                                        <input
                                            type="date"
                                            value={invoiceDate}
                                            onChange={(e) => setInvoiceDate(e.target.value)}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                                        />
                                    </div>
                                </>
                            )}

                            <div>
                                <label className="block text-[11px] font-bold text-slate-500 mb-1">Vehicle No</label>
                                <input
                                    type="text"
                                    value={vehicleNo}
                                    onChange={(e) => setVehicleNo(e.target.value)}
                                    placeholder="e.g. MH-12-1234"
                                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold"
                                />
                            </div>

                            <div>
                                <label className="block text-[11px] font-bold text-slate-500 mb-1">QC Routing</label>
                                <div 
                                    onClick={() => setQcRequired(!qcRequired)}
                                    className={`cursor-pointer px-2.5 py-1.5 rounded-xl border flex items-center justify-between text-xs font-bold transition-all ${
                                        qcRequired 
                                            ? 'bg-amber-50 border-amber-300 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300' 
                                            : 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
                                    }`}
                                >
                                    <span className="flex items-center gap-1 truncate text-[11px]">
                                        {qcRequired ? <ShieldAlert size={14} className="text-amber-600 shrink-0" /> : <ShieldCheck size={14} className="text-emerald-600 shrink-0" />}
                                        <span>{qcRequired ? 'QC Required' : 'Direct Stock'}</span>
                                    </span>
                                    <input type="checkbox" checked={qcRequired} onChange={() => {}} className="accent-teal-600 ml-1" />
                                </div>
                            </div>
                        </div>


                        {/* Auto-create Job Work Service Bill Card (ONLY when Tax Invoice or Both is selected) */}
                        {(returnDocType === 'invoice' || returnDocType === 'both') ? (
                            <div className="p-3 bg-gradient-to-r from-teal-50/70 to-emerald-50/70 dark:from-teal-950/40 dark:to-emerald-950/40 rounded-xl border border-teal-200 dark:border-teal-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5">
                                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                                        <input
                                            type="checkbox"
                                            checked={autoCreateBill}
                                            onChange={(e) => setAutoCreateBill(e.target.checked)}
                                            className="sr-only peer"
                                        />
                                        <div className="w-9 h-5 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-teal-600"></div>
                                    </label>
                                    <div>
                                        <span className="text-xs font-black text-slate-800 dark:text-slate-100 flex flex-wrap items-center gap-1.5">
                                            <span>⚡ Auto-Create Job Work Service Bill</span>
                                            <span className="text-[10px] font-bold px-1.5 py-0.5 bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200 rounded">Linked to Challan</span>
                                            {(challan as any).poNumber && (
                                                <span className="text-[10px] font-bold px-1.5 py-0.5 bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 rounded">
                                                    PO: {(challan as any).poNumber}
                                                </span>
                                            )}
                                        </span>
                                        <p className="text-[10px] text-slate-500 dark:text-slate-400">
                                            Creates a linked Job Work Bill in Purchase Bills and updates Challan{(challan as any).poNumber ? ` & PO (${(challan as any).poNumber})` : ''} billing status automatically
                                        </p>
                                    </div>
                                </div>

                                {autoCreateBill && (
                                    <div className="flex items-center gap-2 self-start sm:self-auto">
                                        <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">GST Rate:</span>
                                        <select
                                            value={billTaxRate}
                                            onChange={(e) => setBillTaxRate(Number(e.target.value))}
                                            className="h-7 px-2 bg-white dark:bg-slate-900 border border-teal-300 dark:border-teal-700 rounded-lg text-xs font-bold text-teal-800 dark:text-teal-200 focus:outline-none"
                                        >
                                            <option value={0}>0%</option>
                                            <option value={5}>5%</option>
                                            <option value={12}>12%</option>
                                            <option value={18}>18% (Standard)</option>
                                            <option value={28}>28%</option>
                                        </select>
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="px-3 py-2 bg-slate-100/80 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700/80 text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-2">
                                <FileText size={14} className="text-slate-400 shrink-0" />
                                <span>
                                    <strong className="text-slate-700 dark:text-slate-200">DC Only Return:</strong> No Job Work Bill will be created. Switch to <strong>Tax Invoice</strong> or <strong>Both (DC &amp; Invoice)</strong> if the vendor sent an invoice copy.
                                </span>
                            </div>
                        )}

                        {/* PDF Document Upload Area */}
                        <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="flex items-center gap-2">
                                <div className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400">
                                    <FileText size={16} />
                                </div>
                                <div>
                                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                        Return Document PDF
                                    </span>
                                    <p className="text-[10px] text-slate-400">
                                        Upload scanned copy of Delivery Challan or Invoice (PDF up to 10 MB)
                                    </p>
                                </div>
                            </div>

                            <div>
                                {!pdfDocument ? (
                                    <button
                                        type="button"
                                        onClick={() => pdfInputRef.current?.click()}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold transition-colors shadow-2xs"
                                    >
                                        <Upload size={13} className="text-rose-600" />
                                        <span>Upload Document PDF</span>
                                    </button>
                                ) : (
                                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl">
                                        <FileText size={14} className="text-rose-600 shrink-0" />
                                        <div className="max-w-[180px] sm:max-w-[240px] truncate">
                                            <span className="text-xs font-bold text-rose-900 dark:text-rose-200 truncate block">
                                                {pdfDocument.filename}
                                            </span>
                                            <span className="text-[10px] text-rose-600/80 dark:text-rose-400">
                                                {pdfDocument.sizeKb} KB
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-1 ml-1">
                                            <button
                                                type="button"
                                                onClick={() => setPreviewPdfModal(pdfDocument)}
                                                className="p-1 text-rose-700 hover:bg-rose-100 dark:hover:bg-rose-900 rounded-lg transition-colors"
                                                title="Preview PDF"
                                            >
                                                <Eye size={13} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleRemovePdf}
                                                className="p-1 text-red-600 hover:bg-red-100 dark:hover:bg-red-950 rounded-lg transition-colors"
                                                title="Remove PDF"
                                            >
                                                <Trash2 size={13} />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>

                    </div>

                    {/* Section 2: Items To Receive */}
                    <div className="space-y-2.5">
                        <div className="flex justify-between items-center">
                            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                {challan.operationMode === 'assembly' ? 'Target Assembled / Welded Product to Receive' : 'Items to Receive'}
                            </span>
                            <button
                                type="button"
                                onClick={handleFillAllPending}
                                className="text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline bg-teal-50 dark:bg-teal-950 px-2.5 py-1 rounded-lg border border-teal-200 dark:border-teal-800"
                            >
                                Receive All Pending
                            </button>
                        </div>

                        {/* ASSEMBLY / WELDING CONSOLIDATION RECEIVE CARDS */}
                        {challan.operationMode === 'assembly' ? (() => {
                            const groups: JobWorkAssemblyGroup[] = (challan.assemblyGroups && challan.assemblyGroups.length > 0)
                                ? challan.assemblyGroups
                                : (challan.assemblyOutputItem ? [{ _id: challan._id, groupName: 'Assembly Line Item #1', items: challan.items, assemblyOutputItem: challan.assemblyOutputItem }] : []);

                            if (groups.length === 0) return null;

                            return (
                                <div className="space-y-4">
                                    {groups.map((grp, gIdx) => {
                                        const out = grp.assemblyOutputItem;
                                        if (!out) return null;
                                        const targetKey = (grp._id || out._id || out.item || `assembly_output_${gIdx}`) as string;
                                        const isOutSec = Boolean(out.hasSecondaryUnit && out.secondaryUnit && out.selectedUnit === out.secondaryUnit);
                                        const expectedQty = isOutSec
                                            ? (Number(out.secondaryQuantityToBeReceived) || (Number(out.quantityToBeReceived || 0) * Number(out.conversionFactor || 1)))
                                            : Number(out.quantityToBeReceived || 0);
                                        const outUnit = isOutSec ? out.secondaryUnit : (out.receivingUnit || 'PCS');
                                        const alreadyReceived = isOutSec
                                            ? Number(out.secondaryQuantityReceived || 0)
                                            : Number(out.quantityReceived || 0);
                                        const pendingQty = Math.max(0, expectedQty - alreadyReceived);
                                        const isDone = out.status === 'Completed' || pendingQty <= 0;
                                        const enteredQty = getItemQuantity(targetKey);

                                        return (
                                            <div key={gIdx} className="p-4 rounded-2xl border-2 border-teal-300 dark:border-teal-800 bg-teal-50/20 dark:bg-slate-900 shadow-sm space-y-3">
                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-teal-100 dark:border-slate-800 pb-2.5">
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="bg-teal-600 text-white text-[10px] font-black px-2 py-0.5 rounded-md uppercase tracking-wider">
                                                                {grp.groupName || `Assembly Line Item #${gIdx + 1}`}
                                                            </span>
                                                            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">
                                                                Consolidation of {grp.items?.length || 0} outward material{(grp.items?.length || 0) > 1 ? 's' : ''}
                                                            </span>
                                                        </div>
                                                        <h4 className="text-sm sm:text-base font-black text-slate-900 dark:text-white mt-1">
                                                            {out.itemName || 'Assembled / Welded Product'}
                                                        </h4>
                                                        {out.description && (
                                                            <p className="text-xs text-slate-500 italic mt-0.5">{out.description}</p>
                                                        )}
                                                    </div>

                                                    <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                                                        <span className="text-xs font-bold text-slate-500">
                                                            Exp: <b className="text-slate-900 dark:text-white">{expectedQty}</b>
                                                        </span>
                                                        <span className="text-slate-300">•</span>
                                                        <span className="text-xs font-bold text-slate-500">
                                                            Recv: <b className="text-slate-400">{alreadyReceived}</b>
                                                        </span>
                                                        <span className="text-slate-300">•</span>
                                                        <span className="text-xs font-black text-teal-600 dark:text-teal-400">
                                                            Pending: {pendingQty} {outUnit}
                                                        </span>
                                                        {!isDone && (
                                                            <>
                                                                <span className="text-slate-300">•</span>
                                                                <label className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 dark:text-slate-300">
                                                                    <span>Rate ₹:</span>
                                                                    <input
                                                                        type="number"
                                                                        min="0"
                                                                        step="any"
                                                                        value={getItemRate(targetKey, (out._id || grp._id) as string, Number(out.processRate) || 0)}
                                                                        onChange={(e) => handleRateChange(targetKey, (out._id || grp._id) as string, e.target.value)}
                                                                        className="w-20 px-2 py-0.5 bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 rounded-lg font-mono font-bold text-center text-xs text-slate-900 dark:text-white"
                                                                    />
                                                                </label>
                                                            </>
                                                        )}
                                                        {enteredQty > 0 && getItemRate(targetKey, (out._id || grp._id) as string, Number(out.processRate) || 0) > 0 ? (
                                                            <>
                                                                <span className="text-slate-300">•</span>
                                                                <span className="text-xs font-mono font-black text-indigo-600 dark:text-indigo-400">
                                                                    Charges: ₹{(enteredQty * getItemRate(targetKey, (out._id || grp._id) as string, Number(out.processRate) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                                </span>
                                                            </>
                                                        ) : null}
                                                    </div>
                                                </div>

                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                                                    <div className="text-xs text-slate-500">
                                                        <span>Destination: </span>
                                                        <b className="text-slate-700 dark:text-slate-300">Shopfloor WIP FG Inventory</b>
                                                    </div>

                                                    {isDone ? (
                                                        <span className="px-3 py-1.5 bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-xs font-black rounded-xl">
                                                            ✓ Fully Received & Completed
                                                        </span>
                                                    ) : (
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-xs font-bold text-slate-700 dark:text-slate-300">
                                                                Receive Today:
                                                            </span>
                                                            <div className="flex items-center gap-1">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleItemChange(targetKey, (out._id || grp._id) as string, Math.max(0, enteredQty - 1))}
                                                                    className="w-8 h-8 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center font-bold cursor-pointer"
                                                                >
                                                                    <Minus size={14} />
                                                                </button>
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    max={pendingQty}
                                                                    step="any"
                                                                    value={enteredQty || ''}
                                                                    onChange={(e) => handleItemChange(targetKey, (out._id || grp._id) as string, e.target.value)}
                                                                    placeholder="0"
                                                                    className="w-24 px-2 py-1 bg-white dark:bg-slate-800 border-2 border-teal-500 rounded-lg font-black text-center text-sm text-slate-900 dark:text-white"
                                                                />
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleItemChange(targetKey, (out._id || grp._id) as string, Math.min(pendingQty, enteredQty + 1))}
                                                                    className="w-8 h-8 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center font-bold cursor-pointer"
                                                                >
                                                                    <Plus size={14} />
                                                                </button>
                                                            </div>
                                                            <span className="text-xs font-bold text-slate-400">
                                                                {outUnit}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleItemChange(targetKey, (out._id || grp._id) as string, pendingQty)}
                                                                className="px-2.5 py-1 text-xs font-bold bg-teal-100 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 rounded-lg hover:bg-teal-200 transition-colors cursor-pointer"
                                                            >
                                                                Max
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            );
                        })() : (
                            <>
                        {/* MOBILE VIEW (< 768px): Touch-Friendly Item Cards */}
                        <div className="md:hidden space-y-2.5">
                            {challan.items.map((sentItem, sentIdx) => {
                                const parentId = sentItem._id || sentItem.item || `${sentIdx}`;
                                const isItemSec = Boolean(sentItem.hasSecondaryUnit && sentItem.secondaryUnit && sentItem.selectedUnit === sentItem.secondaryUnit);
                                const sentQty = isItemSec
                                    ? (Number(sentItem.secondaryQuantitySent) || (Number(sentItem.quantitySent || 0) * Number(sentItem.conversionFactor || 1)))
                                    : Number(sentItem.quantitySent || 0);
                                const sentUnit = isItemSec ? sentItem.secondaryUnit : (sentItem.unit || 'PCS');

                                const retList = Array.isArray(sentItem.returningItems) && sentItem.returningItems.length > 0
                                    ? sentItem.returningItems
                                    : [{
                                        _id: parentId,
                                        receivedItemName: sentItem.receivedItemName || sentItem.itemToBeReceived || sentItem.itemName,
                                        receivedItemType: sentItem.receivedItemType || 'fg',
                                        quantityToBeReceived: Number(sentItem.quantityToBeReceived || sentItem.quantitySent) || 0,
                                        quantityReceived: Number(sentItem.quantityReceived) || 0,
                                        receivingUnit: sentItem.receivingUnit || sentItem.unit || 'PCS',
                                        hasSecondaryUnit: sentItem.hasSecondaryUnit,
                                        secondaryUnit: sentItem.secondaryUnit,
                                        conversionFactor: sentItem.conversionFactor,
                                        secondaryQuantityToBeReceived: sentItem.secondaryQuantityToBeReceived,
                                        secondaryQuantityReceived: sentItem.secondaryQuantityReceived,
                                        selectedUnit: sentItem.selectedUnit,
                                        processRate: sentItem.processRate
                                    }];

                                return retList.map((ret, retIdx) => {
                                    const isRetSec = Boolean(ret.hasSecondaryUnit && ret.secondaryUnit && ret.selectedUnit === ret.secondaryUnit);
                                    const expectedQty = isRetSec
                                        ? (Number(ret.secondaryQuantityToBeReceived) || (Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : sentItem.quantitySent) * Number(ret.conversionFactor || 1)))
                                        : Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : sentItem.quantitySent) || 0;
                                    const retUnit = isRetSec ? ret.secondaryUnit : (ret.receivingUnit || ret.unit || 'PCS');
                                    const alreadyReceived = isRetSec
                                        ? Number(ret.secondaryQuantityReceived || 0)
                                        : Number(ret.quantityReceived) || 0;
                                    const pendingQty = Math.max(0, expectedQty - alreadyReceived);
                                    const isDone = ret.status === 'Completed' || pendingQty <= 0;
                                    const enteredQty = getItemQuantity(parentId, ret._id);

                                    return (
                                        <div 
                                            key={`${sentIdx}_${retIdx}`}
                                            className={`p-3.5 rounded-2xl border ${
                                                isDone 
                                                    ? 'bg-slate-50 dark:bg-slate-900/40 border-slate-200 dark:border-slate-800 opacity-60' 
                                                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-2xs'
                                            } space-y-3`}
                                        >
                                            {/* Item Names */}
                                            <div className="flex items-start justify-between gap-2">
                                                <div>
                                                    <div className="text-[11px] font-semibold text-slate-400">
                                                        Sent: <b className="text-slate-700 dark:text-slate-200">{sentItem.itemName}</b> ({sentQty} {sentUnit})
                                                    </div>
                                                    <div className="font-bold text-sm text-slate-900 dark:text-white mt-0.5 flex items-center gap-1">
                                                        <ArrowRight size={13} className="text-teal-500 shrink-0" />
                                                        <span>{ret.receivedItemName || sentItem.itemName}</span>
                                                    </div>
                                                </div>
                                                <span className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-extrabold rounded">
                                                    {(ret.receivedItemType || 'fg').toUpperCase()}
                                                </span>
                                            </div>

                                            {/* Quantities Badges & Stepper */}
                                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                                                <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
                                                    <span>Expected: <b>{expectedQty} {retUnit}</b></span>
                                                    <span>•</span>
                                                    <span>Pending: <b className="text-teal-600">{pendingQty} {retUnit}</b></span>
                                                </div>

                                                {isDone ? (
                                                    <span className="px-2 py-1 bg-emerald-50 dark:bg-emerald-950 text-emerald-600 text-xs font-bold rounded-lg">
                                                        Completed
                                                    </span>
                                                ) : (
                                                    <div className="flex items-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleItemChange(parentId, ret._id, Math.max(0, enteredQty - 1))}
                                                            className="w-7 h-7 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center font-bold"
                                                        >
                                                            <Minus size={13} />
                                                        </button>
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            max={pendingQty}
                                                            step="any"
                                                            value={enteredQty || ''}
                                                            onChange={(e) => handleItemChange(parentId, ret._id, e.target.value)}
                                                            placeholder="0"
                                                            className="w-16 px-1.5 py-1 bg-white dark:bg-slate-800 border border-teal-300 dark:border-teal-700 rounded-lg font-bold text-center text-xs"
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => handleItemChange(parentId, ret._id, Math.min(pendingQty, enteredQty + 1))}
                                                            className="w-7 h-7 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded-lg flex items-center justify-center font-bold"
                                                        >
                                                            <Plus size={13} />
                                                        </button>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="flex items-center justify-between text-[11px] font-mono pt-1.5 border-t border-slate-100 dark:border-slate-800">
                                                <label className="inline-flex items-center gap-1.5 text-slate-500 font-semibold">
                                                    <span>JW Rate (₹):</span>
                                                    {isDone ? (
                                                        <b className="text-slate-700 dark:text-slate-300">₹{Number(ret.processRate || 0).toFixed(2)}</b>
                                                    ) : (
                                                        <input
                                                            type="number"
                                                            min="0"
                                                            step="any"
                                                            value={getItemRate(parentId, ret._id, Number(ret.processRate) || 0)}
                                                            onChange={(e) => handleRateChange(parentId, ret._id, e.target.value)}
                                                            className="w-20 px-1.5 py-0.5 bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 rounded-lg font-bold text-center text-xs text-slate-900 dark:text-white"
                                                        />
                                                    )}
                                                </label>
                                                {enteredQty > 0 && getItemRate(parentId, ret._id, Number(ret.processRate) || 0) > 0 ? (
                                                    <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                                        Charges: ₹{(enteredQty * getItemRate(parentId, ret._id, Number(ret.processRate) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                });
                            })}
                        </div>

                        {/* DESKTOP VIEW (≥ 768px): Clean Compact Table */}
                        <div className="hidden md:block border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-2xs">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-slate-100 dark:bg-slate-800/80 font-bold text-slate-600 dark:text-slate-400 uppercase border-b border-slate-200 dark:border-slate-700 text-[11px]">
                                    <tr>
                                        <th className="px-4 py-3 min-w-[200px]">Sent Material</th>
                                        <th className="px-4 py-3 min-w-[220px]">Expected Return Item</th>
                                        <th className="px-3 py-3 text-center w-20">Expected</th>
                                        <th className="px-3 py-3 text-center w-20">Received</th>
                                        <th className="px-3 py-3 text-center w-20">Pending</th>
                                        <th className="px-3 py-3 text-center w-24">Rate (₹)</th>
                                        <th className="px-3 py-3 text-center w-36">Receive Qty</th>
                                        <th className="px-3 py-3 text-right w-28">Charges (₹)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                                    {challan.items.map((sentItem, sentIdx) => {
                                        const parentId = sentItem._id || sentItem.item || `${sentIdx}`;
                                        const isItemSec = Boolean(sentItem.hasSecondaryUnit && sentItem.secondaryUnit && sentItem.selectedUnit === sentItem.secondaryUnit);
                                        const sentQty = isItemSec
                                            ? (Number(sentItem.secondaryQuantitySent) || (Number(sentItem.quantitySent || 0) * Number(sentItem.conversionFactor || 1)))
                                            : Number(sentItem.quantitySent || 0);
                                        const sentUnit = isItemSec ? sentItem.secondaryUnit : (sentItem.unit || 'PCS');

                                        const retList = Array.isArray(sentItem.returningItems) && sentItem.returningItems.length > 0
                                            ? sentItem.returningItems
                                            : [{
                                                _id: parentId,
                                                receivedItemName: sentItem.receivedItemName || sentItem.itemToBeReceived || sentItem.itemName,
                                                receivedItemType: sentItem.receivedItemType || 'fg',
                                                quantityToBeReceived: Number(sentItem.quantityToBeReceived || sentItem.quantitySent) || 0,
                                                quantityReceived: Number(sentItem.quantityReceived) || 0,
                                                receivingUnit: sentItem.receivingUnit || sentItem.unit || 'PCS',
                                                hasSecondaryUnit: sentItem.hasSecondaryUnit,
                                                secondaryUnit: sentItem.secondaryUnit,
                                                conversionFactor: sentItem.conversionFactor,
                                                secondaryQuantityToBeReceived: sentItem.secondaryQuantityToBeReceived,
                                                secondaryQuantityReceived: sentItem.secondaryQuantityReceived,
                                                selectedUnit: sentItem.selectedUnit,
                                                processRate: sentItem.processRate || 0
                                            }];

                                        return retList.map((ret, retIdx) => {
                                            const isRetSec = Boolean(ret.hasSecondaryUnit && ret.secondaryUnit && ret.selectedUnit === ret.secondaryUnit);
                                            const expectedQty = isRetSec
                                                ? (Number(ret.secondaryQuantityToBeReceived) || (Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : sentItem.quantitySent) * Number(ret.conversionFactor || 1)))
                                                : Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : sentItem.quantitySent) || 0;
                                            const retUnit = isRetSec ? ret.secondaryUnit : (ret.receivingUnit || ret.unit || 'PCS');
                                            const alreadyReceived = isRetSec
                                                ? Number(ret.secondaryQuantityReceived || 0)
                                                : Number(ret.quantityReceived) || 0;
                                            const pendingQty = Math.max(0, expectedQty - alreadyReceived);
                                            const isDone = ret.status === 'Completed' || pendingQty <= 0;
                                            const enteredQty = getItemQuantity(parentId, ret._id);

                                            return (
                                                <tr key={`${sentIdx}_${retIdx}`} className={isDone ? "opacity-50 bg-slate-50/50" : "hover:bg-slate-50/40"}>
                                                    {retIdx === 0 ? (
                                                        <td rowSpan={retList.length} className="px-4 py-3 font-bold text-slate-900 dark:text-white border-r border-slate-100 dark:border-slate-800 align-top bg-slate-50/20">
                                                            <div className="text-xs font-bold text-slate-900 dark:text-white">{sentItem.itemName}</div>
                                                            {(sentItem as any).description && (
                                                                <div className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-2">{(sentItem as any).description}</div>
                                                            )}
                                                            <span className="inline-block px-2 py-0.5 rounded bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 text-[10px] font-mono font-bold mt-1 border border-teal-200 dark:border-teal-800">
                                                                Sent: {sentQty} {sentUnit}
                                                            </span>
                                                        </td>
                                                    ) : null}

                                                    <td className="px-4 py-3 font-bold text-slate-800 dark:text-slate-200">
                                                        <div className="flex items-center gap-1.5 flex-wrap">
                                                            <ArrowRight size={13} className="text-teal-500 shrink-0" />
                                                            <span className="text-xs font-bold">{ret.receivedItemName || sentItem.itemName}</span>
                                                            <span className="px-1.5 py-0.5 text-[9px] font-extrabold rounded bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                                                {(ret.receivedItemType || 'fg').toUpperCase()}
                                                            </span>
                                                        </div>
                                                        {(ret as any).description && (
                                                            <div className="text-[11px] text-slate-500 italic mt-0.5 pl-4 line-clamp-2">{(ret as any).description}</div>
                                                        )}
                                                    </td>

                                                    <td className="px-3 py-3 text-center font-semibold">{expectedQty}</td>
                                                    <td className="px-3 py-3 text-center font-semibold text-slate-400">{alreadyReceived}</td>
                                                    <td className="px-3 py-3 text-center font-extrabold text-teal-600">{pendingQty}</td>

                                                    <td className="px-3 py-2 text-center font-mono font-bold text-slate-700 dark:text-slate-300">
                                                        {isDone ? (
                                                            ret.processRate ? `₹${Number(ret.processRate).toFixed(2)}` : '-'
                                                        ) : (
                                                            <input
                                                                type="number"
                                                                min="0"
                                                                step="any"
                                                                value={getItemRate(parentId, ret._id, Number(ret.processRate) || 0)}
                                                                onChange={(e) => handleRateChange(parentId, ret._id, e.target.value)}
                                                                placeholder="0.00"
                                                                className="w-24 px-2 py-1.5 bg-white dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 rounded-lg font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500/20"
                                                            />
                                                        )}
                                                    </td>

                                                    <td className="px-3 py-2">
                                                        {isDone ? (
                                                            <span className="text-xs font-bold text-emerald-600 block text-center bg-emerald-50 dark:bg-emerald-950 py-1.5 rounded-lg">
                                                                Done
                                                            </span>
                                                        ) : (
                                                            <div className="flex items-center gap-1.5">
                                                                <input
                                                                    type="number"
                                                                    min="0"
                                                                    max={pendingQty}
                                                                    step="any"
                                                                    value={enteredQty || ''}
                                                                    onChange={(e) => handleItemChange(parentId, ret._id, e.target.value)}
                                                                    placeholder="0"
                                                                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-teal-300 dark:border-teal-700 rounded-lg font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-teal-500/20"
                                                                />
                                                                <span className="text-[10px] text-slate-400 font-bold shrink-0">
                                                                    {retUnit}
                                                                </span>
                                                            </div>
                                                        )}
                                                    </td>

                                                    <td className="px-3 py-3 text-right font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                                        {enteredQty > 0 && getItemRate(parentId, ret._id, Number(ret.processRate) || 0) > 0
                                                            ? `₹${(enteredQty * getItemRate(parentId, ret._id, Number(ret.processRate) || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                                            : '-'}
                                                    </td>
                                                </tr>
                                            );
                                        });
                                    })}
                                </tbody>
                            </table>
                        </div>
                        </>
                        )}
                    </div>

                    {/* Section 3: Delivery Photos Toolbar */}
                    <div className="bg-slate-50 dark:bg-slate-800/40 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                        <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider">
                                <Camera size={14} className="text-teal-600" />
                                <span>Photos ({photos.length}/5)</span>
                            </div>

                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    disabled={photos.length >= 5 || isCompressing}
                                    onClick={() => cameraInputRef.current?.click()}
                                    className="flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                                >
                                    <Camera size={13} className="text-teal-600" />
                                    <span>Camera</span>
                                </button>

                                <button
                                    type="button"
                                    disabled={photos.length >= 5 || isCompressing}
                                    onClick={() => galleryInputRef.current?.click()}
                                    className="flex items-center gap-1 px-2.5 py-1 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 disabled:opacity-50"
                                >
                                    <ImageIcon size={13} className="text-indigo-600" />
                                    <span>Gallery</span>
                                </button>
                            </div>
                        </div>

                        {isCompressing && (
                            <div className="flex items-center gap-2 p-2 bg-teal-50 dark:bg-teal-950 text-teal-700 dark:text-teal-300 rounded-xl text-[11px] font-semibold animate-pulse">
                                <Sparkles size={13} className="animate-spin" />
                                <span>⚡ Compressing image on device...</span>
                            </div>
                        )}

                        {photos.length > 0 && (
                            <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-6 gap-2.5 pt-1">
                                {photos.map((photo) => (
                                    <div 
                                        key={photo.id} 
                                        className="relative group bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 overflow-hidden aspect-square flex flex-col justify-between"
                                    >
                                        <img src={photo.url} alt={photo.filename} className="w-full h-full object-cover" />

                                        <div className="absolute top-1 right-1 flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => setPreviewPhoto(photo.url)}
                                                className="p-1 bg-black/70 text-white rounded-full"
                                            >
                                                <Eye size={10} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleRemovePhoto(photo.id)}
                                                className="p-1 bg-red-600 text-white rounded-full"
                                            >
                                                <X size={10} />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Section 4: Remarks */}
                    <div>
                        <input
                            type="text"
                            value={remarks}
                            onChange={(e) => setRemarks(e.target.value)}
                            placeholder="Optional delivery remarks..."
                            className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-xl text-xs"
                        />
                    </div>

                    {/* Footer */}
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-3 text-xs font-semibold text-slate-500 flex-wrap">
                            <span>Total Qty: <b className="text-slate-900 dark:text-white font-bold">{totalReceivedCount} units</b></span>
                            {totalReceiptCharges > 0 && (
                                <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-mono font-black border border-indigo-200 dark:border-indigo-800 flex items-center gap-1 shadow-2xs">
                                    <span>JW Charges:</span>
                                    <span>₹{totalReceiptCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                </span>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={onClose}
                                className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-xl text-xs font-bold"
                            >
                                Cancel
                            </button>

                            <button
                                type="submit"
                                disabled={loading || totalReceivedCount === 0 || isCompressing}
                                className="flex items-center gap-1.5 px-5 py-1.5 bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-700 hover:to-emerald-700 text-white rounded-xl text-xs font-bold shadow-md shadow-teal-500/20 disabled:opacity-50 transition-all"
                            >
                                <Check size={14} />
                                <span>{loading ? "Receiving..." : (qcRequired ? "Receive & Send QC" : "Receive Stock")}</span>
                            </button>
                        </div>
                    </div>
                </form>
            </div>

            {/* Photo Lightbox */}
            {previewPhoto && (
                <div 
                    className="fixed inset-0 z-[250] flex items-center justify-center p-3 bg-black/90 backdrop-blur-sm"
                    onClick={() => setPreviewPhoto(null)}
                >
                    <div className="relative max-w-3xl max-h-[85vh] p-2" onClick={(e) => e.stopPropagation()}>
                        <img src={previewPhoto} alt="Preview" className="max-w-full max-h-[80vh] rounded-2xl object-contain" />
                        <button
                            onClick={() => setPreviewPhoto(null)}
                            className="absolute top-3 right-3 p-1.5 bg-black/80 text-white rounded-full hover:bg-black"
                        >
                            <X size={16} />
                        </button>
                    </div>
                </div>
            )}

            {/* In-Modal PDF Viewer Dialog */}
            {previewPdfModal && (
                <div 
                    className="fixed inset-0 z-[260] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-sm"
                    onClick={() => setPreviewPdfModal(null)}
                >
                    <div 
                        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden flex flex-col border border-slate-200 dark:border-slate-800"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="p-3.5 bg-slate-950 text-white flex justify-between items-center flex-shrink-0">
                            <div className="flex items-center gap-2">
                                <FileText size={18} className="text-rose-400" />
                                <span className="font-bold text-sm truncate">{previewPdfModal.filename}</span>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => downloadDataUrl(previewPdfModal.url, previewPdfModal.filename)}
                                    className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-200 transition-colors"
                                    title="Download PDF"
                                >
                                    <Download size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => openSafeUrlInNewTab(previewPdfModal.url)}
                                    className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-200 transition-colors"
                                    title="Open in new tab"
                                >
                                    <ExternalLink size={15} />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPreviewPdfModal(null)}
                                    className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-lg text-slate-200 transition-colors"
                                >
                                    <X size={15} />
                                </button>
                            </div>
                        </div>
                        <div className="p-2 flex-1 h-[75vh]">
                            <iframe 
                                src={getSafeBlobUrl(previewPdfModal.url)} 
                                className="w-full h-full rounded-xl border-0 bg-slate-100 dark:bg-slate-800" 
                                title="PDF Preview" 
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
