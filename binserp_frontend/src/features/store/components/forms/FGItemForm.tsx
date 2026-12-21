import React, { useState, useMemo, useCallback } from 'react';
import { Category, Location } from "@/src/features/store/types/store.types";
import { 
    X, Plus, Trash2, Box, Layers, ShoppingBag, Paperclip, FileText, 
    Upload, AlertTriangle, ChevronDown, Lock, Warehouse, MapPin, 
    Hash, BellRing, Scale, ArrowRightLeft, Sparkles, Calculator, Search, FileSpreadsheet 
} from 'lucide-react';
import SearchableSelect, { SearchableOption } from '../SearchableSelect';
import DualUomRatioInput from '../DualUomRatioInput';
import FgBomExcelImportModal from '../modals/FgBomExcelImportModal';
import { STANDARD_UOMS } from '@/src/constants/uomConfig';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { showSuccessToast } from '@/src/features/store/utils/storeDialogHelper';

interface FGItemFormProps {
    formData: any;
    setFormData: (data: any) => void;
    categories?: Category[];
    locations?: Location[];
    customers?: any[];
    rawMaterials?: any[]; // Raw materials for BOM
    boughtOuts?: any[]; // Bought out items for BOM
    materials?: any[]; // Fallback materials
    fgItems?: any[]; // Other FG Items for BOM
    photos: File[];
    setPhotos: (photos: File[]) => void;
    onPreviewBOM?: () => void;
    onMastersCreated?: () => void;
}

