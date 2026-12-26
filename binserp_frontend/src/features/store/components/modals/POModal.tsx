"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo } from 'react';
import { 
    X, Plus, Trash2, Package, User, Calendar, Hash, FileText, 
    Truck, Box, Calculator, Layers, Sparkles, ChevronDown, Check, ArrowRight, ShieldCheck, Info, Percent,
    Search, Copy, AlertCircle, ArrowUpRight, PackagePlus
} from 'lucide-react';
import { POModalProps } from "@/src/features/store/types/store.types";
import SearchableSelect from '../SearchableSelect';
import QuickItemMasterModal from './QuickItemMasterModal';
import QuickVendorMasterModal from './QuickVendorMasterModal';
import { apiGet } from '@/src/lib/api';
import { computeDualUomLinePricing, syncQuantities, switchRateUnit, computePOTaxAndGrandTotals } from '@/src/utils/dualUomHelper';
import { formatMrpDisplay } from '@/src/utils/mrpDisplayHelper';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

export type POItemCategoryType = 'rm' | 'bo' | 'consumable' | 'fg' | 'service';

const SERVICE_UOM_OPTIONS = [
    'Nos', 'PCS', 'SET', 'JOB', 'LOT', 'UNIT', 'SERVICE',
    'HRS', 'DAYS', 'WEEKS', 'MONTHS', 'YEARS', 'VISIT', 'TRIP',
    'KG', 'GM', 'TON', 'MT', 'QTL',
    'MTR', 'CM', 'MM', 'FT', 'INCH', 'KM',
    'SQM', 'SQFT', 'CBM', 'CFT',
    'LTR', 'ML', 'BOX', 'PKT', 'BAG', 'ROLL', 'DRUM', 'BTL', 'CAN', 'PAIR', 'DOZ'
];

export interface POLineItemEntry {
    itemType: POItemCategoryType;
    material?: string;
    fgItem?: string;
    component?: string;
    materialName: string;
    description: string;
    hsnCode: string;
    pieceCount: number; // Informational count/pieces (e.g. 10 Pcs when buying 500 KG)
    quantity: number;
    unit: string;
    hasSecondaryUnit?: boolean;
    secondaryUnit?: string;
    conversionFactor?: number;
    secondaryQuantity?: number;
    rateUnit?: 'primary' | 'secondary';
    selectedUnit?: string;
    primaryRate?: number;
    secondaryRate?: number;
    rate: number;
    amount: number; // Actual amount WITHOUT tax
    category: string;
}

// Shapes & Material Presets for Material Weight Calculator
type SteelShape =
    | 'plate'
    | 'round_bar'
    | 'square_bar'
    | 'hex_bar'
    | 'flat_bar'
    | 'pipe'
    | 'square_tube'
    | 'angle'
    | 'channel'
    | 'ibeam'
    | 't_section';

const MATERIAL_DENSITY_PRESETS: { label: string; density: number }[] = [
    { label: 'Mild Steel (MS)', density: 7.85 },
    { label: 'Carbon Steel (EN8 / EN9 / C45)', density: 7.85 },
    { label: 'Alloy Steel (EN19 / EN24 / EN31)', density: 7.85 },
    { label: 'Stainless Steel (SS 304 / 304L)', density: 7.93 },
    { label: 'Stainless Steel (SS 316 / 316L)', density: 8.00 },
    { label: 'Stainless Steel (SS 202)', density: 7.80 },
    { label: 'Stainless Steel (SS 410 / 420 / 430)', density: 7.75 },
    { label: 'Duplex Steel (2205)', density: 7.80 },
    { label: 'Tool / Die Steel (D2 / H13 / OHNS)', density: 7.70 },
    { label: 'High Speed Steel (HSS M2)', density: 8.16 },
    { label: 'Spring Steel (EN45 / EN47)', density: 7.85 },
    { label: 'Galvanized Iron (GI)', density: 7.85 },
    { label: 'Cast Iron (CI)', density: 7.20 },
    { label: 'Ductile / SG Iron', density: 7.10 },
    { label: 'Aluminum (6061 / 6082 / 5052)', density: 2.70 },
    { label: 'Aluminum (7075 / 2024)', density: 2.81 },
    { label: 'Cast Aluminum (LM6 / ADC12)', density: 2.65 },
    { label: 'Brass', density: 8.50 },
    { label: 'Copper (Electrolytic ETP)', density: 8.96 },
    { label: 'Phosphor Bronze / Gunmetal', density: 8.80 },
    { label: 'Aluminum Bronze', density: 7.60 },
    { label: 'Titanium (Grade 2 / Grade 5)', density: 4.50 },
    { label: 'Inconel (625 / 718)', density: 8.44 },
    { label: 'Monel (400)', density: 8.80 },
    { label: 'Zinc / Zamak', density: 7.14 },
    { label: 'Lead', density: 11.34 },
    { label: 'Nylon (PA6 / PA66)', density: 1.15 },
    { label: 'Delrin / POM (Acetal)', density: 1.41 },
    { label: 'UHMWPE / HDPE', density: 0.95 },
    { label: 'PTFE (Teflon)', density: 2.20 },
    { label: 'Polypropylene (PP)', density: 0.91 },
    { label: 'PVC (Rigid)', density: 1.38 },
    { label: 'Polycarbonate / Acrylic', density: 1.20 },
    { label: 'PEEK', density: 1.32 },
    { label: 'FRP / Epoxy G10 / Bakelite', density: 1.80 },
    { label: 'Rubber (Neoprene / Nitrile / EPDM)', density: 1.25 },
];

const SHAPE_OPTIONS: { key: SteelShape; label: string }[] = [
    { key: 'plate', label: 'Sheet / Plate' },
    { key: 'round_bar', label: 'Round Bar / Rod' },
    { key: 'square_bar', label: 'Square Bar' },
    { key: 'hex_bar', label: 'Hexagonal Bar' },
    { key: 'flat_bar', label: 'Flat Bar / Strip' },
    { key: 'pipe', label: 'Round Pipe / Tube' },
    { key: 'square_tube', label: 'Square / Rectangular Tube' },
    { key: 'angle', label: 'L-Angle' },
    { key: 'channel', label: 'C-Channel' },
    { key: 'ibeam', label: 'I-Beam / H-Beam' },
    { key: 't_section', label: 'T-Section (Tee)' },
];

interface SteelCalcState {
    shape: SteelShape;
    materialType: string;
    density: number; // auto-applied in g/cm³ (kg/dm³)
    lengthMm: number;
    widthMm: number;
    thicknessMm: number;
    outerDiaMm: number;
    heightMm: number;
    pieces: number;
    targetRowIndex: number; // -1 = New Row, 0..N = specific row index
}

interface ItemValidationError {
    materialName?: boolean;
    quantity?: boolean;
    unit?: boolean;
    rate?: boolean;
}

