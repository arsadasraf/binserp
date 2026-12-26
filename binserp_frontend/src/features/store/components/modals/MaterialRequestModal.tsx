import { getSessionAuthFlag } from "@/src/lib/session";
import { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import { RmBoItem } from "@/src/features/store/types/store.types";
import { X, Plus, Trash2, Package, ShoppingCart, Boxes, Layers, Sparkles, ListFilter, Search, Check, AlertTriangle, ChevronDown } from "lucide-react";
import SearchableSelect from "../SearchableSelect";
import { apiGet } from "@/src/lib/api";
import { showWarningDialog, showWarningToast } from "@/src/features/store/utils/storeDialogHelper";
import { formatPrimaryQty, convertPrimaryToSecondaryQty, convertSecondaryToPrimaryQty } from "@/src/utils/dualUomHelper";
import { formatMrpDisplay } from "@/src/utils/mrpDisplayHelper";

export type RequestInventoryType = "rm" | "bo" | "consumable" | "fg";

interface MaterialRequestModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSubmit: (data: any) => void;
    rawMaterials?: any[];
    boughtOuts?: any[];
    materials?: RmBoItem[];
    consumables?: any[];
    inventoryList?: any[];
    inHouseComponents?: any[];
    fgItems?: any[];
    salesOrders?: any[];
    customerPos?: any[];
    loading?: boolean;
    defaultType?: RequestInventoryType | "inhouse";
    allowedTypes?: RequestInventoryType[];
    initialData?: any;
}

