import { getSessionAuthFlag } from "@/src/lib/session";
import { formatMrpDisplay } from "@/src/utils/mrpDisplayHelper";
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { 
    X, 
    Upload, 
    Plus, 
    Trash2, 
    FileText, 
    Layers, 
    CheckCircle2, 
    AlertCircle, 
    Camera, 
    Image, 
    Sparkles, 
    ShoppingCart,
    ShieldAlert,
    ShieldCheck,
    Paperclip,
    Download,
    Eye,
    ZoomIn,
    FileSpreadsheet,
    PackageCheck,
    RotateCcw,
    Percent,
    PackagePlus,
    Truck,
    Package,
    ListFilter,
    Search,
    Check,
    ChevronDown
} from 'lucide-react';
import { GRNModalProps } from "@/src/features/store/types/store.types";
import SearchableSelect from '../SearchableSelect';
import { computeProfessionalTotalWithRoundOff, RoundingMode } from '@/src/utils/roundingHelper';
import QuickItemMasterModal from './QuickItemMasterModal';
import { showWarningToast } from '@/src/features/store/utils/storeDialogHelper';
import { apiGet } from '@/src/lib/api';
import { compressImageToFile } from '@/src/utils/imageCompressor';
import { generateFrontendGrnPDF } from '@/src/utils/frontendPdfHelper';
import { resolveGrnLineItemDisplay, computeDualUomLinePricing, syncQuantities, switchRateUnit } from '@/src/utils/dualUomHelper';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

interface MaterialEntry {
    material: string;
    materialName?: string;
    description?: string;
    hsnCode?: string;
    quantity: number;
    unit?: string;
    category?: string;
    locationId?: string;
    rate?: number;
    amount?: number;
    taxRate?: number;
    taxAmount?: number;
    hasSecondaryUnit?: boolean;
    secondaryUnit?: string;
    conversionFactor?: number;
    secondaryQuantity?: number;
    currentStock?: number;
    secondaryCurrentStock?: number;
    selectedUnit?: string;
    rateUnit?: 'primary' | 'secondary';
    primaryRate?: number;
    secondaryRate?: number;
    poItemId?: string;
    poOrderedQty?: number;
    poReceivedQty?: number;
    poPendingQty?: number;
}