export default function FGItemForm({
    formData,
    setFormData,
    categories = [],
    locations = [],
    rawMaterials = [],
    boughtOuts = [],
    materials = [],
    fgItems = [],
    photos,
    setPhotos,
    onPreviewBOM,
    onMastersCreated
}: FGItemFormProps) {
    const [bomSearchQuery, setBomSearchQuery] = useState('');
    const [bomTypeFilter, setBomTypeFilter] = useState<'ALL' | 'RawMaterial' | 'BoughtOut' | 'FGItem'>('ALL');
    const [isBomExcelModalOpen, setIsBomExcelModalOpen] = useState(false);

    const handleBomExcelImportComplete = (
        resolvedItems: any[],
        options: { mode: 'append' | 'replace'; mergeDuplicates: boolean; summary: any }
    ) => {
        setFormData((prev: any) => {
            const baseList = options.mode === 'replace' ? [] : [...(prev.bom || [])];
            const cleanResolved = resolvedItems.map((it) => {
                const { _wasCreated, ...rest } = it;
                return rest;
            });

            if (options.mode === 'append' && options.mergeDuplicates) {
                const idxByKey = new Map<string, number>();
                baseList.forEach((b: any, idx: number) => {
                    const id = typeof b.item === 'object' && b.item !== null ? (b.item._id || b.item.id) : b.item;
                    if (id) idxByKey.set(`${b.itemType || 'RawMaterial'}:${String(id)}`, idx);
                });

                cleanResolved.forEach((incoming: any) => {
                    const key = `${incoming.itemType || 'RawMaterial'}:${String(incoming.item)}`;
                    if (idxByKey.has(key)) {
                        const existingIdx = idxByKey.get(key)!;
                        const existing = baseList[existingIdx];
                        const combinedPri = parseFloat(((Number(existing.quantity) || 0) + (Number(incoming.quantity) || 0)).toFixed(4));
                        const hasSec = Boolean(existing.hasSecondaryUnit && existing.secondaryUnit && Number(existing.conversionFactor) > 0);
                        const factor = Number(existing.conversionFactor) || 1;
                        const combinedSec = hasSec ? parseFloat((combinedPri * factor).toFixed(4)) : undefined;
                        baseList[existingIdx] = {
                            ...existing,
                            quantity: combinedPri,
                            secondaryQuantity: combinedSec,
                            inputQuantity:
                                hasSec && existing.selectedUnit && existing.selectedUnit.toUpperCase() === String(existing.secondaryUnit).toUpperCase()
                                    ? combinedSec
                                    : combinedPri,
                        };
                    } else {
                        idxByKey.set(key, baseList.length);
                        baseList.push(incoming);
                    }
                });

                return { ...prev, bom: baseList };
            }

            return { ...prev, bom: [...baseList, ...cleanResolved] };
        });

        const { totalRows = resolvedItems.length, matchedCount = 0, createdCount = 0 } = options.summary || {};
        if (createdCount > 0 && onMastersCreated) {
            onMastersCreated();
        }
        showSuccessToast(
            `Imported ${totalRows} BOM item${totalRows === 1 ? '' : 's'} (${matchedCount} existing, ${createdCount} new master${createdCount === 1 ? '' : 's'} created)`
        );
    };

    // Merge fallback materials if rawMaterials / boughtOuts are empty
    const effectiveRM = (rawMaterials && rawMaterials.length > 0) 
        ? rawMaterials 
        : materials.filter((m: any) => (m.itemType || '').toLowerCase().includes('raw') || (m.category?.name || '').toLowerCase().includes('raw') || !m.itemType);
        
    const effectiveBO = (boughtOuts && boughtOuts.length > 0) 
        ? boughtOuts 
        : materials.filter((m: any) => (m.itemType || '').toLowerCase().includes('bought') || (m.category?.name || '').toLowerCase().includes('bought'));

    // Check for duplicate name & revision
    const currentName = (formData.name || '').trim().toLowerCase();
    const currentRev = (formData.revisionNumber || '').trim().toLowerCase();
    const currentId = formData._id || formData.id;

    const duplicateFG = React.useMemo(() => {
        if (!currentName) return null;
        return (fgItems || []).find((item: any) => {
            const itemId = item._id || item.id;
            if (currentId && itemId === currentId) return false;
            const itemName = (item.name || '').trim().toLowerCase();
            const itemRev = (item.revisionNumber || '').trim().toLowerCase();
            return itemName === currentName && itemRev === currentRev;
        });
    }, [fgItems, currentName, currentRev, currentId]);

    const hasSameNameDifferentRev = React.useMemo(() => {
        if (!currentName || duplicateFG) return false;
        return (fgItems || []).some((item: any) => {
            const itemId = item._id || item.id;
            if (currentId && itemId === currentId) return false;
            const itemName = (item.name || '').trim().toLowerCase();
            const itemRev = (item.revisionNumber || '').trim().toLowerCase();
            return itemName === currentName && itemRev !== currentRev;
        });
    }, [fgItems, currentName, currentRev, currentId, duplicateFG]);

    const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files) {
            setPhotos(Array.from(e.target.files));
        }
    };

    const removePhoto = (idx: number) => {
        setPhotos(photos.filter((_, i) => i !== idx));
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const { name, value } = e.target;
        setFormData((prev: any) => ({ ...prev, [name]: value }));
    };

    const handleCategoryChange = (val: string) => {
        setFormData((prev: any) => ({
            ...prev,
            category: val,
            categoryId: val,
        }));
    };

    // Memoized dropdown options with keyword search support & AGENTS.md descriptions
    const categoryOptions = useMemo<SearchableOption[]>(() => {
        return (categories || []).map((c: any) => {
            const val = String(c._id || c.id || c.name || '');
            const name = String(c.name || '').trim();
            const desc = String(c.description || c.descriptions || '').trim();
            return {
                value: val,
                label: name,
                description: desc || undefined,
                code: c.code || undefined
            };
        }).filter(o => Boolean(o.value));
    }, [categories]);

    const locationOptions = useMemo<SearchableOption[]>(() => {
        return (locations || []).map((l: any) => {
            const val = String(l._id || l.id || l.name || '');
            const name = String(l.name || '').trim();
            const desc = String(l.description || l.descriptions || '').trim();
            return {
                value: val,
                label: name,
                description: desc || undefined,
                code: l.code || undefined
            };
        }).filter(o => Boolean(o.value));
    }, [locations]);

    const secondaryUomOptions = useMemo<SearchableOption[]>(() => {
        const pri = (formData.unit || 'NOS').toUpperCase();
        return STANDARD_UOMS
            .filter((u) => u.value.toUpperCase() !== pri)
            .map((u) => ({
                value: u.value,
                label: u.label,
                description: u.description,
                badge: u.category
            }));
    }, [formData.unit]);

    // Helper to track duplicate BOM items by compound key (itemType:itemId)
    const duplicateInfo = React.useMemo(() => {
        const map = new Map<string, number[]>();
        (formData.bom || []).forEach((b: any, idx: number) => {
            const itemId = typeof b.item === 'object' && b.item !== null ? (b.item._id || b.item.id) : b.item;
            if (itemId) {
                const key = `${b.itemType || 'RawMaterial'}:${String(itemId)}`;
                if (!map.has(key)) map.set(key, []);
                map.get(key)!.push(idx);
            }
        });
        return map;
    }, [formData.bom]);

    const mergeDuplicateBOMItem = (sourceIdx: number, targetIdx: number) => {
        const newBOM = [...(formData.bom || [])];
        const sourceQty = Number(newBOM[sourceIdx]?.quantity) || 0;
        const targetQty = Number(newBOM[targetIdx]?.quantity) || 0;
        const combinedQty = parseFloat((targetQty + sourceQty).toFixed(4));
        const targetFactor = Number(newBOM[targetIdx]?.conversionFactor) || 1;
        const hasSec = Boolean(newBOM[targetIdx]?.hasSecondaryUnit && newBOM[targetIdx]?.secondaryUnit && targetFactor > 0);
        const combinedSecQty = hasSec ? parseFloat((combinedQty * targetFactor).toFixed(4)) : undefined;
        newBOM[targetIdx] = {
            ...newBOM[targetIdx],
            quantity: combinedQty,
            secondaryQuantity: combinedSecQty,
            inputQuantity: newBOM[targetIdx]?.selectedUnit === newBOM[targetIdx]?.secondaryUnit && hasSec
                ? combinedSecQty
                : combinedQty
        };
        // Remove source duplicate row
        const filtered = newBOM.filter((_: any, i: number) => i !== sourceIdx);
        setFormData((prev: any) => ({ ...prev, bom: filtered }));
    };

    const addBOMItem = () => {
        setFormData((prev: any) => ({
            ...prev,
            bom: [
                ...(prev.bom || []),
                {
                    itemType: 'RawMaterial',
                    item: '',
                    itemName: '',
                    quantity: 1,
                    unit: 'KG',
                    hasSecondaryUnit: false,
                    secondaryUnit: '',
                    conversionFactor: 1,
                    selectedUnit: 'KG',
                    inputQuantity: 1
                }
            ]
        }));
    };

    const handleBOMTypeChange = (idx: number, newType: 'RawMaterial' | 'BoughtOut' | 'FGItem') => {
        const newBOM = [...(formData.bom || [])];
        const defaultUom = newType === 'RawMaterial' ? 'KG' : 'NOS';
        newBOM[idx] = {
            ...newBOM[idx],
            itemType: newType,
            item: '',
            itemName: '',
            itemDescription: '',
            itemClassification: '',
            fgType: undefined,
            itemRevision: '',
            unit: defaultUom,
            hasSecondaryUnit: false,
            secondaryUnit: '',
            conversionFactor: 1,
            secondaryQuantity: undefined,
            selectedUnit: defaultUom,
            inputQuantity: 1,
            quantity: 1
        };
        setFormData((prev: any) => ({ ...prev, bom: newBOM }));
    };

    const handleBOMQuantityChange = (idx: number, rawVal: string) => {
        const newBOM = [...(formData.bom || [])];
        const target = { ...newBOM[idx] };

        const rawId = typeof target.item === 'object' && target.item !== null ? (target.item?._id || target.item?.id) : target.item;
        const rawIdStr = rawId ? String(rawId) : '';
        let matchedMaster: any = null;
        const t = target.itemType || 'RawMaterial';
        if (t === 'RawMaterial' || t === 'Material') {
            matchedMaster = effectiveRM.find((m: any) => String(m._id || m.id) === rawIdStr);
        } else if (t === 'BoughtOut') {
            matchedMaster = effectiveBO.find((b: any) => String(b._id || b.id) === rawIdStr);
        } else if (t === 'FGItem') {
            matchedMaster = fgItems.find((f: any) => String(f._id || f.id) === rawIdStr);
        }

        const hasSec = Boolean(target.hasSecondaryUnit || matchedMaster?.hasSecondaryUnit || (typeof target.item === 'object' && target.item?.hasSecondaryUnit));
        const secUnit = (target.secondaryUnit || matchedMaster?.secondaryUnit || (typeof target.item === 'object' ? target.item?.secondaryUnit : '') || '').toString().trim();
        const factor = Number(target.conversionFactor || matchedMaster?.conversionFactor || (typeof target.item === 'object' ? target.item?.conversionFactor : 1)) || 1;
        const canonicalBase = (t === 'RawMaterial' || t === 'Material') ? 'KG' : 'NOS';
        const priUnit = (matchedMaster?.unit || (typeof target.item === 'object' ? target.item?.unit : '') || canonicalBase).toString().trim();
        const isDual = Boolean(hasSec && secUnit && factor > 0);

        target.hasSecondaryUnit = isDual;
        target.secondaryUnit = secUnit;
        target.conversionFactor = factor;
        target.unit = priUnit;

        if (rawVal === '') {
            target.inputQuantity = '';
            target.quantity = '';
            target.secondaryQuantity = '';
        } else {
            const numVal = parseFloat(rawVal);
            target.inputQuantity = rawVal;
            
            const isTargetSec = isDual && Boolean(secUnit && target.selectedUnit && target.selectedUnit.toString().trim().toUpperCase() === secUnit.toUpperCase());
            if (isTargetSec) {
                target.secondaryQuantity = isNaN(numVal) ? 0 : parseFloat(numVal.toFixed(4));
                target.quantity = (isNaN(numVal) || factor <= 0) ? 0 : parseFloat(((Number(target.secondaryQuantity) || 0) / factor).toFixed(4));
            } else {
                target.quantity = isNaN(numVal) ? 0 : parseFloat(numVal.toFixed(4));
                target.secondaryQuantity = (isNaN(numVal) || !isDual) ? undefined : parseFloat((target.quantity * factor).toFixed(4));
            }
        }

        newBOM[idx] = target;
        setFormData((prev: any) => ({ ...prev, bom: newBOM }));
    };

    const handleBOMUnitSwitch = (idx: number, newUnit: string) => {
        const newBOM = [...(formData.bom || [])];
        const target = { ...newBOM[idx] };

        const rawId = typeof target.item === 'object' && target.item !== null ? (target.item?._id || target.item?.id) : target.item;
        const rawIdStr = rawId ? String(rawId) : '';
        let matchedMaster: any = null;
        const t = target.itemType || 'RawMaterial';
        if (t === 'RawMaterial' || t === 'Material') {
            matchedMaster = effectiveRM.find((m: any) => String(m._id || m.id) === rawIdStr);
        } else if (t === 'BoughtOut') {
            matchedMaster = effectiveBO.find((b: any) => String(b._id || b.id) === rawIdStr);
        } else if (t === 'FGItem') {
            matchedMaster = fgItems.find((f: any) => String(f._id || f.id) === rawIdStr);
        }

        const hasSec = Boolean(target.hasSecondaryUnit || matchedMaster?.hasSecondaryUnit || (typeof target.item === 'object' && target.item?.hasSecondaryUnit));
        const secUnit = (target.secondaryUnit || matchedMaster?.secondaryUnit || (typeof target.item === 'object' ? target.item?.secondaryUnit : '') || '').toString().trim();
        const factor = Number(target.conversionFactor || matchedMaster?.conversionFactor || (typeof target.item === 'object' ? target.item?.conversionFactor : 1)) || 1;
        const canonicalBase = (t === 'RawMaterial' || t === 'Material') ? 'KG' : 'NOS';
        const priUnit = (matchedMaster?.unit || (typeof target.item === 'object' ? target.item?.unit : '') || canonicalBase).toString().trim();
        const isDual = Boolean(hasSec && secUnit && factor > 0);

        const isSwitchToSec = isDual && Boolean(secUnit && newUnit && newUnit.toString().trim().toUpperCase() === secUnit.toUpperCase());
        const selectedUom = isSwitchToSec ? secUnit : priUnit;

        target.hasSecondaryUnit = isDual;
        target.secondaryUnit = secUnit;
        target.conversionFactor = factor;
        target.unit = priUnit;
        target.selectedUnit = selectedUom;

        const currentPriQty = parseFloat((Number(target.quantity) || 0).toFixed(4));
        const currentSecQty = target.secondaryQuantity !== undefined && target.secondaryQuantity !== ''
            ? parseFloat(Number(target.secondaryQuantity).toFixed(4))
            : parseFloat((currentPriQty * factor).toFixed(4));

        if (isSwitchToSec) {
            target.inputQuantity = currentSecQty;
            target.secondaryQuantity = currentSecQty;
        } else {
            target.inputQuantity = currentPriQty;
            target.quantity = currentPriQty;
        }

        newBOM[idx] = target;
        setFormData((prev: any) => ({ ...prev, bom: newBOM }));
    };

    const updateBOMItem = (idx: number, field: string, value: any) => {
        const newBOM = [...(formData.bom || [])];
        newBOM[idx] = { ...newBOM[idx], [field]: value };
        
        if (field === 'item') {
            const type = newBOM[idx].itemType || 'RawMaterial';
            const canonicalBase = (type === 'RawMaterial' || type === 'Material') ? 'KG' : 'NOS';
            let foundName = '';
            let foundUnit = canonicalBase;
            let foundDesc = '';
            let foundClassification = '';
            let foundRevision = '';
            let hasSec = false;
            let secUnit = '';
            let factor = 1;
            
            if (type === 'RawMaterial' || type === 'Material') {
                const mat = effectiveRM.find((m: any) => (m._id || m.id) === value);
                if (mat) {
                    foundName = mat.name || mat.materialName || '';
                    foundDesc = mat.descriptions || mat.description || '';
                    foundUnit = mat.unit || 'KG';
                    hasSec = Boolean(mat.hasSecondaryUnit && mat.secondaryUnit && Number(mat.conversionFactor) > 0);
                    secUnit = mat.secondaryUnit || '';
                    factor = Number(mat.conversionFactor) || 1;
                }
            } else if (type === 'BoughtOut') {
                const bo = effectiveBO.find((b: any) => (b._id || b.id) === value);
                if (bo) {
                    foundName = bo.name || bo.materialName || '';
                    foundDesc = bo.descriptions || bo.description || '';
                    foundUnit = bo.unit || 'NOS';
                    hasSec = Boolean(bo.hasSecondaryUnit && bo.secondaryUnit && Number(bo.conversionFactor) > 0);
                    secUnit = bo.secondaryUnit || '';
                    factor = Number(bo.conversionFactor) || 1;
                }
            } else if (type === 'FGItem') {
                const fg = fgItems.find((f: any) => (f._id || f.id) === value);
                if (fg) {
                    foundName = fg.name || '';
                    foundDesc = fg.description || fg.descriptions || '';
                    foundUnit = fg.unit || 'NOS';
                    foundClassification = fg.type || 'Component';
                    foundRevision = fg.revisionNumber || '';
                    hasSec = Boolean(fg.hasSecondaryUnit && fg.secondaryUnit && Number(fg.conversionFactor) > 0);
                    secUnit = fg.secondaryUnit || '';
                    factor = Number(fg.conversionFactor) || 1;
                }
            }
            newBOM[idx].itemName = foundName;
            newBOM[idx].itemDescription = foundDesc;
            newBOM[idx].itemClassification = foundClassification;
            newBOM[idx].fgType = foundClassification;
            newBOM[idx].itemRevision = foundRevision;
            newBOM[idx].unit = foundUnit;
            newBOM[idx].hasSecondaryUnit = hasSec;
            newBOM[idx].secondaryUnit = secUnit;
            newBOM[idx].conversionFactor = factor;
            newBOM[idx].selectedUnit = foundUnit;
            const currentQty = Number(newBOM[idx].quantity) || 1;
            newBOM[idx].quantity = currentQty;
            newBOM[idx].inputQuantity = currentQty;
            newBOM[idx].secondaryQuantity = hasSec ? Number((currentQty * factor).toFixed(4)) : undefined;
        }

        setFormData((prev: any) => ({ ...prev, bom: newBOM }));
    };

    const removeBOMItem = (idx: number) => {
        const newBOM = (formData.bom || []).filter((_: any, i: number) => i !== idx);
        setFormData((prev: any) => ({ ...prev, bom: newBOM }));
    };

    // Pre-calculate line numbers of items already in BOM in a single O(BOM) pass
    const usedItemLineMap = useMemo(() => {
        const map = new Map<string, number>();
        (formData.bom || []).forEach((b: any, i: number) => {
            const rawId = typeof b.item === 'object' && b.item !== null ? (b.item?._id || b.item?.id) : b.item;
            if (rawId) {
                const normType = (b.itemType === 'Material' || b.itemType === 'RawMaterial') ? 'RawMaterial' : b.itemType;
                const key = `${normType}:${String(rawId)}`;
                if (!map.has(key)) map.set(key, i + 1);
            }
        });
        return map;
    }, [formData.bom]);

    // Pre-compute base options for RM, BO, and FG once instead of recomputing for each row
    const baseRMOptions = useMemo(() => {
        return (effectiveRM || []).map((m: any) => {
            const val = (m._id || m.id)?.toString();
            if (!val) return null;
            const name = (m.name || m.materialName || '').trim();
            const desc = (m.descriptions || m.description || '').trim();
            return {
                value: val,
                label: desc ? `${name} — ${desc}` : name,
                description: desc || undefined,
                code: m.code || undefined,
                badge: 'Raw Material'
            };
        }).filter(Boolean) as SearchableOption[];
    }, [effectiveRM]);

    const baseBOOptions = useMemo(() => {
        return (effectiveBO || []).map((b: any) => {
            const val = (b._id || b.id)?.toString();
            if (!val) return null;
            const name = (b.name || b.materialName || '').trim();
            const desc = (b.descriptions || b.description || '').trim();
            return {
                value: val,
                label: desc ? `${name} — ${desc}` : name,
                description: desc || undefined,
                code: b.code || undefined,
                badge: 'Bought Out'
            };
        }).filter(Boolean) as SearchableOption[];
    }, [effectiveBO]);

    const baseFGOptions = useMemo(() => {
        const currentId = formData._id?.toString();
        return (fgItems || [])
            .filter((f: any) => (f._id || f.id)?.toString() !== currentId)
            .map((f: any) => {
                const val = (f._id || f.id)?.toString();
                if (!val) return null;
                const name = (f.name || '').trim();
                const desc = (f.description || f.descriptions || '').trim();
                const type = f.type || 'Component';
                const isSubAssy = type === 'Sub Assembly';
                const rev = f.revisionNumber ? `Rev: ${f.revisionNumber}` : 'No Rev';
                return {
                    value: val,
                    label: name,
                    description: desc || undefined,
                    badge: isSubAssy ? 'FG Sub-Assembly' : `FG ${type}`,
                    subBadge: rev
                };
            }).filter(Boolean) as SearchableOption[];
    }, [fgItems, formData._id]);

    // Construct options with O(1) duplicate hint lookups
    const getOptionsForType = useCallback((currentType: string, currentLineIdx?: number) => {
        const normType = (currentType === 'Material' || currentType === 'RawMaterial') ? 'RawMaterial' : currentType;
        let baseList: SearchableOption[] = [];
        if (normType === 'RawMaterial') {
            baseList = baseRMOptions;
        } else if (normType === 'BoughtOut') {
            baseList = baseBOOptions;
        } else if (normType === 'FGItem') {
            baseList = baseFGOptions;
        }

        return baseList.map(o => {
            const key = `${normType}:${o.value}`;
            const existingLine = usedItemLineMap.get(key);
            const isOtherLine = existingLine !== undefined && (currentLineIdx === undefined || existingLine !== (currentLineIdx + 1));
            return isOtherLine ? { ...o, hint: `Line #${existingLine}` } : o;
        });
    }, [baseRMOptions, baseBOOptions, baseFGOptions, usedItemLineMap]);

    // Helper to get description for selected BOM item
    const getSelectedItemDescription = (bItem: any) => {
        if (bItem.itemDescription) return bItem.itemDescription;
        const itemId = typeof bItem.item === 'object' && bItem.item !== null ? (bItem.item._id || bItem.item.id) : bItem.item;
        if (!itemId) return '';

        const type = bItem.itemType || 'RawMaterial';
        if (type === 'RawMaterial' || type === 'Material') {
            const found = effectiveRM.find((m: any) => (m._id || m.id)?.toString() === itemId.toString());
            if (found) return found.descriptions || found.description || '';
        } else if (type === 'BoughtOut') {
            const found = effectiveBO.find((b: any) => (b._id || b.id)?.toString() === itemId.toString());
            if (found) return found.descriptions || found.description || '';
        } else if (type === 'FGItem') {
            const found = fgItems.find((f: any) => (f._id || f.id)?.toString() === itemId.toString());
            if (found) return found.description || found.descriptions || '';
        }
        if (typeof bItem.item === 'object' && bItem.item !== null) {
            return bItem.item.descriptions || bItem.item.description || '';
        }
        return '';
    };

    // Helper to get classification type for selected BOM item (if FG)
    const getSelectedItemClassification = (bItem: any) => {
        if (bItem.fgType) return bItem.fgType;
        if (bItem.itemClassification) return bItem.itemClassification;
        if (typeof bItem.item === 'object' && bItem.item !== null && bItem.item.type) return bItem.item.type;
        const itemId = typeof bItem.item === 'object' && bItem.item !== null ? (bItem.item._id || bItem.item.id) : bItem.item;
        if (!itemId) return '';
        const found = fgItems.find((f: any) => (f._id || f.id)?.toString() === itemId.toString());
        return found?.type || '';
    };

    // Helper to get revision number for selected BOM item (if FG)
    const getSelectedItemRevision = (bItem: any) => {
        if (bItem.itemRevision !== undefined && bItem.itemRevision !== null && bItem.itemRevision !== '') return bItem.itemRevision;
        const itemId = typeof bItem.item === 'object' && bItem.item !== null ? (bItem.item._id || bItem.item.id) : bItem.item;
        if (!itemId) return '';
        const found = fgItems.find((f: any) => (f._id || f.id)?.toString() === itemId.toString());
        return found?.revisionNumber || '';
    };

    // Helper to get display label for selected BOM item (Name + Description, NO code)
    const getSelectedItemDisplayLabel = (bItem: any) => {
        const itemId = typeof bItem.item === 'object' && bItem.item !== null ? (bItem.item._id || bItem.item.id) : bItem.item;
        const currentType = bItem.itemType || 'RawMaterial';
        const options = getOptionsForType(currentType);
        const match = options.find(o => o.value === (itemId?.toString() || ''));
        if (match) return match.label;
        
        const name = bItem.itemName || (typeof bItem.item === 'object' ? bItem.item?.name : '');
        const desc = getSelectedItemDescription(bItem);
        if (name && desc) return `${name} — ${desc}`;
        return name || '';
    };

    return (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: FG Item Details & Settings (5 cols on desktop) */}
            <div className="lg:col-span-5 space-y-4">
                {/* Basic Details Card */}
                <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-3.5">
                    <div className="flex items-center gap-2 pb-2 border-b border-slate-200/80 dark:border-slate-700/80">
                        <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                        <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">Item Details</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                        <div className="sm:col-span-1">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Classification <span className="text-rose-500">*</span>
                            </label>
                            <select
                                name="type"
                                value={formData.type || 'Component'}
                                onChange={handleChange}
                                required
                                className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all shadow-2xs"
                            >
                                <option value="Component">Component</option>
                                <option value="Sub Assembly">Sub Assembly</option>
                                <option value="Assembly">Assembly</option>
                            </select>
                        </div>

                        <div className="sm:col-span-1">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Category
                            </label>
                            <SearchableSelect
                                options={categoryOptions}
                                value={typeof formData.categoryId === 'object' ? String(formData.categoryId?._id || formData.categoryId?.name || '') : String(formData.categoryId || (typeof formData.category === 'object' ? formData.category?._id || formData.category?.name : formData.category) || '')}
                                onChange={handleCategoryChange}
                                allowCustom={true}
                                placeholder="Select or type category..."
                            />
                        </div>

                        <div className="sm:col-span-1">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Revision
                            </label>
                            <input
                                type="text"
                                name="revisionNumber"
                                value={formData.revisionNumber || ''}
                                onChange={handleChange}
                                className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-all shadow-2xs"
                                placeholder="e.g. Rev 1.0"
                            />
                        </div>

                        <div className="sm:col-span-3">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Item Name <span className="text-rose-500">*</span>
                            </label>
                            <input
                                type="text"
                                name="name"
                                value={formData.name || ''}
                                onChange={handleChange}
                                required
                                className={`w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:border-transparent transition-all shadow-2xs ${
                                    duplicateFG 
                                        ? 'border-rose-400 focus:ring-rose-400 dark:border-rose-600' 
                                        : 'border-slate-200 dark:border-slate-700 focus:ring-indigo-500'
                                }`}
                                placeholder="Enter finished good item name"
                            />
                            {duplicateFG && (
                                <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl border border-rose-200 dark:border-rose-900/50">
                                    <span className="font-bold shrink-0">Duplicate:</span>
                                    <span>An FG Item with this name and revision {formData.revisionNumber ? `("${formData.revisionNumber}")` : '(empty revision)'} already exists. Specify a new revision number (e.g. Rev 2.0) to create a new version.</span>
                                </div>
                            )}
                            {hasSameNameDifferentRev && (
                                <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-900/50">
                                    <span className="font-bold shrink-0">New Revision:</span>
                                    <span>An FG item named &ldquo;{formData.name}&rdquo; exists. Saving with revision &ldquo;{formData.revisionNumber || 'empty'}&rdquo; will create a new version of it.</span>
                                </div>
                            )}
                        </div>

                        <div className="sm:col-span-3">
                            <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                Description
                            </label>
                            <textarea
                                name="description"
                                rows={2}
                                value={formData.description || ''}
                                onChange={handleChange}
                                className="w-full px-3 py-2 text-xs sm:text-sm font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all shadow-2xs resize-none"
                                placeholder="Specifications, dimensions, or technical notes..."
                            />
                        </div>
                    </div>
                </div>


                {/* Storage & Inventory Card */}
                <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-3.5">
                    {/* Section Header */}
                    <div className="flex items-center justify-between pb-2 border-b border-slate-200/80 dark:border-slate-700/80">
                        <div className="flex items-center gap-2">
                            <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                            <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">Storage & Inventory</span>
                        </div>
                    </div>

                    {/* Primary Parameters Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {/* 1. Storage Location */}
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                Storage Location
                            </label>
                            <SearchableSelect
                                options={locationOptions}
                                value={typeof formData.location === 'object' ? String(formData.location?._id || formData.location?.name || '') : String(formData.location || '')}
                                onChange={(val: any) => setFormData((prev: any) => ({ ...prev, location: val }))}
                                allowCustom={true}
                                placeholder="Select or type location..."
                                innerClassName="w-full h-10 px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg outline-none cursor-pointer text-slate-900 dark:text-white transition-all flex items-center justify-between shadow-2xs hover:border-purple-400 focus:border-purple-500"
                            />
                        </div>

                        {/* 2. Base Unit (Primary UOM - Locked) */}
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                                <span>Primary Unit <span className="text-red-500">*</span></span>
                                <span className="text-[10px] text-slate-400 font-normal flex items-center gap-0.5">
                                    <Lock size={9} /> Fixed
                                </span>
                            </label>
                            <div className="w-full h-10 px-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-900 dark:text-white font-bold flex items-center justify-between select-none cursor-not-allowed shadow-2xs">
                                <span className="font-mono text-xs sm:text-sm tracking-wider">NOS</span>
                                <span className="text-[10px] text-slate-400 font-normal">Fixed</span>
                            </div>
                        </div>

                        {/* 3. HSN Code */}
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                HSN / SAC Code
                            </label>
                            <input
                                type="text"
                                name="hsnCode"
                                value={formData.hsnCode || ''}
                                onChange={handleChange}
                                className="w-full h-10 px-3 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 outline-none text-slate-900 dark:text-white font-mono tracking-wider shadow-2xs transition-all"
                                placeholder="e.g. 8481"
                            />
                        </div>

                        {/* 4. Reorder Level */}
                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                                Reorder Level
                            </label>
                            <div className="relative flex items-center">
                                <input
                                    type="number"
                                    name="reorderLevel"
                                    min="0"
                                    value={formData.reorderLevel !== undefined ? formData.reorderLevel : ''}
                                    onChange={handleChange}
                                    className="w-full h-10 pl-3 pr-14 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 outline-none text-slate-900 dark:text-white shadow-2xs transition-all font-mono"
                                    placeholder="0"
                                />
                                <span className="absolute right-2 px-1.5 py-0.5 text-[10px] font-bold text-slate-400 bg-slate-100 dark:bg-slate-800 rounded pointer-events-none select-none">
                                    NOS
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Dual Unit Container */}
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5 transition-all">
                        <DualUomRatioInput
                            primaryUnit={formData.unit || "NOS"}
                            hasSecondaryUnit={Boolean(formData.hasSecondaryUnit)}
                            onHasSecondaryUnitChange={(checked) => {
                                setFormData((prev: any) => ({
                                    ...prev,
                                    hasSecondaryUnit: checked,
                                    secondaryUnit: checked ? (prev.secondaryUnit || "KG") : "",
                                    primaryRatio: checked ? (prev.primaryRatio || 1) : 1,
                                    secondaryRatio: checked ? (prev.secondaryRatio || 1) : 1,
                                    conversionFactor: checked ? (prev.conversionFactor || 1) : 1
                                }));
                            }}
                            secondaryUnit={formData.secondaryUnit || ""}
                            onSecondaryUnitChange={(val) => setFormData((prev: any) => ({ ...prev, secondaryUnit: val }))}
                            primaryRatio={formData.primaryRatio !== undefined ? formData.primaryRatio : 1}
                            onPrimaryRatioChange={(val) => setFormData((prev: any) => ({ ...prev, primaryRatio: val }))}
                            secondaryRatio={formData.secondaryRatio !== undefined ? formData.secondaryRatio : 1}
                            onSecondaryRatioChange={(val) => setFormData((prev: any) => ({ ...prev, secondaryRatio: val }))}
                            conversionFactor={formData.conversionFactor !== undefined ? formData.conversionFactor : 1}
                            onConversionFactorChange={(val) => setFormData((prev: any) => ({ ...prev, conversionFactor: val }))}
                            onRatioChange={(updates) => setFormData((prev: any) => ({ ...prev, ...updates }))}
                            secondaryUomOptions={secondaryUomOptions}
                            colorScheme="purple"
                        />
                    </div>
                </div>

                {/* Attachments & Drawings Card */}
                <div className="bg-white dark:bg-slate-900 rounded-xl p-4 sm:p-5 border border-gray-200 dark:border-slate-800 shadow-xs space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-slate-800 text-sm font-bold text-gray-900 dark:text-white">
                        <div className="flex items-center gap-2">
                            <div className="w-1.5 h-4 bg-pink-500 rounded-full" />
                            <span>Drawings & Photos</span>
                        </div>
                        <span className="text-[11px] font-normal text-gray-400">PDF / Images</span>
                    </div>

                    <div>
                        <label className="relative flex items-center justify-center gap-2 p-3 border-2 border-dashed border-gray-200 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 rounded-xl cursor-pointer bg-gray-50/50 dark:bg-slate-800/30 transition-colors">
                            <Upload size={16} className="text-gray-400" />
                            <span className="text-xs font-medium text-gray-600 dark:text-slate-300">Choose files to attach</span>
                            <input
                                type="file"
                                multiple
                                accept="image/*,application/pdf"
                                onChange={handlePhotoChange}
                                className="hidden"
                            />
                        </label>

                        {((photos && photos.length > 0) || (formData.photos && formData.photos.length > 0)) && (
                            <div className="flex flex-wrap gap-2.5 mt-3">
                                {photos.map((photo, idx) => {
                                    const isPdf = photo.type === 'application/pdf';
                                    const fileUrl = URL.createObjectURL(photo);
                                    return (
                                        <div
                                            key={`new-photo-${idx}`}
                                            className="relative group w-14 h-14 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center overflow-hidden shadow-xs"
                                        >
                                            {isPdf ? (
                                                <a href={fileUrl} target="_blank" rel="noreferrer" className="flex flex-col items-center justify-center p-1 text-center text-red-600 hover:underline">
                                                    <FileText size={16} />
                                                    <span className="text-[9px] font-bold">PDF</span>
                                                </a>
                                            ) : (
                                                <a href={fileUrl} target="_blank" rel="noreferrer" className="w-full h-full">
                                                    <img src={fileUrl} alt="preview" className="w-full h-full object-cover" />
                                                </a>
                                            )}
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); removePhoto(idx); }}
                                                className="absolute top-0.5 right-0.5 bg-red-500 text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-600 shadow cursor-pointer"
                                                title="Remove"
                                            >
                                                <X size={10} />
                                            </button>
                                        </div>
                                    );
                                })}

                                {(!photos || photos.length === 0) && Array.isArray(formData.photos) && formData.photos.map((photo: string, idx: number) => {
                                    const isPdf = typeof photo === 'string' && photo.toLowerCase().includes('.pdf');
                                    return (
                                        <div
                                            key={`existing-photo-${idx}`}
                                            className="relative group w-14 h-14 rounded-lg border border-gray-200 dark:border-slate-700 bg-white dark:bg-slate-800 flex items-center justify-center overflow-hidden shadow-xs"
                                        >
                                            {isPdf ? (
                                                <a href={photo} target="_blank" rel="noreferrer" className="flex flex-col items-center justify-center p-1 text-center text-red-600 hover:underline">
                                                    <FileText size={16} />
                                                    <span className="text-[9px] font-bold">PDF</span>
                                                </a>
                                            ) : (
                                                <a href={photo} target="_blank" rel="noreferrer" className="w-full h-full">
                                                    <img src={photo} alt="attachment" className="w-full h-full object-cover" />
                                                </a>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Right Column: Bill of Materials (BOM) Workbench (7 cols on desktop) */}
            <div className="lg:col-span-7 space-y-4">
                <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-750 shadow-2xs space-y-3.5">
                    {/* BOM Header */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-200/80 dark:border-slate-700/80 gap-2">
                        <div className="flex items-center gap-2">
                            <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                            <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                                Bill of Materials (BOM)
                            </span>
                            <span className="px-2 py-0.5 text-xs font-bold rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
                                {(formData.bom || []).length} items
                            </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {onPreviewBOM && (formData.bom || []).length > 0 && (
                                <button
                                    type="button"
                                    onClick={onPreviewBOM}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800/80 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 rounded-xl shadow-2xs transition-all cursor-pointer active:scale-95"
                                    title="Live Preview Multi-Level Engineering BOM hierarchy"
                                >
                                    <Sparkles size={14} className="text-indigo-500" />
                                    <span>Preview Multi-Level BOM</span>
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setIsBomExcelModalOpen(true)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/80 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 rounded-xl shadow-2xs transition-all cursor-pointer active:scale-95"
                                title="Import BOM materials from Excel template (auto-creates missing masters)"
                            >
                                <FileSpreadsheet size={14} />
                                <span>Import Excel</span>
                            </button>
                            <button
                                type="button"
                                onClick={addBOMItem}
                                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 transition-all cursor-pointer active:scale-95"
                            >
                                <Plus size={14} />
                                <span>Add Material</span>
                            </button>
                        </div>
                    </div>

                    {/* BOM Keyword Search & Quick Type Filter Bar */}
                    {(formData.bom || []).length > 0 && (
                        <div className="mb-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-slate-50/80 dark:bg-slate-800/50 p-2 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                            <div className="relative flex-1">
                                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                    type="text"
                                    value={bomSearchQuery}
                                    onChange={(e) => setBomSearchQuery(e.target.value)}
                                    placeholder="Search BOM line item by name, description, #line, or unit..."
                                    className="w-full pl-8 pr-7 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all"
                                />
                                {bomSearchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setBomSearchQuery('')}
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 rounded-md cursor-pointer"
                                        title="Clear search"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                            {/* Quick Type Filter Pills */}
                            <div className="inline-flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-700/60 rounded-lg shrink-0 self-start sm:self-auto">
                                {([
                                    { key: 'ALL', label: 'All' },
                                    { key: 'RawMaterial', label: 'RM' },
                                    { key: 'BoughtOut', label: 'BO' },
                                    { key: 'FGItem', label: 'FG' }
                                ] as const).map((tab) => (
                                    <button
                                        key={tab.key}
                                        type="button"
                                        onClick={() => setBomTypeFilter(tab.key)}
                                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                            bomTypeFilter === tab.key
                                                ? 'bg-indigo-600 text-white shadow-2xs'
                                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* BOM Items List */}
                    <div className="space-y-3">
                        {(() => {
                            const allBomEntries = (formData.bom || []).map((item: any, idx: number) => ({ item, idx }));
                            const isFilteringBom = Boolean(bomSearchQuery.trim() || bomTypeFilter !== 'ALL');

                            const filteredBomEntries = allBomEntries.filter(({ item, idx }: { item: any; idx: number }) => {
                                const currentType = item.itemType || 'RawMaterial';
                                const rawItemId = typeof item.item === 'object' && item.item !== null ? (item.item?._id || item.item?.id) : item.item;
                                // Always keep newly added blank rows visible so "+ Add Material" works seamlessly while filtering
                                const isBlankNewRow = !rawItemId && !item.itemName;
                                if (isBlankNewRow) return true;

                                if (bomTypeFilter !== 'ALL') {
                                    if (bomTypeFilter === 'RawMaterial' && currentType !== 'RawMaterial' && currentType !== 'Material') return false;
                                    if (bomTypeFilter === 'BoughtOut' && currentType !== 'BoughtOut') return false;
                                    if (bomTypeFilter === 'FGItem' && currentType !== 'FGItem') return false;
                                }

                                if (bomSearchQuery.trim()) {
                                    const displayLabel = getSelectedItemDisplayLabel(item) || '';
                                    const desc = getSelectedItemDescription(item) || '';
                                    const classification = getSelectedItemClassification(item) || '';
                                    const revision = getSelectedItemRevision(item) || '';
                                    const typeLabel = currentType === 'FGItem' ? 'FG Sub-Assy Sub Assembly' : currentType === 'BoughtOut' ? 'BO BoughtOut Bought Out' : 'RM RawMaterial Raw Material';
                                    const lineNoStr = `#${idx + 1} line ${idx + 1}`;
                                    const unitStr = `${item.unit || ''} ${item.secondaryUnit || ''} ${item.selectedUnit || ''}`;
                                    const searchableText = `${lineNoStr} ${displayLabel} ${desc} ${item.itemName || ''} ${classification} ${revision} ${typeLabel} ${unitStr}`;
                                    if (!isSpaceFreeMatch(searchableText, bomSearchQuery)) return false;
                                }

                                return true;
                            });

                            return (
                                <>
                                    {isFilteringBom && allBomEntries.length > 0 && (
                                        <div className="flex items-center justify-between px-2.5 py-1.5 bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/70 dark:border-indigo-800/60 rounded-lg text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                                            <span>
                                                Showing <strong>{filteredBomEntries.length}</strong> of <strong>{allBomEntries.length}</strong> BOM line items
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => { setBomSearchQuery(''); setBomTypeFilter('ALL'); }}
                                                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                            >
                                                Reset Filter
                                            </button>
                                        </div>
                                    )}

                                    {filteredBomEntries.length === 0 && allBomEntries.length > 0 && (
                                        <div className="text-center py-6 bg-slate-50/60 dark:bg-slate-800/30 border border-dashed border-slate-200 dark:border-slate-700 rounded-xl space-y-1.5">
                                            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                                                No BOM line items match &ldquo;{bomSearchQuery}&rdquo;
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => { setBomSearchQuery(''); setBomTypeFilter('ALL'); }}
                                                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                            >
                                                Clear search filter
                                            </button>
                                        </div>
                                    )}

                                    {filteredBomEntries.map(({ item, idx }: { item: any; idx: number }) => {
                            const currentType = item.itemType || 'RawMaterial';
                            const optionsForThisType = getOptionsForType(currentType, idx);
                            const selectedDisplayLabel = getSelectedItemDisplayLabel(item);
                            const selectedDesc = getSelectedItemDescription(item);
                            const rawItemId = typeof item.item === 'object' && item.item !== null ? (item.item?._id || item.item?.id) : item.item;
                            
                            // Check if duplicate of an earlier line
                            const itemKey = rawItemId ? `${currentType}:${String(rawItemId)}` : '';
                            const lineIndices = itemKey ? duplicateInfo.get(itemKey) || [] : [];
                            const isDuplicate = lineIndices.length > 1 && lineIndices[0] !== idx;
                            const earlierLineIdx = isDuplicate ? lineIndices[0] : null;

                            const selectedClassification = getSelectedItemClassification(item);
                            const selectedRevision = getSelectedItemRevision(item);

                            // Resolve master item metadata for dual unit tracking
                            let matchedMaster: any = null;
                            if (rawItemId) {
                                const rawIdStr = String(rawItemId);
                                if (currentType === 'RawMaterial' || currentType === 'Material') {
                                    matchedMaster = effectiveRM.find((m: any) => String(m._id || m.id) === rawIdStr);
                                } else if (currentType === 'BoughtOut') {
                                    matchedMaster = effectiveBO.find((b: any) => String(b._id || b.id) === rawIdStr);
                                } else if (currentType === 'FGItem') {
                                    matchedMaster = fgItems.find((f: any) => String(f._id || f.id) === rawIdStr);
                                }
                            }

                            const hasSecUnit = Boolean(
                                item.hasSecondaryUnit || 
                                matchedMaster?.hasSecondaryUnit || 
                                (typeof item.item === 'object' && item.item?.hasSecondaryUnit)
                            );
                            const canonicalBase = (currentType === 'RawMaterial' || currentType === 'Material') ? 'KG' : 'NOS';
                            const priUnitStr = (matchedMaster?.unit || (typeof item.item === 'object' ? item.item?.unit : '') || canonicalBase).toString().trim();
                            const secUnitStr = (item.secondaryUnit || matchedMaster?.secondaryUnit || (typeof item.item === 'object' ? item.item?.secondaryUnit : '') || '').toString().trim();
                            const convFactorNum = Number(item.conversionFactor || matchedMaster?.conversionFactor || (typeof item.item === 'object' ? item.item?.conversionFactor : 1)) || 1;
                            const isDualItem = Boolean(hasSecUnit && secUnitStr && convFactorNum > 0);

                            const isSelectedSec = isDualItem && Boolean(
                                secUnitStr && 
                                item.selectedUnit && 
                                item.selectedUnit.toString().trim().toUpperCase() === secUnitStr.toUpperCase()
                            );
                            const currentSelectedUnit = isSelectedSec ? secUnitStr : priUnitStr;

                            // Display value for quantity input
                            const displayQtyValue = item.inputQuantity !== undefined && item.inputQuantity !== null && item.inputQuantity !== ''
                                ? item.inputQuantity
                                : (isSelectedSec
                                    ? (item.secondaryQuantity !== undefined && item.secondaryQuantity !== null ? item.secondaryQuantity : Number(((item.quantity || 0) * convFactorNum).toFixed(4)))
                                    : (item.quantity !== undefined && item.quantity !== null ? item.quantity : ''));

                            // Quantities for live conversion preview
                            const priQtyNum = Number(item.quantity) || 0;
                            const secQtyNum = item.secondaryQuantity !== undefined && item.secondaryQuantity !== null && item.secondaryQuantity !== ''
                                ? Number(item.secondaryQuantity)
                                : Number((priQtyNum * convFactorNum).toFixed(4));

                            return (
                                <div
                                    key={idx}
                                    className={`p-3.5 rounded-xl border space-y-2.5 transition-all ${
                                        isDuplicate
                                            ? 'border-amber-300 dark:border-amber-700 bg-amber-50/40 dark:bg-amber-950/20'
                                            : 'bg-gray-50/70 dark:bg-slate-800/50 border-gray-200 dark:border-slate-700/80 hover:border-indigo-200 dark:hover:border-indigo-800'
                                    }`}
                                >
                                    {/* Top Row: Type Selector Pills + Row Index + Delete Button */}
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <span className="text-[11px] font-bold text-gray-400 dark:text-slate-500">
                                                #{idx + 1}
                                            </span>
                                            {/* Type Pills */}
                                            <div className="inline-flex p-0.5 bg-gray-200/80 dark:bg-slate-700/60 rounded-lg">
                                                <button
                                                    type="button"
                                                    onClick={() => handleBOMTypeChange(idx, 'RawMaterial')}
                                                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                                        currentType === 'RawMaterial' || currentType === 'Material'
                                                            ? 'bg-blue-600 text-white shadow-xs'
                                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900'
                                                    }`}
                                                >
                                                    RM
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleBOMTypeChange(idx, 'BoughtOut')}
                                                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                                        currentType === 'BoughtOut'
                                                            ? 'bg-amber-600 text-white shadow-xs'
                                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900'
                                                    }`}
                                                >
                                                    BO
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleBOMTypeChange(idx, 'FGItem')}
                                                    className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-all cursor-pointer ${
                                                        currentType === 'FGItem'
                                                            ? 'bg-purple-600 text-white shadow-xs'
                                                            : 'text-gray-600 dark:text-slate-300 hover:text-gray-900'
                                                    }`}
                                                >
                                                    FG / Sub-Assy
                                                </button>
                                            </div>

                                            {/* Prominent FG Type / Sub-Assembly Badge */}
                                            {currentType === 'FGItem' && (
                                                <span className={`px-2 py-0.5 rounded-md text-[10.5px] font-extrabold border ${
                                                    selectedClassification === 'Sub Assembly'
                                                        ? 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border-indigo-300'
                                                        : selectedClassification === 'Assembly'
                                                        ? 'bg-purple-100 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 border-purple-300'
                                                        : 'bg-sky-100 dark:bg-sky-950/80 text-sky-700 dark:text-sky-300 border-sky-300'
                                                }`}>
                                                    {selectedClassification === 'Sub Assembly' ? '🧩 FG Sub-Assembly' : selectedClassification === 'Assembly' ? '🏆 FG Assembly' : '⚙️ FG Component'}
                                                </span>
                                            )}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => removeBOMItem(idx)}
                                            className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer"
                                            title="Delete Material"
                                        >
                                            <Trash2 size={15} />
                                        </button>
                                    </div>

                                    {/* Duplicate Item Warning Banner with 1-Click Merge Action */}
                                    {isDuplicate && earlierLineIdx !== null && (
                                        <div className="flex items-center justify-between gap-2 p-2.5 bg-amber-100/80 dark:bg-amber-950/80 border border-amber-300 dark:border-amber-800 rounded-lg text-xs text-amber-900 dark:text-amber-100 animate-in fade-in duration-200">
                                            <div className="flex items-center gap-1.5 font-medium">
                                                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                                                <span>Duplicate item! Already in <strong>Line #{earlierLineIdx + 1}</strong>.</span>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => mergeDuplicateBOMItem(idx, earlierLineIdx)}
                                                className="px-2.5 py-1 text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-md transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
                                            >
                                                Merge Qty with #{earlierLineIdx + 1}
                                            </button>
                                        </div>
                                    )}

                                    {/* Inputs: Material Searchable Select + Qty + Unit (Dual-Unit Aware) */}
                                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start sm:items-center">
                                        <div className={isDualItem ? "sm:col-span-7" : "sm:col-span-8"}>
                                            <SearchableSelect
                                                options={optionsForThisType}
                                                value={typeof item.item === 'object' && item.item !== null ? (item.item?._id || item.item?.id) : (item.item || '')}
                                                displayLabel={selectedDisplayLabel}
                                                onChange={(val: any) => updateBOMItem(idx, 'item', val)}
                                                placeholder={`Select ${currentType === 'FGItem' ? 'Sub-Assembly / FG' : currentType === 'BoughtOut' ? 'Bought Out Item' : 'Raw Material'}...`}
                                            />
                                        </div>

                                        <div className={isDualItem ? "sm:col-span-5 flex flex-col gap-1" : "sm:col-span-4 flex items-center gap-2"}>
                                            <div className="flex items-center gap-1.5">
                                                <div className="flex-1 min-w-0">
                                                    <input
                                                        type="number"
                                                        min="0.0001"
                                                        step="any"
                                                        placeholder={isDualItem ? (isSelectedSec ? `Qty (${secUnitStr})` : `Qty (${priUnitStr})`) : 'Qty'}
                                                        value={displayQtyValue}
                                                        onChange={e => handleBOMQuantityChange(idx, e.target.value)}
                                                        className="w-full px-2.5 py-2 text-xs sm:text-sm bg-white dark:bg-slate-900 border border-gray-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none font-bold text-gray-900 dark:text-white"
                                                        required
                                                    />
                                                </div>

                                                {isDualItem ? (
                                                    <div className="w-28 shrink-0 relative">
                                                        <select
                                                            value={currentSelectedUnit}
                                                            onChange={e => handleBOMUnitSwitch(idx, e.target.value)}
                                                            className="w-full h-[38px] pl-2 pr-6 py-1.5 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-300 dark:border-indigo-700/80 rounded-lg text-xs font-bold text-indigo-700 dark:text-indigo-300 focus:ring-2 focus:ring-indigo-500 outline-none cursor-pointer appearance-none truncate"
                                                            title="Choose primary or secondary unit to input quantity"
                                                        >
                                                            <option value={priUnitStr}>{priUnitStr} (Pri)</option>
                                                            <option value={secUnitStr}>{secUnitStr} (Sec)</option>
                                                        </select>
                                                        <ChevronDown className="w-3.5 h-3.5 text-indigo-500 pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
                                                    </div>
                                                ) : (
                                                    <div className="w-16 shrink-0 px-2 py-2 bg-gray-200/70 dark:bg-slate-700/60 rounded-lg text-xs font-bold text-gray-700 dark:text-slate-300 text-center truncate">
                                                        {priUnitStr}
                                                    </div>
                                                )}
                                            </div>

                                            {/* Live Dual-Unit Conversion Indicator */}
                                            {isDualItem && (
                                                <div className="flex items-center justify-between text-[11px] font-medium px-1 text-slate-500 dark:text-slate-400">
                                                    <span className="font-semibold text-indigo-600 dark:text-indigo-400 truncate">
                                                        {isSelectedSec ? (
                                                            <>↳ = <span className="font-bold">{priQtyNum}</span> {priUnitStr}</>
                                                        ) : (
                                                            <>↳ = <span className="font-bold">{secQtyNum}</span> {secUnitStr}</>
                                                        )}
                                                    </span>
                                                    <span className="text-[10px] text-slate-400 dark:text-slate-500 font-mono shrink-0 ml-1">
                                                        (1 {priUnitStr} = {convFactorNum} {secUnitStr})
                                                    </span>
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* If FG Item: Rich Classification Badges (Type & Revision) */}
                                    {currentType === 'FGItem' && rawItemId && (
                                        <div className="flex items-center gap-2 flex-wrap pt-0.5">
                                            {selectedClassification && (
                                                <span className={`px-2 py-0.5 text-[10px] font-bold rounded-md border ${
                                                    selectedClassification === 'Assembly'
                                                        ? 'bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800'
                                                        : selectedClassification === 'Sub Assembly'
                                                        ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                                        : 'bg-sky-100 dark:bg-sky-950/70 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                                                }`}>
                                                    {selectedClassification === 'Sub Assembly' ? '🧩 FG Sub-Assembly' : `Type: ${selectedClassification}`}
                                                </span>
                                            )}
                                            <span className="px-2 py-0.5 text-[10px] font-mono font-bold rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                                                {selectedRevision ? `Rev: ${selectedRevision}` : 'No Rev'}
                                            </span>
                                        </div>
                                    )}

                                    {/* Inline Description Preview if available */}
                                    {selectedDesc && (
                                        <div className="text-[11px] text-gray-500 dark:text-slate-400 truncate px-1 flex items-center gap-1.5">
                                            <span className="font-semibold text-gray-700 dark:text-slate-300 shrink-0">Desc:</span>
                                            <span className="truncate">{selectedDesc}</span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                                </>
                            );
                        })()}

                        {/* Bottom Add Button so user does not need to scroll to top */}
                        {(formData.bom || []).length > 0 && (
                            <div className="pt-2">
                                <button
                                    type="button"
                                    onClick={addBOMItem}
                                    className="w-full py-2.5 px-4 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-dashed border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs group"
                                >
                                    <Plus size={15} className="group-hover:scale-110 transition-transform" />
                                    <span>Add Another BOM Item</span>
                                </button>
                            </div>
                        )}

                        {(!formData.bom || formData.bom.length === 0) && (
                            <div className="text-center py-10 bg-gray-50/50 dark:bg-slate-800/30 border border-dashed border-gray-200 dark:border-slate-700 rounded-xl space-y-2">
                                <Box className="w-8 h-8 text-gray-400 dark:text-slate-500 mx-auto" />
                                <p className="text-xs font-semibold text-gray-600 dark:text-slate-300">
                                    No BOM items added
                                </p>
                                <div className="flex flex-wrap items-center justify-center gap-2">
                                    <button
                                        type="button"
                                        onClick={addBOMItem}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg transition-colors cursor-pointer"
                                    >
                                        <Plus size={13} />
                                        <span>Add First Item</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setIsBomExcelModalOpen(true)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer"
                                    >
                                        <FileSpreadsheet size={13} />
                                        <span>Import from Excel</span>
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {isBomExcelModalOpen && (
                <FgBomExcelImportModal
                    isOpen={isBomExcelModalOpen}
                    onClose={() => setIsBomExcelModalOpen(false)}
                    rawMaterials={effectiveRM}
                    boughtOuts={effectiveBO}
                    fgItems={fgItems}
                    parentFgId={formData._id || formData.id || ''}
                    parentFgName={formData.name || ''}
                    existingBomCount={(formData.bom || []).length}
                    onImportComplete={handleBomExcelImportComplete}
                />
            )}
        </div>
    );
}