export default function MaterialRequestModal({
    isOpen,
    onClose,
    onSubmit,
    rawMaterials = [],
    boughtOuts = [],
    materials = [],
    consumables = [],
    inventoryList = [],
    inHouseComponents = [],
    fgItems = [],
    salesOrders = [],
    customerPos = [],
    loading,
    defaultType = "consumable",
    allowedTypes,
    initialData
}: MaterialRequestModalProps) {
    const [mrpPlans, setMrpPlans] = useState<any[]>([]);

    const effectiveAllowedTypes: RequestInventoryType[] = useMemo(() => {
        if (Array.isArray(allowedTypes) && allowedTypes.length > 0) {
            return allowedTypes;
        }
        return ['consumable', 'rm', 'bo', 'fg'];
    }, [allowedTypes]);

    const initialType: RequestInventoryType = useMemo(() => {
        const raw = defaultType === 'inhouse' ? 'fg' : (defaultType as RequestInventoryType) || 'consumable';
        return effectiveAllowedTypes.includes(raw) ? raw : effectiveAllowedTypes[0] || 'consumable';
    }, [defaultType, effectiveAllowedTypes]);

    const [formData, setFormData] = useState({
        requestNumber: "",
        type: initialType,
        salesOrder: "",
        soNumber: "",
        mrpPlan: "",
        mrpNumber: "",
        targetFgItem: "",
        targetFgItemName: "",
        targetFgItemDescription: "",
        targetFgQuantity: 0,
        items: [{
            material: "",
            itemType: undefined as string | undefined,
            materialName: "",
            materialCode: "",
            materialDescription: "" as string | undefined,
            quantity: 1,
            unit: initialType === 'fg' ? "Nos" : "PCS",
            hasSecondaryUnit: false,
            secondaryUnit: "",
            conversionFactor: 0,
            primaryRatio: 1 as number | undefined,
            secondaryRatio: 1 as number | undefined,
            secondaryQuantity: 0,
            selectedUnit: initialType === 'fg' ? "Nos" : "PCS",
            purpose: "",
            component: undefined as string | undefined,
            consumable: undefined as string | undefined,
            fgItem: undefined as string | undefined,
            currentStock: 0
        }]
    });

    const [autoLoadBom, setAutoLoadBom] = useState<boolean>(false);
    const [isMrpItemPickerOpen, setIsMrpItemPickerOpen] = useState<boolean>(false);
    const [selectedMrpItemIndices, setSelectedMrpItemIndices] = useState<Set<number>>(new Set());
    const [mrpPickerSearch, setMrpPickerSearch] = useState<string>('');

    // Collapsible Multi-Select FG Dropdown state (hidden by default, all FGs selected by default)
    const [isFgDropdownOpen, setIsFgDropdownOpen] = useState<boolean>(false);
    const [selectedFgKeys, setSelectedFgKeys] = useState<string[]>([]);
    const [fgDropdownSearch, setFgDropdownSearch] = useState<string>('');
    const fgDropdownRef = useRef<HTMLDivElement | null>(null);
    const fgDropdownMenuRef = useRef<HTMLDivElement | null>(null);
    const [fgDropdownPos, setFgDropdownPos] = useState<{ top: number; left: number; width: number; openUpward: boolean; maxHeight: number } | null>(null);

    const updateFgDropdownPosition = () => {
        if (!fgDropdownRef.current) return;
        const rect = fgDropdownRef.current.getBoundingClientRect();
        const spaceBelow = window.innerHeight - rect.bottom - 16;
        const spaceAbove = rect.top - 16;
        const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
        const availHeight = openUpward ? spaceAbove : spaceBelow;
        const maxHeight = Math.max(160, Math.min(320, availHeight));
        setFgDropdownPos({
            top: openUpward ? rect.top - 6 : rect.bottom + 6,
            left: rect.left,
            width: rect.width,
            openUpward,
            maxHeight
        });
    };

    useEffect(() => {
        if (!isFgDropdownOpen) {
            setFgDropdownPos(null);
            return;
        }
        updateFgDropdownPosition();
        const handleClickOutside = (e: MouseEvent) => {
            const target = e.target as Node;
            const insideTrigger = fgDropdownRef.current?.contains(target);
            const insideMenu = fgDropdownMenuRef.current?.contains(target);
            if (!insideTrigger && !insideMenu) {
                setIsFgDropdownOpen(false);
            }
        };
        const handleReposition = () => updateFgDropdownPosition();
        document.addEventListener("mousedown", handleClickOutside);
        window.addEventListener("resize", handleReposition);
        window.addEventListener("scroll", handleReposition, true);
        return () => {
            document.removeEventListener("mousedown", handleClickOutside);
            window.removeEventListener("resize", handleReposition);
            window.removeEventListener("scroll", handleReposition, true);
        };
    }, [isFgDropdownOpen]);

    const createBlankItem = (t: RequestInventoryType = formData.type, mrpNum = formData.mrpNumber) => {
        const defaultUnit = t === 'rm' ? 'KG' : (t === 'fg' ? 'Nos' : 'PCS');
        return {
            material: "",
            itemType: t === 'bo' ? 'Bought Out' : (t === 'fg' ? 'FG Item' : (t === 'consumable' ? 'Consumable' : 'Raw Material')),
            materialName: "",
            materialCode: "",
            materialDescription: "" as string | undefined,
            quantity: 1,
            unit: defaultUnit,
            hasSecondaryUnit: false,
            secondaryUnit: "",
            conversionFactor: 0,
            primaryRatio: 1,
            secondaryRatio: 1,
            secondaryQuantity: 0,
            selectedUnit: defaultUnit,
            purpose: mrpNum ? `Demand for MRP: ${mrpNum}` : "",
            component: undefined as string | undefined,
            consumable: undefined as string | undefined,
            fgItem: undefined as string | undefined,
            currentStock: 0
        };
    };

    const generateRequestNumber = () => {
        const now = new Date();
        const timeStr = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
        const rand = Math.floor(1000 + Math.random() * 9000);
        return `REQ-${timeStr}-${rand}`;
    };

    useEffect(() => {
        if (isOpen) {
            setAutoLoadBom(false);
            setIsMrpItemPickerOpen(false);
            setSelectedMrpItemIndices(new Set());
            setMrpPickerSearch('');

            if (initialData) {
                const initType: RequestInventoryType = (initialData.type === 'inhouse' ? 'fg' : initialData.type) || 'consumable';
                setFormData({
                    requestNumber: initialData.requestNumber || generateRequestNumber(),
                    type: initType,
                    salesOrder: initialData.salesOrder || "",
                    soNumber: initialData.soNumber || "",
                    mrpPlan: initialData.mrpPlan || "",
                    mrpNumber: initialData.mrpNumber || "",
                    targetFgItem: initialData.targetFgItem?._id || initialData.targetFgItem || "",
                    targetFgItemName: initialData.targetFgItemName || "",
                    targetFgItemDescription: initialData.targetFgItemDescription || "",
                    targetFgQuantity: Number(initialData.targetFgQuantity) || 0,
                    items: (initialData.items && initialData.items.length > 0)
                        ? initialData.items.map((it: any) => ({
                            material: it.material?._id || it.material || it.component?._id || it.component || it.consumable?._id || it.consumable || "",
                            itemType: it.itemType,
                            materialName: it.materialName || "",
                            materialCode: it.materialCode || "",
                            materialDescription: it.materialDescription || it.description || it.descriptions || "",
                            quantity: Number(it.quantity) || 1,
                            unit: it.unit || "PCS",
                            hasSecondaryUnit: Boolean(it.hasSecondaryUnit),
                            secondaryUnit: it.secondaryUnit || "",
                            conversionFactor: Number(it.conversionFactor) || 0,
                            secondaryQuantity: Number(it.secondaryQuantity) || 0,
                            selectedUnit: it.selectedUnit || it.unit || "PCS",
                            purpose: it.purpose || "",
                            component: it.component?._id || it.component,
                            consumable: it.consumable?._id || it.consumable,
                            fgItem: it.fgItem?._id || it.fgItem,
                            currentStock: it.currentStock || 0,
                            issuedQuantity: Number(it.issuedQuantity) || 0,
                            pendingQuantity: Number(it.pendingQuantity) || 0,
                            _id: it._id
                        }))
                        : [createBlankItem(initType, initialData.mrpNumber || "")]
                });
            } else {
                const currentInitial: RequestInventoryType = (
                    defaultType === 'inhouse' ? 'fg' : (defaultType as RequestInventoryType) || 'consumable'
                );

                setFormData({
                    requestNumber: generateRequestNumber(),
                    type: currentInitial,
                    salesOrder: "",
                    soNumber: "",
                    mrpPlan: "",
                    mrpNumber: "",
                    targetFgItem: "",
                    targetFgItemName: "",
                    targetFgItemDescription: "",
                    targetFgQuantity: 0,
                    items: [createBlankItem(currentInitial, "")]
                });
            }

            // Fetch active MRP plans
            const token = typeof window !== 'undefined' ? getSessionAuthFlag() || '' : '';
            if (token) {
                apiGet('/api/purchase/mrp/plans', token)
                    .then(res => setMrpPlans(res.mrpPlans || []))
                    .catch(err => console.error('Failed to load MRP plans in request modal:', err));
            }
        }
    }, [isOpen, defaultType, initialData]);

    // Filter only ACTIVE (NOT COMPLETED) MRP Plans
    const activeMrpPlans = useMemo(() => {
        return (mrpPlans || []).filter((plan: any) => plan.status !== 'Completed');
    }, [mrpPlans]);

    // Keyword searchable MRP options
    const mrpOptions = useMemo(() => {
        return activeMrpPlans.map((plan: any) => {
            const fgNames = (plan.fgItems || []).map((f: any) => f.fgItemName).filter(Boolean).join(', ');
            return {
                value: plan._id,
                label: formatMrpDisplay(plan) || plan.mrpNumber,
                description: `${plan.customerName || 'Internal Demand'}${plan.customerPoNumber ? ` • PO: ${plan.customerPoNumber}` : ''}${fgNames ? ` • FG: ${fgNames}` : ''} (${plan.status || 'Planned'})`,
                code: plan.mrpNumber
            };
        });
    }, [activeMrpPlans]);

    // Enforce compulsory MRP selection for RM, BO, and FG requests
    const isMrpRequired = ['rm', 'bo', 'fg'].includes((formData.type || '').toLowerCase());
    const isMrpMissing = isMrpRequired && !formData.mrpPlan;

    // Safe multi-attribute description extractor
    const getDescStr = (item: any): string => {
        if (!item) return '';
        const val = item.descriptions || item.description || item.specification || item.specifications || item.grade || item.size || item.thickness || item.materialType || (typeof item.categoryId === 'object' ? item.categoryId?.name : '') || item.category || '';
        return String(val || '').trim();
    };

    // Effective item lists strictly separated for each category
    const effectiveRMList = useMemo(() => {
        if (rawMaterials && rawMaterials.length > 0) return rawMaterials;
        return (materials || []).filter((m: any) => {
            const t = (m.itemType || '').toString().trim().toLowerCase();
            const c = (m.code || '').toUpperCase();
            return t !== 'bought out' && t !== 'bo' && !c.startsWith('BO-');
        });
    }, [rawMaterials, materials]);

    const effectiveBOList = useMemo(() => {
        if (boughtOuts && boughtOuts.length > 0) return boughtOuts;
        return (materials || []).filter((m: any) => {
            const t = (m.itemType || '').toString().trim().toLowerCase();
            const c = (m.code || '').toUpperCase();
            return t === 'bought out' || t === 'bo' || c.startsWith('BO-');
        });
    }, [boughtOuts, materials]);

    const effectiveFGList = useMemo(() => {
        if (fgItems && fgItems.length > 0) return fgItems;
        return inHouseComponents || [];
    }, [fgItems, inHouseComponents]);

    const activeSelectedPlan = useMemo(() => {
        if (!formData.mrpPlan) return null;
        return (mrpPlans || []).find((p: any) => p._id === formData.mrpPlan) || null;
    }, [formData.mrpPlan, mrpPlans]);

    const getFgOptionKey = (fg: any, idx: number) => {
        const fId = fg?.fgItem?._id ? String(fg.fgItem._id) : (fg?.fgItem ? String(fg.fgItem) : "");
        const fName = String(fg?.fgItemName || "").trim();
        return `${fId || fName}__${idx}`;
    };

    const planFgEntries = useMemo(() => {
        const list = Array.isArray(activeSelectedPlan?.fgItems) ? activeSelectedPlan.fgItems : [];
        return list.map((fg: any, idx: number) => ({
            key: getFgOptionKey(fg, idx),
            fg,
            idx
        }));
    }, [activeSelectedPlan]);

    // Sync selectedFgKeys when MRP plans finish loading (for edit mode or newly selected plan)
    useEffect(() => {
        if (!activeSelectedPlan) {
            setSelectedFgKeys([]);
            setIsFgDropdownOpen(false);
            return;
        }
        const allKeys = planFgEntries.map((e: any) => e.key);
        if (allKeys.length === 0) {
            setSelectedFgKeys([]);
            return;
        }
        // If editing a request that was saved with a specific target FG, pre-select matching FG(s)
        if (formData.targetFgItem || formData.targetFgItemName) {
            const cleanId = formData.targetFgItem ? String(formData.targetFgItem) : "";
            const targetNames = String(formData.targetFgItemName || "")
                .split(",")
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean);
            const matched = planFgEntries
                .filter((e: any) => {
                    const fId = e.fg?.fgItem?._id ? String(e.fg.fgItem._id) : (e.fg?.fgItem ? String(e.fg.fgItem) : "");
                    const fName = String(e.fg?.fgItemName || "").trim().toLowerCase();
                    return (cleanId && fId === cleanId) || (fName && targetNames.includes(fName));
                })
                .map((e: any) => e.key);
            if (matched.length > 0) {
                setSelectedFgKeys(matched);
                return;
            }
        }
        // Default: select ALL FGs in the MRP
        setSelectedFgKeys(allKeys);
    }, [activeSelectedPlan?._id]);

    const selectedFgObjects = useMemo(() => {
        if (!planFgEntries.length) return [];
        const keySet = new Set(selectedFgKeys);
        return planFgEntries.filter((e: any) => keySet.has(e.key)).map((e: any) => e.fg);
    }, [planFgEntries, selectedFgKeys]);

    const isAllFgsSelected = planFgEntries.length > 0 && selectedFgKeys.length === planFgEntries.length;

    const getMrpBomItems = (selectedPlan: any, reqType: RequestInventoryType, scopedFgsOverride?: any[] | null): any[] => {
        if (!selectedPlan) return [];
        const allPlanFgs = Array.isArray(selectedPlan.fgItems) ? selectedPlan.fgItems : [];
        let scopedFgs: any[] | null = null;
        if (scopedFgsOverride !== undefined) {
            scopedFgs = scopedFgsOverride;
        } else if (allPlanFgs.length > 0 && selectedFgKeys.length > 0 && selectedFgKeys.length < allPlanFgs.length) {
            scopedFgs = selectedFgObjects;
        } else {
            scopedFgs = null; // All FGs selected -> entire MRP
        }

        const scopedNamesLabel = scopedFgs && scopedFgs.length > 0
            ? scopedFgs.map((f: any) => f.fgItemName).filter(Boolean).join(', ')
            : '';
        const purposeSuffix = scopedNamesLabel
            ? `Demand for MRP: ${selectedPlan.mrpNumber} | FG: ${scopedNamesLabel}`
            : `Demand for MRP: ${selectedPlan.mrpNumber}`;

        let populatedItems: any[] = [];
        if (reqType === 'fg' && allPlanFgs.length > 0) {
            const fgSourceList = (scopedFgs && scopedFgs.length > 0) ? scopedFgs : allPlanFgs;
            populatedItems = fgSourceList.map((f: any) => {
                const comp = effectiveFGList.find((c: any) => (c._id === f.fgItem || c.name === f.fgItemName));
                const hasSec = Boolean(comp?.hasSecondaryUnit);
                const secUnit = comp?.secondaryUnit || "";
                const convFactor = Number(comp?.conversionFactor) || 0;
                const qty = formatPrimaryQty(f.quantity || 1);
                const secQty = hasSec && convFactor ? convertPrimaryToSecondaryQty(qty, convFactor) : 0;
                return {
                    material: comp?._id || f.fgItem || '',
                    itemType: 'FG Item',
                    materialName: f.fgItemName,
                    materialCode: f.fgItemCode || '',
                    materialDescription: f.description || comp?.description || '',
                    quantity: qty,
                    unit: f.unit || 'Nos',
                    hasSecondaryUnit: hasSec,
                    secondaryUnit: secUnit,
                    conversionFactor: convFactor,
                    secondaryQuantity: secQty,
                    selectedUnit: f.unit || 'Nos',
                    purpose: `Production for MRP: ${selectedPlan.mrpNumber}`,
                    component: comp?._id || f.fgItem,
                    fgItem: comp?._id || f.fgItem,
                    consumable: undefined,
                    currentStock: comp?.quantity || 0
                };
            });
        } else {
            let sourceRequirements: any[] = [];
            let searchList: any[] = effectiveRMList;
            let defaultItemType = 'Raw Material';

            if (scopedFgs && scopedFgs.length > 0) {
                // Merge & aggregate nestedMaterials across all selected FGs
                const classifyNested = (r: any) => {
                    const t = `${r.itemType || ''} ${r.category || ''}`.toLowerCase();
                    const c = (r.materialCode || '').toUpperCase();
                    if (t.includes('consumable')) return 'consumable';
                    if (t.includes('bought') || t.includes('bo') || c.startsWith('BO-')) return 'bo';
                    return 'rm';
                };
                const targetBucket = reqType === 'bo' ? 'bo' : (reqType === 'consumable' ? 'consumable' : 'rm');
                searchList = reqType === 'bo' ? effectiveBOList : (reqType === 'consumable' ? (consumables || []) : effectiveRMList);
                defaultItemType = reqType === 'bo' ? 'Bought Out' : (reqType === 'consumable' ? 'Consumable' : 'Raw Material');

                const mergedMap = new Map<string, any>();
                scopedFgs.forEach((fgObj: any) => {
                    const fgNested = Array.isArray(fgObj?.nestedMaterials) ? fgObj.nestedMaterials : [];
                    fgNested
                        .filter((r: any) => classifyNested(r) === targetBucket)
                        .forEach((r: any) => {
                            const key = String(r.material || r.materialCode || r.materialName || '').trim().toLowerCase();
                            if (!key) return;
                            const reqQty = Number(r.requiredQuantity || r.totalRequired || 0);
                            if (mergedMap.has(key)) {
                                const prev = mergedMap.get(key);
                                prev.totalRequired = (Number(prev.totalRequired) || 0) + reqQty;
                                prev.requiredQuantity = prev.totalRequired;
                            } else {
                                mergedMap.set(key, {
                                    ...r,
                                    totalRequired: reqQty || 1,
                                    requiredQuantity: reqQty || 1
                                });
                            }
                        });
                });
                sourceRequirements = Array.from(mergedMap.values());
            } else if (reqType === 'bo') {
                sourceRequirements = (Array.isArray(selectedPlan.boRequirements) && selectedPlan.boRequirements.length > 0)
                    ? selectedPlan.boRequirements
                    : (selectedPlan.rmRequirements || []).filter((r: any) => (r.itemType || '').toLowerCase().includes('bo') || (r.category || '').toLowerCase().includes('bought'));
                searchList = effectiveBOList;
                defaultItemType = 'Bought Out';
            } else if (reqType === 'consumable') {
                sourceRequirements = selectedPlan.consumableRequirements || [];
                searchList = consumables || [];
                defaultItemType = 'Consumable';
            } else {
                sourceRequirements = selectedPlan.rmRequirements || [];
                searchList = effectiveRMList;
                defaultItemType = 'Raw Material';
            }

            if (Array.isArray(sourceRequirements) && sourceRequirements.length > 0) {
                populatedItems = sourceRequirements.map((r: any) => {
                    const mat = searchList.find((m: any) => (m._id === r.material || m.name === r.materialName || (m.code && m.code === r.materialCode)));
                    const hasSec = Boolean(mat?.hasSecondaryUnit || r.hasSecondaryUnit);
                    const secUnit = mat?.secondaryUnit || r.secondaryUnit || "";
                    let convFactor = Number(mat?.conversionFactor || r.conversionFactor) || 0;
                    const pRatio = Number(mat?.primaryRatio || r.primaryRatio || 1);
                    const sRatio = Number(mat?.secondaryRatio || r.secondaryRatio || 1);
                    if (convFactor <= 0 && pRatio > 0 && sRatio > 0) {
                        convFactor = sRatio / pRatio;
                    }
                    if (convFactor <= 0) convFactor = 1;
                    
                    const totalNeeded = Number(r.requiredQuantity || r.totalRequired || 1);
                    const liveStock = Number(mat?.quantity ?? mat?.currentStock ?? r.currentStock ?? 0);
                    const qty = formatPrimaryQty(liveStock > 0 ? Math.min(totalNeeded, liveStock) : totalNeeded);
                    const secQty = (hasSec && convFactor > 0) ? convertPrimaryToSecondaryQty(qty, convFactor) : 0;

                    const itemUnit = (mat?.unit || r.unit || (defaultItemType === 'Raw Material' ? 'KG' : 'PCS')).toString().trim();
                    // For RM, default to Secondary UOM (e.g. NOS) if secondary UOM exists
                    const defaultUnit = (defaultItemType === 'Raw Material' && hasSec && secUnit) ? secUnit : itemUnit;
                    return {
                        material: mat?._id || r.material || '',
                        itemType: defaultItemType,
                        materialName: r.materialName || mat?.name || '',
                        materialCode: r.materialCode || mat?.code || '',
                        materialDescription: r.description || mat?.descriptions || mat?.description || '',
                        quantity: qty,
                        unit: itemUnit,
                        hasSecondaryUnit: hasSec,
                        secondaryUnit: secUnit,
                        conversionFactor: convFactor,
                        primaryRatio: pRatio,
                        secondaryRatio: sRatio,
                        secondaryQuantity: secQty,
                        selectedUnit: defaultUnit,
                        purpose: purposeSuffix,
                        consumable: reqType === 'consumable' ? (mat?._id || r.material) : undefined,
                        component: undefined,
                        fgItem: undefined,
                        currentStock: liveStock
                    };
                });
            }
        }
        return populatedItems;
    };

    const availableBomCount = useMemo(() => {
        if (!activeSelectedPlan) return 0;
        if (!isAllFgsSelected && selectedFgObjects.length > 0) {
            if (formData.type === 'fg') return selectedFgObjects.length;
            return getMrpBomItems(activeSelectedPlan, formData.type, selectedFgObjects).length;
        }
        if (formData.type === 'fg') {
            return (activeSelectedPlan.fgItems || []).length;
        }
        if (formData.type === 'bo') {
            const boReq = (Array.isArray(activeSelectedPlan.boRequirements) && activeSelectedPlan.boRequirements.length > 0)
                ? activeSelectedPlan.boRequirements
                : (activeSelectedPlan.rmRequirements || []).filter((r: any) => (r.itemType || '').toLowerCase().includes('bo') || (r.category || '').toLowerCase().includes('bought'));
            return boReq.length;
        }
        if (formData.type === 'consumable') {
            return (activeSelectedPlan.consumableRequirements || []).length;
        }
        return (activeSelectedPlan.rmRequirements || []).length;
    }, [activeSelectedPlan, isAllFgsSelected, selectedFgObjects, formData.type]);

    const mrpRequirementMap = useMemo(() => {
        const map = new Map<string, { reqQty: number; unit: string }>();
        if (!activeSelectedPlan) return map;
        let reqs: any[] = [];
        if (formData.type === 'fg') {
            (activeSelectedPlan.fgItems || []).forEach((f: any) => {
                const qty = f.quantity || 1;
                const u = f.unit || 'Nos';
                if (f.fgItem) map.set(f.fgItem.toString(), { reqQty: qty, unit: u });
                if (f.fgItemName) map.set(f.fgItemName.toLowerCase().trim(), { reqQty: qty, unit: u });
            });
            return map;
        }
        if (formData.type === 'bo') {
            reqs = (Array.isArray(activeSelectedPlan.boRequirements) && activeSelectedPlan.boRequirements.length > 0)
                ? activeSelectedPlan.boRequirements
                : (activeSelectedPlan.rmRequirements || []).filter((r: any) => (r.itemType || '').toLowerCase().includes('bo') || (r.category || '').toLowerCase().includes('bought'));
        } else if (formData.type === 'consumable') {
            reqs = activeSelectedPlan.consumableRequirements || [];
        } else {
            reqs = activeSelectedPlan.rmRequirements || [];
        }

        reqs.forEach((r: any) => {
            const qty = Number(r.requiredQuantity || r.totalRequired || 1);
            const u = r.unit || '';
            if (r.material) map.set(r.material.toString(), { reqQty: qty, unit: u });
            if (r.materialCode) map.set(r.materialCode.toLowerCase().trim(), { reqQty: qty, unit: u });
            if (r.materialName) map.set(r.materialName.toLowerCase().trim(), { reqQty: qty, unit: u });
        });
        return map;
    }, [activeSelectedPlan, formData.type]);

    const handleSelectMRPPlan = (planId: string) => {
        const selectedPlan = (mrpPlans || []).find(p => p._id === planId);
        if (!selectedPlan) {
            setFormData(prev => ({
                ...prev,
                mrpPlan: '',
                mrpNumber: '',
                targetFgItem: '',
                targetFgItemName: '',
                targetFgItemDescription: '',
                targetFgQuantity: 0
            }));
            return;
        }

        // If the MRP plan has exactly 1 FG, keep default as All FGs or let user pick any FG cleanly
        setFormData(prev => {
            let updatedItems = prev.items;
            if (autoLoadBom) {
                const bomItems = getMrpBomItems(selectedPlan, prev.type, null);
                if (bomItems.length > 0) {
                    updatedItems = bomItems;
                }
            } else {
                if (updatedItems.length === 1 && !updatedItems[0].material) {
                    updatedItems = [{
                        ...updatedItems[0],
                        purpose: `Demand for MRP: ${selectedPlan.mrpNumber}`
                    }];
                }
            }

            return {
                ...prev,
                mrpPlan: selectedPlan._id,
                mrpNumber: selectedPlan.mrpNumber,
                targetFgItem: '',
                targetFgItemName: '',
                targetFgItemDescription: '',
                targetFgQuantity: 0,
                soNumber: prev.soNumber || selectedPlan.customerName || selectedPlan.remarks || '',
                items: updatedItems
            };
        });
    };

    const applySelectedFgKeys = (nextKeys: string[]) => {
        if (!activeSelectedPlan) return;
        setSelectedFgKeys(nextKeys);
        const keySet = new Set(nextKeys);
        const pickedFgs = planFgEntries.filter((e: any) => keySet.has(e.key)).map((e: any) => e.fg);
        const allSelected = pickedFgs.length === 0 || pickedFgs.length === planFgEntries.length;

        const singleFg = pickedFgs.length === 1 ? pickedFgs[0] : null;
        const fgId = (!allSelected && singleFg)
            ? (singleFg.fgItem?._id ? String(singleFg.fgItem._id) : (singleFg.fgItem ? String(singleFg.fgItem) : ''))
            : '';
        const fgName = !allSelected
            ? pickedFgs.map((f: any) => String(f.fgItemName || '').trim()).filter(Boolean).join(', ')
            : '';
        const fgDesc = (!allSelected && singleFg) ? String(singleFg.description || '').trim() : '';
        const fgQty = !allSelected
            ? pickedFgs.reduce((sum: number, f: any) => sum + (Number(f.quantity) || 0), 0)
            : 0;

        setFormData(prev => {
            let updatedItems = prev.items;
            if (autoLoadBom) {
                const bomItems = getMrpBomItems(activeSelectedPlan, prev.type, allSelected ? null : pickedFgs);
                updatedItems = bomItems.length > 0 ? bomItems : [createBlankItem(prev.type, activeSelectedPlan.mrpNumber)];
            } else if (updatedItems.length === 1 && !updatedItems[0].material) {
                updatedItems = [{
                    ...updatedItems[0],
                    purpose: fgName
                        ? `Demand for MRP: ${activeSelectedPlan.mrpNumber} | FG: ${fgName}`
                        : `Demand for MRP: ${activeSelectedPlan.mrpNumber}`
                }];
            }
            return {
                ...prev,
                targetFgItem: fgId,
                targetFgItemName: fgName,
                targetFgItemDescription: fgDesc,
                targetFgQuantity: fgQty,
                items: updatedItems
            };
        });
    };

    const handleToggleFgSelection = (fgKey: string) => {
        const exists = selectedFgKeys.includes(fgKey);
        const nextKeys = exists
            ? selectedFgKeys.filter((k) => k !== fgKey)
            : [...selectedFgKeys, fgKey];
        applySelectedFgKeys(nextKeys);
    };

    const handleToggleAllFgs = () => {
        if (isAllFgsSelected) {
            applySelectedFgKeys([]);
        } else {
            applySelectedFgKeys(planFgEntries.map((e: any) => e.key));
        }
    };

    const handleToggleAutoLoadBom = (enable: boolean) => {
        setAutoLoadBom(enable);
        if (enable) {
            if (activeSelectedPlan) {
                const bomItems = getMrpBomItems(activeSelectedPlan, formData.type);
                if (bomItems.length > 0) {
                    setFormData(prev => ({
                        ...prev,
                        items: bomItems
                    }));
                }
            }
        } else {
            setFormData(prev => ({
                ...prev,
                items: [createBlankItem(prev.type, prev.mrpNumber)]
            }));
        }
    };

    // Open the selective MRP Item Picker Checklist
    const handleOpenMrpItemPicker = () => {
        if (!activeSelectedPlan) return;
        const bomItems = getMrpBomItems(activeSelectedPlan, formData.type);
        if (bomItems.length === 0) {
            showWarningDialog("No Items Found", `No ${formData.type.toUpperCase()} items found in MRP Plan #${activeSelectedPlan.mrpNumber}`);
            return;
        }
        // Pre-select all available items
        const allIndices = new Set<number>();
        bomItems.forEach((_, idx) => allIndices.add(idx));
        setSelectedMrpItemIndices(allIndices);
        setMrpPickerSearch('');
        setIsMrpItemPickerOpen(true);
    };

    // Import selected items from the MRP Plan into Requested Items table
    const handleImportSelectedMrpItems = () => {
        if (!activeSelectedPlan) return;
        const bomItems = getMrpBomItems(activeSelectedPlan, formData.type);
        const selectedItems: any[] = [];
        selectedMrpItemIndices.forEach(idx => {
            if (bomItems[idx]) {
                selectedItems.push(bomItems[idx]);
            }
        });

        if (selectedItems.length === 0) {
            showWarningToast("Please select at least one item from the MRP Plan to import.");
            return;
        }

        setFormData(prev => {
            const isSingleEmpty = prev.items.length === 1 && !prev.items[0].material && (!prev.items[0].materialName || prev.items[0].materialName.trim() === '');
            return {
                ...prev,
                items: isSingleEmpty ? selectedItems : [...prev.items, ...selectedItems]
            };
        });

        setIsMrpItemPickerOpen(false);
    };

    const getStock = (materialId: string, materialCode?: string, materialName?: string) => {
        if (!materialId && !materialCode && !materialName) return 0;

        // 1. Authoritative Warehouse Live Stock in Inventory collection
        if (inventoryList && inventoryList.length > 0) {
            const stockItem = inventoryList.find((inv: any) => {
                if (!inv) return false;
                const invMatId = (typeof inv.materialId === 'object' && inv.materialId !== null)
                    ? inv.materialId._id
                    : inv.materialId;

                if (materialId && invMatId && invMatId.toString() === materialId.toString()) return true;

                if (materialCode && inv.materialCode &&
                    inv.materialCode.toString().trim().toLowerCase() === materialCode.toString().trim().toLowerCase()) return true;

                if (materialName && inv.materialName &&
                    inv.materialName.toString().trim().toLowerCase() === materialName.toString().trim().toLowerCase()) return true;

                return false;
            });

            if (stockItem && stockItem.currentStock !== undefined) return Number(stockItem.currentStock) || 0;
        }

        // 2. FG Items / In-House Components
        if (formData.type === 'fg') {
            if (effectiveFGList && effectiveFGList.length > 0) {
                const comp = effectiveFGList.find((c: any) => c._id === materialId || c.code === materialCode || c.name === materialName);
                return comp ? (Number(comp.quantity ?? comp.currentStock) || 0) : 0;
            }
        }

        // 3. Consumables
        if (formData.type === 'consumable') {
            if (consumables && consumables.length > 0) {
                const consumable = consumables.find((c: any) => c._id === materialId || c.code === materialCode || c.name === materialName);
                if (consumable && (consumable.quantity !== undefined || consumable.currentStock !== undefined)) {
                    return Number(consumable.quantity ?? consumable.currentStock) || 0;
                }
            }
        }

        // 4. Raw Materials
        if (formData.type === 'rm') {
            const rm = effectiveRMList.find((m: any) => m._id === materialId || m.code === materialCode || m.name === materialName);
            if (rm && (rm.quantity !== undefined || rm.currentStock !== undefined)) {
                return Number(rm.quantity ?? rm.currentStock) || 0;
            }
        }

        // 5. Bought Outs
        if (formData.type === 'bo') {
            const bo = effectiveBOList.find((m: any) => m._id === materialId || m.code === materialCode || m.name === materialName);
            if (bo && (bo.quantity !== undefined || bo.currentStock !== undefined)) {
                return Number(bo.quantity ?? bo.currentStock) || 0;
            }
        }

        const mat = (materials || []).find((m: any) => m._id === materialId) as any;
        if (mat && (mat.quantity !== undefined || mat.currentStock !== undefined)) {
            return Number(mat.quantity ?? mat.currentStock) || 0;
        }

        return 0;
    };

    const handleMaterialChange = (index: number, materialId: string) => {
        let selectedItem: any = null;
        if (formData.type === 'consumable') {
            selectedItem = (consumables || []).find((c: any) => c._id === materialId);
        } else if (formData.type === 'fg') {
            selectedItem = effectiveFGList.find((c: any) => c._id === materialId);
        } else if (formData.type === 'rm') {
            selectedItem = effectiveRMList.find((m: any) => m._id === materialId);
        } else {
            selectedItem = effectiveBOList.find((m: any) => m._id === materialId);
        }

        // Always strictly prioritize the item's canonical master unit
        const masterUnit = (selectedItem?.unit || '').toString().trim();
        const fallbackUnit = formData.type === 'rm' ? 'KG' : (formData.type === 'fg' ? 'Nos' : 'PCS');
        const unitVal = masterUnit || fallbackUnit;

        const currentStock = getStock(materialId, selectedItem?.code || selectedItem?.componentCode, selectedItem?.name || selectedItem?.componentName);
        const materialDesc = selectedItem?.descriptions || selectedItem?.description || selectedItem?.specification || selectedItem?.grade || "";
        const hasSecondaryUnit = Boolean(selectedItem?.hasSecondaryUnit);
        const secondaryUnit = (selectedItem?.secondaryUnit || "").toString().trim();
        
        let conversionFactor = Number(selectedItem?.conversionFactor) || 0;
        const pRatio = Number(selectedItem?.primaryRatio || 1);
        const sRatio = Number(selectedItem?.secondaryRatio || 1);
        if (conversionFactor <= 0 && pRatio > 0 && sRatio > 0) {
            conversionFactor = sRatio / pRatio;
        }
        if (conversionFactor <= 0) conversionFactor = 1;

        const mrpReq = mrpRequirementMap.get(materialId) ||
                       (selectedItem?.code ? mrpRequirementMap.get(selectedItem.code.toLowerCase().trim()) : null) ||
                       (selectedItem?.name ? mrpRequirementMap.get(selectedItem.name.toLowerCase().trim()) : null);
        const plannedQty = mrpReq ? mrpReq.reqQty : 1;
        const existingQty = formData.items[index]?.quantity;
        const currentQty = formatPrimaryQty((existingQty && existingQty !== 1) ? existingQty : plannedQty);
        
        // For RM (Raw Material), if secondary UOM exists (e.g. NOS), default to secondary UOM first
        const isRM = formData.type === 'rm' || (selectedItem?.code && selectedItem.code.toUpperCase().startsWith('RM-'));
        const defaultSelectedUnit = (isRM && hasSecondaryUnit && secondaryUnit) ? secondaryUnit : unitVal;

        const secondaryQuantity = hasSecondaryUnit && conversionFactor ? convertPrimaryToSecondaryQty(currentQty, conversionFactor) : 0;

        const newItems = [...formData.items];
        newItems[index] = {
            ...newItems[index],
            material: materialId,
            itemType: formData.type === 'bo' ? 'Bought Out' : (formData.type === 'fg' ? 'FG Item' : (formData.type === 'consumable' ? 'Consumable' : 'Raw Material')),
            materialName: selectedItem?.name || selectedItem?.componentName || "",
            materialCode: selectedItem?.code || selectedItem?.componentCode || "",
            materialDescription: materialDesc,
            quantity: currentQty,
            unit: unitVal,
            hasSecondaryUnit,
            secondaryUnit,
            conversionFactor,
            primaryRatio: pRatio,
            secondaryRatio: sRatio,
            secondaryQuantity,
            selectedUnit: defaultSelectedUnit,
            currentStock,
            consumable: formData.type === 'consumable' ? materialId : undefined,
            component: formData.type === 'fg' ? materialId : undefined,
            fgItem: formData.type === 'fg' ? materialId : undefined
        };
        setFormData({ ...formData, items: newItems });
    };

    const validationWarning = useMemo(() => {
        if (isMrpMissing) {
            return `MRP Plan is compulsory for ${formData.type.toUpperCase()} requests. Please select an active MRP Plan.`;
        }
        for (let i = 0; i < formData.items.length; i++) {
            const item = formData.items[i];
            if (!item.material && !item.materialName) continue;
            const currentStock = getStock(item.material, item.materialCode, item.materialName);
            const secStock = item.hasSecondaryUnit && item.conversionFactor ? currentStock * item.conversionFactor : 0;
            const isSecondary = Boolean(item.hasSecondaryUnit && item.secondaryUnit && item.selectedUnit === item.secondaryUnit);
            const exceeds = isSecondary 
                ? ((item.secondaryQuantity - secStock) > 0.0005 || (item.quantity - currentStock) > 0.0005)
                : ((item.quantity - currentStock) > 0.0005);
            const isZeroOrNeg = isSecondary 
                ? (!item.secondaryQuantity || item.secondaryQuantity <= 0)
                : (!item.quantity || item.quantity <= 0);

            if (isZeroOrNeg) {
                return `Item #${i + 1} (${item.materialName || 'Item'}) requires a valid quantity greater than 0.`;
            }
            if (exceeds) {
                return `Item #${i + 1} (${item.materialName || 'Item'}) exceeds live warehouse stock (Available: ${isSecondary ? `${formatPrimaryQty(secStock)} ${item.secondaryUnit}` : `${formatPrimaryQty(currentStock)} ${item.unit}`}).`;
            }
        }
        return null;
    }, [formData, isMrpMissing, inventoryList, rawMaterials, boughtOuts, effectiveRMList, effectiveBOList, effectiveFGList, consumables]);

    const updateItem = (index: number, field: string, value: any) => {
        const newItems = [...formData.items];
        newItems[index] = { ...newItems[index], [field]: value };
        setFormData({ ...formData, items: newItems });
    };

    const addItem = (insertAfterIndex?: number) => {
        const newItem = createBlankItem(formData.type, formData.mrpNumber);

        if (typeof insertAfterIndex === 'number' && insertAfterIndex >= 0 && insertAfterIndex < formData.items.length) {
            const newItems = [...formData.items];
            newItems.splice(insertAfterIndex + 1, 0, newItem);
            setFormData({ ...formData, items: newItems });
        } else {
            setFormData({
                ...formData,
                items: [...formData.items, newItem]
            });
        }
    };

    const removeItem = (index: number) => {
        const newItems = formData.items.filter((_, i) => i !== index);
        setFormData({ ...formData, items: newItems });
    };

    const switchType = (newType: RequestInventoryType) => {
        setAutoLoadBom(false);
        setFormData(prev => ({
            ...prev,
            type: newType,
            items: [createBlankItem(newType, prev.mrpNumber)]
        }));
    };

    if (!isOpen) return null;

    return (
        <>
        <div className="fixed inset-0 z-[200] flex flex-col justify-end sm:justify-center sm:items-center p-0 sm:p-4 md:p-6 lg:p-8 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white dark:bg-gray-900 rounded-t-[28px] sm:rounded-3xl w-full sm:w-[94vw] lg:w-[90vw] xl:w-[86vw] max-w-7xl h-[94vh] sm:h-auto sm:max-h-[92vh] flex flex-col shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden my-auto">
                
                {/* Mobile Drag Pill */}
                <div className="sm:hidden flex justify-center pt-2.5 pb-1 shrink-0">
                    <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full" />
                </div>

                {/* Modal Header */}
                <div className="p-3.5 sm:p-5 border-b border-gray-100 dark:border-gray-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gray-50/80 dark:bg-gray-800/80 shrink-0 backdrop-blur-md">
                    <div className="flex items-center justify-between sm:justify-start gap-3 w-full sm:w-auto">
                        <div className="flex items-center gap-2 sm:gap-3">
                            <h2 className="text-base sm:text-lg font-black text-gray-900 dark:text-white">
                                {initialData ? "Edit Material Request" : "New Material Request"}
                            </h2>
                            <span className="text-xs font-mono font-bold bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 px-2 py-0.5 rounded-md">
                                {formData.requestNumber}
                            </span>
                        </div>
                        <button 
                            onClick={onClose} 
                            className="sm:hidden p-2 -mr-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors text-gray-400 hover:text-gray-600 cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center"
                        >
                            <X size={20} />
                        </button>
                    </div>

                    {/* Allowed Inventory Types Switcher (Mobile Swipeable Pills / Desktop Segmented) */}
                    <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
                        <div className="flex bg-gray-200/80 dark:bg-gray-750 p-1 rounded-xl gap-1 w-full sm:w-fit shadow-inner overflow-x-auto no-scrollbar">
                            {/* Consumable Button */}
                            {effectiveAllowedTypes.includes('consumable') && (
                                <button
                                    type="button"
                                    onClick={() => switchType('consumable')}
                                    className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap active:scale-95 ${
                                        formData.type === 'consumable' 
                                            ? 'bg-amber-500 text-white shadow-sm' 
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    <Package size={13} /> Consumables
                                </button>
                            )}

                            {/* RM Button */}
                            {effectiveAllowedTypes.includes('rm') && (
                                <button
                                    type="button"
                                    onClick={() => switchType('rm')}
                                    className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap active:scale-95 ${
                                        formData.type === 'rm' 
                                            ? 'bg-blue-600 text-white shadow-sm' 
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    <Layers size={13} /> RM
                                </button>
                            )}

                            {/* BO Button */}
                            {effectiveAllowedTypes.includes('bo') && (
                                <button
                                    type="button"
                                    onClick={() => switchType('bo')}
                                    className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap active:scale-95 ${
                                        formData.type === 'bo' 
                                            ? 'bg-emerald-600 text-white shadow-sm' 
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    <ShoppingCart size={13} /> BO
                                </button>
                            )}

                            {/* FG Button */}
                            {effectiveAllowedTypes.includes('fg') && (
                                <button
                                    type="button"
                                    onClick={() => switchType('fg')}
                                    className={`flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer whitespace-nowrap active:scale-95 ${
                                        formData.type === 'fg' 
                                            ? 'bg-purple-600 text-white shadow-sm' 
                                            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                                    }`}
                                >
                                    <Boxes size={13} /> FG
                                </button>
                            )}
                        </div>

                        <button 
                            onClick={onClose} 
                            className="hidden sm:flex p-2 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full transition-colors text-gray-400 hover:text-gray-600 cursor-pointer"
                        >
                            <X size={18} />
                        </button>
                    </div>
                </div>

                {/* Body */}
                <div className="p-3.5 sm:p-6 space-y-4 overflow-y-auto flex-1">
                    
                    {/* Linked MRP Plan */}
                    <div className="bg-indigo-50/70 dark:bg-indigo-950/40 p-3.5 rounded-2xl border border-indigo-100 dark:border-indigo-900/60 shadow-sm">
                        <div className="space-y-1.5">
                            <label className="block text-xs font-bold text-indigo-900 dark:text-indigo-300 uppercase tracking-wider flex items-center justify-between">
                                <span className="flex items-center gap-1.5">
                                    <Layers size={14} className="text-indigo-600 dark:text-indigo-400" />
                                    <span>MRP Plan #</span>
                                    {isMrpRequired ? (
                                        <span className="text-[10px] text-rose-600 dark:text-rose-400 font-extrabold bg-rose-100 dark:bg-rose-950 px-1.5 py-0.2 rounded border border-rose-200 dark:border-rose-900">
                                            * Compulsory
                                        </span>
                                    ) : (
                                        <span className="text-[10px] text-slate-400 font-normal">(Optional for Consumables)</span>
                                    )}
                                </span>
                                <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-normal">
                                    {activeMrpPlans.length} Active MRPs
                                </span>
                            </label>
                            
                            <SearchableSelect
                                options={mrpOptions}
                                value={formData.mrpPlan || ''}
                                onChange={(val) => handleSelectMRPPlan(val)}
                                placeholder={isMrpRequired ? `🔍 Search active MRP #, Customer, FG (* Required)...` : "🔍 Search MRP # (Optional)..."}
                                hasError={isMrpMissing}
                                className="w-full"
                            />
                            {isMrpMissing && (
                                <p className="text-[11px] font-semibold text-rose-500">
                                    ⚠️ Please select an active MRP Plan to proceed with this {formData.type.toUpperCase()} request.
                                </p>
                            )}

                            {/* Collapsible Multi-Select FG Dropdown (hidden by default, all FGs selected by default) */}
                            {Boolean(activeSelectedPlan) && planFgEntries.length > 0 && (
                                <div ref={fgDropdownRef} className="mt-2.5 pt-2.5 border-t border-indigo-200/60 dark:border-indigo-900/60 relative">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setIsFgDropdownOpen(prev => !prev);
                                            setFgDropdownSearch('');
                                        }}
                                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 hover:border-indigo-400 dark:hover:border-indigo-600 transition-all cursor-pointer shadow-2xs"
                                    >
                                        <div className="flex items-center gap-2 min-w-0">
                                            <Boxes size={14} className="text-purple-600 dark:text-purple-400 shrink-0" />
                                            <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                                                {isAllFgsSelected
                                                    ? `Finished Goods: All Selected (${planFgEntries.length}/${planFgEntries.length})`
                                                    : selectedFgObjects.length === 0
                                                        ? `Finished Goods: None Selected (All MRP Used)`
                                                        : selectedFgObjects.length === 1
                                                            ? `FG: ${selectedFgObjects[0].fgItemName}`
                                                            : `Finished Goods: ${selectedFgObjects.length} of ${planFgEntries.length} Selected`}
                                            </span>
                                        </div>
                                        <ChevronDown
                                            size={15}
                                            className={`text-slate-500 transition-transform duration-150 shrink-0 ${isFgDropdownOpen ? 'rotate-180' : ''}`}
                                        />
                                    </button>

                                    {isFgDropdownOpen && fgDropdownPos && typeof document !== 'undefined' && createPortal(
                                        <div
                                            ref={fgDropdownMenuRef}
                                            style={{
                                                position: 'fixed',
                                                top: fgDropdownPos.top,
                                                left: fgDropdownPos.left,
                                                width: fgDropdownPos.width,
                                                transform: fgDropdownPos.openUpward ? 'translateY(-100%)' : undefined,
                                                zIndex: 9999,
                                            }}
                                            className="bg-white dark:bg-slate-900 rounded-2xl border border-indigo-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col"
                                        >
                                            <div className="p-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/90 dark:bg-slate-800/80 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={handleToggleAllFgs}
                                                    className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:text-indigo-900 cursor-pointer"
                                                >
                                                    <span className={`w-4 h-4 rounded flex items-center justify-center border transition-colors ${
                                                        isAllFgsSelected
                                                            ? 'bg-indigo-600 border-indigo-600 text-white'
                                                            : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                                                    }`}>
                                                        {isAllFgsSelected && <Check size={11} />}
                                                    </span>
                                                    <span>{isAllFgsSelected ? 'Deselect All' : 'Select All FGs'} ({planFgEntries.length})</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setIsFgDropdownOpen(false)}
                                                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white px-2 py-0.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 cursor-pointer"
                                                >
                                                    Done
                                                </button>
                                            </div>

                                            {planFgEntries.length > 5 && (
                                                <div className="p-2 border-b border-slate-100 dark:border-slate-800 shrink-0">
                                                    <div className="relative">
                                                        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                                                        <input
                                                            type="text"
                                                            value={fgDropdownSearch}
                                                            onChange={(e) => setFgDropdownSearch(e.target.value)}
                                                            placeholder="Search FG name or description..."
                                                            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                                                        />
                                                    </div>
                                                </div>
                                            )}

                                            <div
                                                style={{ maxHeight: Math.max(120, fgDropdownPos.maxHeight - 84) }}
                                                className="overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800"
                                            >
                                                {planFgEntries
                                                    .filter(({ fg }: any) => {
                                                        const q = fgDropdownSearch.trim().toLowerCase();
                                                        if (!q) return true;
                                                        return (
                                                            String(fg.fgItemName || '').toLowerCase().includes(q) ||
                                                            String(fg.description || '').toLowerCase().includes(q)
                                                        );
                                                    })
                                                    .map(({ key, fg }: any) => {
                                                        const isChecked = selectedFgKeys.includes(key);
                                                        const fName = fg.fgItemName || 'Finished Good';
                                                        const fDesc = fg.description || '';
                                                        const nestedCount = Array.isArray(fg.nestedMaterials) ? fg.nestedMaterials.length : 0;
                                                        return (
                                                            <label
                                                                key={key}
                                                                className={`flex items-start gap-2.5 px-3 py-2 cursor-pointer transition-colors ${
                                                                    isChecked
                                                                        ? 'bg-purple-50/60 dark:bg-purple-950/30'
                                                                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                                                                }`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isChecked}
                                                                    onChange={() => handleToggleFgSelection(key)}
                                                                    className="mt-0.5 rounded border-slate-300 text-purple-600 focus:ring-purple-500 cursor-pointer"
                                                                />
                                                                <div className="min-w-0 flex-1">
                                                                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{fName}</div>
                                                                    {fDesc && (
                                                                        <div className="text-[11px] text-slate-500 dark:text-slate-400 italic line-clamp-1">{fDesc}</div>
                                                                    )}
                                                                    <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                                                                        Qty: {fg.quantity || 0} {fg.unit || 'PCS'}{nestedCount > 0 ? ` • ${nestedCount} BOM items` : ''}
                                                                    </div>
                                                                </div>
                                                            </label>
                                                        );
                                                    })}
                                            </div>
                                        </div>,
                                        document.body
                                    )}
                                </div>
                            )}

                            {/* When an active MRP is selected: Show BOM Available Count & Auto-Load Toggle */}
                            {Boolean(formData.mrpPlan) && (
                                <div className="mt-2.5 pt-2.5 border-t border-indigo-200/60 dark:border-indigo-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-300">
                                            BOM in Plan:
                                        </span>
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-100 dark:bg-indigo-900/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                            {availableBomCount} {formData.type === 'fg' ? 'FG' : formData.type === 'bo' ? 'Bought Out' : formData.type === 'consumable' ? 'Consumables' : 'Raw Material'} items
                                        </span>

                                        {/* Pick Items Button beside MRP Plan Selector */}
                                        {!autoLoadBom && availableBomCount > 0 && (
                                            <button
                                                type="button"
                                                onClick={handleOpenMrpItemPicker}
                                                className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
                                                title="Pick specific items from this MRP Plan"
                                            >
                                                <ListFilter size={13} />
                                                <span>Pick Items</span>
                                            </button>
                                        )}
                                    </div>

                                    {/* Auto-Load Toggle Switch */}
                                    <div className="flex items-center gap-2.5">
                                        <label 
                                            htmlFor="auto-load-bom-toggle"
                                            className="text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer select-none"
                                        >
                                            Auto-load all BOM items
                                        </label>
                                        <button
                                            id="auto-load-bom-toggle"
                                            type="button"
                                            role="switch"
                                            aria-checked={autoLoadBom}
                                            onClick={() => handleToggleAutoLoadBom(!autoLoadBom)}
                                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                                                autoLoadBom ? 'bg-indigo-600 shadow-xs' : 'bg-slate-300 dark:bg-slate-700'
                                            }`}
                                        >
                                            <span
                                                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                                                    autoLoadBom ? 'translate-x-5' : 'translate-x-0'
                                                }`}
                                            />
                                        </button>
                                        <span className={`text-[11px] font-black uppercase ${autoLoadBom ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'}`}>
                                            {autoLoadBom ? 'On' : 'Off'}
                                        </span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Items Section */}
                    <div>
                        <div className="flex justify-between items-center mb-2.5">
                            <h3 className="text-xs font-bold text-gray-900 dark:text-gray-100 uppercase tracking-wider flex items-center gap-1.5">
                                {formData.type === 'rm' && <Layers size={14} className="text-blue-600" />}
                                {formData.type === 'bo' && <ShoppingCart size={14} className="text-emerald-600" />}
                                {formData.type === 'consumable' && <Package size={14} className="text-amber-500" />}
                                {formData.type === 'fg' && <Boxes size={14} className="text-purple-600" />}
                                Requested Items ({formData.items.length})
                            </h3>
                            <button
                                type="button"
                                onClick={() => addItem()}
                                className="text-xs text-blue-600 hover:text-blue-700 font-bold flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 dark:bg-blue-950 hover:bg-blue-100 rounded-xl transition-all cursor-pointer active:scale-95"
                            >
                                <Plus size={14} /> Add Item
                            </button>
                        </div>

                        <div className="space-y-3">
                            {formData.items.map((item: any, index) => {
                                const currentStock = getStock(item.material, item.materialCode, item.materialName);
                                const secStock = item.hasSecondaryUnit && item.conversionFactor ? currentStock * item.conversionFactor : 0;
                                const isOperatingInSecondary = Boolean(item.hasSecondaryUnit && item.secondaryUnit && item.selectedUnit === item.secondaryUnit);
                                const isExceedingStock = Boolean(
                                    item.material && (
                                        isOperatingInSecondary
                                            ? ((item.secondaryQuantity - secStock) > 0.0005 || (item.quantity - currentStock) > 0.0005)
                                            : ((item.quantity - currentStock) > 0.0005)
                                    )
                                );

                                const getItemOptionDesc = (itemObj: any) => {
                                    const baseDesc = getDescStr(itemObj);
                                    if (!formData.mrpPlan) return baseDesc;
                                    const mrpReq = mrpRequirementMap.get(itemObj._id?.toString()) ||
                                                   (itemObj.code ? mrpRequirementMap.get(itemObj.code.toLowerCase().trim()) : null) ||
                                                   (itemObj.name ? mrpRequirementMap.get(itemObj.name.toLowerCase().trim()) : null);
                                    if (mrpReq) {
                                        const reqBadge = `★ In MRP BOM (${mrpReq.reqQty} ${mrpReq.unit || itemObj.unit || ''})`;
                                        return baseDesc ? `${baseDesc} • ${reqBadge}` : reqBadge;
                                    }
                                    return baseDesc;
                                };

                                // Options generation strictly filtered per category with Name and Description ONLY
                                const currentOptions = (
                                    formData.type === 'consumable'
                                        ? (consumables || []).map((c: any) => ({
                                            value: c._id,
                                            label: c.name || '',
                                            description: getItemOptionDesc(c)
                                        }))
                                        : formData.type === 'fg'
                                            ? effectiveFGList.map((c: any) => ({
                                                value: c._id,
                                                label: c.name || c.componentName || '',
                                                description: getItemOptionDesc(c)
                                            }))
                                            : formData.type === 'bo'
                                                ? effectiveBOList.map((b: any) => ({
                                                    value: b._id,
                                                    label: b.name || '',
                                                    description: getItemOptionDesc(b)
                                                }))
                                                : effectiveRMList.map((r: any) => ({
                                                    value: r._id,
                                                    label: r.name || '',
                                                    description: getItemOptionDesc(r)
                                                }))
                                );

                                return (
                                    <div 
                                        key={index} 
                                        className="relative flex flex-col gap-3 p-3.5 sm:p-4 bg-gray-50 dark:bg-gray-800/60 rounded-2xl border border-gray-100 dark:border-gray-800 group hover:border-blue-200 transition-colors shadow-2xs"
                                        style={{ zIndex: 50 - index }}
                                    >
                                        {/* Item Card Top Bar: Item Index & Quick Remove Button */}
                                        <div className="flex items-center justify-between pb-1 border-b border-gray-200/50 dark:border-gray-700/50">
                                            <span className="text-[11px] font-black uppercase text-slate-500 tracking-wider">
                                                Item #{index + 1}
                                            </span>
                                            {formData.items.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/60 rounded-lg transition-colors cursor-pointer flex items-center gap-1 text-xs font-bold"
                                                    title="Remove item"
                                                >
                                                    <Trash2 size={14} />
                                                    <span className="text-[11px]">Remove</span>
                                                </button>
                                            )}
                                        </div>

                                        {/* Responsive Grid for Material Selection + Stock + Unit + Qty */}
                                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
                                            {/* Material Selection Field */}
                                            <div className="lg:col-span-6 xl:col-span-5">
                                                <label className="block text-xs font-semibold text-gray-500 mb-1">
                                                    {formData.type === 'consumable' ? 'Consumable Item' : formData.type === 'fg' ? 'Finished Good / FG Item' : formData.type === 'bo' ? 'Bought Out Item' : 'Raw Material Item'}
                                                </label>
                                                <SearchableSelect
                                                    options={currentOptions}
                                                    value={typeof item.material === 'object' ? (item.material as any)._id : item.material || ''}
                                                    onChange={(val: any) => handleMaterialChange(index, val)}
                                                    placeholder={`Select ${formData.type === 'consumable' ? 'Consumable' : formData.type === 'fg' ? 'FG Item' : formData.type === 'bo' ? 'Bought Out Item' : 'Raw Material'}...`}
                                                    dropdownPosition="bottom"
                                                />
                                                {item.materialDescription && (
                                                    <div className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-300 bg-white/80 dark:bg-slate-900/80 px-2.5 py-1 rounded-lg border border-slate-200/60 dark:border-slate-800 flex items-center gap-1.5">
                                                        <span className="font-bold text-slate-500 text-[10px] uppercase">Description:</span>
                                                        <span className="italic">{item.materialDescription}</span>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Responsive Grid for Stock, Unit & Quantity Controls */}
                                            <div className="lg:col-span-6 xl:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
                                                {/* Current Stock Field */}
                                                <div>
                                                    <label className="block text-xs font-semibold text-gray-500 mb-1 flex items-center gap-1">
                                                        <Package size={12} /> Live Stock
                                                    </label>
                                                    <div className={`w-full px-3 py-2.5 rounded-xl text-xs font-black border flex items-center justify-between ${item.material
                                                        ? currentStock > 0
                                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                                                            : 'bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-600 dark:text-red-300'
                                                        : 'bg-gray-100 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-400'
                                                        }`}>
                                                        {item.material ? (
                                                            <div>
                                                                <div>{formatPrimaryQty(currentStock)} {item.unit}</div>
                                                                {item.hasSecondaryUnit && item.secondaryUnit && (
                                                                    <div className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 mt-0.5">
                                                                        ({Math.round(secStock)} {item.secondaryUnit})
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span>-</span>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Unit Selector Dropdown */}
                                                <div>
                                                    <label className="block text-xs font-semibold text-gray-500 mb-1">
                                                        Request Unit
                                                    </label>
                                                    {item.hasSecondaryUnit ? (
                                                        <select
                                                            value={item.selectedUnit || item.unit}
                                                            onChange={(e) => {
                                                                const newUnit = e.target.value;
                                                                const isNowSec = (newUnit === item.secondaryUnit);
                                                                const newItems = [...formData.items];
                                                                let newQty = item.quantity;
                                                                let newSecQty = item.secondaryQuantity;
                                                                const conv = Number(item.conversionFactor) || 1;
                                                                if (isNowSec) {
                                                                    if ((!newSecQty || newSecQty === 0) && newQty > 0 && conv > 0) {
                                                                        newSecQty = convertPrimaryToSecondaryQty(newQty, conv);
                                                                    }
                                                                } else {
                                                                    if ((!newQty || newQty === 0) && newSecQty > 0 && conv > 0) {
                                                                        newQty = convertSecondaryToPrimaryQty(newSecQty, conv);
                                                                    }
                                                                }
                                                                newItems[index] = {
                                                                    ...newItems[index],
                                                                    selectedUnit: newUnit,
                                                                    quantity: newQty,
                                                                    secondaryQuantity: newSecQty
                                                                };
                                                                setFormData({ ...formData, items: newItems });
                                                            }}
                                                            className="w-full h-10 px-3 bg-white dark:bg-gray-900 border border-indigo-300 dark:border-indigo-700 rounded-xl text-xs font-bold text-indigo-700 dark:text-indigo-300 focus:ring-2 focus:ring-indigo-500 cursor-pointer shadow-xs"
                                                        >
                                                            {formData.type === 'rm' ? (
                                                                <>
                                                                    <option value={item.secondaryUnit}>{item.secondaryUnit} (Secondary - Shop Floor Default)</option>
                                                                    <option value={item.unit}>{item.unit} (Primary Stocking)</option>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <option value={item.unit}>{item.unit} (Primary)</option>
                                                                    <option value={item.secondaryUnit}>{item.secondaryUnit} (Secondary)</option>
                                                                </>
                                                            )}
                                                        </select>
                                                    ) : (
                                                        <div className="w-full h-10 px-3 bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-300 flex items-center justify-between">
                                                            <span>{item.unit || 'PCS'}</span>
                                                            <span className="text-[9px] text-gray-400 font-semibold uppercase">Pri</span>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Dynamic Quantity Input based on Selected Unit */}
                                                <div>
                                                    <label className="block text-xs font-semibold text-gray-500 mb-1 flex items-center justify-between">
                                                        <span>Req Qty ({isOperatingInSecondary ? item.secondaryUnit : item.unit || 'Unit'})</span>
                                                        {isOperatingInSecondary && (
                                                            <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">2nd</span>
                                                        )}
                                                    </label>
                                                    <div className="relative">
                                                        <input
                                                            type="number"
                                                            value={
                                                                isOperatingInSecondary
                                                                    ? (item.secondaryQuantity === undefined || isNaN(item.secondaryQuantity) || item.secondaryQuantity === 0 ? '' : item.secondaryQuantity)
                                                                    : (item.quantity === undefined || isNaN(item.quantity) || item.quantity === 0 ? '' : item.quantity)
                                                            }
                                                            onChange={(e) => {
                                                                const rawVal = e.target.value;
                                                                const val = rawVal === '' ? NaN : parseFloat(rawVal);
                                                                const newItems = [...formData.items];
                                                                const conv = Number(item.conversionFactor) || 1;
                                                                if (isOperatingInSecondary) {
                                                                    const secVal = isNaN(val) ? 0 : val;
                                                                    const priVal = (!isNaN(val) && conv > 0)
                                                                        ? convertSecondaryToPrimaryQty(val, conv)
                                                                        : 0;
                                                                    newItems[index] = {
                                                                        ...newItems[index],
                                                                        secondaryQuantity: secVal,
                                                                        quantity: priVal
                                                                    };
                                                                } else {
                                                                    const priVal = isNaN(val) ? 0 : val;
                                                                    const secVal = (!isNaN(val) && item.hasSecondaryUnit && conv > 0)
                                                                        ? convertPrimaryToSecondaryQty(val, conv)
                                                                        : 0;
                                                                    newItems[index] = {
                                                                        ...newItems[index],
                                                                        quantity: priVal,
                                                                        secondaryQuantity: secVal
                                                                    };
                                                                }
                                                                setFormData({ ...formData, items: newItems });
                                                            }}
                                                            className={`w-full h-10 px-3 bg-white dark:bg-gray-900 border rounded-xl focus:ring-2 focus:ring-blue-500 text-xs font-bold ${isExceedingStock ? 'border-red-500 text-red-600 focus:border-red-500 focus:ring-red-200' : 'border-gray-200 dark:border-gray-700'}`}
                                                            min="0.0001"
                                                            step="any"
                                                            placeholder="0"
                                                            required
                                                        />
                                                        {isExceedingStock && (
                                                            <span className="text-[10px] text-red-500 font-medium block mt-1">
                                                                Max Available: {isOperatingInSecondary ? `${formatPrimaryQty(secStock)} ${item.secondaryUnit}` : `${formatPrimaryQty(currentStock)} ${item.unit}`}
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Live Auto-Conversion Display */}
                                                    {item.hasSecondaryUnit && item.conversionFactor > 0 && (
                                                        <div className="mt-1 text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 truncate" title={`1 ${item.unit} = ${item.conversionFactor} ${item.secondaryUnit}`}>
                                                            {isOperatingInSecondary ? (
                                                                <span>↳ = <strong className="font-bold">{formatPrimaryQty(item.quantity || 0)}</strong> {item.unit}</span>
                                                            ) : (
                                                                <span>↳ = <strong className="font-bold">{formatPrimaryQty(item.secondaryQuantity || 0)}</strong> {item.secondaryUnit}</span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Purpose / Remarks Field */}
                                        <div>
                                            <label className="block text-xs font-semibold text-gray-500 mb-1">Purpose / Remarks</label>
                                            <input
                                                type="text"
                                                value={item.purpose}
                                                onChange={(e) => updateItem(index, "purpose", e.target.value)}
                                                placeholder="Why is this material required on the floor?"
                                                className="w-full h-10 px-3 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl focus:ring-2 focus:ring-blue-500 text-xs"
                                            />
                                        </div>

                                        {/* Line Item End Action Bar: + Add Item Directly Below & Remove Line */}
                                        <div className="flex items-center justify-between pt-2.5 border-t border-gray-200/60 dark:border-gray-700/60 mt-1">
                                            <button
                                                type="button"
                                                onClick={() => addItem(index)}
                                                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 dark:hover:bg-blue-900/60 text-blue-600 dark:text-blue-400 text-xs font-bold rounded-xl border border-blue-200 dark:border-blue-800 transition-all cursor-pointer active:scale-95 shadow-2xs"
                                                title="Add next line item directly below"
                                            >
                                                <Plus size={14} />
                                                <span>+ Add Item</span>
                                            </button>

                                            {formData.items.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition-colors cursor-pointer text-xs font-semibold"
                                                    title="Remove this line item"
                                                >
                                                    <Trash2 size={13} />
                                                    <span>Remove</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}

                            {/* Full-width Add Button at bottom of items list */}
                            <button
                                type="button"
                                onClick={() => addItem()}
                                className="w-full py-3.5 border-2 border-dashed border-blue-200 hover:border-blue-400 dark:border-blue-800/80 dark:hover:border-blue-600 bg-blue-50/40 hover:bg-blue-50 dark:bg-blue-950/20 dark:hover:bg-blue-950/40 text-blue-600 dark:text-blue-400 rounded-2xl flex items-center justify-center gap-2 font-bold text-xs sm:text-sm transition-all cursor-pointer active:scale-[0.99] shadow-xs"
                            >
                                <Plus size={16} />
                                <span>+ Add Another Line Item</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Validation Warning Alert */}
                {validationWarning && (
                    <div className="mx-3 sm:mx-5 mb-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs flex items-center gap-2 animate-in fade-in">
                        <AlertTriangle size={16} className="shrink-0 text-amber-600 dark:text-amber-400" />
                        <span className="font-semibold">{validationWarning}</span>
                    </div>
                )}

                {/* Sticky Mobile App-Style Footer Action Bar */}
                <div className="p-3 sm:p-5 border-t border-gray-100 dark:border-gray-800 bg-gray-50/90 dark:bg-gray-850/90 shrink-0 backdrop-blur-md flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                        <span className="text-xs text-gray-500 font-semibold hidden sm:inline">Total:</span>
                        <span className="font-extrabold text-xs bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800">
                            {formData.items.length} Item{formData.items.length !== 1 ? 's' : ''}
                        </span>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={onClose}
                            className="px-4 py-2.5 text-gray-600 dark:text-gray-300 text-xs font-bold hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl transition-colors cursor-pointer"
                            disabled={loading}
                        >
                            Cancel
                        </button>
                        <button
                            onClick={() => {
                                if (isMrpMissing) {
                                    showWarningDialog("MRP Plan Required", `MRP Plan is compulsory for ${formData.type.toUpperCase()} Material Requests. Please select an active MRP Plan.`);
                                    return;
                                }
                                const cleanedItems = (formData.items || []).filter(item => {
                                    const name = (item.materialName || '').trim();
                                    const id = item.material || item.consumable || item.fgItem || item.component;
                                    return name.length > 0 || Boolean(id);
                                });
                                if (cleanedItems.length === 0) {
                                    showWarningToast("Please select at least one item before submitting.");
                                    return;
                                }
                                onSubmit({
                                    ...formData,
                                    items: cleanedItems
                                });
                            }}
                            disabled={loading || Boolean(validationWarning)}
                            className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-extrabold rounded-xl shadow-md hover:shadow-lg transition-all active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed disabled:shadow-none cursor-pointer min-h-[42px] flex items-center justify-center gap-2"
                        >
                            {loading ? (
                                <div className="flex items-center gap-2">
                                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                    <span>{initialData ? "Updating..." : "Submitting..."}</span>
                                </div>
                            ) : (
                                initialData ? "Update Request" : "Submit Request"
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>

        {/* Selective MRP BOM Item Picker Checklist Modal */}
        {isMrpItemPickerOpen && Boolean(activeSelectedPlan) && (() => {
            const bomItems = getMrpBomItems(activeSelectedPlan, formData.type);

            const filteredItemsWithIndex = bomItems
                .map((item, originalIndex) => ({ item, originalIndex }))
                .filter(({ item }) => {
                    if (!mrpPickerSearch.trim()) return true;
                    const q = mrpPickerSearch.toLowerCase().trim();
                    const name = (item.materialName || '').toLowerCase();
                    const desc = (item.materialDescription || '').toLowerCase();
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
                                        <span>Select {formData.type.toUpperCase()} Items from MRP #{activeSelectedPlan?.mrpNumber}</span>
                                        <span className="text-[10px] bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 px-2 py-0.5 rounded-full font-bold">
                                            {selectedMrpItemIndices.size} of {bomItems.length} selected
                                        </span>
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        Check the items you want to request for this {formData.type.toUpperCase()} requisition.
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setIsMrpItemPickerOpen(false)}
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
                                    value={mrpPickerSearch}
                                    onChange={(e) => setMrpPickerSearch(e.target.value)}
                                    placeholder="Filter items by name or description..."
                                    className="w-full h-8 pl-8 pr-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs placeholder:text-slate-400 focus:ring-1 focus:ring-indigo-500"
                                />
                            </div>
                            <div className="flex items-center gap-2 text-xs">
                                <button
                                    type="button"
                                    onClick={() => {
                                        const allIndices = new Set<number>();
                                        bomItems.forEach((_, idx) => allIndices.add(idx));
                                        setSelectedMrpItemIndices(allIndices);
                                    }}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300 transition-colors cursor-pointer"
                                >
                                    Select All
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setSelectedMrpItemIndices(new Set())}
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
                                    const isChecked = selectedMrpItemIndices.has(originalIndex);
                                    const name = item.materialName || 'Unnamed Item';
                                    const desc = item.materialDescription || '';
                                    const reqQty = Number(item.quantity) || 1;
                                    const unit = item.unit || (formData.type === 'rm' ? 'KG' : 'PCS');
                                    const currentStock = Number(item.currentStock ?? getStock(item.material, item.materialCode, item.materialName) ?? 0);

                                    return (
                                        <div
                                            key={originalIndex}
                                            onClick={() => {
                                                setSelectedMrpItemIndices(prev => {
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
                                                        setSelectedMrpItemIndices(prev => {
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

                                            {/* Required Qty & Live Stock Badges */}
                                            <div className="flex items-center gap-3 shrink-0 text-right">
                                                <div>
                                                    <div className="text-[10px] text-slate-400 uppercase font-bold">Demand Qty</div>
                                                    <div className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                                        {formatPrimaryQty(reqQty)} {unit}
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] font-mono font-semibold text-indigo-500">
                                                            ↳ {convertPrimaryToSecondaryQty(reqQty, item.conversionFactor || 1)} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="min-w-[85px]">
                                                    <div className="text-[10px] text-slate-400 uppercase font-bold">Current Stock</div>
                                                    <div className={`text-xs font-mono font-bold ${
                                                        currentStock >= reqQty 
                                                            ? 'text-emerald-600 dark:text-emerald-400' 
                                                            : currentStock > 0 
                                                            ? 'text-amber-600 dark:text-amber-400' 
                                                            : 'text-rose-600 dark:text-rose-400'
                                                    }`}>
                                                        {formatPrimaryQty(currentStock)} {unit}
                                                    </div>
                                                    {item.hasSecondaryUnit && item.secondaryUnit && (
                                                        <div className="text-[10px] font-mono font-semibold text-slate-500">
                                                            ↳ {convertPrimaryToSecondaryQty(currentStock, item.conversionFactor || 1)} {item.secondaryUnit}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })
                            ) : (
                                <div className="p-8 text-center text-xs text-slate-400">
                                    No items match "{mrpPickerSearch}".
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="p-3 bg-slate-50 dark:bg-slate-800/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                            <button
                                type="button"
                                onClick={() => setIsMrpItemPickerOpen(false)}
                                className="px-3.5 py-1.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                            >
                                Cancel
                            </button>

                            <button
                                type="button"
                                onClick={handleImportSelectedMrpItems}
                                disabled={selectedMrpItemIndices.size === 0}
                                className={`px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer ${
                                    selectedMrpItemIndices.size === 0 ? 'opacity-50 cursor-not-allowed' : ''
                                }`}
                            >
                                <Check size={14} />
                                <span>Import {selectedMrpItemIndices.size} Selected Item{selectedMrpItemIndices.size !== 1 ? 's' : ''}</span>
                            </button>
                        </div>
                    </div>
                </div>
            );
        })()}
        </>
    );
}