export default function GRNModal({
    isOpen,
    onClose,
    onSubmit,
    materials = [],
    vendors = [],
    locations = [],
    categories = [],
    customers = [],
    loading = false,
    initialData,
    isEditing = false,
    type = 'rm'
}: GRNModalProps) {
    const safeMaterials = Array.isArray(materials) ? materials : [];
    const safeVendors = Array.isArray(vendors) ? vendors : [];
    const safeCustomers = Array.isArray(customers) ? customers : [];

    // Form states
    const [grnType, setGrnType] = useState<string>(type || 'rm');
    const [grnNumber, setGrnNumber] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [supplier, setSupplier] = useState('');
    const [customer, setCustomer] = useState('');
    const [invoiceNumber, setInvoiceNumber] = useState('');
    const [poNumber, setPoNumber] = useState('');
    const [poReference, setPoReference] = useState('');
    const [selectedPO, setSelectedPO] = useState('');
    const [vendorActivePOs, setVendorActivePOs] = useState<any[]>([]);
    const [loadingPOs, setLoadingPOs] = useState(false);
    const [poLinkedNotice, setPoLinkedNotice] = useState<string | null>(null);

    // Auto-fetch PO line items toggle (default: false / OFF) & Item Picker states
    const [autoFetchAllPOItems, setAutoFetchAllPOItems] = useState(false);
    const [isPoItemPickerOpen, setIsPoItemPickerOpen] = useState(false);
    const [selectedPoItemIndices, setSelectedPoItemIndices] = useState<Set<number>>(new Set());
    const [poPickerSearch, setPoPickerSearch] = useState('');

    // MRP Plan state for InHouse / FG
    const [mrpPlan, setMrpPlan] = useState('');
    const [mrpNumber, setMrpNumber] = useState('');
    const [mrpPlansList, setMrpPlansList] = useState<any[]>([]);
    const [isMrpRequired, setIsMrpRequired] = useState(false);
    const [showMrpPreviewList, setShowMrpPreviewList] = useState(false);

    // QC, WIP Consumption & Media
    const [qcRequired, setQcRequired] = useState(false);
    const [consumeWipMaterials, setConsumeWipMaterials] = useState(false);
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const [photoFiles, setPhotoFiles] = useState<File[]>([]);
    const [existingPhotos, setExistingPhotos] = useState<string[]>([]);
    const [isCompressing, setIsCompressing] = useState(false);

    // Global Tax Rate (GST) state for RM, BO, Consumables
    const [globalTaxRate, setGlobalTaxRate] = useState<number>(0);

    // Additional receipt charges (Transportation & Packing) & their taxable state
    const [transportationCharges, setTransportationCharges] = useState<number>(0);
    const [isTransportationTaxable, setIsTransportationTaxable] = useState<boolean>(true);
    const [packingCharges, setPackingCharges] = useState<number>(0);
    const [isPackingTaxable, setIsPackingTaxable] = useState<boolean>(true);
    const [isRoundOffEnabled, setIsRoundOffEnabled] = useState<boolean>(true);
    const [roundingMode, setRoundingMode] = useState<RoundingMode>('nearest');

    // Post-submission success & preview states
    const [createdGRNData, setCreatedGRNData] = useState<any>(null);
    const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);

    const [formErrors, setFormErrors] = useState<Record<string, string>>({});
    const [isSubmitted, setIsSubmitted] = useState(false);

    // Quick Master Item Modal States
    const [isQuickMasterModalOpen, setIsQuickMasterModalOpen] = useState(false);
    const [quickMasterInitialName, setQuickMasterInitialName] = useState('');
    const [quickMasterTargetIndex, setQuickMasterTargetIndex] = useState<number | null>(null);
    const [localExtraMaterials, setLocalExtraMaterials] = useState<any[]>([]);

    const [companyInfo, setCompanyInfo] = useState<any>(null);

    useEffect(() => {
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
    }, []);

    const clearError = (fieldKey: string) => {
        setFormErrors(prev => {
            if (!prev[fieldKey]) return prev;
            const updated = { ...prev };
            delete updated[fieldKey];
            return updated;
        });
    };

    const [materialEntries, setMaterialEntries] = useState<MaterialEntry[]>([{
        material: '',
        materialName: '',
        description: '',
        hsnCode: '',
        quantity: 0,
        unit: '',
        category: '',
        locationId: '',
        rate: 0,
        hasSecondaryUnit: false,
        secondaryUnit: '',
        conversionFactor: 0,
        secondaryQuantity: 0,
        currentStock: 0,
        secondaryCurrentStock: 0,
        selectedUnit: '',
    }]);

    // Refs for file inputs
    const cameraInputRef = useRef<HTMLInputElement>(null);
    const galleryInputRef = useRef<HTMLInputElement>(null);
    const docCameraInputRef = useRef<HTMLInputElement>(null);
    const docFileInputRef = useRef<HTMLInputElement>(null);

    const [prefixSettings, setPrefixSettings] = useState<{ 
        rmBoGrnPrefix?: string; 
        fgGrnPrefix?: string; 
        grnPrefix?: string; 
        consumablePrefix?: string 
    } | null>(null);

    // Fetch custom prefix settings
    useEffect(() => {
        const fetchPrefixes = async () => {
            try {
                const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
                if (!token) return;
                const data = await apiGet('/api/store/prefix', token).catch(() => null);
                if (data && data.settings) {
                    setPrefixSettings(data.settings);
                }
            } catch (e) {
                console.error("Failed to fetch prefix settings:", e);
            }
        };
        fetchPrefixes();
    }, []);

    // Generate prefix-based GRN Number
    const generateGRNNumber = (grnType: string, customPrefix?: string) => {
        const now = new Date();
        const year = now.getFullYear().toString().slice(-2);
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');

        let prefix = customPrefix;
        if (!prefix) {
            switch (grnType) {
                case 'inhouse':
                case 'fg':
                    prefix = 'GRN-FG';
                    break;
                case 'bo':
                    prefix = 'GRN-BO';
                    break;
                case 'consumable':
                    prefix = 'GRN-CON';
                    break;
                case 'rm':
                default:
                    prefix = 'GRN-RM';
                    break;
            }
        }
        return `${prefix}/${year}${month}${day}-${hours}${minutes}${seconds}`;
    };

    const handleSwitchType = (newType: string) => {
        setGrnType(newType);
        let activePrefix = prefixSettings?.rmBoGrnPrefix || prefixSettings?.grnPrefix || 'GRN-RM';
        if (newType === 'inhouse' || newType === 'fg') {
            activePrefix = prefixSettings?.fgGrnPrefix || 'GRN-FG';
        } else if (newType === 'bo') {
            activePrefix = prefixSettings?.rmBoGrnPrefix || prefixSettings?.grnPrefix || 'GRN-BO';
        } else if (newType === 'consumable') {
            activePrefix = (prefixSettings as any)?.consumablePrefix || 'GRN-CON';
        }
        setGrnNumber(generateGRNNumber(newType, activePrefix));
    };

    // Initialize form when modal opens
    useEffect(() => {
        if (isOpen) {
            const resolvedType = initialData?.type || type || 'rm';
            setGrnType(resolvedType);

            let activePrefix = prefixSettings?.rmBoGrnPrefix || prefixSettings?.grnPrefix || 'GRN-RM';
            if (resolvedType === 'inhouse' || resolvedType === 'fg') {
                activePrefix = prefixSettings?.fgGrnPrefix || 'GRN-FG';
            } else if (resolvedType === 'bo') {
                activePrefix = prefixSettings?.rmBoGrnPrefix || prefixSettings?.grnPrefix || 'GRN-BO';
            } else if (resolvedType === 'consumable') {
                activePrefix = (prefixSettings as any)?.consumablePrefix || 'GRN-CON';
            }

            setCreatedGRNData(null);
            setZoomPhotoUrl(null);

            if (isEditing && initialData) {
                setGrnNumber(initialData.grnNumber || '');
                setDate(initialData.date ? new Date(initialData.date).toISOString().split('T')[0] : '');
                setSupplier(typeof (initialData as any).supplier === 'object' && (initialData as any).supplier !== null ? ((initialData as any).supplier as any)._id : ((initialData as any).supplier || ''));
                setCustomer((initialData as any).customerId || (initialData as any).customer || '');
                setInvoiceNumber((initialData as any).invoiceNumber || (initialData as any).invoiceNo || '');
                setPoNumber((initialData as any).poNumber || (initialData as any).poReference || '');
                setPoReference((initialData as any).invoiceNumber || (initialData as any).poReference || (initialData as any).poNumber || '');
                setSelectedPO((initialData as any).purchaseOrder || '');
                setMrpPlan((initialData as any).mrpPlan || '');
                setMrpNumber((initialData as any).mrpNumber || '');
                setIsMrpRequired(!!(initialData as any).mrpPlan);
                setExistingPhotos((initialData as any).photos || []);
                setQcRequired((initialData as any).qcRequired || false);
                setConsumeWipMaterials(Boolean((initialData as any).consumeWipMaterials));
                const headerTax = Number((initialData as any).taxRate) || 0;
                setGlobalTaxRate(headerTax);
                setTransportationCharges(Number((initialData as any).transportationCharges) || 0);
                setIsTransportationTaxable((initialData as any).isTransportationTaxable !== undefined ? Boolean((initialData as any).isTransportationTaxable) : true);
                setPackingCharges(Number((initialData as any).packingCharges) || 0);
                setIsPackingTaxable((initialData as any).isPackingTaxable !== undefined ? Boolean((initialData as any).isPackingTaxable) : true);
                if ((initialData as any).isRoundOff !== undefined) {
                    setIsRoundOffEnabled(Boolean((initialData as any).isRoundOff));
                }
                if ((initialData as any).roundingMode) {
                    setRoundingMode((initialData as any).roundingMode);
                }

                if (Array.isArray(initialData.items) && initialData.items.length > 0) {
                    const entries = initialData.items.map((item: any) => {
                        const mObj = item.material || item.component || item.fgItem;
                        const matId = typeof mObj === 'object' && mObj !== null ? mObj._id : (mObj || '');
                        const desc = item.description || item.descriptions || (typeof mObj === 'object' ? (mObj.descriptions || mObj.description) : '');
                        const hsn = item.hsnCode || (typeof mObj === 'object' ? (mObj.hsnCode || mObj.hsn) : '') || '';
                        const hasSec = Boolean(item.hasSecondaryUnit ?? (typeof mObj === 'object' ? mObj?.hasSecondaryUnit : false));
                        const secUnit = item.secondaryUnit || (typeof mObj === 'object' ? mObj?.secondaryUnit : '') || '';
                        const convFactor = Number(item.conversionFactor ?? (typeof mObj === 'object' ? mObj?.conversionFactor : 0)) || 0;
                        const curStock = Number((typeof mObj === 'object' ? (mObj?.quantity ?? mObj?.currentStock) : 0)) || 0;
                        const secStock = hasSec && convFactor ? curStock * convFactor : 0;
                        const priQty = Number(item.quantity || item.receivedQuantity || 0);
                        const secQty = Number(item.secondaryQuantity || item.secondaryReceivedQuantity || (hasSec && convFactor ? priQty * convFactor : 0));

                        const isSec = Boolean(
                            hasSec && (
                                item.rateUnit === 'secondary' ||
                                (item.selectedUnit && secUnit && item.selectedUnit.toLowerCase() === secUnit.toLowerCase())
                            )
                        );
                        const rateUnit = isSec ? 'secondary' : 'primary';
                        const activeSelectedUnit = isSec ? secUnit : (item.selectedUnit || item.unit || '');
                        const itemRate = Number(item.rate || 0);
                        const itemTaxRate = (item.taxRate !== undefined && item.taxRate !== null && !isNaN(Number(item.taxRate)))
                            ? Number(item.taxRate)
                            : headerTax;
                        const itemAmountVal = item.amount || Number(((isSec ? secQty : priQty) * itemRate).toFixed(2));
                        const itemTaxAmount = Number(item.taxAmount !== undefined && item.taxAmount !== null ? item.taxAmount : ((itemAmountVal * itemTaxRate) / 100).toFixed(2));

                        return {
                            material: matId,
                            poItemId: item.poItemId ? String(item.poItemId) : undefined,
                            materialName: item.materialName || (typeof mObj === 'object' ? mObj.name : '') || '',
                            description: desc || '',
                            hsnCode: hsn,
                            quantity: priQty,
                            unit: item.unit || '',
                            category: item.category || '',
                            locationId: item.locationId?._id || item.locationId || item.location?._id || item.location || '',
                            rate: itemRate,
                            amount: itemAmountVal,
                            taxRate: itemTaxRate,
                            taxAmount: itemTaxAmount,
                            hasSecondaryUnit: hasSec,
                            secondaryUnit: secUnit,
                            conversionFactor: convFactor,
                            secondaryQuantity: secQty,
                            currentStock: curStock,
                            secondaryCurrentStock: secStock,
                            selectedUnit: activeSelectedUnit,
                            rateUnit: rateUnit,
                            primaryRate: isSec && convFactor ? parseFloat((itemRate * convFactor).toFixed(3)) : (item.primaryRate || itemRate),
                            secondaryRate: !isSec && convFactor ? parseFloat((itemRate / convFactor).toFixed(3)) : (item.secondaryRate || itemRate),
                        };
                    });
                    setMaterialEntries(entries);
                }
            } else {
                setGrnNumber(generateGRNNumber(resolvedType, activePrefix));
                setDate(new Date().toISOString().split('T')[0]);
                setSupplier('');
                setCustomer('');
                setInvoiceNumber('');
                setPoNumber('');
                setPoReference('');
                setSelectedPO('');
                setMrpPlan('');
                setMrpNumber('');
                setIsMrpRequired(false);
                setShowMrpPreviewList(false);
                setPoLinkedNotice(null);
                setAutoFetchAllPOItems(false);
                setIsPoItemPickerOpen(false);
                setSelectedPoItemIndices(new Set());
                setPoPickerSearch('');
                setQcRequired(false);
                setConsumeWipMaterials(false);
                setGlobalTaxRate(0);
                setTransportationCharges(0);
                setIsTransportationTaxable(true);
                setPackingCharges(0);
                setIsPackingTaxable(true);
                setPdfFile(null);
                setPhotoFiles([]);
                setExistingPhotos([]);
                setFormErrors({});
                setIsSubmitted(false);
                setMaterialEntries([{
                    material: '',
                    materialName: '',
                    description: '',
                    hsnCode: '',
                    quantity: 0,
                    unit: '',
                    category: '',
                    locationId: '',
                    rate: 0,
                    amount: 0,
                    taxRate: 0,
                    taxAmount: 0,
                    hasSecondaryUnit: false,
                    secondaryUnit: '',
                    conversionFactor: 0,
                    secondaryQuantity: 0,
                    currentStock: 0,
                    secondaryCurrentStock: 0,
                    selectedUnit: '',
                    rateUnit: 'primary',
                    primaryRate: 0,
                    secondaryRate: 0,
                }]);
            }
        }
    }, [isOpen, isEditing, initialData, type, prefixSettings]);

    // Fetch active Outward POs released from Purchase tab when supplier changes (RM, BO, Consumables)
    useEffect(() => {
        const supplierId = typeof supplier === 'object' ? (supplier as any)?._id : supplier;
        if (supplierId && grnType !== 'inhouse' && grnType !== 'fg') {
            setLoadingPOs(true);
            const fetchPOs = async () => {
                try {
                    const token = getSessionAuthFlag();
                    const res = await fetch(`${API_BASE_URL}/api/purchase/po/active-by-vendor/${supplierId}`, {
                        headers: { 'Authorization': `Bearer ${token}` }
                    });
                    if (res.ok) {
                        const json = await res.json();
                        setVendorActivePOs(json.data || []);
                    } else {
                        setVendorActivePOs([]);
                    }
                } catch (e) {
                    console.error("Failed to fetch active vendor POs:", e);
                    setVendorActivePOs([]);
                } finally {
                    setLoadingPOs(false);
                }
            };
            fetchPOs();
        } else {
            setVendorActivePOs([]);
            setSelectedPO('');
            setPoLinkedNotice(null);
        }
    }, [supplier, grnType]);

    // Fetch active MRP plans for InHouse / FG GRN
    useEffect(() => {
        if (isOpen && (grnType === 'inhouse' || grnType === 'fg')) {
            const token = getSessionAuthFlag();
            if (token) {
                apiGet('/api/purchase/mrp/plans', token)
                    .then(res => setMrpPlansList(res.mrpPlans || []))
                    .catch(err => console.error("Failed to load MRP plans for FG GRN:", err));
            }
        }
    }, [isOpen, grnType]);

    // Format material options with descriptions for SearchableSelect (deduped by _id AND normalized name+description)
    const materialOptions = useMemo(() => {
        const optionsMap = new Map<string, any>();
        const seenNameDesc = new Set<string>();
        const activeSelectedIds = new Set(
            materialEntries.map((e) => (e.material ? String(e.material) : '')).filter(Boolean)
        );

        // Combine safeMaterials and localExtraMaterials (newly added on-the-fly)
        const allAvailableMaterials = [...safeMaterials, ...localExtraMaterials];

        allAvailableMaterials.forEach((m: any) => {
            if (!m || !m._id) return;
            const idStr = String(m._id);
            const normName = String(m.name || '').trim().replace(/\s+/g, ' ').toLowerCase();
            const desc = (m.descriptions || m.description || '').trim();
            const nameDescKey = `${normName}||${desc.replace(/\s+/g, ' ').toLowerCase()}`;

            // Skip shadow/duplicate records with identical name+description unless already referenced on an active line
            if (normName && seenNameDesc.has(nameDescKey) && !activeSelectedIds.has(idStr)) {
                return;
            }
            if (normName) seenNameDesc.add(nameDescKey);

            const label = desc ? `${m.name || 'Unnamed'} — ${desc}` : (m.name || 'Unnamed');
            optionsMap.set(idStr, {
                value: idStr,
                label: label,
                description: desc,
                code: m.code
            });
        });

        // Ensure any materialEntry item currently loaded in the form (from Outward PO or initialData) is present in options
        materialEntries.forEach((entry) => {
            if (entry.material && !optionsMap.has(String(entry.material))) {
                const desc = (entry.description || '').trim();
                const label = desc ? `${entry.materialName || 'Material Item'} — ${desc}` : (entry.materialName || 'Material Item');
                optionsMap.set(String(entry.material), {
                    value: String(entry.material),
                    label: label,
                    description: desc,
                    code: ''
                });
            }
        });

        return Array.from(optionsMap.values());
    }, [safeMaterials, localExtraMaterials, materialEntries]);

    // Open Quick Master Modal
    const handleOpenQuickMasterModal = (initialName: string = '', targetIndex: number | null = null) => {
        console.log('[GRNModal] handleOpenQuickMasterModal called with:', { initialName, targetIndex, currentEntriesCount: materialEntries.length });
        setQuickMasterInitialName(initialName);
        setQuickMasterTargetIndex(targetIndex !== null ? targetIndex : materialEntries.length - 1);
        setIsQuickMasterModalOpen(true);
    };

    // Callback when item is created via QuickItemMasterModal
    const handleQuickItemCreated = (newItem: any) => {
        if (!newItem || !newItem._id) return;

        // 1. Add to local extra materials list
        setLocalExtraMaterials(prev => {
            const exists = prev.some(m => String(m._id) === String(newItem._id));
            return exists ? prev : [...prev, newItem];
        });

        // 2. Populate into the active material entry row
        const targetIdx = quickMasterTargetIndex !== null && quickMasterTargetIndex >= 0 && quickMasterTargetIndex < materialEntries.length
            ? quickMasterTargetIndex
            : materialEntries.length - 1;

        setMaterialEntries(prev => {
            const copy = [...prev];
            const hasSec = Boolean(newItem.hasSecondaryUnit);
            const secUnit = newItem.secondaryUnit || '';
            const conv = Number(newItem.conversionFactor) || 1;

            copy[targetIdx] = {
                ...copy[targetIdx],
                material: String(newItem._id),
                materialName: newItem.name,
                description: newItem.descriptions || newItem.description || '',
                hsnCode: newItem.hsnCode || newItem.hsn || '',
                unit: newItem.unit || 'PCS',
                selectedUnit: newItem.unit || 'PCS',
                category: typeof newItem.categoryId === 'object' ? newItem.categoryId?.name : (newItem.category || ''),
                locationId: typeof newItem.locationId === 'object' ? newItem.locationId?._id : (newItem.locationId || ''),
                hasSecondaryUnit: hasSec,
                secondaryUnit: secUnit,
                conversionFactor: conv,
                quantity: copy[targetIdx].quantity > 0 ? copy[targetIdx].quantity : 1,
                secondaryQuantity: hasSec && conv ? parseFloat(((copy[targetIdx].quantity > 0 ? copy[targetIdx].quantity : 1) * conv).toFixed(4)) : 0
            };
            return copy;
        });

        clearError(`item_${targetIdx}_material`);
    };

    // Helper to map a raw PO item into a standardized MaterialEntry
    const mapPoItemToMaterialEntry = (poItem: any, foundPO: any): MaterialEntry => {
        const materialObj = poItem.material || poItem.fgItem;
        let matId = typeof materialObj === 'object' && materialObj !== null
            ? String(materialObj._id || '') 
            : (poItem.material ? String(poItem.material) : (poItem.fgItem ? String(poItem.fgItem) : (poItem.item ? String(poItem.item) : '')));

        let matName = poItem.materialName || (typeof materialObj === 'object' && materialObj !== null ? materialObj.name : '') || poItem.itemName || poItem.name || '';

        // Try to resolve matching item from safeMaterials
        const matchedSafeMat = safeMaterials.find((m: any) => 
            (matId && String(m._id) === String(matId)) ||
            (matName && m.name && m.name.toLowerCase().trim() === matName.toLowerCase().trim())
        );

        if (matchedSafeMat) {
            if (!matId) matId = String(matchedSafeMat._id);
            if (!matName) matName = matchedSafeMat.name;
        }

        const desc = poItem.description || poItem.descriptions || 
            (typeof materialObj === 'object' && materialObj !== null ? (materialObj.descriptions || materialObj.description) : '') ||
            (matchedSafeMat?.descriptions || matchedSafeMat?.description || '');

        const hsn = poItem.hsnCode || 
            (typeof materialObj === 'object' && materialObj !== null ? (materialObj.hsnCode || materialObj.hsn) : '') ||
            (matchedSafeMat?.hsnCode || '');

        let unit = poItem.unit || (typeof materialObj === 'object' && materialObj !== null ? materialObj.unit : '') || matchedSafeMat?.unit || '';
        if (!unit && matchedSafeMat?.categoryId && typeof matchedSafeMat.categoryId === 'object') {
            unit = matchedSafeMat.categoryId.unit || '';
        }

        let category = poItem.category || '';
        if (!category && typeof materialObj === 'object' && materialObj !== null) {
            category = typeof materialObj.category === 'object' ? materialObj.category?.name : materialObj.category;
        }
        if (!category && matchedSafeMat) {
            category = typeof matchedSafeMat.category === 'object' ? matchedSafeMat.category?.name : (matchedSafeMat.category || '');
        }

        let locationId = poItem.locationId || '';
        if (!locationId && typeof materialObj === 'object' && materialObj !== null) {
            locationId = typeof materialObj.locationId === 'object' ? materialObj.locationId?._id : materialObj.locationId;
        }
        if (!locationId && matchedSafeMat?.locationId) {
            locationId = typeof matchedSafeMat.locationId === 'object' ? matchedSafeMat.locationId._id : matchedSafeMat.locationId;
        }

        const qty = Number(poItem.quantity) || 0;
        const recQty = Number(poItem.receivedQuantity) || 0;
        const qtyRemaining = poItem.pendingQuantity !== undefined 
            ? Number(poItem.pendingQuantity) 
            : Math.max(0, qty - recQty);

        const hasSec = Boolean(matchedSafeMat?.hasSecondaryUnit || poItem?.hasSecondaryUnit);
        const secUnit = matchedSafeMat?.secondaryUnit || poItem?.secondaryUnit || '';
        const convFactor = Number(matchedSafeMat?.conversionFactor || poItem?.conversionFactor) || 0;
        const curStock = Number(matchedSafeMat?.quantity ?? matchedSafeMat?.currentStock ?? 0);
        const secStock = hasSec && convFactor ? curStock * convFactor : 0;
        const finalPriQty = qtyRemaining > 0 ? qtyRemaining : (qty > 0 ? qty : 1);
        const finalSecQty = hasSec && convFactor ? parseFloat((finalPriQty * convFactor).toFixed(4)) : 0;

        const isPoSec = Boolean(
            hasSec && (
                poItem.rateUnit === 'secondary' ||
                (poItem.selectedUnit && secUnit && poItem.selectedUnit.toLowerCase() === secUnit.toLowerCase())
            )
        );
        const activeSelectedUnit = isPoSec ? secUnit : (poItem.selectedUnit || unit || 'PCS');
        const activeRate = Number(
            isPoSec && poItem.secondaryRate !== undefined && Number(poItem.secondaryRate) > 0 ? poItem.secondaryRate :
            (poItem.rate ?? poItem.unitPrice ?? poItem.price ?? foundPO.rate ?? matchedSafeMat?.rate ?? 0)
        );
        const lineTaxRate = (poItem.taxRate !== undefined && poItem.taxRate !== null && !isNaN(Number(poItem.taxRate)))
            ? Number(poItem.taxRate)
            : (foundPO.taxRate !== undefined && foundPO.taxRate !== null && !isNaN(Number(foundPO.taxRate)) ? Number(foundPO.taxRate) : globalTaxRate);
        const billingQty = isPoSec ? finalSecQty : finalPriQty;
        const lineAmount = Number((billingQty * activeRate).toFixed(2));
        const lineTaxAmount = Number(((lineAmount * lineTaxRate) / 100).toFixed(2));

        return {
            material: matId,
            materialName: matName || 'Material Item',
            description: desc || '',
            hsnCode: hsn || '',
            quantity: finalPriQty,
            unit: unit || 'PCS',
            category: category || '',
            locationId: locationId || '',
            rate: activeRate,
            amount: lineAmount,
            taxRate: lineTaxRate,
            taxAmount: lineTaxAmount,
            rateUnit: isPoSec ? 'secondary' : 'primary',
            primaryRate: isPoSec && convFactor ? parseFloat((activeRate * convFactor).toFixed(3)) : (poItem.primaryRate || activeRate),
            secondaryRate: !isPoSec && convFactor ? parseFloat((activeRate / convFactor).toFixed(3)) : (poItem.secondaryRate || activeRate),
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor,
            secondaryQuantity: finalSecQty,
            currentStock: curStock,
            secondaryCurrentStock: secStock,
            selectedUnit: activeSelectedUnit,
            poItemId: poItem._id ? String(poItem._id) : undefined,
            poOrderedQty: qty,
            poReceivedQty: recQty,
            poPendingQty: qtyRemaining,
        };
    };

    // Helper to open the PO Item Picker Modal
    const handleOpenPoItemPicker = () => {
        const foundPO = vendorActivePOs.find(p => p._id === selectedPO);
        if (!foundPO) return;
        const poItemsList: any[] = (Array.isArray(foundPO.items) && foundPO.items.length > 0)
            ? foundPO.items
            : (foundPO.material || foundPO.materialName ? [foundPO] : []);

        const pendingSet = new Set<number>();
        poItemsList.forEach((it, idx) => {
            const qty = Number(it.quantity) || 0;
            const rec = Number(it.receivedQuantity) || 0;
            const pending = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - rec);
            if (pending > 0 || poItemsList.length === 1) {
                pendingSet.add(idx);
            }
        });
        if (pendingSet.size === 0) poItemsList.forEach((_, idx) => pendingSet.add(idx));
        setSelectedPoItemIndices(pendingSet);
        setPoPickerSearch('');
        setIsPoItemPickerOpen(true);
    };

    // Import selected items from the active PO into GRN material entries
    const handleImportSelectedPoItems = () => {
        const foundPO = vendorActivePOs.find(p => p._id === selectedPO);
        if (!foundPO) return;

        const poItemsList: any[] = (Array.isArray(foundPO.items) && foundPO.items.length > 0)
            ? foundPO.items
            : (foundPO.material || foundPO.materialName ? [foundPO] : []);

        const selectedEntries: MaterialEntry[] = [];
        selectedPoItemIndices.forEach(idx => {
            if (poItemsList[idx]) {
                selectedEntries.push(mapPoItemToMaterialEntry(poItemsList[idx], foundPO));
            }
        });

        if (selectedEntries.length === 0) {
            showWarningToast("Please select at least one item from the PO to import.");
            return;
        }

        setMaterialEntries(prev => {
            // If current table has only 1 blank placeholder row, replace it
            const isDefaultSingleEmpty = prev.length === 1 && !prev[0].material && (prev[0].quantity === 0 || !prev[0].quantity);
            if (isDefaultSingleEmpty) {
                return selectedEntries;
            }
            return [...prev, ...selectedEntries];
        });

        setPoLinkedNotice(`Imported ${selectedEntries.length} item(s) from PO #${foundPO.poNumber}`);
        setIsPoItemPickerOpen(false);
    };

    // Toggle between auto-fetching all items vs selective item picker
    const handleToggleAutoFetch = (checked: boolean) => {
        setAutoFetchAllPOItems(checked);
        if (checked && selectedPO) {
            const foundPO = vendorActivePOs.find(p => p._id === selectedPO);
            if (foundPO) {
                const poItemsList: any[] = (Array.isArray(foundPO.items) && foundPO.items.length > 0)
                    ? foundPO.items
                    : (foundPO.material || foundPO.materialName ? [foundPO] : []);

                if (poItemsList.length > 0) {
                    const pendingPoItems = poItemsList.filter((it: any) => {
                        const qty = Number(it.quantity) || 0;
                        const rec = Number(it.receivedQuantity) || 0;
                        const pending = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - rec);
                        return pending > 0;
                    });
                    const itemsToLoad = pendingPoItems.length > 0 ? pendingPoItems : poItemsList;
                    const completedSkipped = poItemsList.length - itemsToLoad.length;
                    const newEntries: MaterialEntry[] = itemsToLoad.map((poItem: any) => mapPoItemToMaterialEntry(poItem, foundPO));
                    setMaterialEntries(newEntries);
                    setPoLinkedNotice(
                        completedSkipped > 0
                            ? `Loaded ${newEntries.length} pending item(s) from PO #${foundPO.poNumber} (${completedSkipped} already fully received)`
                            : `Loaded all ${newEntries.length} pending item(s) from PO #${foundPO.poNumber} with prices & remaining quantities`
                    );
                }
            }
        }
    };

    // Handle PO Selection (Respects autoFetchAllPOItems toggle)
    const handleSelectPO = (poId: string) => {
        setSelectedPO(poId);
        if (!poId) {
            setPoNumber('');
            setPoReference('');
            setPoLinkedNotice(null);
            setIsPoItemPickerOpen(false);
            return;
        }

        const foundPO = vendorActivePOs.find(p => p._id === poId);
        if (!foundPO) return;

        setPoNumber(foundPO.poNumber || '');
        setPoReference(foundPO.poNumber || '');

        // Set global tax rate if present on PO
        if (foundPO.taxRate !== undefined && foundPO.taxRate !== null && !isNaN(Number(foundPO.taxRate))) {
            setGlobalTaxRate(Number(foundPO.taxRate));
        }

        // Auto-populate Freight & Packing charges from PO with GST enabled by default
        if (foundPO.transportCharge !== undefined && Number(foundPO.transportCharge) > 0) {
            setTransportationCharges(Number(foundPO.transportCharge));
            setIsTransportationTaxable(foundPO.isTransportationTaxable !== undefined ? Boolean(foundPO.isTransportationTaxable) : true);
        }
        if (foundPO.packingCharge !== undefined && Number(foundPO.packingCharge) > 0) {
            setPackingCharges(Number(foundPO.packingCharge));
            setIsPackingTaxable(foundPO.isPackingTaxable !== undefined ? Boolean(foundPO.isPackingTaxable) : true);
        }

        const poItemsList: any[] = (Array.isArray(foundPO.items) && foundPO.items.length > 0)
            ? foundPO.items
            : (foundPO.material || foundPO.materialName ? [{
                material: foundPO.material,
                materialName: foundPO.materialName,
                description: foundPO.description,
                quantity: foundPO.quantity,
                receivedQuantity: foundPO.receivedQuantity,
                pendingQuantity: foundPO.pendingQuantity,
                unit: foundPO.unit,
                rate: foundPO.rate,
                category: foundPO.category,
                hsnCode: foundPO.hsnCode
            }] : []);

        if (poItemsList.length > 0) {
            if (autoFetchAllPOItems) {
                // Toggle is ON: automatically load only pending items from PO (never re-load already-completed items)
                const pendingPoItems = poItemsList.filter((it: any) => {
                    const qty = Number(it.quantity) || 0;
                    const rec = Number(it.receivedQuantity) || 0;
                    const pending = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - rec);
                    return pending > 0;
                });
                const itemsToLoad = pendingPoItems.length > 0 ? pendingPoItems : poItemsList;
                const completedSkipped = poItemsList.length - itemsToLoad.length;
                const newEntries: MaterialEntry[] = itemsToLoad.map((poItem: any) => mapPoItemToMaterialEntry(poItem, foundPO));
                setMaterialEntries(newEntries);
                setPoLinkedNotice(
                    completedSkipped > 0
                        ? `Loaded ${newEntries.length} pending item(s) from PO #${foundPO.poNumber} (${completedSkipped} already fully received)`
                        : `Loaded all ${newEntries.length} pending item(s) from PO #${foundPO.poNumber} with prices, remaining quantities & descriptions`
                );
            } else {
                // Toggle is OFF (Default): Open Item Picker Checklist so user selects which items are received
                const initialSelected = new Set<number>();
                poItemsList.forEach((it, idx) => {
                    const qty = Number(it.quantity) || 0;
                    const rec = Number(it.receivedQuantity) || 0;
                    const pending = it.pendingQuantity !== undefined ? Number(it.pendingQuantity) : Math.max(0, qty - rec);
                    if (pending > 0 || poItemsList.length === 1) {
                        initialSelected.add(idx);
                    }
                });
                if (initialSelected.size === 0) poItemsList.forEach((_, idx) => initialSelected.add(idx));
                setSelectedPoItemIndices(initialSelected);
                setPoPickerSearch('');
                setIsPoItemPickerOpen(true);
                setPoLinkedNotice(`Linked PO #${foundPO.poNumber}. Select items to receive.`);
            }
        }
    };

    // Filter active/open MRP plans
    const openMrpPlans = useMemo(() => {
        return (mrpPlansList || []).filter((p: any) => p && p.status !== 'Completed');
    }, [mrpPlansList]);

    // Selected MRP Plan object for FG GRN Preview (never auto-fills all items into table)
    const selectedMrpPlanObj = useMemo(() => {
        if (!mrpPlan) return null;
        return (mrpPlansList || []).find((p: any) => String(p._id) === String(mrpPlan)) || null;
    }, [mrpPlan, mrpPlansList]);

    const buildMaterialEntryFromMrpFg = (mrpItem: any): MaterialEntry => {
        const fgObj = mrpItem.fgItem || mrpItem.product || mrpItem.finishedGood;
        const fgId = typeof fgObj === 'object' && fgObj !== null ? fgObj._id : (fgObj || mrpItem.material || mrpItem._id || '');
        const fgName = typeof fgObj === 'object' && fgObj !== null ? (fgObj.name || fgObj.fgItemName) : (mrpItem.fgItemName || mrpItem.productName || mrpItem.name || '');
        const desc = mrpItem.description || (typeof fgObj === 'object' ? (fgObj.descriptions || fgObj.description) : '') || '';
        const hsn = (typeof fgObj === 'object' && fgObj !== null ? (fgObj.hsnCode || fgObj.hsn) : '') || mrpItem.hsnCode || '';
        const unit = mrpItem.unit || (typeof fgObj === 'object' ? fgObj?.unit : 'PCS') || 'PCS';
        const plannedQty = Number(mrpItem.quantity) || Number(mrpItem.plannedQuantity) || 0;
        const receivedQty = Number(mrpItem.receivedQuantity) || 0;
        const qtyRemaining = mrpItem.pendingQuantity !== undefined
            ? Number(mrpItem.pendingQuantity)
            : Math.max(0, plannedQty - receivedQty);

        const hasSec = Boolean((typeof fgObj === 'object' && fgObj?.hasSecondaryUnit) || mrpItem.hasSecondaryUnit);
        const secUnit = (typeof fgObj === 'object' ? fgObj?.secondaryUnit : mrpItem.secondaryUnit) || '';
        const convFactor = Number((typeof fgObj === 'object' ? fgObj?.conversionFactor : mrpItem.conversionFactor)) || 0;
        const curStock = Number(typeof fgObj === 'object' ? (fgObj.quantity ?? fgObj.currentStock) : 0) || 0;
        const secStock = hasSec && convFactor ? curStock * convFactor : 0;
        const finalPriQty = qtyRemaining > 0 ? qtyRemaining : plannedQty;
        const finalSecQty = hasSec && convFactor ? parseFloat((finalPriQty * convFactor).toFixed(4)) : 0;

        return {
            material: fgId,
            materialName: fgName,
            description: desc,
            hsnCode: hsn || '',
            quantity: finalPriQty,
            unit: unit,
            category: 'Finished Goods',
            locationId: '',
            rate: Number(mrpItem.rate) || 0,
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor,
            secondaryQuantity: finalSecQty,
            currentStock: curStock,
            secondaryCurrentStock: secStock,
            selectedUnit: unit,
        };
    };

    const handleAddSingleMrpFgItem = (mrpItem: any) => {
        const entry = buildMaterialEntryFromMrpFg(mrpItem);
        setMaterialEntries((prev) => {
            const isSingleBlankRow =
                prev.length === 1 && !prev[0].material && !prev[0].materialName && Number(prev[0].quantity || 0) <= 0;
            if (isSingleBlankRow) return [entry];
            return [...prev, entry];
        });
    };

    // Handle MRP Plan Selection for InHouse / FG GRN (Preview only — does NOT auto-fetch all FG items)
    const handleSelectMRPPlan = (planId: string) => {
        setMrpPlan(planId);
        if (!planId) {
            setMrpNumber('');
            setPoLinkedNotice(null);
            return;
        }

        const foundPlan = mrpPlansList.find(p => p._id === planId);
        if (!foundPlan) return;

        setMrpNumber(foundPlan.mrpNumber || '');
        if (foundPlan.customer || foundPlan.customerId) {
            const cId = typeof foundPlan.customerId === 'object' ? foundPlan.customerId?._id : (foundPlan.customerId || foundPlan.customer);
            setCustomer(cId || '');
        }

        const fgCount = (foundPlan.fgItems || foundPlan.items || []).length;
        setPoLinkedNotice(`Linked MRP Plan #${foundPlan.mrpNumber} (${fgCount} FG item${fgCount === 1 ? '' : 's'} shown in preview — click + Add for received items)`);
    };

    // Items table handlers
    const handleAddMaterial = (afterIndex?: number) => {
        const newEntry: MaterialEntry = {
            material: '',
            materialName: '',
            description: '',
            hsnCode: '',
            quantity: 0,
            unit: '',
            category: '',
            locationId: '',
            rate: 0,
            amount: 0,
            taxRate: globalTaxRate,
            taxAmount: 0,
            hasSecondaryUnit: false,
            secondaryUnit: '',
            conversionFactor: 0,
            secondaryQuantity: 0,
            currentStock: 0,
            secondaryCurrentStock: 0,
            selectedUnit: '',
            rateUnit: 'primary',
            primaryRate: 0,
            secondaryRate: 0,
        };
        if (typeof afterIndex === 'number') {
            setMaterialEntries(prev => {
                const updated = [...prev];
                updated.splice(afterIndex + 1, 0, newEntry);
                return updated;
            });
        } else {
            setMaterialEntries(prev => [...prev, newEntry]);
        }
    };

    const handleRemoveMaterial = (index: number) => {
        if (materialEntries.length > 1) {
            setMaterialEntries(prev => prev.filter((_, i) => i !== index));
        }
    };

    const handleUnitToggle = (index: number, targetRateUnit: 'primary' | 'secondary') => {
        setMaterialEntries(prev => {
            const updated = [...prev];
            const current = { ...updated[index] };
            const hasSec = Boolean(current.hasSecondaryUnit && current.secondaryUnit);
            const convFactor = Number(current.conversionFactor) || 1;

            if (!hasSec) return prev;

            const isSwitchingToSec = targetRateUnit === 'secondary';
            current.rateUnit = isSwitchingToSec ? 'secondary' : 'primary';
            current.selectedUnit = isSwitchingToSec ? (current.secondaryUnit || '') : (current.unit || 'PCS');

            current.rate = switchRateUnit(
                current.rateUnit,
                current.rate || 0,
                current.primaryRate,
                current.secondaryRate,
                convFactor
            );

            const pricing = computeDualUomLinePricing({
                quantity: current.quantity,
                unit: current.unit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: current.secondaryUnit,
                conversionFactor: convFactor,
                secondaryQuantity: current.secondaryQuantity,
                rateUnit: current.rateUnit,
                rate: current.rate || 0,
            });

            current.quantity = pricing.quantity;
            current.secondaryQuantity = pricing.secondaryQuantity;
            current.selectedUnit = pricing.selectedUnit;
            current.primaryRate = pricing.primaryRate;
            current.secondaryRate = pricing.secondaryRate;
            current.rate = pricing.rate;
            current.amount = pricing.amount;
            const lineTaxRate = current.taxRate !== undefined && current.taxRate !== null ? current.taxRate : globalTaxRate;
            current.taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));

            updated[index] = current;
            return updated;
        });
    };

    const handleQuantityInput = (index: number, rawVal: number) => {
        setMaterialEntries(prev => {
            const updated = [...prev];
            const current = { ...updated[index] };
            const hasSec = Boolean(current.hasSecondaryUnit && current.secondaryUnit);
            const convFactor = Number(current.conversionFactor) || 1;
            const isSec = current.rateUnit === 'secondary' && hasSec;

            if (isSec) {
                const synced = syncQuantities('secondaryQuantity', rawVal, convFactor);
                current.secondaryQuantity = synced.secondaryQuantity;
                current.quantity = synced.quantity;
            } else {
                const synced = syncQuantities('quantity', rawVal, convFactor);
                current.quantity = synced.quantity;
                if (hasSec) {
                    current.secondaryQuantity = synced.secondaryQuantity;
                }
            }

            const pricing = computeDualUomLinePricing({
                quantity: current.quantity,
                unit: current.unit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: current.secondaryUnit,
                conversionFactor: convFactor,
                secondaryQuantity: current.secondaryQuantity,
                rateUnit: current.rateUnit || 'primary',
                rate: current.rate || 0,
            });

            current.quantity = pricing.quantity;
            current.secondaryQuantity = pricing.secondaryQuantity;
            current.selectedUnit = pricing.selectedUnit;
            current.primaryRate = pricing.primaryRate;
            current.secondaryRate = pricing.secondaryRate;
            current.rate = pricing.rate;
            current.amount = pricing.amount;
            const lineTaxRate = current.taxRate !== undefined && current.taxRate !== null ? current.taxRate : globalTaxRate;
            current.taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));

            updated[index] = current;
            return updated;
        });
    };

    const handleRateInput = (index: number, rawRate: number) => {
        setMaterialEntries(prev => {
            const updated = [...prev];
            const current = { ...updated[index] };
            const hasSec = Boolean(current.hasSecondaryUnit && current.secondaryUnit);
            const convFactor = Number(current.conversionFactor) || 1;
            const isSec = current.rateUnit === 'secondary' && hasSec;

            current.rate = rawRate;
            if (isSec) {
                current.secondaryRate = rawRate;
                current.primaryRate = parseFloat((rawRate * convFactor).toFixed(3));
            } else {
                current.primaryRate = rawRate;
                current.secondaryRate = hasSec ? parseFloat((rawRate / convFactor).toFixed(3)) : rawRate;
            }

            const pricing = computeDualUomLinePricing({
                quantity: current.quantity,
                unit: current.unit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: current.secondaryUnit,
                conversionFactor: convFactor,
                secondaryQuantity: current.secondaryQuantity,
                rateUnit: current.rateUnit || 'primary',
                rate: current.rate || 0,
            });

            current.amount = pricing.amount;
            const lineTaxRate = current.taxRate !== undefined && current.taxRate !== null ? current.taxRate : globalTaxRate;
            current.taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));
            updated[index] = current;
            return updated;
        });
    };

    const isCommercialGRN = grnType !== 'inhouse' && grnType !== 'fg';

    // Helper to calculate row total based on active selected unit
    const getItemRowTotal = (entry: MaterialEntry) => {
        if (entry.amount !== undefined && entry.amount !== null && !isNaN(entry.amount) && entry.amount > 0) {
            return entry.amount;
        }
        const isSec = Boolean(entry.hasSecondaryUnit && (entry.rateUnit === 'secondary' || entry.selectedUnit === entry.secondaryUnit));
        const billingQty = isSec ? (Number(entry.secondaryQuantity) || 0) : (Number(entry.quantity) || 0);
        return Number((billingQty * (Number(entry.rate) || 0)).toFixed(2));
    };

    // Helper to calculate row tax
    const getItemRowTax = (entry: MaterialEntry) => {
        if (!isCommercialGRN) return 0;
        const rowTotal = getItemRowTotal(entry);
        const lineTaxRate = entry.taxRate !== undefined && entry.taxRate !== null && !isNaN(Number(entry.taxRate))
            ? Number(entry.taxRate)
            : Number(globalTaxRate) || 0;
        return Number(((rowTotal * lineTaxRate) / 100).toFixed(2));
    };

    const handleMaterialChange = (index: number, field: keyof MaterialEntry, value: any) => {
        setMaterialEntries(prev => {
            const updated = [...prev];
            updated[index] = { ...updated[index], [field]: value };

            if (field === 'material') {
                const selectedMaterial = safeMaterials.find(m => m._id === value);
                if (selectedMaterial) {
                    updated[index].materialName = selectedMaterial.name;
                    updated[index].description = (selectedMaterial as any).descriptions || (selectedMaterial as any).description || '';
                    updated[index].hsnCode = (selectedMaterial as any).hsnCode || (selectedMaterial as any).hsn || '';

                    let unitVal = (selectedMaterial as any).unit || '';
                    if (!unitVal && selectedMaterial.category && typeof selectedMaterial.category === 'object') {
                        unitVal = (selectedMaterial.category as any).unit || '';
                    }
                    updated[index].unit = unitVal || 'PCS';

                    let categoryVal = '';
                    if (typeof selectedMaterial.category === 'object') {
                        categoryVal = (selectedMaterial.category as any).name || '';
                    } else if (typeof selectedMaterial.category === 'string') {
                        categoryVal = selectedMaterial.category;
                    }
                    updated[index].category = categoryVal;

                    if ((selectedMaterial as any).locationId) {
                        const locId = typeof (selectedMaterial as any).locationId === 'object' 
                            ? ((selectedMaterial as any).locationId as any)._id 
                            : (selectedMaterial as any).locationId;
                        updated[index].locationId = locId;
                    }

                    const hasSec = Boolean(selectedMaterial.hasSecondaryUnit);
                    const secUnit = selectedMaterial.secondaryUnit || '';
                    const convFactor = Number(selectedMaterial.conversionFactor) || 0;
                    const curStock = Number(selectedMaterial.quantity ?? (selectedMaterial as any).currentStock ?? 0);
                    const secStock = hasSec && convFactor ? curStock * convFactor : 0;
                    const priQty = Number(updated[index].quantity) || 0;
                    const secQty = hasSec && convFactor ? parseFloat((priQty * convFactor).toFixed(4)) : 0;

                    updated[index].hasSecondaryUnit = hasSec;
                    updated[index].secondaryUnit = secUnit;
                    updated[index].conversionFactor = convFactor;
                    updated[index].currentStock = curStock;
                    updated[index].secondaryCurrentStock = secStock;
                    updated[index].secondaryQuantity = secQty;
                    updated[index].selectedUnit = unitVal || 'PCS';
                    updated[index].rateUnit = 'primary';
                    const curRate = Number(updated[index].rate) || 0;
                    updated[index].primaryRate = curRate;
                    updated[index].secondaryRate = (hasSec && convFactor) ? parseFloat((curRate / convFactor).toFixed(3)) : curRate;

                    const pricing = computeDualUomLinePricing({
                        quantity: priQty,
                        unit: unitVal || 'PCS',
                        hasSecondaryUnit: hasSec,
                        secondaryUnit: secUnit,
                        conversionFactor: convFactor,
                        secondaryQuantity: secQty,
                        rateUnit: 'primary',
                        rate: curRate,
                    });
                    updated[index].amount = pricing.amount;
                    const lineTaxRate = updated[index].taxRate !== undefined && updated[index].taxRate !== null ? updated[index].taxRate : globalTaxRate;
                    updated[index].taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));

                    // If creating new GRN and choosing first item, auto-align type with itemType if mismatched
                    if (!isEditing && prev.length === 1) {
                        const matItemType = ((selectedMaterial as any).itemType || '').toLowerCase();
                        if (matItemType.includes('bought') && grnType === 'rm') {
                            handleSwitchType('bo');
                        } else if (matItemType.includes('raw') && grnType === 'bo') {
                            handleSwitchType('rm');
                        }
                    }
                }
            } else if (field === 'quantity') {
                const pVal = Number(value) || 0;
                const convFactor = Number(updated[index].conversionFactor) || 1;
                const hasSec = Boolean(updated[index].hasSecondaryUnit && updated[index].secondaryUnit);
                const synced = syncQuantities('quantity', pVal, convFactor);
                updated[index].quantity = synced.quantity;
                if (hasSec) {
                    updated[index].secondaryQuantity = synced.secondaryQuantity;
                }
                const pricing = computeDualUomLinePricing({
                    quantity: updated[index].quantity,
                    unit: updated[index].unit,
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: updated[index].secondaryUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: updated[index].secondaryQuantity,
                    rateUnit: updated[index].rateUnit || 'primary',
                    rate: updated[index].rate || 0,
                });
                updated[index].amount = pricing.amount;
                const lineTaxRate = updated[index].taxRate !== undefined && updated[index].taxRate !== null ? updated[index].taxRate : globalTaxRate;
                updated[index].taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));
            } else if (field === 'secondaryQuantity') {
                const sVal = Number(value) || 0;
                const convFactor = Number(updated[index].conversionFactor) || 1;
                const hasSec = Boolean(updated[index].hasSecondaryUnit && updated[index].secondaryUnit);
                const synced = syncQuantities('secondaryQuantity', sVal, convFactor);
                updated[index].secondaryQuantity = synced.secondaryQuantity;
                if (hasSec) {
                    updated[index].quantity = synced.quantity;
                }
                const pricing = computeDualUomLinePricing({
                    quantity: updated[index].quantity,
                    unit: updated[index].unit,
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: updated[index].secondaryUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: updated[index].secondaryQuantity,
                    rateUnit: updated[index].rateUnit || 'primary',
                    rate: updated[index].rate || 0,
                });
                updated[index].amount = pricing.amount;
                const lineTaxRate = updated[index].taxRate !== undefined && updated[index].taxRate !== null ? updated[index].taxRate : globalTaxRate;
                updated[index].taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));
            } else if (field === 'rate') {
                const rVal = Math.max(0, Number(value) || 0);
                const convFactor = Number(updated[index].conversionFactor) || 1;
                const hasSec = Boolean(updated[index].hasSecondaryUnit && updated[index].secondaryUnit);
                const isSec = updated[index].rateUnit === 'secondary' && hasSec;
                updated[index].rate = rVal;
                if (isSec) {
                    updated[index].secondaryRate = rVal;
                    updated[index].primaryRate = parseFloat((rVal * convFactor).toFixed(3));
                } else {
                    updated[index].primaryRate = rVal;
                    updated[index].secondaryRate = hasSec ? parseFloat((rVal / convFactor).toFixed(3)) : rVal;
                }
                const pricing = computeDualUomLinePricing({
                    quantity: updated[index].quantity,
                    unit: updated[index].unit,
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: updated[index].secondaryUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: updated[index].secondaryQuantity,
                    rateUnit: updated[index].rateUnit || 'primary',
                    rate: rVal,
                });
                updated[index].amount = pricing.amount;
                const lineTaxRate = updated[index].taxRate !== undefined && updated[index].taxRate !== null ? updated[index].taxRate : globalTaxRate;
                updated[index].taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));
            } else if (field === 'selectedUnit') {
                const hasSec = Boolean(updated[index].hasSecondaryUnit && updated[index].secondaryUnit);
                const isSec = hasSec && value === updated[index].secondaryUnit;
                const convFactor = Number(updated[index].conversionFactor) || 1;
                const targetRateUnit: 'primary' | 'secondary' = isSec ? 'secondary' : 'primary';
                updated[index].rateUnit = targetRateUnit;
                updated[index].selectedUnit = value;
                updated[index].rate = switchRateUnit(
                    targetRateUnit,
                    updated[index].rate || 0,
                    updated[index].primaryRate,
                    updated[index].secondaryRate,
                    convFactor
                );
                const pricing = computeDualUomLinePricing({
                    quantity: updated[index].quantity,
                    unit: updated[index].unit,
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: updated[index].secondaryUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: updated[index].secondaryQuantity,
                    rateUnit: targetRateUnit,
                    rate: updated[index].rate || 0,
                });
                updated[index].primaryRate = pricing.primaryRate;
                updated[index].secondaryRate = pricing.secondaryRate;
                updated[index].amount = pricing.amount;
                const lineTaxRate = updated[index].taxRate !== undefined && updated[index].taxRate !== null ? updated[index].taxRate : globalTaxRate;
                updated[index].taxAmount = Number(((pricing.amount * lineTaxRate) / 100).toFixed(2));
            } else if (field === 'taxRate') {
                const tVal = Math.max(0, Number(value) || 0);
                updated[index].taxRate = tVal;
                const lineAmt = updated[index].amount !== undefined && updated[index].amount !== null ? updated[index].amount : getItemRowTotal(updated[index]);
                updated[index].taxAmount = Number(((lineAmt * tVal) / 100).toFixed(2));
            }

            return updated;
        });
    };

    // Synchronize global tax rate to all line items by default while preserving individual line override ability
    const handleGlobalTaxRateChange = (newRate: number) => {
        const parsedRate = isNaN(newRate) ? 0 : Math.max(0, Math.min(100, newRate));
        setGlobalTaxRate(parsedRate);
        setMaterialEntries(prev => prev.map(entry => {
            const lineAmt = getItemRowTotal(entry);
            return {
                ...entry,
                taxRate: parsedRate,
                taxAmount: Number(((lineAmt * parsedRate) / 100).toFixed(2))
            };
        }));
    };

    // Client-Side Photo & Document Compression Handlers
    const handlePhotoSelection = async (files: FileList | File[] | null) => {
        if (!files) return;
        const fileArr = Array.from(files);
        if (fileArr.length === 0) return;

        setIsCompressing(true);
        try {
            const compressTasks = fileArr.map(f => compressImageToFile(f, { maxWidth: 1280, maxHeight: 1280, quality: 0.8 }));
            const compressedFiles = await Promise.all(compressTasks);
            setPhotoFiles(prev => [...prev, ...compressedFiles]);
        } catch (err) {
            console.error("Photo compression error, keeping originals:", err);
            setPhotoFiles(prev => [...prev, ...fileArr]);
        } finally {
            setIsCompressing(false);
        }
    };

    const handleInvoiceDocSelection = async (file: File | null) => {
        if (!file) return;
        if (file.type.startsWith('image/')) {
            setIsCompressing(true);
            try {
                const compressed = await compressImageToFile(file, { maxWidth: 1280, maxHeight: 1280, quality: 0.8 });
                setPdfFile(compressed);
            } catch (err) {
                setPdfFile(file);
            } finally {
                setIsCompressing(false);
            }
        } else {
            setPdfFile(file);
        }
    };

    // Form Submission
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmitted(true);

        const errors: Record<string, string> = {};

        if (!date) {
            errors.date = "Receipt date is required";
        }

        const supplierId = typeof supplier === 'object' ? (supplier as any)?._id : supplier;
        if (grnType !== 'inhouse' && grnType !== 'fg' && !supplierId) {
            errors.supplier = "Supplier / Vendor is required";
        }

        if ((grnType === 'inhouse' || grnType === 'fg') && isMrpRequired && !mrpPlan) {
            errors.mrpPlan = "Please select an Open Production MRP Plan";
        }

        materialEntries.forEach((entry, idx) => {
            if (!entry.material && !entry.materialName?.trim()) {
                errors[`item_${idx}_material`] = "Material item is required";
            }
            if (!entry.quantity || Number(entry.quantity) <= 0) {
                errors[`item_${idx}_quantity`] = "Quantity must be > 0";
            }
        });

        if (Object.keys(errors).length > 0) {
            setFormErrors(errors);
            // Smoothly focus first invalid field
            const targetForm = e.currentTarget;
            if (targetForm) {
                const firstInvalid = targetForm.querySelector('[data-has-error="true"]');
                if (firstInvalid) {
                    firstInvalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }
            return;
        }

        setFormErrors({});

        const taxRateToSave = isCommercialGRN ? Number(globalTaxRate) || 0 : 0;

        const items = materialEntries.map(entry => {
            let matId = entry.material;
            // If matId is empty, try to resolve from safeMaterials by name
            if (!matId && entry.materialName) {
                const matched = safeMaterials.find((m: any) => m.name && m.name.toLowerCase().trim() === entry.materialName!.toLowerCase().trim());
                if (matched) matId = String(matched._id);
            }

            const priQty = Number(entry.quantity) || 0;
            const hasSec = Boolean(entry.hasSecondaryUnit);
            const secUnit = entry.secondaryUnit || '';
            const convFactor = Number(entry.conversionFactor) || 0;
            const secQty = hasSec ? Number(entry.secondaryQuantity || (priQty * convFactor)) : 0;
            const isSecSelected = Boolean(hasSec && (entry.rateUnit === 'secondary' || entry.selectedUnit === secUnit));
            const billingQty = isSecSelected ? secQty : priQty;
            const itemRate = Number(entry.rate) || 0;
            const itemAmount = entry.amount !== undefined && entry.amount !== null && !isNaN(entry.amount) && entry.amount > 0
                ? entry.amount
                : Number((billingQty * itemRate).toFixed(2));

            return {
                material: matId || undefined,
                consumable: matId || undefined,
                fgItem: matId || undefined,
                poItemId: entry.poItemId || undefined,
                materialName: entry.materialName || 'Material Item',
                description: entry.description || '',
                descriptions: entry.description || '',
                hsnCode: entry.hsnCode || '',
                quantity: priQty,
                unit: entry.unit || 'PCS',
                hasSecondaryUnit: hasSec,
                secondaryUnit: secUnit,
                conversionFactor: convFactor,
                secondaryQuantity: secQty,
                secondaryReceivedQuantity: secQty,
                selectedUnit: entry.selectedUnit || entry.unit || 'PCS',
                rateUnit: entry.rateUnit || (isSecSelected ? 'secondary' : 'primary'),
                primaryRate: entry.primaryRate,
                secondaryRate: entry.secondaryRate,
                category: entry.category,
                locationId: entry.locationId || undefined,
                rate: itemRate,
                amount: itemAmount,
                taxRate: isCommercialGRN
                    ? (entry.taxRate !== undefined && entry.taxRate !== null && !isNaN(Number(entry.taxRate)) ? Number(entry.taxRate) : taxRateToSave)
                    : 0,
                taxAmount: isCommercialGRN
                    ? (entry.taxAmount !== undefined && entry.taxAmount !== null && !isNaN(Number(entry.taxAmount))
                        ? Number(entry.taxAmount)
                        : Number(((itemAmount * (entry.taxRate !== undefined && entry.taxRate !== null && !isNaN(Number(entry.taxRate)) ? Number(entry.taxRate) : taxRateToSave)) / 100).toFixed(2)))
                    : 0,
            };
        });

        const formData = new FormData();
        formData.append('grnNumber', grnNumber);
        formData.append('date', date);
        formData.append('type', grnType);
        formData.append('qcRequired', String(qcRequired));
        formData.append('consumeWipMaterials', String(consumeWipMaterials));
        formData.append('items', JSON.stringify(items));

        const subtotalCalc = items.reduce((sum, it) => sum + (it.amount || 0), 0);
        const transportCalc = Math.max(0, Number(transportationCharges) || 0);
        const packingCalc = Math.max(0, Number(packingCharges) || 0);

        const transportTaxCalc = isCommercialGRN && isTransportationTaxable
            ? Number(((transportCalc * taxRateToSave) / 100).toFixed(2))
            : 0;
        const packingTaxCalc = isCommercialGRN && isPackingTaxable
            ? Number(((packingCalc * taxRateToSave) / 100).toFixed(2))
            : 0;

        const itemsTaxTotalCalc = isCommercialGRN ? items.reduce((sum, it) => sum + (it.taxAmount || 0), 0) : 0;
        const totalTaxCalc = isCommercialGRN ? Number((itemsTaxTotalCalc + transportTaxCalc + packingTaxCalc).toFixed(2)) : 0;

        const rounding = computeProfessionalTotalWithRoundOff({
            subtotal: subtotalCalc,
            totalTax: totalTaxCalc,
            transportationCharges: transportCalc,
            packagingCharges: packingCalc,
            isRoundOffEnabled,
            roundingMode
        });

        formData.append('taxRate', String(taxRateToSave));
        formData.append('subtotal', String(subtotalCalc));
        formData.append('taxAmount', String(totalTaxCalc));
        formData.append('transportationCharges', String(transportCalc));
        formData.append('isTransportationTaxable', String(isTransportationTaxable));
        formData.append('transportationTaxRate', String(isTransportationTaxable ? taxRateToSave : 0));
        formData.append('transportationTaxAmount', String(transportTaxCalc));
        formData.append('packingCharges', String(packingCalc));
        formData.append('isPackingTaxable', String(isPackingTaxable));
        formData.append('packingTaxRate', String(isPackingTaxable ? taxRateToSave : 0));
        formData.append('packingTaxAmount', String(packingTaxCalc));
        formData.append('preRoundTotal', String(rounding.preRoundTotal));
        formData.append('isRoundOff', String(rounding.isRoundOffEnabled));
        formData.append('roundOff', String(rounding.roundOff));
        formData.append('roundingMode', String(rounding.roundingMode));
        formData.append('totalAmount', String(rounding.roundedGrandTotal));

        if (grnType !== 'inhouse' && grnType !== 'fg') {
            formData.append('supplier', supplierId);
            if (selectedPO) formData.append('purchaseOrder', selectedPO);
            if (invoiceNumber) formData.append('invoiceNumber', invoiceNumber);
            if (poNumber) formData.append('poNumber', poNumber);
            formData.append('poReference', invoiceNumber || poNumber || poReference || '');
            if (pdfFile) formData.append('pdf', pdfFile);
            photoFiles.forEach(photo => formData.append('photos', photo));
            if (isEditing) formData.append('existingPhotos', JSON.stringify(existingPhotos));
        } else {
            if (isMrpRequired && mrpPlan) formData.append('mrpPlan', mrpPlan);
            if (isMrpRequired && mrpNumber) formData.append('mrpNumber', mrpNumber);
        }

        try {
            const res = await onSubmit(formData);

            // Prepare details for post-submission preview screen
            const supplierObj = safeVendors.find(v => v._id === supplierId) || { name: supplierId };
            const customerObj = safeCustomers.find(c => c._id === customer) || { name: customer };
            const localPhotoUrls = photoFiles.map(f => URL.createObjectURL(f));

            setCreatedGRNData({
                grnNumber,
                date,
                type,
                supplierName: supplierObj?.name,
                customerName: customerObj?.name,
                invoiceNumber: invoiceNumber || '',
                poNumber: poNumber || '',
                poReference: invoiceNumber || poNumber || poReference || selectedPO,
                items,
                photos: [...existingPhotos, ...localPhotoUrls],
                pdfName: pdfFile?.name,
                qcRequired,
                qcStatus: qcRequired ? 'Pending QC' : 'Passed',
                taxRate: taxRateToSave,
                subtotal: subtotalCalc,
                taxAmount: totalTaxCalc,
                transportationCharges: transportCalc,
                isTransportationTaxable,
                transportationTaxAmount: transportTaxCalc,
                packingCharges: packingCalc,
                isPackingTaxable,
                packingTaxAmount: packingTaxCalc,
                totalQuantity: items.reduce((sum, it) => sum + it.quantity, 0),
                totalAmount: rounding.roundedGrandTotal,
                preRoundTotal: rounding.preRoundTotal,
                isRoundOff: rounding.isRoundOffEnabled,
                roundOff: rounding.roundOff,
                roundingMode: rounding.roundingMode
            });
        } catch (err: any) {
            console.error("GRN submission error:", err);
        }
    };

    // Calculate totals
    const totalItemsCount = materialEntries.filter(m => m.material || m.materialName?.trim()).length;
    const totalQuantity = materialEntries.reduce((sum, m) => sum + (Number(m.quantity) || 0), 0);
    const subtotal = materialEntries.reduce((sum, m) => sum + getItemRowTotal(m), 0);
    const itemsTaxTotal = isCommercialGRN ? materialEntries.reduce((sum, m) => sum + getItemRowTax(m), 0) : 0;
    const transportAmount = Number(transportationCharges) || 0;
    const packingAmount = Number(packingCharges) || 0;
    const transportTax = isCommercialGRN && isTransportationTaxable
        ? Number(((transportAmount * (Number(globalTaxRate) || 0)) / 100).toFixed(2))
        : 0;
    const packingTax = isCommercialGRN && isPackingTaxable
        ? Number(((packingAmount * (Number(globalTaxRate) || 0)) / 100).toFixed(2))
        : 0;
    const totalTaxAmount = isCommercialGRN ? Number((itemsTaxTotal + transportTax + packingTax).toFixed(2)) : 0;

    const rounding = useMemo(() => {
        return computeProfessionalTotalWithRoundOff({
            subtotal,
            totalTax: totalTaxAmount,
            transportationCharges: transportAmount,
            packagingCharges: packingAmount,
            isRoundOffEnabled,
            roundingMode
        });
    }, [subtotal, totalTaxAmount, transportAmount, packingAmount, isRoundOffEnabled, roundingMode]);
    const grandTotalWithTax = rounding.roundedGrandTotal;

    const theme = {
        title: grnType === 'inhouse' || grnType === 'fg' 
            ? 'Finished Goods / In-House GRN' 
            : (grnType === 'consumable' ? 'Consumable Items GRN' : (grnType === 'bo' ? 'Bought Out (BO) GRN' : 'Raw Material (RM) GRN')),
        badgeBg: grnType === 'inhouse' || grnType === 'fg' 
            ? 'bg-purple-100 text-purple-800' 
            : (grnType === 'consumable' ? 'bg-amber-100 text-amber-800' : (grnType === 'bo' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800')),
        itemLabel: grnType === 'inhouse' || grnType === 'fg' 
            ? 'Finished Good' 
            : (grnType === 'consumable' ? 'Consumable Material' : (grnType === 'bo' ? 'Bought Out Item' : 'Raw Material')),
        buttonBg: grnType === 'inhouse' || grnType === 'fg' 
            ? 'bg-purple-600 hover:bg-purple-700' 
            : (grnType === 'consumable' ? 'bg-amber-600 hover:bg-amber-700' : (grnType === 'bo' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-blue-600 hover:bg-blue-700'))
    };

    if (!isOpen) return null;

    // Post-Submission Success & Preview Screen
    if (createdGRNData) {
        return (
            <div className="fixed inset-0 z-[200] flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl lg:max-w-4xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh]">
                    
                    {/* Header (Clean light/neutral theme) */}
                    <div className="px-4 sm:px-5 py-3.5 bg-slate-50/95 dark:bg-slate-800/95 text-slate-900 dark:text-slate-100 flex justify-between items-center flex-shrink-0 border-b border-slate-200 dark:border-slate-700/80 backdrop-blur-md">
                        <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 rounded-xl flex items-center justify-center border border-emerald-200 dark:border-emerald-800 shrink-0">
                                <CheckCircle2 className="w-5 h-5" />
                            </div>
                            <div>
                                <h2 className="text-sm sm:text-base font-bold tracking-tight flex items-center gap-2">
                                    <span>GRN Generated Successfully</span>
                                    <span className="bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-700 text-[10px] uppercase font-black px-2 py-0.5 rounded-md">
                                        {createdGRNData.grnNumber}
                                    </span>
                                </h2>
                                <p className="text-slate-500 dark:text-slate-400 text-xs mt-0.5">Goods receipt and inventory balances updated.</p>
                            </div>
                        </div>

                        <button
                            onClick={onClose}
                            className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700/70 dark:hover:bg-slate-600/70 border border-slate-200 dark:border-slate-600 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 transition-all flex items-center justify-center cursor-pointer"
                            title="Close"
                        >
                            <X size={15} />
                        </button>
                    </div>

                    {/* Content Body */}
                    <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-xs">
                        
                        {/* Summary Metrics Bar */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                            <div>
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Receipt Date</span>
                                <p className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">{new Date(createdGRNData.date).toLocaleDateString('en-IN')}</p>
                            </div>
                            <div>
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Party / Supplier</span>
                                <p className="font-bold text-slate-800 dark:text-slate-200 truncate mt-0.5">{createdGRNData.supplierName || createdGRNData.customerName || 'In-House'}</p>
                            </div>
                            <div>
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Total Items</span>
                                <p className="font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">{createdGRNData.items?.length || 0} Items ({createdGRNData.totalQuantity} Qty)</p>
                            </div>
                            <div>
                                <span className="text-[10px] font-bold text-slate-400 uppercase">Subtotal</span>
                                <p className="font-bold text-slate-800 dark:text-slate-200 mt-0.5">₹{(createdGRNData.subtotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                            </div>
                            {createdGRNData.taxRate > 0 && (
                                <div>
                                    <span className="text-[10px] font-bold text-slate-400 uppercase">GST ({createdGRNData.taxRate}%)</span>
                                    <p className="font-bold text-indigo-600 dark:text-indigo-400 mt-0.5">+ ₹{(createdGRNData.taxAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                                </div>
                            )}
                            {createdGRNData.transportationCharges > 0 && (
                                <div>
                                    <span className="text-[10px] font-bold text-blue-500 uppercase">🚚 Transport</span>
                                    <p className="font-bold text-blue-600 dark:text-blue-400 mt-0.5">
                                        + ₹{(createdGRNData.transportationCharges || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        {createdGRNData.isTransportationTaxable && (
                                            <span className="text-[9.5px] font-semibold text-blue-700 dark:text-blue-300 ml-1">(+GST)</span>
                                        )}
                                    </p>
                                </div>
                            )}
                            {createdGRNData.packingCharges > 0 && (
                                <div>
                                    <span className="text-[10px] font-bold text-amber-500 uppercase">📦 Packing</span>
                                    <p className="font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                                        + ₹{(createdGRNData.packingCharges || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                                        {createdGRNData.isPackingTaxable && (
                                            <span className="text-[9.5px] font-semibold text-amber-700 dark:text-amber-300 ml-1">(+GST)</span>
                                        )}
                                    </p>
                                </div>
                            )}
                            <div>
                                <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase">Grand Total</span>
                                <p className="font-extrabold text-emerald-600 dark:text-emerald-400 mt-0.5">₹{createdGRNData.totalAmount?.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</p>
                            </div>
                        </div>

                        {/* Items Table with Descriptions */}
                        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                            <div className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 font-bold text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                                <Layers size={13} className="text-indigo-600" />
                                <span>Materials Received & Inspected</span>
                            </div>
                            <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                                {createdGRNData.items?.map((item: any, idx: number) => {
                                    const disp = resolveGrnLineItemDisplay(item);
                                    return (
                                        <div key={idx} className="p-3 flex items-start justify-between gap-3 hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                                            <div className="flex-1">
                                                <div className="font-bold text-slate-900 dark:text-slate-100">{item.materialName}</div>
                                                {item.description && (
                                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-medium italic">
                                                        📝 {item.description}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="text-right whitespace-nowrap">
                                                <span className="font-bold text-slate-800 dark:text-slate-200">
                                                    {disp.displayQty} {disp.displayUnit}
                                                    {disp.hasSecondaryUnit && (
                                                        <span className="text-[11px] text-indigo-600 font-semibold ml-1">
                                                            (≈ {disp.isSecondary ? `${disp.baseQty} ${disp.baseUnit}` : `${disp.secondaryQty} ${disp.secondaryUnit}`})
                                                        </span>
                                                    )}
                                                </span>
                                                {disp.displayRate > 0 && (
                                                    <div className="text-[10px] text-slate-400">
                                                        @ ₹{disp.displayRate} / {disp.displayUnit} = ₹{disp.lineAmount.toFixed(2)}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Photos & Document Previews */}
                        {(createdGRNData.photos?.length > 0 || createdGRNData.pdfName) && (
                            <div className="bg-slate-50 dark:bg-slate-800/40 p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                                <div className="font-bold text-slate-700 dark:text-slate-300 text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                                    <Camera size={13} className="text-indigo-600" />
                                    <span>Uploaded Invoice Photos & Documents</span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2.5">
                                    {/* Photos Thumbnails */}
                                    {createdGRNData.photos?.map((photoUrl: string, idx: number) => (
                                        <div 
                                            key={idx} 
                                            onClick={() => setZoomPhotoUrl(photoUrl)}
                                            className="relative group w-16 h-16 rounded-lg overflow-hidden border border-slate-300 dark:border-slate-700 bg-black cursor-pointer shadow-xs"
                                        >
                                            <img src={photoUrl} alt={`Invoice photo ${idx + 1}`} className="w-full h-full object-cover group-hover:scale-110 transition-transform" />
                                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                                                <ZoomIn size={14} />
                                            </div>
                                        </div>
                                    ))}

                                    {/* PDF Attachment Badge */}
                                    {createdGRNData.pdfName && (
                                        <div className="flex items-center gap-2 px-3 py-2 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 rounded-lg font-bold">
                                            <FileText size={16} className="text-indigo-600" />
                                            <span className="truncate max-w-[200px]">{createdGRNData.pdfName}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Actions Footer */}
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 flex-shrink-0">
                        <button
                            type="button"
                            onClick={() => setCreatedGRNData(null)}
                            className="px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                        >
                            <RotateCcw size={13} />
                            <span>Create Another GRN</span>
                        </button>

                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => generateFrontendGrnPDF({ grn: createdGRNData, companyInfo })}
                                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
                            >
                                <Download size={14} />
                                <span>Download GRN PDF</span>
                            </button>

                            <button
                                type="button"
                                onClick={onClose}
                                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer"
                            >
                                Done
                            </button>
                        </div>
                    </div>

                    {/* Lightbox Photo Zoom Modal */}
                    {zoomPhotoUrl && (
                        <div 
                            onClick={() => setZoomPhotoUrl(null)}
                            className="fixed inset-0 z-[300] bg-black/90 flex items-center justify-center p-4 cursor-zoom-out animate-in fade-in duration-150"
                        >
                            <div className="relative max-w-4xl max-h-[90vh]">
                                <img src={zoomPhotoUrl} alt="Enlarged invoice" className="max-w-full max-h-[85vh] rounded-lg shadow-2xl object-contain" />
                                <button
                                    onClick={() => setZoomPhotoUrl(null)}
                                    className="absolute -top-3 -right-3 w-8 h-8 bg-white text-slate-900 rounded-full flex items-center justify-center shadow-lg font-bold cursor-pointer"
                                >
                                    <X size={16} />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="fixed inset-0 z-[150] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-full sm:max-w-[96vw] xl:max-w-7xl 2xl:max-w-[1550px] max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden animate-in zoom-in-95 duration-200">
                
                {/* Clean Modern Gradient Header */}
                <div className="px-6 py-4 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 text-slate-900 dark:text-slate-100 flex flex-wrap justify-between items-center gap-3 shrink-0 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-3 min-w-0">
                        <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
                            <Upload className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2 truncate">
                                <span className="truncate">{isEditing ? `Edit ${theme.title}` : `New ${theme.title}`}</span>
                                <span className="bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700 text-[10px] uppercase font-black px-2 py-0.5 rounded-md shrink-0">
                                    {grnType.toUpperCase()}
                                </span>
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                Inward goods receipt note, QC inspection tracking, and stock updates
                            </p>
                        </div>
                    </div>

                    {!isEditing && (
                        <div className="flex items-center gap-1 bg-white/80 dark:bg-slate-800/80 p-1 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-2xs overflow-x-auto max-w-full custom-scrollbar">
                            {[
                                { id: 'rm', label: 'RM', fullLabel: 'Raw Material (RM)', activeClass: 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs' },
                                { id: 'bo', label: 'BO', fullLabel: 'Bought Out (BO)', activeClass: 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs' },
                                { id: 'consumable', label: 'Consumable', fullLabel: 'Consumable', activeClass: 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs' },
                                { id: 'inhouse', label: 'FG', fullLabel: 'Finished Goods (FG)', activeClass: 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-xs' },
                            ].map((t) => (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => handleSwitchType(t.id)}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap active:scale-95 ${
                                        grnType === t.id
                                            ? t.activeClass
                                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-700/60'
                                    }`}
                                >
                                    <span className="hidden sm:inline">{t.fullLabel}</span>
                                    <span className="sm:hidden">{t.label}</span>
                                </button>
                            ))}
                        </div>
                    )}

                    <button
                        onClick={onClose}
                        className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-95 ml-auto sm:ml-0"
                        title="Close"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Form Body with Scrollable Content and Sticky Bottom Action Footer */}
                <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
                    
                    {/* Scrollable Content Area */}
                    <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3.5">
                    
                    {/* Visual Error Summary Alert Banner */}
                    {Object.keys(formErrors).length > 0 && (
                        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/80 rounded-xl flex items-center justify-between gap-2.5 text-rose-800 dark:text-rose-300 animate-in fade-in duration-150 shadow-2xs">
                            <div className="flex items-center gap-2">
                                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                                <span className="text-xs font-bold">
                                    Please fill in the highlighted compulsory field{Object.keys(formErrors).length > 1 ? 's' : ''} before submitting.
                                </span>
                            </div>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-200 dark:bg-rose-900 text-rose-900 dark:text-rose-200">
                                {Object.keys(formErrors).length} required
                            </span>
                        </div>
                    )}

                    {/* Section 1: Receipt Header & PO Linkage */}
                    <div className="bg-slate-50 dark:bg-slate-800/40 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/60">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            
                            {/* GRN Number */}
                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                    GRN Number
                                </label>
                                <input
                                    type="text"
                                    value={grnNumber}
                                    readOnly
                                    className="w-full h-9 px-2.5 bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 font-mono text-xs font-semibold cursor-not-allowed select-all"
                                />
                            </div>

                            {/* Receipt Date */}
                            <div data-has-error={!!formErrors.date}>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                    <span>Receipt Date <span className="text-red-500">*</span></span>
                                    {formErrors.date && <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">Required</span>}
                                </label>
                                <input
                                    type="date"
                                    value={date}
                                    onChange={(e) => {
                                        setDate(e.target.value);
                                        if (e.target.value) clearError('date');
                                    }}
                                    className={`w-full h-9 px-2.5 bg-white dark:bg-slate-900 border rounded-xl text-xs font-medium focus:ring-2 cursor-pointer transition-all ${
                                        formErrors.date
                                            ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/30 ring-1 ring-rose-400 focus:ring-rose-500 text-rose-900 dark:text-rose-100'
                                            : 'border-slate-300 dark:border-slate-700 focus:ring-indigo-500 text-slate-900 dark:text-slate-100'
                                    }`}
                                />
                            </div>

                            {/* Supplier for RM, BO, Consumable */}
                            {grnType !== 'inhouse' && grnType !== 'fg' && (
                                <div className="sm:col-span-2 lg:col-span-1" data-has-error={!!formErrors.supplier}>
                                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                        <span>Supplier / Vendor <span className="text-red-500">*</span></span>
                                        {formErrors.supplier && <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">Required</span>}
                                    </label>
                                    <SearchableSelect
                                        options={safeVendors.map(vendor => ({
                                            value: vendor._id,
                                            label: `${vendor.name || 'Unnamed'} ${vendor.code ? `(${vendor.code})` : ''}`
                                        }))}
                                        value={typeof supplier === 'object' ? (supplier as any)._id : supplier || ''}
                                        hasError={!!formErrors.supplier}
                                        onChange={(val: any) => {
                                            setSupplier(val);
                                            setSelectedPO('');
                                            setPoReference('');
                                            setPoLinkedNotice(null);
                                            if (val) clearError('supplier');
                                        }}
                                        placeholder="Select Vendor..."
                                        dropdownPosition="auto"
                                    />
                                </div>
                            )}

                            {/* For FG / InHouse GRN: All Toggles Inline in GRN Number & Date Row + Collapsible MRP Linked FG Preview */}
                            {(grnType === 'inhouse' || grnType === 'fg') && (
                                <>
                                    {/* Inline Toggles Strip (sits in the same row as GRN Number & Receipt Date) */}
                                    <div className="col-span-1 sm:col-span-2 lg:col-span-2 flex flex-col justify-end">
                                        <span className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                            Options
                                        </span>
                                        <div className="min-h-9 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-1.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-300 dark:border-slate-700">
                                            {/* MRP Compulsory Toggle */}
                                            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                    MRP
                                                </span>
                                                <div className="relative inline-flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={isMrpRequired}
                                                        onChange={(e) => {
                                                            const checked = e.target.checked;
                                                            setIsMrpRequired(checked);
                                                            if (!checked) {
                                                                setMrpPlan('');
                                                                setMrpNumber('');
                                                                setShowMrpPreviewList(false);
                                                                clearError('mrpPlan');
                                                            }
                                                        }}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-8 h-4.5 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all dark:border-slate-600 peer-checked:bg-purple-600"></div>
                                                </div>
                                                <span className={`text-[11px] font-semibold whitespace-nowrap ${isMrpRequired ? 'text-purple-700 dark:text-purple-300' : 'text-slate-500 dark:text-slate-400'}`}>
                                                    {isMrpRequired ? 'Required' : 'Direct'}
                                                </span>
                                            </label>

                                            <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700" />

                                            {/* QC Check Required Toggle */}
                                            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                                                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                    QC
                                                </span>
                                                <div className="relative inline-flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={qcRequired}
                                                        onChange={(e) => setQcRequired(e.target.checked)}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-8 h-4.5 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all dark:border-slate-600 peer-checked:bg-indigo-600"></div>
                                                </div>
                                                <span className={`text-[11px] font-semibold whitespace-nowrap ${qcRequired ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400'}`}>
                                                    {qcRequired ? 'Pending' : 'Direct'}
                                                </span>
                                            </label>

                                            <div className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-700" />

                                            {/* Opt-In Consume WIP Materials Toggle (Default: OFF) */}
                                            <label
                                                className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                                                title={consumeWipMaterials ? 'ON: Child BOM materials will be deducted from Shopfloor WIP' : 'OFF (Default): RM / BO / Sub-Assemblies will NOT be deducted from Shopfloor WIP'}
                                            >
                                                <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                                    Consume WIP
                                                </span>
                                                <div className="relative inline-flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        checked={consumeWipMaterials}
                                                        onChange={(e) => setConsumeWipMaterials(e.target.checked)}
                                                        className="sr-only peer"
                                                    />
                                                    <div className="w-8 h-4.5 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-3.5 after:w-3.5 after:transition-all dark:border-slate-600 peer-checked:bg-amber-600"></div>
                                                </div>
                                                <span className={`text-[11px] font-semibold whitespace-nowrap ${consumeWipMaterials ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                                    {consumeWipMaterials ? 'ON' : 'OFF'}
                                                </span>
                                            </label>
                                        </div>
                                    </div>

                                    {/* Open Production MRP Plan Dropdown - Shown ONLY if MRP is Compulsory */}
                                    {isMrpRequired && (
                                        <div className="col-span-1 sm:col-span-2 lg:col-span-4 p-3 bg-purple-50/70 dark:bg-purple-950/40 rounded-xl border border-purple-200 dark:border-purple-800/80 space-y-2.5" data-has-error={!!formErrors.mrpPlan}>
                                            <div>
                                                <label className="block text-[11px] font-bold text-purple-900 dark:text-purple-300 mb-1 flex items-center justify-between">
                                                    <span>Open Production MRP Plan <span className="text-red-500">*</span></span>
                                                    {formErrors.mrpPlan ? (
                                                        <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">{formErrors.mrpPlan}</span>
                                                    ) : (
                                                        <span className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold">({openMrpPlans.length} Open MRP{openMrpPlans.length !== 1 ? 's' : ''})</span>
                                                    )}
                                                </label>
                                                <select
                                                    value={mrpPlan}
                                                    onChange={(e) => {
                                                        handleSelectMRPPlan(e.target.value);
                                                        setShowMrpPreviewList(false);
                                                        if (e.target.value) clearError('mrpPlan');
                                                    }}
                                                    className={`w-full h-9 px-2.5 border rounded-xl text-xs font-bold focus:ring-2 cursor-pointer truncate transition-all ${
                                                        formErrors.mrpPlan
                                                            ? 'border-rose-500 bg-rose-50/60 dark:bg-rose-950/40 text-rose-950 dark:text-rose-100 ring-1 ring-rose-400 focus:ring-rose-500'
                                                            : 'bg-white dark:bg-slate-900 border-purple-300 dark:border-purple-800 text-purple-950 dark:text-purple-200 focus:ring-purple-500'
                                                    }`}
                                                >
                                                    <option value="">-- Select Open Purchase MRP Plan * --</option>
                                                    {openMrpPlans.map(plan => {
                                                        const itemCount = plan.fgItems?.length || plan.items?.length || 0;
                                                        return (
                                                            <option key={plan._id} value={plan._id}>
                                                                {formatMrpDisplay(plan) || plan.mrpNumber} {plan.customerName ? `— ${plan.customerName}` : ''} ({itemCount} FG items) [{plan.status || 'Planned'}]
                                                            </option>
                                                        );
                                                    })}
                                                </select>
                                            </div>

                                            {/* Linked MRP FG Items Preview (Hidden by default — expands only when user clicks Show) */}
                                            {selectedMrpPlanObj && Array.isArray(selectedMrpPlanObj.fgItems || selectedMrpPlanObj.items) && (selectedMrpPlanObj.fgItems || selectedMrpPlanObj.items).length > 0 && (
                                                <div className="bg-white dark:bg-slate-900 rounded-xl border border-purple-200/80 dark:border-purple-800/60 overflow-hidden">
                                                    <div className={`px-3 py-2 bg-purple-100/60 dark:bg-purple-950/60 flex items-center justify-between gap-2 text-[11px] ${showMrpPreviewList ? 'border-b border-purple-200/70 dark:border-purple-800/60' : ''}`}>
                                                        <span className="font-black text-purple-900 dark:text-purple-200 uppercase tracking-wider truncate">
                                                            {formatMrpDisplay(selectedMrpPlanObj) || `MRP #${selectedMrpPlanObj.mrpNumber}`} — Attached FG Items ({(selectedMrpPlanObj.fgItems || selectedMrpPlanObj.items).length})
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowMrpPreviewList((prev) => !prev)}
                                                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-purple-600 hover:bg-purple-700 text-white transition-colors cursor-pointer shrink-0"
                                                        >
                                                            <Eye size={12} />
                                                            <span>{showMrpPreviewList ? 'Hide' : 'Show'}</span>
                                                            <ChevronDown size={12} className={`transition-transform duration-150 ${showMrpPreviewList ? 'rotate-180' : ''}`} />
                                                        </button>
                                                    </div>
                                                    {showMrpPreviewList && (
                                                        <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                                                            {(selectedMrpPlanObj.fgItems || selectedMrpPlanObj.items).map((mrpItem: any, mIdx: number) => {
                                                                const fgObj = mrpItem.fgItem || mrpItem.product || mrpItem.finishedGood;
                                                                const fgId = String(typeof fgObj === 'object' && fgObj !== null ? fgObj._id : (fgObj || mrpItem.material || mrpItem._id || ''));
                                                                const fgName = typeof fgObj === 'object' && fgObj !== null ? (fgObj.name || fgObj.fgItemName) : (mrpItem.fgItemName || mrpItem.productName || mrpItem.name || 'FG Item');
                                                                const fgDesc = mrpItem.description || (typeof fgObj === 'object' ? (fgObj.descriptions || fgObj.description) : '') || '';
                                                                const unit = mrpItem.unit || (typeof fgObj === 'object' ? fgObj?.unit : 'PCS') || 'PCS';
                                                                const plannedQty = Number(mrpItem.quantity) || Number(mrpItem.plannedQuantity) || 0;
                                                                const receivedQty = Number(mrpItem.receivedQuantity) || 0;
                                                                const pendingQty = mrpItem.pendingQuantity !== undefined ? Number(mrpItem.pendingQuantity) : Math.max(0, plannedQty - receivedQty);
                                                                const alreadyAdded = materialEntries.some(
                                                                    (e) =>
                                                                        (fgId && String(e.material) === fgId) ||
                                                                        (fgName && e.materialName && e.materialName.trim().toLowerCase() === fgName.trim().toLowerCase())
                                                                );

                                                                return (
                                                                    <div key={`${fgId || mIdx}`} className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                                                        <div className="min-w-0 flex-1">
                                                                            <div className="font-bold text-slate-900 dark:text-white truncate">{fgName}</div>
                                                                            {fgDesc && (
                                                                                <div className="text-[11px] text-slate-500 italic line-clamp-1">{fgDesc}</div>
                                                                            )}
                                                                        </div>
                                                                        <div className="flex items-center gap-2.5 shrink-0 font-mono text-[11px]">
                                                                            <span className="text-slate-600 dark:text-slate-300" title="Planned Quantity">
                                                                                Plan: <strong>{plannedQty}</strong> {unit}
                                                                            </span>
                                                                            <span className="text-emerald-600 dark:text-emerald-400" title="Already Received">
                                                                                Rec: <strong>{receivedQty}</strong>
                                                                            </span>
                                                                            <span className="text-amber-600 dark:text-amber-400" title="Pending Quantity">
                                                                                Pend: <strong>{pendingQty}</strong>
                                                                            </span>
                                                                            {alreadyAdded ? (
                                                                                <span className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                                                                                    ✓ Added
                                                                                </span>
                                                                            ) : (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => handleAddSingleMrpFgItem(mrpItem)}
                                                                                    className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-purple-600 hover:bg-purple-700 text-white transition-colors cursor-pointer"
                                                                                    title={`Add ${fgName} to GRN items`}
                                                                                >
                                                                                    + Add
                                                                                </button>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}

                            {/* Outward PO Selector with Auto-Fetch Toggle (Default: OFF) & Pick Items Button */}
                            {type !== 'inhouse' && type !== 'fg' && supplier && (
                                <div className="sm:col-span-2 lg:col-span-1 space-y-1">
                                    <div className="flex items-center justify-between">
                                        <label className="text-[11px] font-bold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
                                            <span>Link Outward PO</span>
                                            <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold">({vendorActivePOs.length} Open)</span>
                                        </label>

                                        {/* Toggle Switch: Auto-fetch all PO items (Default: OFF) */}
                                        <label className="inline-flex items-center gap-1.5 cursor-pointer select-none group" title={autoFetchAllPOItems ? "All items from PO will be automatically added" : "Choose specific items to receive via Item Picker (Default)"}>
                                            <span className={`text-[10px] font-bold transition-colors ${autoFetchAllPOItems ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                                Auto-fetch all
                                            </span>
                                            <div className="relative">
                                                <input 
                                                    type="checkbox" 
                                                    checked={autoFetchAllPOItems} 
                                                    onChange={(e) => handleToggleAutoFetch(e.target.checked)} 
                                                    className="sr-only peer" 
                                                />
                                                <div className="w-7 h-4 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all dark:border-slate-600 peer-checked:bg-indigo-600"></div>
                                            </div>
                                        </label>
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                        <select
                                            value={selectedPO}
                                            onChange={(e) => handleSelectPO(e.target.value)}
                                            className="w-full h-9 px-2.5 bg-indigo-50/70 dark:bg-indigo-950/50 border border-indigo-300 dark:border-indigo-800 rounded-xl text-xs font-bold text-indigo-950 dark:text-indigo-200 focus:ring-2 focus:ring-indigo-500 cursor-pointer truncate"
                                        >
                                            <option value="">-- Direct / No PO Link --</option>
                                            {vendorActivePOs.map(po => {
                                                const poDate = po.date ? new Date(po.date).toLocaleDateString('en-GB') : '';
                                                return (
                                                    <option key={po._id} value={po._id}>
                                                        PO #{po.poNumber} ({poDate}) - {po.status || 'Active'}
                                                    </option>
                                                );
                                            })}
                                        </select>

                                        {/* Pick Items button if PO selected and autoFetch is OFF */}
                                        {selectedPO && !autoFetchAllPOItems && (
                                            <button
                                                type="button"
                                                onClick={handleOpenPoItemPicker}
                                                className="shrink-0 h-9 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                                                title="Open Item Picker to select which items from this PO to receive"
                                            >
                                                <ListFilter size={13} />
                                                <span className="hidden sm:inline">Pick Items</span>
                                            </button>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* PO Number */}
                            {type !== 'inhouse' && type !== 'fg' && (
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between">
                                        <span>PO Number</span>
                                        {selectedPO && <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold">Linked</span>}
                                    </label>
                                    <input
                                        type="text"
                                        value={poNumber}
                                        onChange={(e) => {
                                            setPoNumber(e.target.value);
                                            setPoReference(e.target.value);
                                        }}
                                        readOnly={!!selectedPO}
                                        placeholder={selectedPO ? "From selected PO" : "Direct / Offline PO"}
                                        className={`w-full h-9 px-2.5 border rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500 ${
                                            selectedPO 
                                                ? 'bg-indigo-50/50 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800 text-indigo-950 dark:text-indigo-200 font-semibold cursor-not-allowed'
                                                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700'
                                        }`}
                                    />
                                </div>
                            )}

                            {/* Invoice Number */}
                            {type !== 'inhouse' && type !== 'fg' && (
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                                        Invoice Number
                                    </label>
                                    <input
                                        type="text"
                                        value={invoiceNumber}
                                        onChange={(e) => {
                                            setInvoiceNumber(e.target.value);
                                            if (!poNumber) setPoReference(e.target.value);
                                        }}
                                        placeholder="e.g. INV-2024-001"
                                        className="w-full h-9 px-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-medium focus:ring-2 focus:ring-indigo-500"
                                    />
                                </div>
                            )}

                            {/* Quality Check (QC Required) Toggle Bar for RM/BO */}
                            {type !== 'inhouse' && type !== 'fg' && (
                                <div className="col-span-1 sm:col-span-2 lg:col-span-4 flex items-center justify-between p-2.5 sm:p-3 bg-indigo-50/70 dark:bg-slate-800/80 rounded-xl border border-indigo-200 dark:border-slate-700 mt-1">
                                    <div className="flex items-center gap-2.5">
                                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-sm shrink-0 ${qcRequired ? 'bg-indigo-600 text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'}`}>
                                            <ShieldCheck className="w-4 h-4" />
                                        </div>
                                        <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                                            <span>Quality Check (QC) Required</span>
                                            <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold uppercase ${qcRequired ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800' : 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300'}`}>
                                                {qcRequired ? 'Send to Incoming QC' : 'Direct Inward'}
                                            </span>
                                        </div>
                                    </div>
                                    <label className="relative inline-flex items-center cursor-pointer shrink-0 ml-2">
                                        <input 
                                            type="checkbox" 
                                            checked={qcRequired} 
                                            onChange={(e) => setQcRequired(e.target.checked)} 
                                            className="sr-only peer" 
                                        />
                                        <div className="w-10 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-slate-600 peer-checked:bg-indigo-600"></div>
                                    </label>
                                </div>
                            )}
                        </div>

                        {/* PO Auto-link Notice */}
                        {poLinkedNotice && (
                            <div className="mt-2.5 flex items-center gap-1.5 text-xs text-emerald-800 dark:text-emerald-300 font-semibold bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800">
                                <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{poLinkedNotice}</span>
                            </div>
                        )}
                    </div>

                    {/* Compact Single-Bar Attachment Toolbar with Client-Side Compression */}
                    {type !== 'inhouse' && type !== 'fg' && (
                        <div className="bg-white dark:bg-slate-900 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1 shrink-0">
                                    <Paperclip className="w-3.5 h-3.5 text-indigo-600" />
                                    Attach (Auto-Compressed):
                                </span>

                                {/* Camera Button */}
                                <button
                                    type="button"
                                    onClick={() => docCameraInputRef.current?.click()}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 rounded-lg font-bold text-indigo-700 dark:text-indigo-300 transition-colors cursor-pointer"
                                    title="Open camera to photograph invoice / material"
                                >
                                    <Camera className="w-3.5 h-3.5 text-indigo-600" />
                                    Camera
                                </button>

                                {/* Gallery / Photo Button */}
                                <button
                                    type="button"
                                    onClick={() => galleryInputRef.current?.click()}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-lg font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                    <Image className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                                    Photos
                                </button>

                                {/* File / PDF Button */}
                                <button
                                    type="button"
                                    onClick={() => docFileInputRef.current?.click()}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-lg font-semibold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                    <FileText className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                                    Invoice File
                                </button>

                                {isCompressing && (
                                    <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-bold animate-pulse">
                                        ⚡ Compressing images...
                                    </span>
                                )}

                                {/* Hidden file inputs */}
                                <input
                                    ref={docCameraInputRef}
                                    type="file"
                                    accept="image/*"
                                    capture="environment"
                                    className="hidden"
                                    onChange={(e) => {
                                        if (e.target.files?.[0]) {
                                            handlePhotoSelection(e.target.files);
                                        }
                                    }}
                                />
                                <input
                                    ref={docFileInputRef}
                                    type="file"
                                    accept="application/pdf,image/*"
                                    className="hidden"
                                    onChange={(e) => {
                                        if (e.target.files?.[0]) {
                                            handleInvoiceDocSelection(e.target.files[0]);
                                        }
                                    }}
                                />
                                <input
                                    ref={galleryInputRef}
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="hidden"
                                    onChange={(e) => {
                                        if (e.target.files?.length) {
                                            handlePhotoSelection(e.target.files);
                                        }
                                    }}
                                />
                            </div>

                            {/* Active Attachments Badges */}
                            <div className="flex flex-wrap items-center gap-2">
                                {/* Attached PDF/Invoice Pill */}
                                {pdfFile && (
                                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg font-semibold text-[11px]">
                                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                        <span className="truncate max-w-[140px] sm:max-w-[200px]">{pdfFile.name}</span>
                                        <button
                                            type="button"
                                            onClick={() => setPdfFile(null)}
                                            className="text-emerald-700 hover:text-red-600 transition-colors ml-0.5 cursor-pointer"
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    </div>
                                )}

                                {/* Attached Photos Count & Mini Previews */}
                                {photoFiles.length > 0 && (
                                    <div className="flex items-center gap-1.5">
                                        <div className="flex -space-x-1.5 overflow-hidden">
                                            {photoFiles.slice(0, 3).map((file, idx) => (
                                                <img
                                                    key={idx}
                                                    src={URL.createObjectURL(file)}
                                                    alt="thumb"
                                                    className="w-6 h-6 rounded-md object-cover border border-white dark:border-slate-800 ring-1 ring-slate-200 shadow-2xs"
                                                />
                                            ))}
                                        </div>
                                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700">
                                            {photoFiles.length} compressed photo{photoFiles.length > 1 ? 's' : ''}
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setPhotoFiles([])}
                                            className="text-slate-400 hover:text-red-600 transition-colors p-0.5 cursor-pointer"
                                            title="Clear photos"
                                        >
                                            <X className="w-3 h-3" />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Items Section with Upward-Opening Dropdown & Descriptions */}
                    <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
                        
                        {/* Section Header */}
                        <div className="px-3 sm:px-4 py-2 sm:py-2.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                                <Layers className="w-4 h-4 text-indigo-600 shrink-0" />
                                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200 truncate">
                                    <span>Item Details</span>
                                    <span className="hidden sm:inline"> & Descriptions</span>
                                </h3>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
                                    {materialEntries.length} <span className="hidden sm:inline">Item(s)</span>
                                </span>
                            </div>
                            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                                {selectedPO && !autoFetchAllPOItems && (
                                    <button
                                        type="button"
                                        onClick={handleOpenPoItemPicker}
                                        className="p-1.5 sm:px-3 sm:py-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                                        title="Pick specific items from the linked PO"
                                    >
                                        <ListFilter className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                        <span className="hidden sm:inline">Pick from PO</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => handleOpenQuickMasterModal()}
                                    className="p-1.5 sm:px-3 sm:py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1.5"
                                    title="Item not in master? Click to register a new master item on the fly"
                                    aria-label="Add New Master Item"
                                >
                                    <PackagePlus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                    <span className="hidden sm:inline">+ Add New Master Item</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleAddMaterial()}
                                    className="p-1.5 sm:px-3 sm:py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold shadow-xs transition-colors cursor-pointer flex items-center gap-1"
                                    title="Add Row"
                                    aria-label="Add Row"
                                >
                                    <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                                    <span className="hidden sm:inline">Add Row</span>
                                </button>
                            </div>
                        </div>

                        {/* Desktop View: Fixed-Column Responsive Table with Strict Item Width Lock */}
                        <div className="hidden md:block overflow-x-auto min-h-[220px] custom-scrollbar">
                            <table className="w-full min-w-[1080px] text-left border-collapse table-fixed">
                                <thead>
                                    <tr className="bg-slate-100/75 dark:bg-slate-800/60 text-slate-600 dark:text-slate-400 text-[11px] font-bold uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                                        <th className="py-2.5 px-2.5 w-11 text-center">#</th>
                                        <th className="py-2.5 px-3 w-[28%] min-w-[280px]">{theme.itemLabel} & Description <span className="text-red-500">*</span></th>
                                        <th className="py-2.5 px-2.5 w-28 text-center">HSN/SAC</th>
                                        <th className="py-2.5 px-2.5 w-32 text-center">Unit & Stock</th>
                                        <th className="py-2.5 px-2.5 w-36">Qty Received <span className="text-red-500">*</span></th>
                                        <th className="py-2.5 px-2.5 w-32">Rate (₹ / Unit)</th>
                                        {isCommercialGRN && (
                                            <th className="py-2.5 px-2.5 w-24 text-center">GST (%)</th>
                                        )}
                                        <th className="py-2.5 px-3 w-32 text-right whitespace-nowrap">Total (₹)</th>
                                        <th className="py-2.5 px-2 w-16 text-center">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                                    {materialEntries.map((entry, index) => {
                                        const isSecSelected = Boolean(entry.hasSecondaryUnit && (entry.rateUnit === 'secondary' || entry.selectedUnit === entry.secondaryUnit));
                                        const rowTotal = getItemRowTotal(entry);
                                        const activeUnit = isSecSelected ? (entry.secondaryUnit || '') : (entry.unit || 'PCS');
                                        const activeQty = isSecSelected ? (Number(entry.secondaryQuantity) || 0) : (Number(entry.quantity) || 0);
                                        const hasMaterialError = !!formErrors[`item_${index}_material`];
                                        const hasQuantityError = !!formErrors[`item_${index}_quantity`];

                                        return (
                                            <tr key={index} className="hover:bg-indigo-50/30 dark:hover:bg-indigo-950/20 transition-colors">
                                                <td className="py-2 px-2.5 text-center text-slate-400 font-bold align-top pt-3.5">
                                                    {index + 1}
                                                </td>
                                                <td
                                                    className="py-2 px-3 max-w-0 overflow-hidden align-top"
                                                    data-has-error={hasMaterialError}
                                                    title={entry.materialName ? `${entry.materialName}${entry.description ? ` — ${entry.description}` : ''}` : undefined}
                                                >
                                                    <div className="flex items-center gap-1.5 min-w-0 w-full">
                                                        <div className="flex-1 min-w-0 overflow-hidden">
                                                            <SearchableSelect
                                                                options={materialOptions}
                                                                value={entry.material}
                                                                displayLabel={entry.materialName || undefined}
                                                                allowCustom={true}
                                                                onCreateCustom={(typedQuery) => handleOpenQuickMasterModal(typedQuery, index)}
                                                                hasError={hasMaterialError}
                                                                onChange={(val: any) => {
                                                                    handleMaterialChange(index, 'material', val);
                                                                    if (val) clearError(`item_${index}_material`);
                                                                }}
                                                                placeholder={`Search ${theme.itemLabel}...`}
                                                                dropdownPosition="auto"
                                                            />
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenQuickMasterModal('', index)}
                                                            className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60 rounded-lg border border-emerald-200 dark:border-emerald-800 transition-colors shrink-0 cursor-pointer"
                                                            title="Add new item to Master"
                                                        >
                                                            <PackagePlus size={14} />
                                                        </button>
                                                    </div>
                                                    {hasMaterialError && (
                                                        <div className="text-[10px] text-rose-600 dark:text-rose-400 font-bold mt-0.5 flex items-center gap-1">
                                                            <span>⚠️</span>
                                                            <span className="truncate">{formErrors[`item_${index}_material`]}</span>
                                                        </div>
                                                    )}
                                                    {entry.description && !hasMaterialError && (
                                                        <div className="text-[11px] text-slate-500 dark:text-slate-400 italic line-clamp-2 mt-1 break-words leading-snug" title={entry.description}>
                                                            {entry.description}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-2 px-2.5 w-28 lg:w-32 shrink-0">
                                                    <input
                                                        type="text"
                                                        value={entry.hsnCode || ''}
                                                        onChange={(e) => handleMaterialChange(index, 'hsnCode', e.target.value)}
                                                        placeholder="HSN Code"
                                                        className="w-full h-9 px-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-mono text-center focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-200"
                                                    />
                                                </td>

                                                {/* Column 4: Unit & Stock (Swapped to come before Qty Received) */}
                                                <td className="py-2 px-3 w-32 lg:w-36 text-center shrink-0">
                                                    <div className="flex flex-col items-center gap-1">
                                                        {entry.hasSecondaryUnit && entry.secondaryUnit ? (
                                                            <div className="w-full space-y-1">
                                                                <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleUnitToggle(index, 'primary')}
                                                                        className={`flex-1 py-1 px-1 rounded-lg text-[10.5px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                            entry.rateUnit !== 'secondary'
                                                                                ? 'bg-indigo-600 text-white shadow-xs'
                                                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                                        }`}
                                                                        title={`Receive and Rate in Base Unit: ${entry.unit}`}
                                                                    >
                                                                        {entry.unit}
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleUnitToggle(index, 'secondary')}
                                                                        className={`flex-1 py-1 px-1 rounded-lg text-[10.5px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                            entry.rateUnit === 'secondary'
                                                                                ? 'bg-purple-600 text-white shadow-xs'
                                                                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                                        }`}
                                                                        title={`Receive and Rate in Secondary Unit: ${entry.secondaryUnit}`}
                                                                    >
                                                                        {entry.secondaryUnit}
                                                                    </button>
                                                                </div>
                                                                <div className="text-[9.5px] font-bold text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                                                                    1 {entry.unit} = {entry.conversionFactor} {entry.secondaryUnit}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <span className="inline-block px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-lg text-[11px] font-bold border border-slate-200 dark:border-slate-700">
                                                                {entry.unit || 'PCS'}
                                                            </span>
                                                        )}
                                                        {entry.material && (
                                                            <div className="text-[9.5px] text-slate-400 mt-0.5" title="Live Stock in Store">
                                                                Stock: {entry.currentStock || 0} {entry.unit}
                                                                {entry.hasSecondaryUnit && entry.secondaryUnit && (
                                                                    <div>({(Number(entry.secondaryCurrentStock) || 0).toFixed(2)} {entry.secondaryUnit})</div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Column 5: Single Adaptive Quantity Received */}
                                                <td className="py-2 px-3 w-36 lg:w-40 shrink-0" data-has-error={hasQuantityError}>
                                                    <div className="space-y-1">
                                                        <div className="flex items-center gap-1.5">
                                                            <input
                                                                type="number"
                                                                min="0.0001"
                                                                step="any"
                                                                value={
                                                                    (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit
                                                                        ? entry.secondaryQuantity
                                                                        : entry.quantity) || ''
                                                                }
                                                                onChange={(e) => {
                                                                    const val = parseFloat(e.target.value) || 0;
                                                                    handleQuantityInput(index, val);
                                                                    if (val > 0) clearError(`item_${index}_quantity`);
                                                                }}
                                                                placeholder="0.00"
                                                                className={`w-full h-9 px-2.5 border rounded-xl text-xs font-bold text-center outline-none transition-all font-mono ${
                                                                    hasQuantityError
                                                                        ? 'border-rose-500 bg-rose-50/50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400 focus:ring-rose-500'
                                                                        : (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit)
                                                                            ? 'bg-white dark:bg-slate-900 border-purple-300 dark:border-purple-700 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-purple-500'
                                                                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500'
                                                                }`}
                                                            />
                                                            <span className={`px-2 py-1 rounded-lg text-[10.5px] font-mono font-bold shrink-0 border ${
                                                                (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit)
                                                                    ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                                                                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                                                            }`}>
                                                                {entry.rateUnit === 'secondary' && entry.hasSecondaryUnit ? entry.secondaryUnit : (entry.unit || 'PCS')}
                                                            </span>
                                                        </div>
                                                        {hasQuantityError && (
                                                            <div className="text-[9px] text-rose-600 dark:text-rose-400 font-bold mt-0.5 text-center">
                                                                {formErrors[`item_${index}_quantity`]}
                                                            </div>
                                                        )}

                                                        {/* Real-time Auto-Conversion Preview */}
                                                        {entry.hasSecondaryUnit && (entry.conversionFactor || 0) > 0 && (
                                                            <div className="text-[10px] font-semibold text-center whitespace-nowrap font-mono">
                                                                {entry.rateUnit === 'secondary' ? (
                                                                    <span className="text-indigo-600 dark:text-indigo-400">≈ <strong className="font-bold">{entry.quantity || 0}</strong> {entry.unit}</span>
                                                                ) : (
                                                                    <span className="text-purple-600 dark:text-purple-400">≈ <strong className="font-bold">{entry.secondaryQuantity || 0}</strong> {entry.secondaryUnit}</span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Column 6: Rate (₹ / Unit) */}
                                                <td className="py-2 px-3 w-32 lg:w-36 shrink-0">
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="any"
                                                        value={entry.rate || ''}
                                                        onChange={(e) => handleRateInput(index, parseFloat(e.target.value) || 0)}
                                                        placeholder="0.00"
                                                        className="w-full h-9 px-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500 outline-none"
                                                    />
                                                    <div className="text-[10px] text-slate-500 dark:text-slate-400 font-medium mt-0.5 truncate" title={`Rate applied per ${activeUnit}`}>
                                                        ₹ / {activeUnit}
                                                    </div>
                                                    {entry.hasSecondaryUnit && (entry.conversionFactor || 0) > 0 && (Number(entry.rate) || 0) > 0 && (
                                                        <div className="text-[9.5px] text-indigo-600 dark:text-indigo-400 font-medium truncate">
                                                            {entry.rateUnit === 'secondary' 
                                                                ? `(Eq: ₹${((entry.rate || 0) * entry.conversionFactor!).toFixed(2)} / ${entry.unit})`
                                                                : `(Eq: ₹${((entry.rate || 0) / entry.conversionFactor!).toFixed(2)} / ${entry.secondaryUnit})`
                                                            }
                                                        </div>
                                                    )}
                                                </td>
                                                {isCommercialGRN && (
                                                    <td className="py-2 px-3 w-28 lg:w-32 shrink-0">
                                                        <div className="relative">
                                                            <select
                                                                value={entry.taxRate !== undefined && entry.taxRate !== null ? Number(entry.taxRate) : Number(globalTaxRate)}
                                                                onChange={(e) => {
                                                                    if (e.target.value === 'custom') {
                                                                        const customVal = window.prompt('Enter custom GST rate (%) for this item:', String(entry.taxRate ?? globalTaxRate ?? 18));
                                                                        if (customVal !== null) {
                                                                            const parsed = Math.max(0, Math.min(100, parseFloat(customVal) || 0));
                                                                            handleMaterialChange(index, 'taxRate', parsed);
                                                                        }
                                                                        return;
                                                                    }
                                                                    const val = parseFloat(e.target.value);
                                                                    handleMaterialChange(index, 'taxRate', isNaN(val) ? 0 : val);
                                                                }}
                                                                className="w-full h-9 pl-2 pr-6 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-center text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer appearance-none"
                                                                title="Select GST Rate"
                                                            >
                                                                {[0, 5, 12, 18, 28].map(rate => (
                                                                    <option key={rate} value={rate} className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 font-medium">
                                                                        {rate === 0 ? '0% (Exempt)' : `${rate}% GST`}
                                                                    </option>
                                                                ))}
                                                                {entry.taxRate !== undefined && entry.taxRate !== null && ![0, 5, 12, 18, 28].includes(Number(entry.taxRate)) && (
                                                                    <option value={Number(entry.taxRate)} className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 font-medium">
                                                                        {entry.taxRate}% (Custom)
                                                                    </option>
                                                                )}
                                                                <option value="custom" className="text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900 font-medium">
                                                                    Custom %...
                                                                </option>
                                                            </select>
                                                            <ChevronDown size={14} className="absolute right-2 top-2.5 text-slate-400 pointer-events-none" />
                                                        </div>
                                                        <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium text-center mt-0.5 truncate" title={`Line GST Amount: ₹${getItemRowTax(entry).toFixed(2)}`}>
                                                            +₹{getItemRowTax(entry).toFixed(2)}
                                                        </div>
                                                    </td>
                                                )}
                                                <td className="py-2 px-3 w-36 lg:w-44 text-right font-mono font-bold text-slate-900 dark:text-slate-100 shrink-0 whitespace-nowrap">
                                                    <div>₹{rowTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                                    {isCommercialGRN && (
                                                        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium font-sans mt-0.5" title="Gross row total with GST">
                                                            Incl: ₹{(rowTotal + getItemRowTax(entry)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </div>
                                                    )}
                                                    {activeQty > 0 && (Number(entry.rate) || 0) > 0 && (
                                                        <div className="text-[9.5px] font-normal text-slate-400 font-sans mt-0.5">
                                                            {activeQty} {activeUnit} × ₹{entry.rate}
                                                        </div>
                                                    )}
                                                </td>
                                                <td className="py-2 px-3 w-20 text-center shrink-0">
                                                    <div className="flex items-center justify-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleAddMaterial(index)}
                                                            className="p-1 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60 rounded-lg transition-colors cursor-pointer"
                                                            title="Add new item below"
                                                        >
                                                            <Plus className="w-4 h-4" />
                                                        </button>
                                                        {materialEntries.length > 1 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveMaterial(index)}
                                                                className="p-1 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                                                                title="Delete row"
                                                            >
                                                                <Trash2 className="w-4 h-4" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile View: Touch-Friendly Compact Cards with Upward Dropdowns */}
                        <div className="block md:hidden p-3 space-y-3 bg-slate-50/70 dark:bg-slate-800/40">
                            {materialEntries.map((entry, index) => {
                                const isSecSelected = Boolean(entry.hasSecondaryUnit && (entry.rateUnit === 'secondary' || entry.selectedUnit === entry.secondaryUnit));
                                const rowTotal = getItemRowTotal(entry);
                                const activeUnit = isSecSelected ? (entry.secondaryUnit || '') : (entry.selectedUnit || entry.unit || 'Unit');
                                const activeQty = isSecSelected ? (Number(entry.secondaryQuantity) || 0) : (Number(entry.quantity) || 0);
                                const hasMaterialError = !!formErrors[`item_${index}_material`];
                                const hasQuantityError = !!formErrors[`item_${index}_quantity`];

                                return (
                                    <div key={index} className={`bg-white dark:bg-slate-900 p-3 rounded-xl border shadow-2xs space-y-2.5 transition-all ${hasMaterialError || hasQuantityError ? 'border-rose-300 dark:border-rose-800 bg-rose-50/20' : 'border-slate-200 dark:border-slate-700'}`}>
                                        
                                        {/* Card Header: Index & Actions */}
                                        <div className="flex items-center justify-between pb-1 border-b border-slate-100 dark:border-slate-800">
                                            <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-100 dark:border-indigo-800">
                                                Item #{index + 1}
                                            </span>
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => handleAddMaterial(index)}
                                                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 px-2 py-0.5 rounded-lg border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                                                    title="Add item below"
                                                >
                                                    <Plus className="w-3 h-3" />
                                                    <span>Add</span>
                                                </button>
                                                {materialEntries.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveMaterial(index)}
                                                        className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/40 p-1 rounded-lg transition-colors cursor-pointer"
                                                        title="Delete this item"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Material Selection with Description */}
                                        <div data-has-error={hasMaterialError}>
                                            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 flex items-center justify-between">
                                                <span>{theme.itemLabel} <span className="text-red-500">*</span></span>
                                                {hasMaterialError && <span className="text-rose-600 dark:text-rose-400 font-bold">{formErrors[`item_${index}_material`]}</span>}
                                            </label>
                                            <div className="flex items-center gap-1.5 min-w-0 w-full">
                                                <div className="flex-1 min-w-0 overflow-hidden">
                                                    <SearchableSelect
                                                        options={materialOptions}
                                                        value={entry.material}
                                                        displayLabel={entry.materialName || undefined}
                                                        allowCustom={true}
                                                        onCreateCustom={(typedQuery) => handleOpenQuickMasterModal(typedQuery, index)}
                                                        hasError={hasMaterialError}
                                                        onChange={(val: any) => {
                                                            handleMaterialChange(index, 'material', val);
                                                            if (val) clearError(`item_${index}_material`);
                                                        }}
                                                        placeholder={`Select ${theme.itemLabel}...`}
                                                        dropdownPosition="auto"
                                                    />
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => handleOpenQuickMasterModal('', index)}
                                                    className="p-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-lg border border-emerald-200 dark:border-emerald-800 transition-colors shrink-0 cursor-pointer"
                                                    title="Add new item to Master"
                                                >
                                                    <PackagePlus size={14} />
                                                </button>
                                            </div>
                                            {entry.description && !hasMaterialError && (
                                                <div className="text-[11px] text-slate-500 dark:text-slate-400 italic line-clamp-2 mt-1 break-words leading-snug" title={entry.description}>
                                                    {entry.description}
                                                </div>
                                            )}
                                        </div>

                                        {/* HSN/SAC Code */}
                                        <div>
                                            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                                HSN/SAC Code
                                            </label>
                                            <input
                                                type="text"
                                                value={entry.hsnCode || ''}
                                                onChange={(e) => handleMaterialChange(index, 'hsnCode', e.target.value)}
                                                placeholder="HSN Code"
                                                className="w-full h-8 px-2.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-mono text-center outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-200"
                                            />
                                        </div>

                                        {/* Qty, Unit & Rate Grid (Unit FIRST, then Qty, then Rate) */}
                                        <div className="grid grid-cols-3 gap-2 items-start">
                                            {/* 1. Unit Selector First */}
                                            <div className="col-span-1">
                                                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
                                                    Unit
                                                </label>
                                                {entry.hasSecondaryUnit && entry.secondaryUnit ? (
                                                    <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs h-9">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleUnitToggle(index, 'primary')}
                                                            className={`flex-1 h-full rounded-lg text-[10px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                entry.rateUnit !== 'secondary'
                                                                    ? 'bg-indigo-600 text-white shadow-xs'
                                                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                            }`}
                                                            title={`Receive in ${entry.unit}`}
                                                        >
                                                            {entry.unit}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleUnitToggle(index, 'secondary')}
                                                            className={`flex-1 h-full rounded-lg text-[10px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                entry.rateUnit === 'secondary'
                                                                    ? 'bg-purple-600 text-white shadow-xs'
                                                                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                            }`}
                                                            title={`Receive in ${entry.secondaryUnit}`}
                                                        >
                                                            {entry.secondaryUnit}
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div className="w-full h-9 flex items-center justify-center bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300">
                                                        {entry.unit || 'PCS'}
                                                    </div>
                                                )}
                                                {entry.hasSecondaryUnit && (
                                                    <div className="text-[8.5px] font-bold text-indigo-600 dark:text-indigo-400 mt-1 truncate">
                                                        1 {entry.unit} = {entry.conversionFactor} {entry.secondaryUnit}
                                                    </div>
                                                )}
                                            </div>

                                            {/* 2. Adaptive Quantity Received */}
                                            <div className="col-span-1" data-has-error={hasQuantityError}>
                                                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 flex items-center justify-between">
                                                    <span>Qty <span className="text-red-500">*</span></span>
                                                    {hasQuantityError && <span className="text-rose-600 font-bold">Req</span>}
                                                </label>
                                                <input
                                                    type="number"
                                                    min="0.0001"
                                                    step="any"
                                                    value={
                                                        (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit
                                                            ? entry.secondaryQuantity
                                                            : entry.quantity) || ''
                                                    }
                                                    onChange={(e) => {
                                                        const val = parseFloat(e.target.value) || 0;
                                                        handleQuantityInput(index, val);
                                                        if (val > 0) clearError(`item_${index}_quantity`);
                                                    }}
                                                    placeholder="Qty"
                                                    className={`w-full h-9 px-2 border rounded-xl text-xs font-bold text-center outline-none transition-all font-mono ${
                                                        hasQuantityError
                                                            ? 'border-rose-500 bg-rose-50/50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400 focus:ring-rose-500'
                                                            : (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit)
                                                                ? 'bg-white dark:bg-slate-900 border-purple-300 dark:border-purple-700 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-purple-500'
                                                                : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500'
                                                    }`}
                                                />
                                                {entry.hasSecondaryUnit && (entry.conversionFactor || 0) > 0 && (
                                                    <div className="text-[9px] font-semibold text-center mt-1 truncate font-mono">
                                                        {entry.rateUnit === 'secondary' ? (
                                                            <span className="text-indigo-600 dark:text-indigo-400">≈ <strong className="font-bold">{entry.quantity || 0}</strong> {entry.unit}</span>
                                                        ) : (
                                                            <span className="text-purple-600 dark:text-purple-400">≈ <strong className="font-bold">{entry.secondaryQuantity || 0}</strong> {entry.secondaryUnit}</span>
                                                        )}
                                                    </div>
                                                )}
                                            </div>

                                            {/* 3. Dynamic Rate */}
                                            <div className="col-span-1">
                                                <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1 truncate">
                                                    Rate (₹/{activeUnit})
                                                </label>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="any"
                                                    value={entry.rate || ''}
                                                    onChange={(e) => handleRateInput(index, parseFloat(e.target.value) || 0)}
                                                    placeholder="Rate"
                                                    className="w-full h-9 px-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500 outline-none"
                                                />
                                                {entry.hasSecondaryUnit && (entry.conversionFactor || 0) > 0 && (Number(entry.rate) || 0) > 0 && (
                                                    <div className="text-[8.5px] text-indigo-600 dark:text-indigo-400 font-medium mt-1 truncate">
                                                        {entry.rateUnit === 'secondary' 
                                                            ? `Eq: ₹${((entry.rate || 0) * entry.conversionFactor!).toFixed(2)}/${entry.unit}`
                                                            : `Eq: ₹${((entry.rate || 0) / entry.conversionFactor!).toFixed(2)}/${entry.secondaryUnit}`
                                                        }
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Mobile GST Rate Input */}
                                        {isCommercialGRN && (
                                            <div className="flex items-center justify-between pt-1 text-xs bg-slate-50 dark:bg-slate-800/40 p-2 rounded-xl border border-slate-100 dark:border-slate-800">
                                                <label className="text-[10px] font-bold uppercase text-slate-500">
                                                    GST Rate:
                                                </label>
                                                <div className="flex items-center gap-2">
                                                    <div className="relative w-32">
                                                        <select
                                                            value={entry.taxRate !== undefined && entry.taxRate !== null ? Number(entry.taxRate) : Number(globalTaxRate)}
                                                            onChange={(e) => {
                                                                if (e.target.value === 'custom') {
                                                                    const customVal = window.prompt('Enter custom GST rate (%) for this item:', String(entry.taxRate ?? globalTaxRate ?? 18));
                                                                    if (customVal !== null) {
                                                                        const parsed = Math.max(0, Math.min(100, parseFloat(customVal) || 0));
                                                                        handleMaterialChange(index, 'taxRate', parsed);
                                                                    }
                                                                    return;
                                                                }
                                                                const val = parseFloat(e.target.value);
                                                                handleMaterialChange(index, 'taxRate', isNaN(val) ? 0 : val);
                                                            }}
                                                            className="w-full h-8 pl-2 pr-5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-bold text-center text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer appearance-none"
                                                        >
                                                            {[0, 5, 12, 18, 28].map(rate => (
                                                                <option key={rate} value={rate} className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 font-medium">
                                                                    {rate === 0 ? '0% (Exempt)' : `${rate}% GST`}
                                                                </option>
                                                            ))}
                                                            {entry.taxRate !== undefined && entry.taxRate !== null && ![0, 5, 12, 18, 28].includes(Number(entry.taxRate)) && (
                                                                <option value={Number(entry.taxRate)} className="text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-900 font-medium">
                                                                    {entry.taxRate}% (Custom)
                                                                </option>
                                                            )}
                                                            <option value="custom" className="text-indigo-600 dark:text-indigo-400 bg-white dark:bg-slate-900 font-medium">
                                                                    Custom %...
                                                                </option>
                                                        </select>
                                                        <ChevronDown size={12} className="absolute right-1.5 top-2.5 text-slate-400 pointer-events-none" />
                                                    </div>
                                                    <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                                                        +₹{getItemRowTax(entry).toFixed(2)}
                                                    </span>
                                                </div>
                                            </div>
                                        )}

                                        {/* Mobile Stock Info */}
                                        {entry.material && (
                                            <div className="text-[10px] text-slate-500 flex justify-between bg-slate-50 dark:bg-slate-800/60 p-1.5 rounded-lg border border-slate-100 dark:border-slate-800">
                                                <span>Live Stock:</span>
                                                <span className="font-semibold text-slate-700 dark:text-slate-300">
                                                    {entry.currentStock || 0} {entry.unit}
                                                    {entry.hasSecondaryUnit && entry.secondaryUnit && ` (${(Number(entry.secondaryCurrentStock) || 0).toFixed(2)} ${entry.secondaryUnit})`}
                                                </span>
                                            </div>
                                        )}

                                        {/* Total Amount Bar */}
                                        <div className="flex items-center justify-between pt-1 text-xs">
                                            <div className="flex flex-col">
                                                <span className="text-slate-500 font-semibold">Row Total:</span>
                                                {activeQty > 0 && (Number(entry.rate) || 0) > 0 && (
                                                    <span className="text-[9.5px] text-slate-400 font-normal">
                                                        {activeQty} {activeUnit} × ₹{entry.rate}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-right">
                                                <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                                    ₹{rowTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </div>
                                                {isCommercialGRN && (
                                                    <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium font-sans">
                                                        Incl: ₹{(rowTotal + getItemRowTax(entry)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}

                            {/* Mobile "+ Add Another Item" Button */}
                            <button
                                type="button"
                                onClick={() => handleAddMaterial()}
                                className="w-full py-2.5 px-3 border-2 border-dashed border-indigo-300 dark:border-indigo-800/80 hover:border-indigo-500 dark:hover:border-indigo-600 rounded-xl bg-indigo-50/50 dark:bg-indigo-950/20 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                            >
                                <Plus className="w-4 h-4" />
                                <span>+ Add Another {theme.itemLabel}</span>
                            </button>
                        </div>

                        {/* Global Tax Rate Selector Bar (for RM, BO, Consumables) */}
                        {isCommercialGRN && (
                            <div className="p-3 bg-gradient-to-r from-slate-50 via-indigo-50/40 to-slate-50 dark:from-slate-900/80 dark:via-indigo-950/20 dark:to-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div className="flex items-center gap-2.5 flex-wrap">
                                    <div className="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200">
                                        <Percent size={14} className="text-indigo-600 dark:text-indigo-400" />
                                        <span>Global Tax / GST Rate:</span>
                                    </div>
                                    
                                    {/* Preset Buttons */}
                                    <div className="inline-flex items-center rounded-xl bg-slate-200/80 dark:bg-slate-800 p-0.5 gap-1 border border-slate-300/80 dark:border-slate-700 shadow-2xs">
                                        {[0, 5, 12, 18, 28].map((rate) => {
                                            const isActive = Number(globalTaxRate) === rate;
                                            return (
                                                <button
                                                    key={rate}
                                                    type="button"
                                                    onClick={() => handleGlobalTaxRateChange(rate)}
                                                    className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                                                        isActive
                                                            ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-500 scale-[1.02]'
                                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-700/60'
                                                    }`}
                                                >
                                                    {rate}%
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {/* Custom Tax Rate Input */}
                                    <div className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl px-2 py-0.5 shadow-2xs focus-within:ring-2 focus-within:ring-indigo-500">
                                        <span className="text-[11px] text-slate-400 font-semibold">Custom:</span>
                                        <input
                                            type="number"
                                            min="0"
                                            max="100"
                                            step="0.1"
                                            value={globalTaxRate === 0 && ![0, 5, 12, 18, 28].includes(globalTaxRate) ? '' : globalTaxRate}
                                            onChange={(e) => {
                                                const val = parseFloat(e.target.value);
                                                handleGlobalTaxRateChange(isNaN(val) ? 0 : Math.max(0, Math.min(100, val)));
                                            }}
                                            placeholder="0"
                                            className="w-10 bg-transparent text-center font-bold text-slate-800 dark:text-slate-200 outline-none text-xs"
                                        />
                                        <span className="text-xs font-black text-slate-500">%</span>
                                    </div>
                                </div>

                                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                    {globalTaxRate > 0 ? (
                                        <span className="text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-1">
                                            <CheckCircle2 size={12} />
                                            {globalTaxRate}% GST applied to line items
                                        </span>
                                    ) : (
                                        <span className="text-slate-400 italic">0% GST (Tax Exempt / Non-GST)</span>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Additional Charges Bar (Transportation & Packing with Tax Toggles) */}
                        {isCommercialGRN && (
                            <div className="p-3 bg-gradient-to-r from-slate-50 via-blue-50/20 to-slate-50 dark:from-slate-900/80 dark:via-blue-950/20 dark:to-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                                <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
                                    <Truck size={15} className="text-blue-600 dark:text-blue-400" />
                                    <span>Additional Charges & Taxes:</span>
                                </div>

                                <div className="flex items-center gap-3.5 flex-wrap">
                                    {/* Transportation Charges & Tax Toggle */}
                                    <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2.5 py-1.5 shadow-2xs">
                                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                                            <Truck size={13} className="text-blue-500" />
                                            Transport (₹):
                                        </span>
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={transportationCharges === 0 ? '' : transportationCharges}
                                            onChange={(e) => {
                                                const val = parseFloat(e.target.value);
                                                setTransportationCharges(isNaN(val) ? 0 : Math.max(0, val));
                                            }}
                                            placeholder="0.00"
                                            className="w-24 h-7 px-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-blue-500 outline-none text-right font-mono"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setIsTransportationTaxable(prev => !prev)}
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border ${
                                                isTransportationTaxable
                                                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-700 shadow-2xs ring-1 ring-blue-500/20'
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                                            }`}
                                            title={isTransportationTaxable ? 'Transportation is included in GST. Click to make Non-Taxable.' : 'Transportation is exempt from GST. Click to include in GST.'}
                                        >
                                            <span className={`w-2 h-2 rounded-full ${isTransportationTaxable ? 'bg-blue-600 dark:bg-blue-400' : 'bg-slate-400'}`} />
                                            <span>
                                                {isTransportationTaxable
                                                    ? `Taxable (+${globalTaxRate}% GST${transportTax > 0 ? `: ₹${transportTax.toFixed(2)}` : ''})`
                                                    : 'Non-Taxable'}
                                            </span>
                                        </button>
                                    </div>

                                    {/* Packing Charges & Tax Toggle */}
                                    <div className="flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-xl px-2.5 py-1.5 shadow-2xs">
                                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                                            <Package size={13} className="text-amber-500" />
                                            Packing (₹):
                                        </span>
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={packingCharges === 0 ? '' : packingCharges}
                                            onChange={(e) => {
                                                const val = parseFloat(e.target.value);
                                                setPackingCharges(isNaN(val) ? 0 : Math.max(0, val));
                                            }}
                                            placeholder="0.00"
                                            className="w-24 h-7 px-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-amber-500 outline-none text-right font-mono"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setIsPackingTaxable(prev => !prev)}
                                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10.5px] font-bold transition-all cursor-pointer border ${
                                                isPackingTaxable
                                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 shadow-2xs ring-1 ring-amber-500/20'
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                                            }`}
                                            title={isPackingTaxable ? 'Packaging is included in GST. Click to make Non-Taxable.' : 'Packaging is exempt from GST. Click to include in GST.'}
                                        >
                                            <span className={`w-2 h-2 rounded-full ${isPackingTaxable ? 'bg-amber-600 dark:bg-amber-400' : 'bg-slate-400'}`} />
                                            <span>
                                                {isPackingTaxable
                                                    ? `Taxable (+${globalTaxRate}% GST${packingTax > 0 ? `: ₹${packingTax.toFixed(2)}` : ''})`
                                                    : 'Non-Taxable'}
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Summary Bar with Full GST Breakdown */}
                        <div className="p-3.5 bg-slate-100 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
                            <div className="flex items-center gap-4 text-slate-600 dark:text-slate-400 font-medium">
                                <div>Items: <span className="font-bold text-slate-900 dark:text-slate-100">{totalItemsCount}</span></div>
                                <div>Total Qty: <span className="font-bold text-slate-900 dark:text-slate-100">{totalQuantity}</span></div>
                            </div>

                            <div className="flex items-center gap-3 flex-wrap">
                                {isCommercialGRN && (
                                    <>
                                        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Subtotal:</span>
                                            <span className="font-bold text-slate-900 dark:text-slate-100">
                                                ₹{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>

                                        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                                            <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-500">
                                                {isTransportationTaxable || isPackingTaxable ? 'Total GST:' : `GST (${globalTaxRate}%):`}
                                            </span>
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                                + ₹{totalTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>

                                        {transportationCharges > 0 && (
                                            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                                                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-500">Transport:</span>
                                                <span className="font-bold text-blue-600 dark:text-blue-400">
                                                    + ₹{transportationCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                                {isTransportationTaxable && (
                                                    <span className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                                        (+{globalTaxRate}% GST)
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {packingCharges > 0 && (
                                            <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                                                <span className="text-[11px] font-bold uppercase tracking-wider text-amber-500">Packing:</span>
                                                <span className="font-bold text-amber-600 dark:text-amber-400">
                                                    + ₹{packingCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                                {isPackingTaxable && (
                                                    <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                                                        (+{globalTaxRate}% GST)
                                                    </span>
                                                )}
                                            </div>
                                        )}
                                    </>
                                )}

                                <div className="flex items-center gap-2 pl-2 border-l border-slate-300 dark:border-slate-700">
                                    <label className="flex items-center gap-1.5 cursor-pointer font-bold text-slate-700 dark:text-slate-300 text-xs">
                                        <input
                                            type="checkbox"
                                            checked={isRoundOffEnabled}
                                            onChange={(e) => setIsRoundOffEnabled(e.target.checked)}
                                            className="w-3.5 h-3.5 text-emerald-600 rounded focus:ring-emerald-500 cursor-pointer"
                                        />
                                        <span>Round Off:</span>
                                    </label>
                                    {isRoundOffEnabled && rounding.roundOff !== 0 && (
                                        <span className={`font-mono font-bold text-xs ${rounding.roundOff >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                                            {rounding.roundOff > 0 ? '+' : ''}₹{rounding.roundOff.toFixed(2)}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-2 pl-2 border-l border-slate-300 dark:border-slate-700">
                                    <span className="text-slate-700 dark:text-slate-300 font-black">
                                        {isCommercialGRN ? 'Whole GRN Price (with GST & Charges):' : 'Total Value:'}
                                    </span>
                                    <span className="text-sm sm:text-base font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-1 rounded-xl border border-emerald-300 dark:border-emerald-800 shadow-xs tracking-tight">
                                        ₹{grandTotalWithTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Sticky Bottom Action Footer Bar */}
                <div className="px-3.5 sm:px-5 py-3 bg-white/95 dark:bg-slate-900/95 border-t border-slate-200 dark:border-slate-800 backdrop-blur-md shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
                    {/* Left: Summary Preview */}
                    <div className="flex items-center justify-between sm:justify-start gap-3">
                        <div className="text-xs text-slate-600 dark:text-slate-400 font-medium">
                            <span className="font-bold text-slate-900 dark:text-slate-100">{totalItemsCount}</span> items | <span className="font-bold text-slate-900 dark:text-slate-100">{totalQuantity}</span> total qty
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-[11px] font-bold text-slate-500 uppercase sm:inline hidden">Total:</span>
                            <span className="text-sm sm:text-base font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-3 py-1 rounded-xl border border-emerald-300 dark:border-emerald-800">
                                ₹{grandTotalWithTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                        </div>
                    </div>

                    {/* Right: Touch-Friendly Action Buttons */}
                    <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-full sm:w-auto px-4.5 py-2.5 rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold transition-all cursor-pointer text-center active:scale-95"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={loading || isCompressing}
                            className={`w-full sm:w-auto px-6 py-2.5 rounded-xl text-white text-xs sm:text-sm font-bold bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 shadow-md shadow-indigo-500/25 hover:shadow-lg hover:shadow-indigo-500/35 transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95 ${(loading || isCompressing) ? 'opacity-50 cursor-not-allowed' : ''}`}
                        >
                            {loading ? (
                                <>
                                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                                    <span>Saving...</span>
                                </>
                            ) : (
                                <>
                                    <CheckCircle2 className="w-4 h-4" />
                                    <span>{isEditing ? 'Update GRN' : 'Submit GRN'}</span>
                                </>
                            )}
                        </button>
                    </div>
                </div>
            </form>
            </div>
        </div>

        {/* Quick Item Master Modal for on-the-fly registration */}
        <QuickItemMasterModal
            isOpen={isQuickMasterModalOpen}
            onClose={() => {
                setIsQuickMasterModalOpen(false);
                setQuickMasterInitialName('');
                setQuickMasterTargetIndex(null);
            }}
            defaultType={type}
            initialName={quickMasterInitialName}
            categories={categories}
            locations={locations}
            onItemCreated={handleQuickItemCreated}
        />

        {/* Selective PO Item Picker Checklist Modal */}
        {isPoItemPickerOpen && (() => {
            const foundPO = vendorActivePOs.find(p => p._id === selectedPO);
            if (!foundPO) return null;

            const poItemsList: any[] = (Array.isArray(foundPO.items) && foundPO.items.length > 0)
                ? foundPO.items
                : (foundPO.material || foundPO.materialName ? [foundPO] : []);

            const filteredItemsWithIndex = poItemsList
                .map((item, originalIndex) => ({ item, originalIndex }))
                .filter(({ item }) => {
                    if (!poPickerSearch.trim()) return true;
                    const q = poPickerSearch.toLowerCase().trim();
                    const name = (item.materialName || item.itemName || item.name || '').toLowerCase();
                    const desc = (item.description || item.descriptions || '').toLowerCase();
                    return name.includes(q) || desc.includes(q);
                });

            return (
                <div className="fixed inset-0 z-[220] flex items-center justify-center p-3 sm:p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-150">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[88vh] animate-in zoom-in-95 duration-150">
                        {/* Modal Header */}
                        <div className="px-5 py-3.5 bg-slate-50/95 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-700/80 flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800/80 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                                    <ListFilter className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                        <span>Select Items from PO #{foundPO.poNumber}</span>
                                        <span className="text-[10px] bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 px-2 py-0.5 rounded-full font-bold">
                                            {selectedPoItemIndices.size} of {poItemsList.length} selected
                                        </span>
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Check the items received in this shipment to populate into the GRN.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsPoItemPickerOpen(false)}
                                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center transition-colors cursor-pointer"
                            >
                                <X size={15} />
                            </button>
                        </div>

                        {/* Toolbar: Search & Select All/Deselect All */}
                        <div className="px-5 py-2.5 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
                            <div className="relative flex-1 min-w-[200px]">
                                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                <input
                                    type="text"
                                    value={poPickerSearch}
                                    onChange={(e) => setPoPickerSearch(e.target.value)}
                                    placeholder="Filter PO items by name or description..."
                                    className="w-full h-8 pl-8 pr-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs placeholder:text-slate-400 focus:ring-1 focus:ring-indigo-500"
                                />
                            </div>
                            <div className="flex items-center gap-2 text-xs">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const allIndices = new Set<number>();
                                        poItemsList.forEach((_, idx) => allIndices.add(idx));
                                        setSelectedPoItemIndices(allIndices);
                                    }}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                    Select All
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedPoItemIndices(new Set())}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-500 hover:text-slate-700 dark:text-slate-400 transition-colors cursor-pointer"
                                >
                                    Deselect All
                                </button>
                            </div>
                        </div>

                        {/* Items List Table */}
                        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar max-h-[50vh]">
                            {filteredItemsWithIndex.length > 0 ? (
                                filteredItemsWithIndex.map(({ item, originalIndex }) => {
                                    const isChecked = selectedPoItemIndices.has(originalIndex);
                                    const name = item.materialName || item.itemName || item.name || (typeof item.material === 'object' ? item.material?.name : '') || 'Unnamed Item';
                                    const desc = item.description || item.descriptions || (typeof item.material === 'object' ? (item.material?.descriptions || item.material?.description) : '') || '';
                                    const qty = Number(item.quantity) || 0;
                                    const recQty = Number(item.receivedQuantity) || 0;
                                    const pending = item.pendingQuantity !== undefined ? Number(item.pendingQuantity) : Math.max(0, qty - recQty);
                                    const rate = Number(item.rate ?? item.unitPrice ?? item.price ?? 0);
                                    const unit = item.unit || 'PCS';

                                    return (
                                        <div
                                            key={originalIndex}
                                            onClick={() => {
                                                setSelectedPoItemIndices(prev => {
                                                    const next = new Set(prev);
                                                    if (next.has(originalIndex)) {
                                                        next.delete(originalIndex);
                                                    } else {
                                                        next.add(originalIndex);
                                                    }
                                                    return next;
                                                });
                                            }}
                                            className={`p-3.5 flex items-start gap-3 cursor-pointer transition-colors ${
                                                isChecked 
                                                    ? 'bg-indigo-50/50 dark:bg-indigo-950/30 hover:bg-indigo-50 dark:hover:bg-indigo-950/50' 
                                                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                                            }`}
                                        >
                                            <div className="pt-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={() => {
                                                        setSelectedPoItemIndices(prev => {
                                                            const next = new Set(prev);
                                                            if (next.has(originalIndex)) {
                                                                next.delete(originalIndex);
                                                            } else {
                                                                next.add(originalIndex);
                                                            }
                                                            return next;
                                                        });
                                                    }}
                                                    className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                                                />
                                            </div>

                                            {/* Item Details adhering strictly to AGENTS.md */}
                                            <div className="flex-1 min-w-0">
                                                <div className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                                                    {name}
                                                </div>
                                                {desc && (
                                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 italic mt-0.5 line-clamp-2">
                                                        {desc}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Quantities & Rate Badges */}
                                            <div className="flex items-center gap-3 shrink-0 text-right">
                                                <div>
                                                    <div className="text-[10px] text-slate-400 uppercase font-bold">Ordered / Rec</div>
                                                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                                                        {qty} / {recQty} {unit}
                                                    </div>
                                                </div>

                                                <div className="min-w-[80px]">
                                                    <div className="text-[10px] text-slate-400 uppercase font-bold">Pending Qty</div>
                                                    <div className={`text-xs font-mono font-bold ${
                                                        pending > 0 
                                                            ? 'text-indigo-600 dark:text-indigo-400' 
                                                            : 'text-slate-400 dark:text-slate-500'
                                                    }`}>
                                                        {pending} {unit}
                                                    </div>
                                                </div>

                                                {rate > 0 && (
                                                    <div className="min-w-[70px] hidden sm:block">
                                                        <div className="text-[10px] text-slate-400 uppercase font-bold">PO Rate</div>
                                                        <div className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200">
                                                            ₹{rate.toFixed(2)}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })
                            ) : (
                                <div className="p-8 text-center text-xs text-slate-400">
                                    No PO items match "{poPickerSearch}".
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="p-3 bg-slate-50 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                            <button
                                type="button"
                                onClick={() => setIsPoItemPickerOpen(false)}
                                className="px-3.5 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                            >
                                Cancel
                            </button>

                            <button
                                type="button"
                                onClick={handleImportSelectedPoItems}
                                disabled={selectedPoItemIndices.size === 0}
                                className={`px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                                    selectedPoItemIndices.size === 0 ? 'opacity-50 cursor-not-allowed' : ''
                                }`}
                            >
                                <Check size={14} />
                                <span>Import {selectedPoItemIndices.size} Selected Item{selectedPoItemIndices.size !== 1 ? 's' : ''}</span>
                            </button>
                        </div>
                    </div>
                </div>
            );
        })()}
        </>
    );
}