export default function POModal({
    isOpen,
    onClose,
    onSubmit,
    materials = [],
    vendors = [],
    inHouseItems = [],
    priceLists = [],
    loading,
    initialData,
    isEditing = false,
}: POModalProps) {
    // Form state
    const [poNumber, setPoNumber] = useState('');
    const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
    const [vendor, setVendor] = useState('');
    const [vendorName, setVendorName] = useState('');
    const [remarks, setRemarks] = useState('');
    const [status, setStatus] = useState('Released');
    const [fetchedPriceLists, setFetchedPriceLists] = useState<any[]>([]);

    // Single Material Type per PO (RM, BO, or Consumable)
    const [poCategory, setPoCategory] = useState<POItemCategoryType>('rm');

    // Bottom single GST tax rate applied to entire PO
    const [taxRate, setTaxRate] = useState<number>(18);
    const [gstType, setGstType] = useState<'intra_state' | 'inter_state'>('intra_state');
    const [isRoundOffEnabled, setIsRoundOffEnabled] = useState<boolean>(true);
    const [roundingMode, setRoundingMode] = useState<'nearest' | 'floor' | 'ceil' | 'none'>('nearest');
    const [mrpNumber, setMrpNumber] = useState<string>('');
    const [mrpPlanId, setMrpPlanId] = useState<string>('');
    const [mrpPlanList, setMrpPlanList] = useState<any[]>([]);

    // 4 distinct inventory feeds (RM, BO, Consumable, FG)
    const [rawMaterialsList, setRawMaterialsList] = useState<any[]>([]);
    const [boughtOutsList, setBoughtOutsList] = useState<any[]>([]);
    const [consumablesList, setConsumablesList] = useState<any[]>([]);
    const [fgItemsList, setFgItemsList] = useState<any[]>([]);

    // Logistics & Packaging state
    const [transportType, setTransportType] = useState('Road Freight');
    const [transportCharge, setTransportCharge] = useState<number>(0);
    const [isTransportationTaxable, setIsTransportationTaxable] = useState<boolean>(true);
    const [packingType, setPackingType] = useState('Standard Packaging');
    const [packingCharge, setPackingCharge] = useState<number>(0);
    const [isPackingTaxable, setIsPackingTaxable] = useState<boolean>(true);

    // Filter/Search within Line Items for 100+ items performance & ease
    const [itemSearchQuery, setItemSearchQuery] = useState('');

    // Validation state
    const [hasAttemptedSubmit, setHasAttemptedSubmit] = useState(false);
    const [validationErrorList, setValidationErrorList] = useState<string[]>([]);
    const [firstErrorRowIndex, setFirstErrorRowIndex] = useState<number | null>(null);

    // Quick Item Master Modal state
    const [isQuickItemModalOpen, setIsQuickItemModalOpen] = useState(false);
    const [quickItemInitialName, setQuickItemInitialName] = useState('');
    const [quickItemTargetIndex, setQuickItemTargetIndex] = useState<number | null>(null);

    // Quick Vendor Master Modal state
    const [isQuickVendorModalOpen, setIsQuickVendorModalOpen] = useState(false);
    const [quickVendorInitialName, setQuickVendorInitialName] = useState('');
    const [localExtraVendors, setLocalExtraVendors] = useState<any[]>([]);

    // Categories & locations for QuickItemMasterModal
    const [categoriesList, setCategoriesList] = useState<any[]>([]);
    const [locationsList, setLocationsList] = useState<any[]>([]);

    // Steel RM Weight Calculator state
    const [showSteelCalc, setShowSteelCalc] = useState(false);
    const [steelCalc, setSteelCalc] = useState<SteelCalcState>({
        shape: 'plate',
        materialType: 'Mild Steel (MS)',
        density: 7.85,
        lengthMm: 1000,
        widthMm: 1000,
        thicknessMm: 10,
        outerDiaMm: 50,
        heightMm: 50,
        pieces: 1,
        targetRowIndex: 0,
    });

    const [materialEntries, setMaterialEntries] = useState<POLineItemEntry[]>([{
        itemType: 'rm',
        material: '',
        materialName: '',
        description: '',
        hsnCode: '',
        pieceCount: 0,
        quantity: 0,
        unit: 'KG',
        rate: 0,
        amount: 0,
        category: '',
    }]);

    // Fetch store prefix and inventory feeds
    useEffect(() => {
        if (isOpen) {
            const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
            if (!token) return;

            Promise.all([
                apiGet('/api/store/raw-material', token).catch(() => []),
                apiGet('/api/store/bought-out', token).catch(() => []),
                apiGet('/api/store/consumable-item', token).catch(() => []),
                apiGet('/api/store/fg-item', token).catch(() => []),
                apiGet('/api/purchase/price-list', token).catch(() => ({ data: [] })),
                apiGet('/api/store/prefix', token).catch(() => null),
                apiGet('/api/store/category', token).catch(() => []),
                apiGet('/api/store/location', token).catch(() => []),
                apiGet('/api/purchase/mrp/plans', token).catch(() => ({ mrpPlans: [] })),
            ]).then(([rmRes, boRes, conRes, fgRes, plRes, prefixRes, catRes, locRes, mrpRes]) => {
                setRawMaterialsList(Array.isArray(rmRes) ? rmRes : (rmRes?.rawMaterials || []));
                setBoughtOutsList(Array.isArray(boRes) ? boRes : (boRes?.boughtOuts || []));
                setConsumablesList(Array.isArray(conRes) ? conRes : (conRes?.consumables || conRes?.consumableItems || []));
                setFgItemsList(Array.isArray(fgRes) ? fgRes : (fgRes?.fgItems || fgRes?.data || []));
                const pl = Array.isArray(plRes?.data) ? plRes.data : (Array.isArray(plRes) ? plRes : []);
                setFetchedPriceLists(pl);
                setCategoriesList(Array.isArray(catRes) ? catRes : (catRes?.categories || []));
                setLocationsList(Array.isArray(locRes) ? locRes : (locRes?.locations || []));
                const plans = Array.isArray(mrpRes?.mrpPlans) ? mrpRes.mrpPlans : (Array.isArray(mrpRes?.data) ? mrpRes.data : (Array.isArray(mrpRes) ? mrpRes : []));
                setMrpPlanList(plans);

                // If not editing an existing PO, generate fresh PO number using outward prefix setting
                if (!initialData || !initialData.poNumber) {
                    const settings = prefixRes?.settings || {};
                    const prefix = settings.outwardPoPrefix || settings.outgoingPoPrefix || settings.poPrefix || 'PO-OUT';
                    const now = new Date();
                    const year = now.getFullYear();
                    const month = String(now.getMonth() + 1).padStart(2, '0');
                    const day = String(now.getDate()).padStart(2, '0');
                    const hours = String(now.getHours()).padStart(2, '0');
                    const minutes = String(now.getMinutes()).padStart(2, '0');
                    const seconds = String(now.getSeconds()).padStart(2, '0');
                    setPoNumber(`${prefix}/${year}${month}${day}-${hours}${minutes}${seconds}`);
                }
            }).catch(e => {
                console.error("Failed to load store data for PO Modal:", e);
            });
        }
    }, [isOpen, initialData]);

    // Handle Edit vs Create Initial Data Population
    useEffect(() => {
        if (isOpen) {
            setHasAttemptedSubmit(false);
            setValidationErrorList([]);
            setFirstErrorRowIndex(null);
            setItemSearchQuery('');

            if (initialData) {
                // Populate existing PO cleanly without resetting to empty
                if (initialData.poNumber) {
                    setPoNumber(initialData.poNumber);
                }
                setDate(initialData.date ? new Date(initialData.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
                
                const vId = typeof initialData.vendor === 'object' ? (initialData.vendor as any)?._id : (initialData.vendor || '');
                const vName = (initialData as any).vendorName || (initialData.vendor as any)?.name || '';
                setVendor(vId);
                setVendorName(vName);
                setRemarks(initialData.remarks || (initialData as any).termsAndConditions || '');
                setStatus(initialData.status || 'Released');
                setGstType((initialData as any).gstType || 'intra_state');
                setTaxRate(initialData.taxRate != null ? Number(initialData.taxRate) : 18);
                if ((initialData as any).isRoundOff !== undefined) {
                    setIsRoundOffEnabled(Boolean((initialData as any).isRoundOff));
                }
                if ((initialData as any).roundingMode) {
                    setRoundingMode((initialData as any).roundingMode);
                }
                setTransportType(initialData.transportType || 'Road Freight');
                setTransportCharge(initialData.transportCharge || 0);
                setIsTransportationTaxable(initialData.isTransportationTaxable !== undefined ? Boolean(initialData.isTransportationTaxable) : true);
                setPackingType(initialData.packingType || 'Standard Packaging');
                setPackingCharge(initialData.packingCharge || 0);
                setIsPackingTaxable(initialData.isPackingTaxable !== undefined ? Boolean(initialData.isPackingTaxable) : true);
                setMrpNumber((initialData as any).mrpNumber || (initialData as any).planNumber || '');
                setMrpPlanId((initialData as any).mrpPlanId || '');

                // Detect PO Category from poType, items, or category field
                let detectedCategory: POItemCategoryType = 'rm';
                if (String((initialData as any).poType || '').toLowerCase() === 'service') {
                    detectedCategory = 'service';
                } else if (initialData.items && initialData.items.length > 0) {
                    const first = initialData.items[0];
                    const firstType = (first.itemType || first.category || '').toLowerCase();
                    if (firstType.includes('service')) detectedCategory = 'service';
                    else if (firstType.includes('bo') || firstType.includes('bought')) detectedCategory = 'bo';
                    else if (firstType.includes('consumable')) detectedCategory = 'consumable';
                } else if ((initialData as any).category) {
                    const cat = String((initialData as any).category).toLowerCase();
                    if (cat.includes('service')) detectedCategory = 'service';
                    else if (cat.includes('bo') || cat.includes('bought')) detectedCategory = 'bo';
                    else if (cat.includes('consumable')) detectedCategory = 'consumable';
                }
                setPoCategory(detectedCategory);

                if (initialData.items && initialData.items.length > 0) {
                    setMaterialEntries(initialData.items.map((item: any) => {
                        const qty = Number(item.quantity) || Number(item.shortage) || Number(item.requiredQuantity) || 0;
                        const rate = Number(item.rate || item.unitPrice) || 0;
                        const matVal = typeof item.material === 'object' 
                            ? item.material?._id 
                            : (item.material || item.materialId || item.materialKey || '');
                        
                        const savedName = item.materialName || item.material?.name || item.itemName || '';
                        const savedDesc = item.description || item.itemDescription || item.remarks || item.specifications || '';
                        const savedHsn = item.hsnCode || item.hsn || item.material?.hsnCode || '';
                        const savedUnit = item.unit || item.uom || item.material?.unit || (detectedCategory === 'rm' ? 'KG' : 'PCS');
                        const savedCat = item.category || (typeof item.material === 'object' ? item.material?.category : '') || detectedCategory;
                        const isDual = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
                        const secUnit = isDual ? item.secondaryUnit : '';
                        const convFactor = Number(item.conversionFactor) || 1;
                        const secQty = isDual ? (Number(item.secondaryQuantity) || (qty * convFactor)) : undefined;
                        const rateUnit = (item.rateUnit === 'secondary' && isDual) ? 'secondary' : 'primary';

                        const pricing = computeDualUomLinePricing({
                            quantity: qty,
                            unit: savedUnit,
                            hasSecondaryUnit: isDual,
                            secondaryUnit: secUnit,
                            conversionFactor: convFactor,
                            secondaryQuantity: secQty,
                            rateUnit: rateUnit,
                            rate: rate,
                        });

                        const rawRowType = String(item.itemType || '').toLowerCase().trim();
                        const rowItemType: POItemCategoryType =
                            rawRowType === 'fg' || rawRowType === 'finished_good' ? 'fg' :
                            rawRowType === 'bo' || rawRowType === 'bought_out' ? 'bo' :
                            rawRowType === 'consumable' ? 'consumable' :
                            rawRowType === 'service' ? 'service' :
                            rawRowType === 'rm' || rawRowType === 'raw_material' ? 'rm' :
                            detectedCategory;
                        const fgVal = typeof item.fgItem === 'object' ? item.fgItem?._id : (item.fgItem || (rowItemType === 'fg' ? matVal : ''));

                        return {
                            itemType: rowItemType,
                            material: matVal || fgVal,
                            fgItem: fgVal || undefined,
                            component: item.component || '',
                            materialName: savedName || 'Material Item',
                            description: savedDesc,
                            hsnCode: savedHsn,
                            pieceCount: Number(item.pieceCount || item.count || 0),
                            quantity: pricing.quantity,
                            unit: savedUnit,
                            hasSecondaryUnit: isDual,
                            secondaryUnit: secUnit,
                            conversionFactor: convFactor,
                            secondaryQuantity: pricing.secondaryQuantity,
                            rateUnit: pricing.rateUnit,
                            selectedUnit: pricing.selectedUnit,
                            primaryRate: pricing.primaryRate,
                            secondaryRate: pricing.secondaryRate,
                            rate: pricing.rate,
                            amount: pricing.amount,
                            category: savedCat,
                        };
                    }));
                } else if ((initialData as any).material || (initialData as any).materialName) {
                    const legacy = initialData as any;
                    const qty = Number(legacy.quantity) || 0;
                    const rate = Number(legacy.rate) || 0;
                    const lineSub = qty * rate;
                    const matVal = typeof legacy.material === 'object' ? legacy.material?._id : (legacy.material || '');
                    const savedName = legacy.materialName || legacy.material?.name || 'Material Item';
                    const savedDesc = legacy.description || '';
                    const savedHsn = legacy.hsnCode || legacy.hsn || legacy.material?.hsnCode || '';
                    const savedUnit = legacy.unit || legacy.material?.unit || 'KG';

                    setMaterialEntries([{
                        itemType: detectedCategory,
                        material: matVal,
                        component: legacy.component || '',
                        materialName: savedName,
                        description: savedDesc,
                        hsnCode: savedHsn,
                        pieceCount: Number(legacy.pieceCount || 0),
                        quantity: qty,
                        unit: savedUnit,
                        rate: rate,
                        amount: lineSub,
                        category: legacy.category || '',
                    }]);
                }
            } else {
                setPoCategory('rm');
                setDate(new Date().toISOString().split('T')[0]);
                setVendor('');
                setVendorName('');
                setRemarks('');
                setStatus('Released');
                setMrpNumber('');
                setMrpPlanId('');
                setGstType('intra_state');
                setTaxRate(18);
                setTransportType('Road Freight');
                setTransportCharge(0);
                setIsTransportationTaxable(true);
                setPackingType('Standard Packaging');
                setPackingCharge(0);
                setIsPackingTaxable(true);
                setMaterialEntries([{
                    itemType: 'rm',
                    material: '',
                    materialName: '',
                    description: '',
                    hsnCode: '',
                    pieceCount: 0,
                    quantity: 0,
                    unit: 'KG',
                    rate: 0,
                    amount: 0,
                    category: '',
                }]);
            }
        }
    }, [isOpen, initialData, isEditing]);

    // Handle PO Category Change at Top (preserves already-selected mixed-type rows unless switching to Service)
    const handlePoCategoryChange = (newCategory: POItemCategoryType) => {
        setPoCategory(newCategory);
        setMaterialEntries(prev => prev.map(entry => {
            const isBlankRow = !entry.material && !entry.materialName?.trim();
            return {
                ...entry,
                itemType: newCategory === 'service' ? 'service' : (isBlankRow ? newCategory : entry.itemType),
                material: newCategory === 'service' ? '' : entry.material,
                fgItem: newCategory === 'service' ? undefined : entry.fgItem,
                hasSecondaryUnit: newCategory === 'service' ? false : entry.hasSecondaryUnit,
                secondaryUnit: newCategory === 'service' ? '' : entry.secondaryUnit,
                unit: newCategory === 'service'
                    ? (!entry.unit || entry.unit === 'KG' || entry.unit === 'PCS' || entry.unit === 'NOS' ? 'Nos' : entry.unit)
                    : (entry.unit || (newCategory === 'rm' ? 'KG' : 'PCS')),
            };
        }));
    };

    // Combined vendor list including on-the-fly created vendors
    const allVendors = useMemo(() => {
        const combined = [...(vendors || []), ...localExtraVendors];
        const unique: any[] = [];
        const seen = new Set<string>();
        combined.forEach(v => {
            const id = (v._id || v.id)?.toString();
            if (id && !seen.has(id)) {
                seen.add(id);
                unique.push(v);
            }
        });
        return unique;
    }, [vendors, localExtraVendors]);

    // Vendor options
    const vendorOptions = useMemo(() => {
        const list: any[] = [];
        const seen = new Set<string>();
        allVendors.forEach((v: any) => {
            const val = (v._id || v.id)?.toString();
            const name = v.name || v.companyName || 'Vendor';
            const city = v.city || (v.address ? v.address.split(',')[0] : '');
            const label = city ? `${name} (${city})` : name;
            if (val && !seen.has(val)) {
                seen.add(val);
                list.push({ value: val, label });
            }
        });
        return list;
    }, [allVendors]);

    // MRP Plan Dropdown Options (Only Active MRPs; preserves currently linked MRP when editing historical POs)
    const mrpPlanOptions = useMemo(() => {
        const inactiveStatuses = new Set(['completed', 'cancelled', 'closed']);
        return mrpPlanList
            .filter((p: any) => {
                const st = (p.status || '').trim().toLowerCase();
                if (!inactiveStatuses.has(st)) return true;
                // Keep currently linked MRP visible when editing an existing PO
                const isCurrentLink =
                    (mrpPlanId && String(p._id) === String(mrpPlanId)) ||
                    (mrpNumber && p.mrpNumber && String(p.mrpNumber).trim().toLowerCase() === String(mrpNumber).trim().toLowerCase());
                return Boolean(isCurrentLink);
            })
            .map((p: any) => ({
                value: p.mrpNumber || String(p._id),
                label: `${formatMrpDisplay(p)} — ${p.customerName || 'Internal Demand'} (${p.status || 'Active'})`,
                planId: String(p._id),
                mrpNumber: p.mrpNumber
            }));
    }, [mrpPlanList, mrpPlanId, mrpNumber]);

    // Open Quick Vendor Master Modal
    const handleOpenQuickVendorModal = (initialName: string = '') => {
        setQuickVendorInitialName(initialName);
        setIsQuickVendorModalOpen(true);
    };

    // Callback when vendor is created via QuickVendorMasterModal
    const handleQuickVendorCreated = (newVendor: any) => {
        if (!newVendor || !newVendor._id) return;
        setLocalExtraVendors(prev => {
            const exists = prev.some(v => String(v._id) === String(newVendor._id));
            return exists ? prev : [...prev, newVendor];
        });
        setVendor(String(newVendor._id));
        setVendorName(newVendor.name || '');
    };

    // Open Quick Item Master Modal
    const handleOpenQuickItemMasterModal = (initialName: string = '', targetIndex: number | null = null) => {
        setQuickItemInitialName(initialName);
        setQuickItemTargetIndex(targetIndex !== null ? targetIndex : materialEntries.length - 1);
        setIsQuickItemModalOpen(true);
    };

    // Callback when item is created via QuickItemMasterModal
    const handleQuickItemCreated = (newItem: any) => {
        if (!newItem || !newItem._id) return;

        // 1. Add to corresponding active material list
        if (poCategory === 'rm') {
            setRawMaterialsList(prev => {
                const exists = prev.some(m => String(m._id) === String(newItem._id));
                return exists ? prev : [...prev, newItem];
            });
        } else if (poCategory === 'bo') {
            setBoughtOutsList(prev => {
                const exists = prev.some(m => String(m._id) === String(newItem._id));
                return exists ? prev : [...prev, newItem];
            });
        } else if (poCategory === 'consumable') {
            setConsumablesList(prev => {
                const exists = prev.some(m => String(m._id) === String(newItem._id));
                return exists ? prev : [...prev, newItem];
            });
        }

        // 2. Populate into target row
        const targetIdx = quickItemTargetIndex !== null && quickItemTargetIndex >= 0 && quickItemTargetIndex < materialEntries.length
            ? quickItemTargetIndex
            : materialEntries.length - 1;

        setMaterialEntries(prev => {
            const copy = [...prev];
            const current = copy[targetIdx] || {};
            const qty = Number(current.quantity) || 0;
            const rate = Number(current.rate) || 0;
            const lineSub = qty * rate;

            copy[targetIdx] = {
                ...current,
                itemType: poCategory,
                material: String(newItem._id),
                materialName: newItem.name || current.materialName || '',
                description: newItem.descriptions || newItem.description || current.description || '',
                hsnCode: newItem.hsnCode || current.hsnCode || '',
                unit: newItem.unit || current.unit || (poCategory === 'rm' ? 'KG' : 'PCS'),
                category: typeof newItem.categoryId === 'object' ? newItem.categoryId?.name : (newItem.category || current.category || ''),
                amount: lineSub,
            };
            return copy;
        });
    };

    // Unified All-Item Lookup Map (RM + BO + Consumable + FG) & Badged Searchable Options
    const effectiveFgList = useMemo(() => {
        const merged = [...fgItemsList, ...(inHouseItems || [])];
        const seenIds = new Set<string>();
        const seenNames = new Set<string>();
        const activeIds = new Set(
            (materialEntries || []).map((it: any) => (it?.material ? String(it.material) : '')).filter(Boolean)
        );
        return merged.filter((item: any) => {
            const id = (item?._id || item?.id)?.toString();
            if (!id || seenIds.has(id)) return false;
            const normName = String(item.name || item.componentName || '').trim().replace(/\s+/g, ' ').toLowerCase();
            if (normName && seenNames.has(normName) && !activeIds.has(id)) return false;
            seenIds.add(id);
            if (normName) seenNames.add(normName);
            return true;
        });
    }, [fgItemsList, inHouseItems, materialEntries]);

    const dedupeCategoryOptions = (list: any[], fallbackLabel: string, badge: string) => {
        const seenIds = new Set<string>();
        const seenKeys = new Set<string>();
        const activeIds = new Set(
            (materialEntries || []).map((it: any) => (it?.material ? String(it.material) : '')).filter(Boolean)
        );
        const result: any[] = [];
        (list || []).forEach((item: any) => {
            const id = String(item?._id || item?.id || '');
            if (!id || seenIds.has(id)) return;
            const nameRaw = String(item.name || item.componentName || fallbackLabel).trim();
            const descRaw = String(item.description || item.descriptions || '').trim();
            const key = `${nameRaw.replace(/\s+/g, ' ').toLowerCase()}||${descRaw.replace(/\s+/g, ' ').toLowerCase()}`;
            if (seenKeys.has(key) && !activeIds.has(id)) return;
            seenIds.add(id);
            seenKeys.add(key);
            result.push({
                value: id,
                label: `${nameRaw}${descRaw ? ` — ${descRaw}` : ''}`,
                description: descRaw,
                badge,
            });
        });
        return result;
    };

    const allItemsById = useMemo(() => {
        const map = new Map<string, { item: any; resolvedType: POItemCategoryType }>();
        rawMaterialsList.forEach((m: any) => {
            const id = (m?._id || m?.id)?.toString();
            if (id) map.set(id, { item: m, resolvedType: 'rm' });
        });
        boughtOutsList.forEach((m: any) => {
            const id = (m?._id || m?.id)?.toString();
            if (id && !map.has(id)) map.set(id, { item: m, resolvedType: 'bo' });
        });
        consumablesList.forEach((m: any) => {
            const id = (m?._id || m?.id)?.toString();
            if (id && !map.has(id)) map.set(id, { item: m, resolvedType: 'consumable' });
        });
        effectiveFgList.forEach((m: any) => {
            const id = (m?._id || m?.id)?.toString();
            if (id && !map.has(id)) map.set(id, { item: m, resolvedType: 'fg' });
        });
        return map;
    }, [rawMaterialsList, boughtOutsList, consumablesList, effectiveFgList]);

    const rmOptions = useMemo(() => dedupeCategoryOptions(rawMaterialsList, 'Raw Material', 'RM'), [rawMaterialsList, materialEntries]);

    const boOptions = useMemo(() => dedupeCategoryOptions(boughtOutsList, 'Bought Out', 'BO'), [boughtOutsList, materialEntries]);

    const consumableOptions = useMemo(() => dedupeCategoryOptions(consumablesList, 'Consumable', 'Consumable'), [consumablesList, materialEntries]);

    const fgOptions = useMemo(() => dedupeCategoryOptions(effectiveFgList, 'Finished Good', 'FG'), [effectiveFgList, materialEntries]);

    // Unified options across ALL 4 types (RM, BO, Consumable, FG) with the active PO category listed first
    const currentOptionsToUse = useMemo(() => {
        if (poCategory === 'bo') return [...boOptions, ...rmOptions, ...consumableOptions, ...fgOptions];
        if (poCategory === 'consumable') return [...consumableOptions, ...rmOptions, ...boOptions, ...fgOptions];
        if (poCategory === 'fg') return [...fgOptions, ...rmOptions, ...boOptions, ...consumableOptions];
        return [...rmOptions, ...boOptions, ...consumableOptions, ...fgOptions];
    }, [poCategory, rmOptions, boOptions, consumableOptions, fgOptions]);

    const renderItemTypeBadge = (itemType?: POItemCategoryType) => {
        if (itemType === 'bo') {
            return <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shrink-0">BO</span>;
        }
        if (itemType === 'consumable') {
            return <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300 border border-violet-200 dark:border-violet-800 shrink-0">Consumable</span>;
        }
        if (itemType === 'fg') {
            return <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">FG</span>;
        }
        if (itemType === 'service') {
            return <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-fuchsia-50 text-fuchsia-700 dark:bg-fuchsia-950/60 dark:text-fuchsia-300 border border-fuchsia-200 dark:border-fuchsia-800 shrink-0">Service</span>;
        }
        return <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9.5px] font-extrabold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">RM</span>;
    };

    const handleMaterialSelect = (index: number, selectedId: string) => {
        const currentEntry = materialEntries[index];

        const lookup = allItemsById.get(String(selectedId));
        const foundItem: any = lookup?.item || null;
        const resolvedItemType: POItemCategoryType = lookup?.resolvedType || currentEntry.itemType || poCategory;

        const activePriceLists = (priceLists && priceLists.length > 0) ? priceLists : fetchedPriceLists;
        const priceConfig = activePriceLists.find((p: any) => 
            (p.material?._id || p.material || p.fgItem?._id || p.fgItem)?.toString() === String(selectedId)
        );

        const autoRate = priceConfig && priceConfig.price != null ? Number(priceConfig.price) : 0;
        const autoUnit = (foundItem as any)?.unit || (typeof foundItem?.category === 'object' ? foundItem?.category?.unit : '') || currentEntry.unit || (resolvedItemType === 'rm' ? 'KG' : 'PCS');
        const autoCat = typeof foundItem?.category === 'object' ? foundItem?.category?.name : (foundItem?.category || currentEntry.category || '');
        const autoDesc = foundItem?.description || foundItem?.descriptions || foundItem?.specifications || currentEntry.description || '';
        const autoHsn = foundItem?.hsnCode || foundItem?.hsn || foundItem?.sacCode || currentEntry.hsnCode || '';
        const autoName = foundItem?.name || foundItem?.componentName || selectedId || currentEntry.materialName || '';

        const hasSec = Boolean(foundItem?.hasSecondaryUnit && foundItem?.secondaryUnit);
        const secUnit = hasSec ? foundItem?.secondaryUnit : '';
        const convFactor = Number(foundItem?.conversionFactor) || 1;

        setMaterialEntries(prev => {
            const updated = [...prev];
            const qty = updated[index].quantity || 0;
            const rate = autoRate || updated[index].rate || 0;
            const secQty = hasSec ? (updated[index].secondaryQuantity || (qty * convFactor)) : undefined;
            const rateUnit = (updated[index].rateUnit === 'secondary' && hasSec) ? 'secondary' : 'primary';

            const pricing = computeDualUomLinePricing({
                quantity: qty,
                unit: autoUnit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: secUnit,
                conversionFactor: convFactor,
                secondaryQuantity: secQty,
                rateUnit: rateUnit,
                rate: rate,
            });

            updated[index] = {
                ...updated[index],
                itemType: resolvedItemType,
                material: selectedId,
                fgItem: resolvedItemType === 'fg' ? selectedId : undefined,
                materialName: autoName,
                description: autoDesc,
                hsnCode: autoHsn,
                unit: autoUnit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: secUnit,
                conversionFactor: convFactor,
                secondaryQuantity: pricing.secondaryQuantity,
                rateUnit: pricing.rateUnit,
                selectedUnit: pricing.selectedUnit,
                primaryRate: pricing.primaryRate,
                secondaryRate: pricing.secondaryRate,
                rate: pricing.rate,
                amount: pricing.amount,
                category: autoCat,
            };
            return updated;
        });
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
            current.selectedUnit = isSwitchingToSec ? (current.secondaryUnit || '') : (current.unit || 'KG');

            current.rate = switchRateUnit(
                current.rateUnit,
                current.rate,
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
                rate: current.rate,
            });

            current.quantity = pricing.quantity;
            current.secondaryQuantity = pricing.secondaryQuantity;
            current.selectedUnit = pricing.selectedUnit;
            current.primaryRate = pricing.primaryRate;
            current.secondaryRate = pricing.secondaryRate;
            current.rate = pricing.rate;
            current.amount = pricing.amount;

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
                rateUnit: current.rateUnit,
                rate: current.rate,
            });

            current.quantity = pricing.quantity;
            current.secondaryQuantity = pricing.secondaryQuantity;
            current.selectedUnit = pricing.selectedUnit;
            current.primaryRate = pricing.primaryRate;
            current.secondaryRate = pricing.secondaryRate;
            current.rate = pricing.rate;
            current.amount = pricing.amount;

            updated[index] = current;
            return updated;
        });
    };

    const updateEntry = (index: number, field: keyof POLineItemEntry, value: any) => {
        setMaterialEntries(prev => {
            const updated = [...prev];
            const current = { ...updated[index], [field]: value };

            const hasSec = Boolean(current.hasSecondaryUnit && current.secondaryUnit);
            const convFactor = Number(current.conversionFactor) || 1;

            if (field === 'rateUnit') {
                const targetRateUnit = (value === 'secondary' && hasSec) ? 'secondary' : 'primary';
                current.rateUnit = targetRateUnit;
                current.selectedUnit = targetRateUnit === 'secondary' ? (current.secondaryUnit || '') : (current.unit || 'KG');
                current.rate = switchRateUnit(
                    targetRateUnit,
                    current.rate,
                    current.primaryRate,
                    current.secondaryRate,
                    convFactor
                );
            } else if (field === 'quantity') {
                const synced = syncQuantities('quantity', value, convFactor);
                current.quantity = synced.quantity;
                if (hasSec) {
                    current.secondaryQuantity = synced.secondaryQuantity;
                }
            } else if (field === 'secondaryQuantity') {
                const synced = syncQuantities('secondaryQuantity', value, convFactor);
                current.secondaryQuantity = synced.secondaryQuantity;
                if (hasSec) {
                    current.quantity = synced.quantity;
                }
            }

            const pricing = computeDualUomLinePricing({
                quantity: current.quantity,
                unit: current.unit,
                hasSecondaryUnit: hasSec,
                secondaryUnit: current.secondaryUnit,
                conversionFactor: convFactor,
                secondaryQuantity: current.secondaryQuantity,
                rateUnit: current.rateUnit,
                rate: current.rate,
            });

            current.quantity = pricing.quantity;
            current.secondaryQuantity = pricing.secondaryQuantity;
            current.rateUnit = pricing.rateUnit;
            current.selectedUnit = pricing.selectedUnit;
            current.primaryRate = pricing.primaryRate;
            current.secondaryRate = pricing.secondaryRate;
            current.rate = pricing.rate;
            current.amount = pricing.amount;

            updated[index] = current;
            return updated;
        });
    };


    const handleAddEntry = () => {
        const newRow: POLineItemEntry = {
            itemType: poCategory,
            material: '',
            materialName: '',
            description: '',
            hsnCode: '',
            pieceCount: 0,
            quantity: 0,
            unit: poCategory === 'service' ? 'Nos' : poCategory === 'rm' ? 'KG' : 'PCS',
            rate: 0,
            amount: 0,
            category: '',
        };
        setMaterialEntries(prev => [...prev, newRow]);
    };

    const handleInsertEntryAfter = (index: number) => {
        const newRow: POLineItemEntry = {
            itemType: poCategory,
            material: '',
            materialName: '',
            description: '',
            hsnCode: '',
            pieceCount: 0,
            quantity: 0,
            unit: poCategory === 'service' ? 'Nos' : poCategory === 'rm' ? 'KG' : 'PCS',
            rate: 0,
            amount: 0,
            category: '',
        };
        setMaterialEntries(prev => {
            const updated = [...prev];
            updated.splice(index + 1, 0, newRow);
            return updated;
        });
    };

    const handleDuplicateEntry = (index: number) => {
        setMaterialEntries(prev => {
            const source = prev[index];
            const duplicate: POLineItemEntry = {
                ...source,
                itemType: poCategory,
                amount: (Number(source.quantity) || 0) * (Number(source.rate) || 0),
            };
            const updated = [...prev];
            updated.splice(index + 1, 0, duplicate);
            return updated;
        });
    };

    const handleRemoveEntry = (index: number) => {
        if (materialEntries.length > 1) {
            setMaterialEntries(prev => prev.filter((_, i) => i !== index));
        }
    };

    const handleRemoveEmptyEntries = () => {
        const nonEmpty = materialEntries.filter(m => (m.materialName && m.materialName.trim()) || (Number(m.quantity) > 0) || (Number(m.rate) > 0));
        if (nonEmpty.length === 0) {
            setMaterialEntries([{
                itemType: poCategory,
                material: '',
                materialName: '',
                description: '',
                hsnCode: '',
                pieceCount: 0,
                quantity: 0,
                unit: poCategory === 'service' ? 'Nos' : poCategory === 'rm' ? 'KG' : 'PCS',
                rate: 0,
                amount: 0,
                category: '',
            }]);
        } else {
            setMaterialEntries(nonEmpty);
        }
    };

    // Filter items when searching among 100+ items
    const visibleEntriesWithIndex = useMemo(() => {
        if (!itemSearchQuery.trim()) {
            return materialEntries.map((item, idx) => ({ item, index: idx }));
        }
        const query = itemSearchQuery.toLowerCase().trim();
        return materialEntries
            .map((item, idx) => ({ item, index: idx }))
            .filter(({ item, index }) => 
                String(index + 1).includes(query) ||
                (item.materialName || '').toLowerCase().includes(query) ||
                (item.description || '').toLowerCase().includes(query) ||
                (item.hsnCode || '').toLowerCase().includes(query) ||
                (item.unit || '').toLowerCase().includes(query)
            );
    }, [materialEntries, itemSearchQuery]);

    // Material Weight Calculator Calculations (Sheet/Plate to L-Angle & Structural Shapes)
    const calculatedSteelResult = useMemo(() => {
        const { shape, density, lengthMm, widthMm, thicknessMm, outerDiaMm, heightMm, pieces } = steelCalc;
        const L_m = Math.max(0, Number(lengthMm) || 0) / 1000;
        const W_m = Math.max(0, Number(widthMm) || 0) / 1000;
        const T_m = Math.max(0, Number(thicknessMm) || 0) / 1000;
        const OD_m = Math.max(0, Number(outerDiaMm) || 0) / 1000;
        const H_m = Math.max(0, Number(heightMm) || 0) / 1000;
        const rho = Math.max(0, Number(density) || 0) * 1000; // convert g/cm³ to kg/m³

        let singleWeightKg = 0;

        if (shape === 'plate') {
            singleWeightKg = L_m * W_m * T_m * rho;
        } else if (shape === 'round_bar') {
            const radius_m = OD_m / 2;
            singleWeightKg = Math.PI * Math.pow(radius_m, 2) * L_m * rho;
        } else if (shape === 'square_bar') {
            singleWeightKg = Math.pow(W_m, 2) * L_m * rho;
        } else if (shape === 'hex_bar') {
            // Area of regular hexagon across flats (AF) = (sqrt(3) / 2) * AF^2 = 0.8660254 * AF^2
            singleWeightKg = 0.8660254 * Math.pow(OD_m, 2) * L_m * rho;
        } else if (shape === 'flat_bar') {
            singleWeightKg = W_m * T_m * L_m * rho;
        } else if (shape === 'pipe') {
            singleWeightKg = Math.PI * Math.max(0, OD_m - T_m) * T_m * L_m * rho;
        } else if (shape === 'square_tube') {
            singleWeightKg = 2 * Math.max(0, W_m + H_m - (2 * T_m)) * T_m * L_m * rho;
        } else if (shape === 'angle' || shape === 't_section') {
            singleWeightKg = Math.max(0, W_m + H_m - T_m) * T_m * L_m * rho;
        } else if (shape === 'channel' || shape === 'ibeam') {
            singleWeightKg = Math.max(0, H_m + (2 * W_m) - (2 * T_m)) * T_m * L_m * rho;
        }

        const totalWeightKg = singleWeightKg * Math.max(1, Number(pieces) || 1);

        return {
            singleWeightKg: Math.max(0, singleWeightKg),
            totalWeightKg: Math.max(0, totalWeightKg),
        };
    }, [steelCalc]);

    const handleApplySteelCalculation = (mode: 'target_row' | 'new_row' = 'target_row') => {
        const { totalWeightKg } = calculatedSteelResult;
        const formattedWeight = parseFloat(totalWeightKg.toFixed(3));
        const piecesCount = Math.max(1, Number(steelCalc.pieces) || 1);

        const targetIdx = mode === 'new_row' ? -1 : steelCalc.targetRowIndex;

        if (targetIdx >= 0 && targetIdx < materialEntries.length) {
            setMaterialEntries(prev => {
                const updated = [...prev];
                const current = { ...updated[targetIdx] };
                const hasSec = Boolean(current.hasSecondaryUnit && current.secondaryUnit);
                const convFactor = Number(current.conversionFactor) || 1;

                current.pieceCount = piecesCount;
                if (!current.unit) current.unit = 'KG';

                const synced = syncQuantities('quantity', formattedWeight, convFactor);
                current.quantity = synced.quantity;
                if (hasSec) {
                    current.secondaryQuantity = synced.secondaryQuantity;
                }

                const pricing = computeDualUomLinePricing({
                    quantity: current.quantity,
                    unit: current.unit || 'KG',
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: current.secondaryUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: current.secondaryQuantity,
                    rateUnit: current.rateUnit,
                    rate: current.rate,
                });

                current.quantity = pricing.quantity;
                current.secondaryQuantity = pricing.secondaryQuantity;
                current.selectedUnit = pricing.selectedUnit;
                current.primaryRate = pricing.primaryRate;
                current.secondaryRate = pricing.secondaryRate;
                current.rate = pricing.rate;
                current.amount = pricing.amount;

                updated[targetIdx] = current;
                return updated;
            });
        } else {
            const newEntry: POLineItemEntry = {
                itemType: poCategory,
                material: '',
                materialName: '',
                description: '',
                hsnCode: '',
                pieceCount: piecesCount,
                quantity: formattedWeight,
                unit: 'KG',
                rate: 0,
                amount: 0,
                category: poCategory === 'rm' ? 'Raw Material' : poCategory === 'bo' ? 'Bought Out' : 'Consumable',
            };

            if (materialEntries.length === 1 && !materialEntries[0].material && !materialEntries[0].materialName && materialEntries[0].quantity === 0) {
                setMaterialEntries([newEntry]);
            } else {
                setMaterialEntries(prev => [...prev, newEntry]);
            }
        }

        setShowSteelCalc(false);
    };

    // Subtotal & composite tax calculation (derived strictly from pure line amounts)
    const totals = useMemo(() => {
        return computePOTaxAndGrandTotals(
            materialEntries,
            Number(transportCharge) || 0,
            Number(packingCharge) || 0,
            Number(taxRate) || 18,
            gstType === 'inter_state',
            isRoundOffEnabled,
            roundingMode,
            isTransportationTaxable,
            isPackingTaxable
        );
    }, [materialEntries, transportCharge, packingCharge, taxRate, gstType, isRoundOffEnabled, roundingMode, isTransportationTaxable, isPackingTaxable]);

    const subtotal = totals.subtotal;
    const totalLogistics = (Number(transportCharge) || 0) + (Number(packingCharge) || 0);
    const taxableAmount = totals.taxableAmount;
    const totalTax = totals.totalTax;
    const cgstRate = gstType === 'intra_state' ? (Number(taxRate) / 2) : 0;
    const sgstRate = gstType === 'intra_state' ? (Number(taxRate) / 2) : 0;
    const igstRate = gstType === 'inter_state' ? Number(taxRate) : 0;
    const cgstAmount = totals.cgstAmount;
    const sgstAmount = totals.sgstAmount;
    const igstAmount = totals.igstAmount;
    const grandTotal = totals.grandTotal;

    // Validation logic for rows
    const getItemErrors = (entry: POLineItemEntry): ItemValidationError => {
        const errors: ItemValidationError = {};
        if (!entry.materialName || !entry.materialName.trim()) {
            errors.materialName = true;
        }
        if (!entry.quantity || Number(entry.quantity) <= 0 || isNaN(Number(entry.quantity))) {
            errors.quantity = true;
        }
        if (!entry.unit || !entry.unit.trim()) {
            errors.unit = true;
        }
        if (entry.rate < 0 || isNaN(Number(entry.rate))) {
            errors.rate = true;
        }
        return errors;
    };

    // Duplicate Item Detection (maps row index to other duplicate row indices)
    const duplicateMap = useMemo(() => {
        const map = new Map<number, number[]>();
        const seen = new Map<string, number>();

        materialEntries.forEach((entry, idx) => {
            const idKey = entry.material ? `id:${entry.material}` : '';
            const nameKey = entry.materialName ? `name:${entry.materialName.trim().toLowerCase()}` : '';
            const key = idKey || nameKey;
            if (!key) return;

            if (seen.has(key)) {
                const firstIdx = seen.get(key)!;
                if (!map.has(firstIdx)) map.set(firstIdx, []);
                if (!map.get(firstIdx)!.includes(idx)) map.get(firstIdx)!.push(idx);

                if (!map.has(idx)) map.set(idx, []);
                if (!map.get(idx)!.includes(firstIdx)) map.get(idx)!.push(firstIdx);
            } else {
                seen.set(key, idx);
            }
        });

        return map;
    }, [materialEntries]);

    const scrollToRow = (index: number) => {
        const el = document.getElementById(`po-item-row-${index}`);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            el.classList.add('animate-pulse');
            setTimeout(() => el.classList.remove('animate-pulse'), 1500);
        }
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        setHasAttemptedSubmit(true);

        const errors: string[] = [];
        let firstInvalidIndex: number | null = null;

        if (!poNumber || !poNumber.trim()) {
            errors.push("PO Number is required.");
        }
        if (!date) {
            errors.push("PO Date is required.");
        }
        if (!vendor) {
            errors.push("Vendor / Supplier selection is required.");
        }

        if (materialEntries.length === 0) {
            errors.push("At least one purchase line item is required.");
        }

        // Check for duplicate items
        if (duplicateMap.size > 0) {
            duplicateMap.forEach((dupIndices, idx) => {
                const rowNum = idx + 1;
                const otherRows = dupIndices.map(i => `#${i + 1}`).join(', ');
                const matName = materialEntries[idx].materialName || 'Item';
                errors.push(`Row #${rowNum}: "${matName}" is entered multiple times (also in Row ${otherRows}). Please combine quantities.`);
                if (firstInvalidIndex === null) firstInvalidIndex = idx;
            });
        }

        materialEntries.forEach((entry, idx) => {
            const rowErr = getItemErrors(entry);
            const rowNum = idx + 1;
            if (rowErr.materialName) {
                errors.push(`Row #${rowNum}: Material Name is missing.`);
                if (firstInvalidIndex === null) firstInvalidIndex = idx;
            }
            if (rowErr.quantity) {
                errors.push(`Row #${rowNum}: Quantity must be greater than 0.`);
                if (firstInvalidIndex === null) firstInvalidIndex = idx;
            }
            if (rowErr.unit) {
                errors.push(`Row #${rowNum}: Unit is required.`);
                if (firstInvalidIndex === null) firstInvalidIndex = idx;
            }
        });

        setValidationErrorList(errors);
        setFirstErrorRowIndex(firstInvalidIndex);

        if (errors.length > 0) {
            if (firstInvalidIndex !== null) {
                setTimeout(() => scrollToRow(firstInvalidIndex!), 100);
            }
            return;
        }

        const selectedVendorObj = (vendors || []).find((v: any) => (v._id || v.id) === vendor);

        const payload = {
            poNumber,
            poType: poCategory === 'service' ? 'service' : ((initialData as any)?.poType || 'standard'),
            date,
            vendor,
            vendorName: selectedVendorObj?.name || vendorName,
            mrpNumber: mrpNumber ? mrpNumber.trim() : "",
            mrpPlanId: mrpPlanId || null,
            category: poCategory === 'rm' ? 'Raw Material' : poCategory === 'bo' ? 'Bought Out' : poCategory === 'service' ? 'Services' : 'Consumable',
            status,
            remarks,
            gstType,
            taxRate: Number(taxRate),
            cgstRate,
            sgstRate,
            igstRate,
            cgstAmount,
            sgstAmount,
            igstAmount,
            transportType,
            transportCharge: Number(transportCharge) || 0,
            isTransportationTaxable,
            transportationTaxRate: isTransportationTaxable ? Number(taxRate) : 0,
            transportationTaxAmount: totals.transportationTaxAmount,
            packingType,
            packingCharge: Number(packingCharge) || 0,
            isPackingTaxable,
            packingTaxRate: isPackingTaxable ? Number(taxRate) : 0,
            packingTaxAmount: totals.packingTaxAmount,
            subtotal,
            totalTax,
            preRoundTotal: totals.preRoundTotal,
            isRoundOff: isRoundOffEnabled,
            roundOff: totals.roundOff,
            roundingMode,
            grandTotal,
            items: materialEntries.map(item => {
                const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
                const convFactor = Number(item.conversionFactor) || 1;
                const pricing = computeDualUomLinePricing({
                    quantity: Number(item.quantity) || 0,
                    unit: item.unit ? item.unit.trim() : (poCategory === 'rm' ? 'KG' : 'PCS'),
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: item.secondaryUnit || '',
                    conversionFactor: convFactor,
                    secondaryQuantity: hasSec ? Number(item.secondaryQuantity) : undefined,
                    rateUnit: item.rateUnit,
                    rate: Number(item.rate) || 0,
                });

                return {
                    itemType: poCategory === 'service' ? 'service' : (item.itemType || poCategory),
                    material: item.material || undefined,
                    fgItem: item.fgItem || (item.itemType === 'fg' ? item.material : undefined),
                    component: item.component || undefined,
                    materialName: item.materialName.trim(),
                    description: item.description || '',
                    hsnCode: item.hsnCode || '',
                    pieceCount: Number(item.pieceCount) || 0,
                    quantity: pricing.quantity,
                    unit: item.unit ? item.unit.trim() : (poCategory === 'rm' ? 'KG' : 'PCS'),
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: item.secondaryUnit || '',
                    conversionFactor: convFactor,
                    secondaryQuantity: pricing.secondaryQuantity,
                    rateUnit: pricing.rateUnit,
                    selectedUnit: pricing.selectedUnit,
                    primaryRate: pricing.primaryRate,
                    secondaryRate: pricing.secondaryRate,
                    rate: pricing.rate,
                    taxRate: Number(taxRate),
                    amount: pricing.amount,
                    category: item.category || (poCategory === 'rm' ? 'Raw Material' : poCategory === 'bo' ? 'Bought Out' : 'Consumable'),
                };
            }),
            totalAmount: grandTotal,
        };

        onSubmit(payload);
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('mrpPlanUpdated'));
        }
    };

    if (!isOpen) return null;

    return (
        <>
        <div className="fixed inset-0 z-50 flex items-center justify-center p-1 sm:p-3 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-[98vw] max-w-[1750px] max-h-[97vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-800">
                
                {/* Modal Header */}
                <div className="px-4 sm:px-6 py-3 sm:py-4 bg-gradient-to-r from-cyan-950 via-slate-900 to-indigo-950 text-white flex items-center justify-between shrink-0 border-b border-cyan-800/40">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-cyan-500/15 border border-cyan-400/30 rounded-xl flex items-center justify-center text-cyan-400">
                            <FileText className="w-4 h-4 sm:w-5 sm:h-5" />
                        </div>
                        <h2 className="text-sm sm:text-lg font-extrabold tracking-tight text-white flex items-center gap-2">
                            {isEditing ? `Edit Outward PO #${poNumber}` : 'Create Outward Purchase Order'}
                        </h2>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 sm:p-2 rounded-full text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Validation Error Alert Banner */}
                {hasAttemptedSubmit && validationErrorList.length > 0 && (
                    <div className="bg-rose-50 dark:bg-rose-950/70 border-b border-rose-200 dark:border-rose-900/80 p-3 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-rose-900 dark:text-rose-200 animate-in slide-in-from-top-1 duration-150">
                        <div className="flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span className="font-bold">
                                Please correct {validationErrorList.length} required field issue{validationErrorList.length > 1 ? 's' : ''} before saving:
                            </span>
                            <span className="hidden md:inline font-medium text-rose-700 dark:text-rose-300">
                                {validationErrorList.slice(0, 3).join(" • ")}
                                {validationErrorList.length > 3 && ` (+${validationErrorList.length - 3} more)`}
                            </span>
                        </div>
                        {firstErrorRowIndex !== null && (
                            <button
                                type="button"
                                onClick={() => scrollToRow(firstErrorRowIndex!)}
                                className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold flex items-center gap-1 shrink-0 transition-colors cursor-pointer shadow-xs text-[11px]"
                            >
                                Jump to Error Row #{firstErrorRowIndex + 1}
                                <ArrowUpRight size={13} />
                            </button>
                        )}
                    </div>
                )}

                {/* Modal Body */}
                <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-3 sm:p-6 space-y-4 bg-slate-50/70 dark:bg-slate-950/60 custom-scrollbar">
                    
                    {/* Top Details Grid */}
                    <div className="bg-white dark:bg-slate-900 p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm space-y-3.5">
                        
                        {/* Primary PO Material Category Selector (Single Line on Mobile & Desktop) */}
                        <div className="flex items-center justify-between gap-2">
                            <div className="hidden sm:flex items-center gap-2 shrink-0">
                                <Package className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900 dark:text-white">
                                    PO Type <span className="text-rose-500">*</span>
                                </h4>
                            </div>

                            {/* Segmented Category Selector Buttons - Compact Single Line */}
                            <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs w-full sm:w-auto gap-1">
                                <button
                                    type="button"
                                    onClick={() => handlePoCategoryChange('rm')}
                                    className={`flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                                        poCategory === 'rm'
                                            ? 'bg-cyan-600 text-white shadow-sm'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400'
                                    }`}
                                >
                                    <span>Raw Material (RM)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handlePoCategoryChange('bo')}
                                    className={`flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                                        poCategory === 'bo'
                                            ? 'bg-indigo-600 text-white shadow-sm'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400'
                                    }`}
                                >
                                    <span>Bought Out (BO)</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handlePoCategoryChange('consumable')}
                                    className={`flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                                        poCategory === 'consumable'
                                            ? 'bg-emerald-600 text-white shadow-sm'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400'
                                    }`}
                                >
                                    <span>Consumable</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handlePoCategoryChange('service')}
                                    className={`flex-1 sm:flex-initial px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold transition-all cursor-pointer flex items-center justify-center whitespace-nowrap ${
                                        poCategory === 'service'
                                            ? 'bg-violet-600 text-white shadow-sm'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-violet-600 dark:hover:text-violet-400'
                                    }`}
                                >
                                    <span>Services</span>
                                </button>
                            </div>
                        </div>

                        {/* Top Info Inputs Single-Line Row (35ch PO No | 12ch Date | 50ch Vendor | 50ch MRP) */}
                        <div className="flex flex-col lg:flex-row lg:items-start gap-3">
                            {/* 1. Outward PO Number (35 digits/chars) */}
                            <div className="w-full lg:w-[35ch] shrink-0">
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5 whitespace-nowrap">
                                    <Hash size={13} className="text-cyan-600 shrink-0" />
                                    <span>Outward PO Number</span>
                                    <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    type="text"
                                    maxLength={35}
                                    value={poNumber}
                                    title={poNumber}
                                    onChange={(e) => setPoNumber(e.target.value)}
                                    placeholder="e.g. PO-OUT/2026/001"
                                    className={`w-full px-2.5 py-2 bg-white dark:bg-slate-800 border rounded-xl text-slate-900 dark:text-slate-100 font-mono text-xs font-bold truncate outline-none transition-all ${
                                        hasAttemptedSubmit && !poNumber.trim()
                                            ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/30 ring-2 ring-rose-400'
                                            : 'border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-cyan-500'
                                    }`}
                                />
                                {hasAttemptedSubmit && !poNumber.trim() && (
                                    <p className="text-[11px] font-semibold text-rose-600 mt-1">PO Number is required.</p>
                                )}
                            </div>

                            {/* 2. PO Date (12 digits/chars width) */}
                            <div className="w-full lg:w-[15ch] shrink-0">
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5 whitespace-nowrap">
                                    <Calendar size={13} className="text-cyan-600 shrink-0" />
                                    <span>PO Date</span>
                                    <span className="text-rose-500">*</span>
                                </label>
                                <input
                                    type="date"
                                    required
                                    value={date}
                                    title={date}
                                    onChange={(e) => setDate(e.target.value)}
                                    className={`w-full px-2 py-2 bg-white dark:bg-slate-800 border rounded-xl text-xs font-bold text-slate-900 dark:text-slate-100 outline-none transition-all ${
                                        hasAttemptedSubmit && !date 
                                            ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/30 ring-2 ring-rose-400' 
                                            : 'border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-cyan-500'
                                    }`}
                                />
                                {hasAttemptedSubmit && !date && (
                                    <p className="text-[11px] font-semibold text-rose-600 mt-1">PO Date is required.</p>
                                )}
                            </div>

                            {/* 3. Vendor / Supplier (50 chars width) */}
                            <div className="w-full lg:w-[50ch] lg:max-w-[50ch] min-w-0 flex-1">
                                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center gap-1.5 whitespace-nowrap">
                                    <User size={13} className="text-cyan-600 shrink-0" />
                                    <span>Vendor / Supplier</span>
                                    <span className="text-rose-500">*</span>
                                </label>
                                <div className="min-w-0">
                                    <SearchableSelect
                                        options={vendorOptions}
                                        value={vendor}
                                        displayLabel={vendorName || undefined}
                                        onChange={(val: any) => {
                                            setVendor(val);
                                            const found = vendorOptions.find(o => o.value === val);
                                            if (found) setVendorName(found.label);
                                        }}
                                        hasError={hasAttemptedSubmit && !vendor}
                                        placeholder="Search and Select Vendor / Supplier..."
                                    />
                                </div>
                                {hasAttemptedSubmit && !vendor && (
                                    <p className="text-[11px] font-semibold text-rose-600 mt-1">Please select a vendor / supplier.</p>
                                )}
                            </div>

                            {/* 4. Linked MRP Plan Selector (50 chars width) */}
                            <div className="w-full lg:w-[50ch] lg:max-w-[50ch] min-w-0 flex-1">
                                <div className="flex items-center justify-between mb-1.5 gap-1">
                                    <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 whitespace-nowrap">
                                        <Layers size={13} className="text-cyan-600 shrink-0" />
                                        <span>Linked MRP Plan (Optional)</span>
                                    </label>
                                    {mrpNumber && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setMrpNumber('');
                                                setMrpPlanId('');
                                            }}
                                            className="text-[10px] font-semibold text-rose-600 hover:underline cursor-pointer shrink-0"
                                        >
                                            Clear
                                        </button>
                                    )}
                                </div>
                                <SearchableSelect
                                    options={mrpPlanOptions}
                                    value={mrpNumber}
                                    displayLabel={mrpNumber ? (() => {
                                        const matched = mrpPlanList.find(p => p.mrpNumber === mrpNumber);
                                        const label = matched ? formatMrpDisplay(matched) : mrpNumber;
                                        return `${label}${matched?.customerName ? ` (${matched.customerName})` : ''}`;
                                    })() : undefined}
                                    allowCustom={true}
                                    onCreateCustom={(typedQuery) => {
                                        setMrpNumber(typedQuery);
                                        const matched = mrpPlanList.find(p => p.mrpNumber?.toLowerCase() === typedQuery.toLowerCase());
                                        setMrpPlanId(matched ? (matched._id || matched.id) : '');
                                    }}
                                    onChange={(val: any) => {
                                        setMrpNumber(val);
                                        const matched = mrpPlanList.find(p => p.mrpNumber === val || p._id === val);
                                        setMrpPlanId(matched ? (matched._id || matched.id) : '');
                                    }}
                                    placeholder="Select active MRP Plan..."
                                />
                            </div>
                        </div>
                    </div>

                    {/* Items Section Header & Control Toolbar */}
                    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
                        <div className="p-3 sm:p-4 bg-slate-50/90 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2">
                                <div className="p-1.5 bg-cyan-100 dark:bg-cyan-900/40 text-cyan-700 dark:text-cyan-300 rounded-lg">
                                    <Layers className="w-4 h-4" />
                                </div>
                                <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                                    {poCategory === 'rm' ? 'Raw Material (RM)' : poCategory === 'bo' ? 'Bought Out (BO)' : poCategory === 'service' ? 'Services (Custom)' : 'Consumable'} Line Items
                                </h3>
                                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                                    {materialEntries.length}
                                </span>
                            </div>

                            {/* Desktop Material Calculator Button + In-Modal Quick Filter */}
                            <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
                                <button
                                    type="button"
                                    onClick={() => setShowSteelCalc(prev => !prev)}
                                    className={`hidden lg:inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border shadow-2xs active:scale-95 ${
                                        showSteelCalc
                                            ? 'bg-gradient-to-r from-indigo-600 to-cyan-600 text-white border-indigo-600 shadow-sm shadow-indigo-500/25'
                                            : 'bg-indigo-50/80 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900/60'
                                    }`}
                                    title="Open Material Weight Calculator (Sheet, Plate, Bar, Pipe, Tube, Hex, L-Angle, Channel, Beam)"
                                >
                                    <Calculator size={14} />
                                    <span>{showSteelCalc ? 'Hide Material Calculator' : 'Calculate Material Weight'}</span>
                                </button>

                                <div className="relative w-full sm:w-64">
                                    <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                                    <input
                                        type="text"
                                        placeholder="Find row, name, desc, HSN..."
                                        value={itemSearchQuery}
                                        onChange={(e) => setItemSearchQuery(e.target.value)}
                                        className="w-full pl-8 pr-7 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-100 outline-none focus:ring-2 focus:ring-cyan-500"
                                    />
                                    {itemSearchQuery && (
                                        <button
                                            type="button"
                                            onClick={() => setItemSearchQuery('')}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                                        >
                                            <X size={13} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Desktop-Only Modern Material Weight Calculator Panel */}
                        {showSteelCalc && (
                            <div className="hidden lg:block px-4 py-3.5 bg-gradient-to-r from-indigo-50/70 via-slate-50 to-cyan-50/50 dark:from-slate-800/90 dark:via-slate-900 dark:to-slate-800/90 border-b border-indigo-200/80 dark:border-indigo-800/70 animate-in fade-in duration-150">
                                <div className="flex items-end gap-2.5 flex-wrap">
                                    {/* Material Dropdown (Auto-applies density in background) */}
                                    <div className="w-56 shrink-0">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Material
                                        </label>
                                        <select
                                            value={steelCalc.materialType}
                                            onChange={(e) => {
                                                const selectedLabel = e.target.value;
                                                const preset = MATERIAL_DENSITY_PRESETS.find(m => m.label === selectedLabel);
                                                setSteelCalc(prev => ({
                                                    ...prev,
                                                    materialType: selectedLabel,
                                                    density: preset ? preset.density : prev.density,
                                                }));
                                            }}
                                            className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer shadow-2xs"
                                        >
                                            {MATERIAL_DENSITY_PRESETS.map((preset) => (
                                                <option key={preset.label} value={preset.label}>
                                                    {preset.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {/* Shape / Profile Dropdown */}
                                    <div className="w-48 shrink-0">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Shape / Profile
                                        </label>
                                        <select
                                            value={steelCalc.shape}
                                            onChange={(e) => setSteelCalc(prev => ({ ...prev, shape: e.target.value as SteelShape }))}
                                            className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer shadow-2xs"
                                        >
                                            {SHAPE_OPTIONS.map((sh) => (
                                                <option key={sh.key} value={sh.key}>
                                                    {sh.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    {/* Length (mm) */}
                                    <div className="w-28 shrink-0">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Length (mm)
                                        </label>
                                        <input
                                            type="number"
                                            min="0"
                                            step="any"
                                            value={steelCalc.lengthMm || ''}
                                            onChange={(e) => setSteelCalc(prev => ({ ...prev, lengthMm: parseFloat(e.target.value) || 0 }))}
                                            className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs"
                                        />
                                    </div>

                                    {/* Dia / Across Flats (mm) */}
                                    {(steelCalc.shape === 'round_bar' || steelCalc.shape === 'pipe' || steelCalc.shape === 'hex_bar') && (
                                        <div className="w-28 shrink-0">
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                {steelCalc.shape === 'hex_bar' ? 'AF Size (mm)' : 'Dia Ø (mm)'}
                                            </label>
                                            <input
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={steelCalc.outerDiaMm || ''}
                                                onChange={(e) => setSteelCalc(prev => ({ ...prev, outerDiaMm: parseFloat(e.target.value) || 0 }))}
                                                className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs"
                                            />
                                        </div>
                                    )}

                                    {/* Width / Side / Leg A / Flange W (mm) */}
                                    {(steelCalc.shape === 'plate' ||
                                        steelCalc.shape === 'square_bar' ||
                                        steelCalc.shape === 'square_tube' ||
                                        steelCalc.shape === 'flat_bar' ||
                                        steelCalc.shape === 'angle' ||
                                        steelCalc.shape === 't_section' ||
                                        steelCalc.shape === 'channel' ||
                                        steelCalc.shape === 'ibeam') && (
                                        <div className="w-28 shrink-0">
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                {steelCalc.shape === 'square_bar'
                                                    ? 'Side (mm)'
                                                    : steelCalc.shape === 'angle'
                                                    ? 'Leg A (mm)'
                                                    : steelCalc.shape === 'channel' || steelCalc.shape === 'ibeam' || steelCalc.shape === 't_section'
                                                    ? 'Flange W (mm)'
                                                    : 'Width (mm)'}
                                            </label>
                                            <input
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={steelCalc.widthMm || ''}
                                                onChange={(e) => setSteelCalc(prev => ({ ...prev, widthMm: parseFloat(e.target.value) || 0 }))}
                                                className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs"
                                            />
                                        </div>
                                    )}

                                    {/* Height / Leg B / Web H (mm) */}
                                    {(steelCalc.shape === 'square_tube' ||
                                        steelCalc.shape === 'angle' ||
                                        steelCalc.shape === 't_section' ||
                                        steelCalc.shape === 'channel' ||
                                        steelCalc.shape === 'ibeam') && (
                                        <div className="w-28 shrink-0">
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                {steelCalc.shape === 'angle'
                                                    ? 'Leg B (mm)'
                                                    : steelCalc.shape === 'channel' || steelCalc.shape === 'ibeam' || steelCalc.shape === 't_section'
                                                    ? 'Web H (mm)'
                                                    : 'Height (mm)'}
                                            </label>
                                            <input
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={steelCalc.heightMm || ''}
                                                onChange={(e) => setSteelCalc(prev => ({ ...prev, heightMm: parseFloat(e.target.value) || 0 }))}
                                                className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs"
                                            />
                                        </div>
                                    )}

                                    {/* Thickness / Wall Thk (mm) */}
                                    {steelCalc.shape !== 'round_bar' && steelCalc.shape !== 'square_bar' && steelCalc.shape !== 'hex_bar' && (
                                        <div className="w-28 shrink-0">
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                {steelCalc.shape === 'pipe' || steelCalc.shape === 'square_tube' ? 'Wall (mm)' : 'Thk (mm)'}
                                            </label>
                                            <input
                                                type="number"
                                                min="0"
                                                step="any"
                                                value={steelCalc.thicknessMm || ''}
                                                onChange={(e) => setSteelCalc(prev => ({ ...prev, thicknessMm: parseFloat(e.target.value) || 0 }))}
                                                className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-900 dark:text-white text-center focus:ring-2 focus:ring-indigo-500 outline-none shadow-2xs"
                                            />
                                        </div>
                                    )}

                                    {/* Pieces (Nos) */}
                                    <div className="w-20 shrink-0">
                                        <label className="block text-[11px] font-bold text-amber-700 dark:text-amber-300 mb-1">
                                            Pcs
                                        </label>
                                        <input
                                            type="number"
                                            min="1"
                                            step="1"
                                            value={steelCalc.pieces || ''}
                                            onChange={(e) => setSteelCalc(prev => ({ ...prev, pieces: Math.max(1, parseInt(e.target.value) || 1) }))}
                                            className="w-full px-2 py-2 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl text-xs font-mono font-bold text-amber-900 dark:text-amber-200 text-center focus:ring-2 focus:ring-amber-500 outline-none shadow-2xs"
                                        />
                                    </div>

                                    {/* Target PO Row Selector */}
                                    <div className="w-36 shrink-0">
                                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                            Apply To
                                        </label>
                                        <select
                                            value={steelCalc.targetRowIndex}
                                            onChange={(e) => setSteelCalc(prev => ({ ...prev, targetRowIndex: parseInt(e.target.value, 10) }))}
                                            className="w-full px-2.5 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer shadow-2xs"
                                        >
                                            {materialEntries.map((_, rIdx) => (
                                                <option key={rIdx} value={rIdx}>
                                                    Row #{rIdx + 1}
                                                </option>
                                            ))}
                                            <option value={-1}>+ New Row</option>
                                        </select>
                                    </div>

                                    {/* Calculated Weight Output + Apply Button */}
                                    <div className="flex items-center gap-2 ml-auto pt-4">
                                        <div className="flex items-center gap-3 px-3.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-indigo-200 dark:border-indigo-800 shadow-2xs">
                                            <div>
                                                <div className="text-[10px] font-bold uppercase text-slate-400 leading-none">1 Pc</div>
                                                <div className="font-mono font-bold text-xs text-slate-700 dark:text-slate-200 mt-0.5">
                                                    {calculatedSteelResult.singleWeightKg.toFixed(3)} KG
                                                </div>
                                            </div>
                                            <div className="h-6 w-px bg-slate-200 dark:bg-slate-700" />
                                            <div>
                                                <div className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400 leading-none">Total</div>
                                                <div className="font-mono font-black text-sm text-indigo-700 dark:text-indigo-300 mt-0.5">
                                                    {calculatedSteelResult.totalWeightKg.toFixed(3)} KG
                                                </div>
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => handleApplySteelCalculation(steelCalc.targetRowIndex === -1 ? 'new_row' : 'target_row')}
                                            disabled={calculatedSteelResult.totalWeightKg <= 0}
                                            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-600 hover:from-indigo-700 hover:to-cyan-700 text-white text-xs font-bold shadow-sm hover:shadow-md transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
                                        >
                                            <Check size={14} />
                                            <span>Apply</span>
                                        </button>

                                        <button
                                            type="button"
                                            onClick={() => setShowSteelCalc(false)}
                                            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                                            title="Close Calculator"
                                        >
                                            <X size={15} />
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Desktop Line Items Table: Balanced Columns & Non-Overflowing Material Cell with Hover Full Text */}
                        <div className="hidden lg:block overflow-x-auto pb-4">
                            <table className="w-full table-fixed text-left border-collapse">
                                <thead>
                                    <tr className="bg-slate-100/75 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                                        <th className="py-2.5 px-2 w-12 text-center">#</th>
                                        <th className="py-2.5 px-2.5 w-[26%] min-w-[200px] max-w-[320px]">Material Name & Description <span className="text-rose-500">*</span></th>
                                        <th className="py-2.5 px-2 w-32 text-center" title="8-digit HSN / SAC Code">HSN / SAC</th>
                                        <th className="py-2.5 px-2 w-28 text-center" title="Informational Piece/Count tracking">Count</th>
                                        <th className="py-2.5 px-2 w-28 text-center">UOM <span className="text-rose-500">*</span></th>
                                        <th className="py-2.5 px-2 w-44 text-center">Quantity <span className="text-rose-500">*</span></th>
                                        <th className="py-2.5 px-2 w-44 text-right">Rate (₹)</th>
                                        <th className="py-2.5 px-2.5 w-44 text-right">Amount (₹)</th>
                                        <th className="py-2.5 px-2 w-24 text-center">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                                    {visibleEntriesWithIndex.map(({ item: entry, index }) => {
                                        const rowErrors = hasAttemptedSubmit ? getItemErrors(entry) : {};
                                        const hasRowError = Boolean(rowErrors.materialName || rowErrors.quantity || rowErrors.unit);
                                        const isDuplicate = duplicateMap.has(index);
                                        const duplicateIndices = duplicateMap.get(index) || [];
                                        const fullItemLabel = entry.materialName
                                            ? (entry.description ? `${entry.materialName} — ${entry.description}` : entry.materialName)
                                            : '';
                                        const hasLongMaterialText = (entry.materialName?.length || 0) + (entry.description?.length || 0) > 25;

                                        return (
                                            <tr 
                                                key={index} 
                                                id={`po-item-row-${index}`}
                                                className={`transition-colors ${
                                                    hasRowError 
                                                        ? 'bg-rose-50/40 dark:bg-rose-950/20' 
                                                        : isDuplicate
                                                            ? 'bg-amber-50/70 dark:bg-amber-950/30'
                                                            : 'hover:bg-cyan-50/30 dark:hover:bg-slate-800/50'
                                                }`}
                                            >
                                                <td className="py-2 px-2 text-center font-bold font-mono">
                                                    <span className={isDuplicate ? 'text-amber-700 dark:text-amber-400 font-extrabold' : 'text-slate-400'}>
                                                        {index + 1}
                                                    </span>
                                                </td>

                                                {/* Material Selection / Name with Description - Reduced by 40%, Truncated with Mouse Hover Full Text */}
                                                <td className="py-2 px-2.5 min-w-0 max-w-0 space-y-1.5 group relative">
                                                    <div className="min-w-0 max-w-full overflow-hidden">
                                                        {poCategory === 'service' ? (
                                                            <input
                                                                type="text"
                                                                value={entry.materialName || ''}
                                                                onChange={(e) => updateEntry(index, 'materialName', e.target.value)}
                                                                placeholder="Enter custom service name (e.g., Machine Calibration, AMC)..."
                                                                className={`w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border rounded-lg text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500 ${
                                                                    rowErrors.materialName || isDuplicate
                                                                        ? 'border-rose-400 dark:border-rose-600'
                                                                        : 'border-slate-300 dark:border-slate-700'
                                                                }`}
                                                            />
                                                        ) : (
                                                            <SearchableSelect
                                                                options={currentOptionsToUse}
                                                                value={entry.material || ''}
                                                                displayLabel={fullItemLabel || undefined}
                                                                onChange={(val: any) => handleMaterialSelect(index, val)}
                                                                hasError={Boolean(rowErrors.materialName || isDuplicate)}
                                                                placeholder="Search RM, BO, Consumable or FG..."
                                                            />
                                                        )}
                                                    </div>

                                                    {/* Item Type Badge (RM / BO / Consumable / FG) */}
                                                    {poCategory !== 'service' && entry.materialName && (
                                                        <div className="flex items-center gap-1.5">
                                                            {renderItemTypeBadge(entry.itemType)}
                                                            {entry.category && (
                                                                <span className="text-[10px] text-slate-400 truncate">{entry.category}</span>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Duplicate Item Real-time Warning Badge */}
                                                    {isDuplicate && (
                                                        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-amber-100/90 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 text-[10.5px] font-bold border border-amber-300 dark:border-amber-700 animate-pulse shadow-2xs truncate" title={`Duplicate of Row #${duplicateIndices.map(i => i + 1).join(', #')} — Please combine quantity or remove`}>
                                                            <AlertCircle size={12} className="text-amber-600 dark:text-amber-400 shrink-0" />
                                                            <span className="truncate">Duplicate of Row #{duplicateIndices.map(i => i + 1).join(', #')} — Please combine quantity</span>
                                                        </div>
                                                    )}

                                                    {/* Editable Description (Single-line truncated; full text shown on hover) */}
                                                    <input
                                                        type="text"
                                                        placeholder="Description / Specification / Grade / Size..."
                                                        value={entry.description}
                                                        title={entry.description || entry.materialName || undefined}
                                                        onChange={(e) => updateEntry(index, 'description', e.target.value)}
                                                        className="w-full px-2.5 py-1 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-lg text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate focus:ring-1 focus:ring-cyan-500"
                                                    />

                                                    {/* Mouse-Over Full Material Name & Description Popover */}
                                                    {hasLongMaterialText && (
                                                        <div className="hidden group-hover:block absolute left-2.5 bottom-full mb-1 z-40 w-max max-w-[440px] p-2.5 rounded-xl bg-slate-900/95 dark:bg-slate-800 text-white shadow-xl border border-slate-700 pointer-events-none animate-in fade-in duration-150">
                                                            {entry.materialName && (
                                                                <div className="text-xs font-bold text-white break-words leading-snug">
                                                                    {entry.materialName}
                                                                </div>
                                                            )}
                                                            {entry.description && (
                                                                <div className="text-[11px] text-cyan-200/90 italic mt-0.5 break-words leading-snug">
                                                                    {entry.description}
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}

                                                    {rowErrors.materialName && (
                                                        <p className="text-[10px] font-bold text-rose-600">Material Name is compulsory.</p>
                                                    )}
                                                </td>

                                                {/* HSN / SAC Code Column */}
                                                <td className="py-2 px-2 text-center">
                                                    <input
                                                        type="text"
                                                        maxLength={8}
                                                        placeholder="72083800"
                                                        value={entry.hsnCode}
                                                        title={entry.hsnCode || '8-digit HSN / SAC Code'}
                                                        onChange={(e) => updateEntry(index, 'hsnCode', e.target.value)}
                                                        className="w-full px-2 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-800 dark:text-slate-200 text-center focus:ring-2 focus:ring-cyan-500"
                                                    />
                                                </td>

                                                {/* Count / Pcs Column */}
                                                <td className="py-2 px-2 text-center">
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        max="99999"
                                                        value={entry.pieceCount || ''}
                                                        onChange={(e) => updateEntry(index, 'pieceCount', parseInt(e.target.value) || 0)}
                                                        placeholder="0"
                                                        className="w-full px-2 py-1.5 bg-amber-50/50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-xl text-xs font-mono font-bold text-amber-900 dark:text-amber-200 text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                        title="Informational Piece / Count tracking"
                                                    />
                                                </td>

                                                {/* Unit / Billing Unit Selection Column */}
                                                <td className="py-2 px-2 text-center">
                                                    {poCategory === 'service' ? (
                                                        <select
                                                            value={entry.unit || 'Nos'}
                                                            onChange={(e) => updateEntry(index, 'unit', e.target.value)}
                                                            className="w-full px-1.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-[11px] font-bold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-violet-500 cursor-pointer text-center"
                                                            title="Select Unit of Measure (UOM)"
                                                        >
                                                            {entry.unit && !SERVICE_UOM_OPTIONS.includes(entry.unit) && (
                                                                <option value={entry.unit}>{entry.unit}</option>
                                                            )}
                                                            {SERVICE_UOM_OPTIONS.map((uom) => (
                                                                <option key={uom} value={uom}>
                                                                    {uom}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    ) : entry.hasSecondaryUnit && entry.secondaryUnit ? (
                                                        <div className="space-y-0.5">
                                                            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-2xs">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleUnitToggle(index, 'primary')}
                                                                    className={`flex-1 py-1 px-1 rounded-lg text-[10px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                        entry.rateUnit !== 'secondary'
                                                                            ? 'bg-cyan-600 text-white shadow-xs'
                                                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                                    }`}
                                                                    title={`Order and Rate in Base Unit: ${entry.unit}`}
                                                                >
                                                                    {entry.unit}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleUnitToggle(index, 'secondary')}
                                                                    className={`flex-1 py-1 px-1 rounded-lg text-[10px] font-extrabold transition-all cursor-pointer text-center truncate ${
                                                                        entry.rateUnit === 'secondary'
                                                                            ? 'bg-indigo-600 text-white shadow-xs'
                                                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                                                                    }`}
                                                                    title={`Order and Rate in Secondary Unit: ${entry.secondaryUnit}`}
                                                                >
                                                                    {entry.secondaryUnit}
                                                                </button>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <span className="inline-block px-2.5 py-1 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-[11px] font-bold text-slate-700 dark:text-slate-300 truncate max-w-full" title={entry.unit || (poCategory === 'rm' ? 'KG' : 'NOS')}>
                                                            {entry.unit || (poCategory === 'rm' ? 'KG' : 'NOS')}
                                                        </span>
                                                    )}
                                                </td>

                                                {/* Quantity Column */}
                                                <td className="py-2 px-2">
                                                    <div className="space-y-1">
                                                        <div className="flex items-center justify-center gap-1.5">
                                                            <input
                                                                type="number"
                                                                min="0.0001"
                                                                step="any"
                                                                required
                                                                value={
                                                                    (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit
                                                                        ? entry.secondaryQuantity
                                                                        : entry.quantity) || ''
                                                                }
                                                                onChange={(e) => handleQuantityInput(index, parseFloat(e.target.value) || 0)}
                                                                placeholder="0"
                                                                className={`w-full px-2 py-1.5 bg-white dark:bg-slate-800 border rounded-xl text-xs font-bold text-slate-900 dark:text-white text-center font-mono [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${
                                                                    rowErrors.quantity 
                                                                        ? 'border-rose-500 bg-rose-50/40 dark:bg-rose-950/30 ring-1 ring-rose-400' 
                                                                        : (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit)
                                                                            ? 'border-indigo-300 dark:border-indigo-700 focus:ring-2 focus:ring-indigo-500'
                                                                            : 'border-slate-200 dark:border-slate-700 focus:ring-2 focus:ring-cyan-500'
                                                                }`}
                                                                title={`Quantity: ${(entry.rateUnit === 'secondary' && entry.hasSecondaryUnit ? entry.secondaryQuantity : entry.quantity) || 0} ${entry.rateUnit === 'secondary' && entry.hasSecondaryUnit ? entry.secondaryUnit : entry.unit}`}
                                                            />
                                                            <span className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold shrink-0 border ${
                                                                (entry.rateUnit === 'secondary' && entry.hasSecondaryUnit)
                                                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                                                                    : 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
                                                            }`}>
                                                                {entry.rateUnit === 'secondary' && entry.hasSecondaryUnit ? entry.secondaryUnit : entry.unit}
                                                            </span>
                                                        </div>

                                                        {/* Live Auto-Conversion Reference Badge */}
                                                        {entry.hasSecondaryUnit && entry.secondaryUnit && (
                                                            <div className="text-[9.5px] text-center font-mono font-medium text-slate-500 dark:text-slate-400 truncate" title={entry.rateUnit === 'secondary' ? `≈ ${Number(entry.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${entry.unit}` : `≈ ${Number(entry.secondaryQuantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${entry.secondaryUnit}`}>
                                                                {entry.rateUnit === 'secondary' ? (
                                                                    <span>≈ <strong className="text-cyan-700 dark:text-cyan-300">{Number(entry.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong> {entry.unit}</span>
                                                                ) : (
                                                                    <span>≈ <strong className="text-indigo-700 dark:text-indigo-300">{Number(entry.secondaryQuantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })}</strong> {entry.secondaryUnit}</span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>
                                                    {rowErrors.quantity && (
                                                        <p className="text-[10px] font-bold text-rose-600 text-center mt-0.5">Qty &gt; 0 req.</p>
                                                    )}
                                                </td>

                                                {/* Rate / Price Column */}
                                                <td className="py-2 px-2">
                                                    <div className="space-y-1">
                                                        <div className="flex items-center justify-end gap-1.5">
                                                            <input
                                                                type="number"
                                                                min="0"
                                                                step="any"
                                                                value={entry.rate || ''}
                                                                title={`Rate: ₹${entry.rate || 0} / ${entry.rateUnit === 'secondary' ? entry.secondaryUnit : entry.unit}`}
                                                                onChange={(e) => updateEntry(index, 'rate', parseFloat(e.target.value) || 0)}
                                                                placeholder="0.00"
                                                                className="w-full px-2 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white text-right font-mono focus:ring-2 focus:ring-cyan-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                            />
                                                            <span className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold shrink-0 border ${
                                                                entry.rateUnit === 'secondary'
                                                                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
                                                                    : 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
                                                            }`}>
                                                                /{entry.rateUnit === 'secondary' ? entry.secondaryUnit : entry.unit}
                                                            </span>
                                                        </div>

                                                        {entry.hasSecondaryUnit && entry.secondaryUnit && entry.rate > 0 && (
                                                            <div className="text-[9.5px] text-slate-400 font-mono text-right italic truncate">
                                                                {entry.rateUnit === 'secondary' 
                                                                    ? `≈ ₹${Number(entry.primaryRate || 0).toFixed(2)}/${entry.unit}` 
                                                                    : `≈ ₹${Number(entry.secondaryRate || 0).toFixed(2)}/${entry.secondaryUnit}`}
                                                            </div>
                                                        )}
                                                    </div>
                                                </td>

                                                {/* Line Amount / Total Column */}
                                                <td className="py-2 px-2.5 text-right font-mono font-extrabold text-slate-900 dark:text-white">
                                                    <div
                                                        className="w-full ml-auto truncate"
                                                        title={`₹${entry.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                                    >
                                                        ₹{entry.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </div>
                                                </td>

                                                {/* Actions: Add New Line (+) & Delete (Trash) */}
                                                <td className="py-2 px-2 text-center">
                                                    <div className="flex items-center justify-center gap-1">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleInsertEntryAfter(index)}
                                                            className="p-1.5 text-cyan-600 hover:text-white bg-cyan-50 hover:bg-cyan-600 dark:bg-cyan-950/50 dark:text-cyan-300 dark:hover:bg-cyan-600 rounded-lg border border-cyan-200 dark:border-cyan-800 transition-colors cursor-pointer"
                                                            title="Add new line item"
                                                        >
                                                            <Plus className="w-3.5 h-3.5" />
                                                        </button>
                                                        {materialEntries.length > 1 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveEntry(index)}
                                                                className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-lg transition-colors cursor-pointer"
                                                                title="Delete this row"
                                                            >
                                                                <Trash2 className="w-3.5 h-3.5" />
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

                        {/* Mobile Touch-Friendly Card View - Each Field on its Own Individual Line */}
                        <div className="block lg:hidden p-3 space-y-3 bg-slate-50 dark:bg-slate-900/60">
                            {visibleEntriesWithIndex.map(({ item: entry, index }) => {
                                const rowErrors = hasAttemptedSubmit ? getItemErrors(entry) : {};
                                const isDuplicate = duplicateMap.has(index);
                                const duplicateIndices = duplicateMap.get(index) || [];
                                const fullItemLabel = entry.materialName
                                    ? (entry.description ? `${entry.materialName} — ${entry.description}` : entry.materialName)
                                    : '';

                                return (
                                    <div 
                                        key={index} 
                                        id={`po-item-row-${index}`}
                                        className={`p-3.5 rounded-2xl border shadow-xs space-y-2.5 ${
                                            Object.keys(rowErrors).length > 0 
                                                ? 'bg-rose-50/40 dark:bg-rose-950/20 border-rose-300 dark:border-rose-900' 
                                                : isDuplicate
                                                    ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700'
                                                    : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                                        }`}
                                    >
                                        <div className="flex items-center justify-between pb-1.5 border-b border-slate-100 dark:border-slate-700">
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-cyan-700 dark:text-cyan-300 bg-cyan-50 dark:bg-cyan-950/60 px-2.5 py-0.5 rounded-lg">
                                                    Item #{index + 1}
                                                </span>
                                                {poCategory !== 'service' && entry.materialName && renderItemTypeBadge(entry.itemType)}
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    onClick={() => handleInsertEntryAfter(index)}
                                                    className="p-1.5 text-cyan-600 hover:text-cyan-700 bg-cyan-50 dark:bg-cyan-950/50 rounded-lg border border-cyan-200 dark:border-cyan-800"
                                                    title="Add new line item"
                                                >
                                                    <Plus className="w-3.5 h-3.5" />
                                                </button>
                                                {materialEntries.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleRemoveEntry(index)}
                                                        className="text-rose-500 hover:text-rose-700 p-1.5 cursor-pointer"
                                                        title="Delete"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Line 1: Material / Service Name */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                {poCategory === 'service' ? 'Service Name' : 'Material Name'} <span className="text-rose-500">*</span>
                                            </label>
                                            {poCategory === 'service' ? (
                                                <input
                                                    type="text"
                                                    value={entry.materialName || ''}
                                                    onChange={(e) => updateEntry(index, 'materialName', e.target.value)}
                                                    placeholder="Enter custom service name..."
                                                    className={`w-full px-3 py-2 bg-white dark:bg-slate-800 border rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500 ${
                                                        rowErrors.materialName || isDuplicate
                                                            ? 'border-rose-400 dark:border-rose-600'
                                                            : 'border-slate-300 dark:border-slate-700'
                                                    }`}
                                                />
                                            ) : (
                                                <SearchableSelect
                                                    options={currentOptionsToUse}
                                                    value={entry.material || ''}
                                                    displayLabel={fullItemLabel || undefined}
                                                    onChange={(val: any) => handleMaterialSelect(index, val)}
                                                    hasError={Boolean(rowErrors.materialName || isDuplicate)}
                                                    placeholder="Search RM, BO, Consumable or FG..."
                                                />
                                            )}
                                        </div>

                                        {/* Duplicate Warning in Mobile */}
                                        {isDuplicate && (
                                            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-100/90 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 text-[11px] font-bold border border-amber-300 dark:border-amber-700">
                                                <AlertCircle size={13} className="text-amber-600 shrink-0" />
                                                <span>Duplicate of Row #{duplicateIndices.map(i => i + 1).join(', #')}</span>
                                            </div>
                                        )}

                                        {/* Line 2: Description */}
                                        <div>
                                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                                                Description
                                            </label>
                                            <input
                                                type="text"
                                                placeholder="Description / Specification..."
                                                value={entry.description}
                                                title={entry.description || undefined}
                                                onChange={(e) => updateEntry(index, 'description', e.target.value)}
                                                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-700 dark:text-slate-300"
                                            />
                                        </div>

                                        {/* Line 3: HSN / SAC Code (Single Individual Line) */}
                                        <div className="flex items-center justify-between gap-3">
                                            <label className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                                                HSN / SAC Code
                                            </label>
                                            <input
                                                type="text"
                                                maxLength={8}
                                                value={entry.hsnCode}
                                                onChange={(e) => updateEntry(index, 'hsnCode', e.target.value)}
                                                placeholder="72083800"
                                                className="w-40 px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono text-right font-bold"
                                            />
                                        </div>

                                        {/* Line 4: Count (Single Individual Line) */}
                                        <div className="flex items-center justify-between gap-3">
                                            <label className="text-xs font-bold text-amber-700 dark:text-amber-400 shrink-0">
                                                Count (Pcs)
                                            </label>
                                            <input
                                                type="number"
                                                min="0"
                                                max="99999"
                                                value={entry.pieceCount || ''}
                                                onChange={(e) => updateEntry(index, 'pieceCount', parseInt(e.target.value) || 0)}
                                                placeholder="0"
                                                className="w-40 px-3 py-1.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 rounded-xl text-xs font-mono font-bold text-right text-amber-900 dark:text-amber-200"
                                            />
                                        </div>

                                        {/* Line 5: Unit / UOM (Single Individual Line) */}
                                        <div className="flex items-center justify-between gap-3">
                                            <label className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                                                Unit / UOM <span className="text-rose-500">*</span>
                                            </label>
                                            {poCategory === 'service' ? (
                                                <select
                                                    value={entry.unit || 'Nos'}
                                                    onChange={(e) => updateEntry(index, 'unit', e.target.value)}
                                                    className="w-40 px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-violet-500 cursor-pointer"
                                                >
                                                    {entry.unit && !SERVICE_UOM_OPTIONS.includes(entry.unit) && (
                                                        <option value={entry.unit}>{entry.unit}</option>
                                                    )}
                                                    {SERVICE_UOM_OPTIONS.map((uom) => (
                                                        <option key={uom} value={uom}>
                                                            {uom}
                                                        </option>
                                                    ))}
                                                </select>
                                            ) : entry.hasSecondaryUnit && entry.secondaryUnit ? (
                                                <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 w-40">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleUnitToggle(index, 'primary')}
                                                        className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                                            entry.rateUnit !== 'secondary'
                                                                ? 'bg-cyan-600 text-white shadow-xs'
                                                                : 'text-slate-600 dark:text-slate-400'
                                                        }`}
                                                    >
                                                        {entry.unit}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleUnitToggle(index, 'secondary')}
                                                        className={`flex-1 py-1 px-2 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                                                            entry.rateUnit === 'secondary'
                                                                ? 'bg-indigo-600 text-white shadow-xs'
                                                                : 'text-slate-600 dark:text-slate-400'
                                                        }`}
                                                    >
                                                        {entry.secondaryUnit}
                                                    </button>
                                                </div>
                                            ) : (
                                                <input
                                                    type="text"
                                                    value={entry.unit}
                                                    onChange={(e) => updateEntry(index, 'unit', e.target.value)}
                                                    className="w-40 px-3 py-1.5 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-right"
                                                />
                                            )}
                                        </div>

                                        {/* Line 6: Quantity (Single Individual Line) */}
                                        <div className="space-y-1">
                                            <div className="flex items-center justify-between gap-3">
                                                <label className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                                                    Quantity ({entry.rateUnit === 'secondary' && entry.hasSecondaryUnit ? entry.secondaryUnit : entry.unit}) <span className="text-rose-500">*</span>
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
                                                    onChange={(e) => handleQuantityInput(index, parseFloat(e.target.value) || 0)}
                                                    placeholder="0"
                                                    className={`w-40 px-3 py-1.5 bg-white dark:bg-slate-900 border rounded-xl text-xs font-bold text-right font-mono ${
                                                        rowErrors.quantity ? 'border-rose-500 ring-1 ring-rose-400' : 'border-slate-200 dark:border-slate-700'
                                                    }`}
                                                />
                                            </div>
                                            {entry.hasSecondaryUnit && entry.secondaryUnit && (
                                                <div className="text-[10px] text-right font-mono text-slate-400">
                                                    {entry.rateUnit === 'secondary'
                                                        ? `≈ ${Number(entry.quantity || 0).toFixed(2)} ${entry.unit}`
                                                        : `≈ ${Number(entry.secondaryQuantity || 0).toFixed(2)} ${entry.secondaryUnit}`}
                                                </div>
                                            )}
                                        </div>

                                        {/* Line 7: Rate (Single Individual Line) */}
                                        <div className="space-y-1">
                                            <div className="flex items-center justify-between gap-3">
                                                <label className="text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                                                    Rate (₹ / {entry.rateUnit === 'secondary' && entry.secondaryUnit ? entry.secondaryUnit : entry.unit})
                                                </label>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="any"
                                                    value={entry.rate || ''}
                                                    onChange={(e) => updateEntry(index, 'rate', parseFloat(e.target.value) || 0)}
                                                    placeholder="0.00"
                                                    className="w-40 px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-right font-mono"
                                                />
                                            </div>
                                            {entry.hasSecondaryUnit && entry.secondaryUnit && entry.rate > 0 && (
                                                <div className="text-[10px] text-slate-400 font-mono text-right italic">
                                                    {entry.rateUnit === 'secondary' 
                                                        ? `≈ ₹${Number(entry.primaryRate || 0).toFixed(2)}/${entry.unit}` 
                                                        : `≈ ₹${Number(entry.secondaryRate || 0).toFixed(2)}/${entry.secondaryUnit}`}
                                                </div>
                                            )}
                                        </div>

                                        {/* Line 8: Amount (Single Individual Line) */}
                                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-700 text-xs">
                                            <span className="text-slate-600 dark:text-slate-300 font-bold">Amount (₹):</span>
                                            <span className="font-mono font-extrabold text-sm text-slate-900 dark:text-white">
                                                ₹{entry.amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Add Item Action Bar */}
                        <div className="p-3 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={handleAddEntry}
                                    className="px-5 py-2 bg-cyan-600 hover:bg-cyan-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
                                >
                                    <Plus size={16} /> Add Item
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowSteelCalc(prev => !prev)}
                                    className="hidden lg:inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-95"
                                    title="Open Material Weight Calculator (Desktop Only)"
                                >
                                    <Calculator size={15} />
                                    <span>{showSteelCalc ? 'Hide Weight Calculator' : 'Material Weight Calculator'}</span>
                                </button>
                            </div>

                            {materialEntries.length > 5 && (
                                <button
                                    type="button"
                                    onClick={handleRemoveEmptyEntries}
                                    className="px-3 py-2 text-slate-500 hover:text-rose-600 dark:text-slate-400 text-xs font-semibold transition-colors cursor-pointer"
                                    title="Clean up empty rows"
                                >
                                    Clear Empty Rows
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Logistics, Tax, and Financial Summary Section */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                        
                        {/* Left: Logistics & Packaging Charges & Notes */}
                        <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-4">
                            <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                                <Truck className="w-4 h-4 text-cyan-600" />
                                <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                                    Logistics, Packaging & Notes
                                </h4>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Freight / Transport Mode</label>
                                    <input
                                        type="text"
                                        value={transportType}
                                        onChange={(e) => setTransportType(e.target.value)}
                                        placeholder="Road Freight, Door Delivery..."
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-medium"
                                    />
                                </div>
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Freight Charges (₹)</label>
                                        <button
                                            type="button"
                                            onClick={() => setIsTransportationTaxable(prev => !prev)}
                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer border ${
                                                isTransportationTaxable
                                                    ? 'bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 border-cyan-300 dark:border-cyan-700 shadow-2xs ring-1 ring-cyan-500/20'
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                                            }`}
                                            title={isTransportationTaxable ? 'Freight is included in GST. Click to make Non-Taxable.' : 'Freight is exempt from GST. Click to include in GST.'}
                                        >
                                            <span className={`w-1.5 h-1.5 rounded-full ${isTransportationTaxable ? 'bg-cyan-600 dark:bg-cyan-400' : 'bg-slate-400'}`} />
                                            <span>
                                                {isTransportationTaxable
                                                    ? `Taxable (+${taxRate}% GST${totals.transportationTaxAmount > 0 ? `: ₹${totals.transportationTaxAmount.toFixed(2)}` : ''})`
                                                    : 'Non-Taxable'}
                                            </span>
                                        </button>
                                    </div>
                                    <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={transportCharge || ''}
                                        onChange={(e) => setTransportCharge(parseFloat(e.target.value) || 0)}
                                        placeholder="0.00"
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono font-bold"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Packaging Type</label>
                                    <input
                                        type="text"
                                        value={packingType}
                                        onChange={(e) => setPackingType(e.target.value)}
                                        placeholder="Standard Wooden Box..."
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-medium"
                                    />
                                </div>
                                <div>
                                    <div className="flex items-center justify-between mb-1">
                                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300">Packaging Charges (₹)</label>
                                        <button
                                            type="button"
                                            onClick={() => setIsPackingTaxable(prev => !prev)}
                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-bold transition-all cursor-pointer border ${
                                                isPackingTaxable
                                                    ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700 shadow-2xs ring-1 ring-amber-500/20'
                                                    : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                                            }`}
                                            title={isPackingTaxable ? 'Packaging is included in GST. Click to make Non-Taxable.' : 'Packaging is exempt from GST. Click to include in GST.'}
                                        >
                                            <span className={`w-1.5 h-1.5 rounded-full ${isPackingTaxable ? 'bg-amber-600 dark:bg-amber-400' : 'bg-slate-400'}`} />
                                            <span>
                                                {isPackingTaxable
                                                    ? `Taxable (+${taxRate}% GST${totals.packingTaxAmount > 0 ? `: ₹${totals.packingTaxAmount.toFixed(2)}` : ''})`
                                                    : 'Non-Taxable'}
                                            </span>
                                        </button>
                                    </div>
                                    <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={packingCharge || ''}
                                        onChange={(e) => setPackingCharge(parseFloat(e.target.value) || 0)}
                                        placeholder="0.00"
                                        className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono font-bold"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Terms & Conditions / Remarks</label>
                                <textarea
                                    rows={2}
                                    value={remarks}
                                    onChange={(e) => setRemarks(e.target.value)}
                                    placeholder="Payment terms, delivery schedule, test certificates required..."
                                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium resize-none"
                                />
                            </div>
                        </div>

                        {/* Right: Consolidated GST Tax & Grand Total */}
                        <div className="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col justify-between space-y-4">
                            <div>
                                <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                                    <div className="flex items-center gap-2">
                                        <Percent className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                                        <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                                            Consolidated GST & Grand Total
                                        </h4>
                                    </div>
                                </div>

                                <div className="grid grid-cols-2 gap-3 pt-3 text-xs">
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">GST Tax Type</label>
                                        <select
                                            value={gstType}
                                            onChange={(e) => setGstType(e.target.value as any)}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer focus:ring-2 focus:ring-cyan-500"
                                        >
                                            <option value="intra_state">Intra-State (CGST + SGST)</option>
                                            <option value="inter_state">Inter-State (IGST)</option>
                                        </select>
                                    </div>

                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">GST Tax Rate (%)</label>
                                        <select
                                            value={taxRate}
                                            onChange={(e) => setTaxRate(Number(e.target.value))}
                                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-800 dark:text-slate-100 cursor-pointer focus:ring-2 focus:ring-cyan-500"
                                        >
                                            <option value={0}>0% (Exempted / Nil)</option>
                                            <option value={5}>5% GST</option>
                                            <option value={12}>12% GST</option>
                                            <option value={18}>18% GST (Standard)</option>
                                            <option value={28}>28% GST</option>
                                        </select>
                                    </div>
                                </div>
                            </div>

                            {/* Summary Price Breakdown */}
                            <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
                                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                    <span>Items Subtotal:</span>
                                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                        ₹{subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>

                                {totalLogistics > 0 && (
                                    <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                                        <span>Freight & Packaging:</span>
                                        <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                                            ₹{totalLogistics.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                            {totals.nonTaxableLogistics > 0 && (
                                                <span className="text-[10px] text-amber-600 dark:text-amber-400 ml-1">
                                                    (Exempt: ₹{totals.nonTaxableLogistics.toFixed(2)})
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                )}

                                {totalLogistics > 0 && (
                                    <div className="flex justify-between text-slate-700 dark:text-slate-300 font-bold border-t border-slate-100 dark:border-slate-800 pt-1 text-[11px]">
                                        <span>Taxable Base Amount:</span>
                                        <span className="font-mono text-slate-900 dark:text-slate-100">₹{taxableAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                )}

                                {gstType === 'intra_state' ? (
                                    <>
                                        <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                                            <span>CGST ({cgstRate}% on Taxable Base):</span>
                                            <span className="font-mono text-slate-700 dark:text-slate-300">₹{cgstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                        <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                                            <span>SGST ({sgstRate}% on Taxable Base):</span>
                                            <span className="font-mono text-slate-700 dark:text-slate-300">₹{sgstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    </>
                                ) : (
                                    <div className="flex justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                                        <span>IGST ({igstRate}% on Taxable Base):</span>
                                        <span className="font-mono text-slate-700 dark:text-slate-300">₹{igstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                )}

                                <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                                    <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                                        <input
                                            type="checkbox"
                                            checked={isRoundOffEnabled}
                                            onChange={(e) => setIsRoundOffEnabled(e.target.checked)}
                                            className="w-3.5 h-3.5 text-cyan-600 rounded focus:ring-cyan-500 cursor-pointer"
                                        />
                                        <span>Round Off Total</span>
                                    </label>
                                    {isRoundOffEnabled && totals.roundOff !== 0 && (
                                        <span className={`font-mono font-bold text-xs ${totals.roundOff >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                                            {totals.roundOff > 0 ? '+' : ''}₹{totals.roundOff.toFixed(2)}
                                        </span>
                                    )}
                                </div>

                                <div className="flex justify-between items-baseline pt-3 border-t-2 border-slate-200 dark:border-slate-700 text-sm font-extrabold bg-slate-50 dark:bg-slate-800/60 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 p-4 rounded-b-2xl">
                                    <span className="text-slate-800 dark:text-slate-200 uppercase tracking-wider text-xs font-bold">Grand Total (Incl. GST):</span>
                                    <span className="text-xl font-mono font-extrabold text-cyan-700 dark:text-cyan-400">
                                        ₹{grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Form Action Footer */}
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-3 shrink-0">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={loading}
                            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-cyan-600 to-indigo-600 hover:from-cyan-700 hover:to-indigo-700 text-white text-xs font-extrabold shadow-md hover:shadow-lg transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                        >
                            {loading ? (
                                <span>Saving...</span>
                            ) : (
                                <>
                                    <Check size={16} />
                                    <span>{isEditing ? 'Update Outward PO' : 'Create & Release Outward PO'}</span>
                                </>
                            )}
                        </button>
                    </div>
                </form>
            </div>
        </div>

        {/* Quick Item Master Modal for on-the-fly item registration */}
        <QuickItemMasterModal
            isOpen={isQuickItemModalOpen}
            onClose={() => {
                setIsQuickItemModalOpen(false);
                setQuickItemInitialName('');
                setQuickItemTargetIndex(null);
            }}
            defaultType={poCategory}
            initialName={quickItemInitialName}
            categories={categoriesList}
            locations={locationsList}
            contextLabel="Purchase Order"
            onItemCreated={handleQuickItemCreated}
        />

        {/* Quick Vendor Master Modal for on-the-fly vendor registration */}
        <QuickVendorMasterModal
            isOpen={isQuickVendorModalOpen}
            onClose={() => {
                setIsQuickVendorModalOpen(false);
                setQuickVendorInitialName('');
            }}
            initialName={quickVendorInitialName}
            defaultVendorType={
                poCategory === 'rm'
                    ? 'Rm Vendor'
                    : poCategory === 'bo'
                    ? 'BO Vendor'
                    : 'Consumable Vendor'
            }
            onVendorCreated={handleQuickVendorCreated}
        />
        </>
    );
}
