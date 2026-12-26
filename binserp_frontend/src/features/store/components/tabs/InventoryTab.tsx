import React, { useState, useEffect, useMemo } from 'react';
import { Package, Factory, History, FileText, Layers } from 'lucide-react';
import InventoryTable from '../tables/InventoryTable';
import StockTransactionLedgerTable from '../tables/StockTransactionLedgerTable';
import GRNModal from '../modals/GRNModal';
import ItemDetailsModal from '../modals/ItemDetailsModal';
import MastersTable from '../tables/MastersTable'; // For GRN History
import UnifiedGrnHistoryTable from '../tables/UnifiedGrnHistoryTable';
import { apiGet } from '@/src/lib/api';
import Swal from 'sweetalert2';

interface InventoryTabProps {
    storeData: any;
    token: string | null;
    masterTab?: string;
    setMasterTab?: (tab: any) => void;
    activeSubTab: 'all' | 'rm' | 'bo' | 'consumable' | 'inhouse' | 'history' | 'fg-history' | 'ledger';
    onOpenGrnModal?: () => void;
}


export default function InventoryTab({ storeData, token, masterTab, setMasterTab, activeSubTab, onOpenGrnModal }: InventoryTabProps) {

    // Modals
    const [showGRNModal, setShowGRNModal] = useState(false);
    const [editingGRN, setEditingGRN] = useState<any>(undefined);
    const [showInhouseForm, setShowInhouseForm] = useState(false);

    // Item Details
    const [selectedItem, setSelectedItem] = useState<any | null>(null);
    const [showDetails, setShowDetails] = useState(false);

    // Live WIP Inventory State
    const [wipItems, setWipItems] = useState<any[]>([]);

    const {
        data,
        inHouseComponents,
        pendingProducts,
        loading,
        handleGRNSubmit,
        handleGRNUpdate,
        handleDelete,
        handleEdit, // For masters/GRN history
        vendors,
        locations,
        categories,
        materials = [],
        rawMaterials = [],
        boughtOuts = [],
        consumables = [],
        customers,
        inventoryList = [],
        vendorPriceLists = [],
        priceLists = [],
        refetch,
    } = storeData;

    // Fetch live WIP inventory across all categories (RM, BO, FG)
    const fetchWipData = async () => {
        try {
            const res = await apiGet('/api/store/wip/inventory?type=all', token);
            if (res && Array.isArray(res.wipItems)) {
                setWipItems(res.wipItems);
            }
        } catch (err) {
            console.error("Failed to load WIP inventory for store:", err);
        }
    };

    useEffect(() => {
        if (token) {
            fetchWipData();
        }
    }, [token, activeSubTab]);

    // Effect to sync activeSubTab with masterTab (for History data fetch)
    useEffect(() => {
        if (setMasterTab) {
            if (activeSubTab === 'history') {
                setMasterTab('grn-history');
            } else if (activeSubTab === 'fg-history') {
                setMasterTab('fg-grn-history');
            } else {
                if (masterTab === 'grn-history' || masterTab === 'fg-grn-history') {
                    setMasterTab('vendor');
                }
            }
        }
    }, [activeSubTab, setMasterTab, masterTab]);

    // Combined inventory lookup list
    const combinedInventoryList = useMemo(() => {
        const inv = Array.isArray(data) ? [...data] : [];
        if (Array.isArray(inventoryList)) {
            inventoryList.forEach(item => {
                if (item && !inv.some(d => d._id === item._id || (d.materialId && item.materialId && String(d.materialId) === String(item.materialId)))) {
                    inv.push(item);
                }
            });
        }
        return inv;
    }, [data, inventoryList]);

    // Filtered master raw materials list (combines rawMaterials + legacy RmBoItem, deduped by _id AND normalized name)
    const effectiveRmList = useMemo(() => {
        const list: any[] = [];
        const seenIds = new Set<string>();
        const seenNames = new Set<string>();
        const normName = (n: any) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();

        if (Array.isArray(rawMaterials) && rawMaterials.length > 0) {
            rawMaterials.forEach((m: any) => {
                if (!m || !m._id) return;
                const idKey = String(m._id);
                const nameKey = normName(m.name);
                if (!seenIds.has(idKey)) {
                    seenIds.add(idKey);
                    if (nameKey) seenNames.add(nameKey);
                    list.push(m);
                }
            });
        }

        if (Array.isArray(materials) && materials.length > 0) {
            materials
                .filter((m: any) => {
                    const type = (m.itemType || '').toString().trim().toLowerCase();
                    return type !== 'bought out' && type !== 'bo';
                })
                .forEach((m: any) => {
                    if (!m || !m._id) return;
                    const idKey = String(m._id);
                    const nameKey = normName(m.name);
                    if (!seenIds.has(idKey) && (!nameKey || !seenNames.has(nameKey))) {
                        seenIds.add(idKey);
                        if (nameKey) seenNames.add(nameKey);
                        list.push(m);
                    }
                });
        }

        return list;
    }, [rawMaterials, materials]);

    // Filtered master bought-out list (combines boughtOuts + legacy RmBoItem, deduped by _id AND normalized name)
    const effectiveBoList = useMemo(() => {
        const list: any[] = [];
        const seenIds = new Set<string>();
        const seenNames = new Set<string>();
        const normName = (n: any) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase();

        if (Array.isArray(boughtOuts) && boughtOuts.length > 0) {
            boughtOuts.forEach((m: any) => {
                if (!m || !m._id) return;
                const idKey = String(m._id);
                const nameKey = normName(m.name);
                if (!seenIds.has(idKey)) {
                    seenIds.add(idKey);
                    if (nameKey) seenNames.add(nameKey);
                    list.push(m);
                }
            });
        }

        if (Array.isArray(materials) && materials.length > 0) {
            materials
                .filter((m: any) => {
                    const type = (m.itemType || '').toString().trim().toLowerCase();
                    return type === 'bought out' || type === 'bo';
                })
                .forEach((m: any) => {
                    if (!m || !m._id) return;
                    const idKey = String(m._id);
                    const nameKey = normName(m.name);
                    if (!seenIds.has(idKey) && (!nameKey || !seenNames.has(nameKey))) {
                        seenIds.add(idKey);
                        if (nameKey) seenNames.add(nameKey);
                        list.push(m);
                    }
                });
        }

        return list;
    }, [boughtOuts, materials]);

    // Fast O(1) Lookup Maps for combinedInventoryList
    const inventoryLookups = useMemo(() => {
        const byId = new Map<string, any>();
        const byCode = new Map<string, any>();
        const byName = new Map<string, any>();

        combinedInventoryList.forEach((d: any) => {
            if (!d) return;
            const dId = String(d._id);
            byId.set(dId, d);
            
            const dMatId = typeof d.materialId === 'object' && d.materialId ? d.materialId._id : d.materialId;
            if (dMatId) {
                byId.set(String(dMatId), d);
            }

            if (d.materialCode) {
                byCode.set(String(d.materialCode).toUpperCase().trim(), d);
            }
            if (d.materialName) {
                byName.set(String(d.materialName).toLowerCase().trim(), d);
            }
        });

        return {
            findItem: (item: any) => {
                if (!item) return undefined;
                const id = String(item._id);
                if (byId.has(id)) return byId.get(id);

                if (item.code) {
                    const codeMatch = byCode.get(String(item.code).toUpperCase().trim());
                    if (codeMatch) return codeMatch;
                }

                if (item.name) {
                    const nameMatch = byName.get(String(item.name).toLowerCase().trim());
                    if (nameMatch) return nameMatch;
                }

                return undefined;
            }
        };
    }, [combinedInventoryList]);

    // Fast O(1) Lookup Map for live WIP Inventory
    const wipLookupMap = useMemo(() => {
        const map = new Map<string, any>();
        if (!Array.isArray(wipItems)) return map;
        wipItems.forEach((wip: any) => {
            if (!wip) return;
            if (wip.materialId) map.set(String(wip.materialId), wip);
            if (wip._id) map.set(String(wip._id), wip);
            if (wip.materialCode) map.set(String(wip.materialCode).trim().toUpperCase(), wip);
            if (wip.materialName) map.set(String(wip.materialName).trim().toLowerCase(), wip);
        });
        return map;
    }, [wipItems]);

    const findWipItem = (item: any) => {
        if (!item || wipLookupMap.size === 0) return undefined;
        const id = item._id ? String(item._id) : '';
        const matId = item.materialId ? (typeof item.materialId === 'object' ? String(item.materialId._id) : String(item.materialId)) : '';
        const code = (item.materialCode || item.code || item.componentCode || '').trim().toUpperCase();
        const name = (item.materialName || item.componentName || item.name || '').trim().toLowerCase();

        return (matId && wipLookupMap.get(matId)) ||
               (id && wipLookupMap.get(id)) ||
               (code && wipLookupMap.get(code)) ||
               (name && wipLookupMap.get(name)) ||
               undefined;
    };

    // Map RM master data to inventory format (O(N) with Map lookup)
    const mappedRmInventory = useMemo(() => {
        if (!effectiveRmList || effectiveRmList.length === 0) return [];
        return effectiveRmList.map((m: any) => {
            const invItem = inventoryLookups.findItem(m);
            const wip = findWipItem(m) || (invItem ? findWipItem(invItem) : undefined);
            const wipStock = Number(wip?.pendingWipQty ?? 0);
            const shopfloorWip = Number(wip?.shopfloorWipQty ?? 0);
            const jobWorkWip = Number(wip?.jobWorkWipQty ?? 0);

            return {
                ...m,
                _id: invItem?._id || m._id,
                materialId: m,
                materialName: m.name,
                materialCode: m.code || 'N/A',
                itemType: 'Raw Material',
                description: m.descriptions || m.description || invItem?.description || '-',
                descriptions: m.descriptions || m.description || invItem?.description || '-',
                currentStock: invItem ? (invItem.currentStock !== undefined ? invItem.currentStock : (invItem.quantity || 0)) : (m.quantity !== undefined ? m.quantity : (m.currentStock || 0)),
                qcPendingStock: invItem ? invItem.qcPendingStock || 0 : 0,
                rejectedStock: invItem ? invItem.rejectedStock || 0 : 0,
                wipStock,
                shopfloorWip,
                jobWorkWip,
                reorderLevel: m.minimumStock !== undefined ? m.minimumStock : (invItem?.reorderLevel || 0),
                unit: m.unit || (m.categoryId as any)?.unit || invItem?.unit || 'PCS',
                hasSecondaryUnit: Boolean(m.hasSecondaryUnit || invItem?.hasSecondaryUnit),
                secondaryUnit: m.secondaryUnit || invItem?.secondaryUnit || '',
                conversionFactor: m.conversionFactor !== undefined ? Number(m.conversionFactor) : (invItem?.conversionFactor !== undefined ? Number(invItem.conversionFactor) : 1),
                category: m.categoryId, 
                location: m.locationId, 
                monthlyData: invItem?.monthlyData ? {
                    openingStock: invItem.monthlyData.openingStock || 0,
                    totalInwardQuantity: invItem.monthlyData.totalInwardQuantity || invItem.monthlyData.received || 0,
                    totalOutwardQuantity: invItem.monthlyData.totalOutwardQuantity || invItem.monthlyData.issued || 0,
                    received: invItem.monthlyData.received || invItem.monthlyData.totalInwardQuantity || 0,
                    issued: invItem.monthlyData.issued || invItem.monthlyData.totalOutwardQuantity || 0,
                    closingStock: invItem.monthlyData.closingStock || invItem.currentStock || 0
                } : {
                    openingStock: 0,
                    totalInwardQuantity: 0,
                    totalOutwardQuantity: 0,
                    received: 0,
                    issued: 0,
                    closingStock: 0
                }
            };
        });
    }, [effectiveRmList, inventoryLookups, wipLookupMap]);

    // Map BO master data to inventory format (O(N) with Map lookup)
    const mappedBoInventory = useMemo(() => {
        if (!effectiveBoList || effectiveBoList.length === 0) return [];
        return effectiveBoList.map((m: any) => {
            const invItem = inventoryLookups.findItem(m);
            const wip = findWipItem(m) || (invItem ? findWipItem(invItem) : undefined);
            const wipStock = Number(wip?.pendingWipQty ?? 0);
            const shopfloorWip = Number(wip?.shopfloorWipQty ?? 0);
            const jobWorkWip = Number(wip?.jobWorkWipQty ?? 0);

            return {
                ...m,
                _id: invItem?._id || m._id,
                materialId: m,
                materialName: m.name,
                materialCode: m.code || 'N/A',
                itemType: 'Bought Out',
                description: m.descriptions || m.description || invItem?.description || '-',
                descriptions: m.descriptions || m.description || invItem?.description || '-',
                currentStock: invItem ? (invItem.currentStock !== undefined ? invItem.currentStock : (invItem.quantity || 0)) : (m.quantity !== undefined ? m.quantity : (m.currentStock || 0)),
                qcPendingStock: invItem ? invItem.qcPendingStock || 0 : 0,
                rejectedStock: invItem ? invItem.rejectedStock || 0 : 0,
                wipStock,
                shopfloorWip,
                jobWorkWip,
                reorderLevel: m.minimumStock !== undefined ? m.minimumStock : (invItem?.reorderLevel || 0),
                unit: m.unit || (m.categoryId as any)?.unit || invItem?.unit || 'PCS',
                hasSecondaryUnit: Boolean(m.hasSecondaryUnit || invItem?.hasSecondaryUnit),
                secondaryUnit: m.secondaryUnit || invItem?.secondaryUnit || '',
                conversionFactor: m.conversionFactor !== undefined ? Number(m.conversionFactor) : (invItem?.conversionFactor !== undefined ? Number(invItem.conversionFactor) : 1),
                category: m.categoryId, 
                location: m.locationId, 
                monthlyData: invItem?.monthlyData ? {
                    openingStock: invItem.monthlyData.openingStock || 0,
                    totalInwardQuantity: invItem.monthlyData.totalInwardQuantity || invItem.monthlyData.received || 0,
                    totalOutwardQuantity: invItem.monthlyData.totalOutwardQuantity || invItem.monthlyData.issued || 0,
                    received: invItem.monthlyData.received || invItem.monthlyData.totalInwardQuantity || 0,
                    issued: invItem.monthlyData.issued || invItem.monthlyData.totalOutwardQuantity || 0,
                    closingStock: invItem.monthlyData.closingStock || invItem.currentStock || 0
                } : {
                    openingStock: 0,
                    totalInwardQuantity: 0,
                    totalOutwardQuantity: 0,
                    received: 0,
                    issued: 0,
                    closingStock: 0
                }
            };
        });
    }, [effectiveBoList, inventoryLookups, wipLookupMap]);

    // Map Consumable master data to inventory format (O(N) with Map lookup)
    const mappedConsumableInventory = useMemo(() => {
        const list: any[] = [];
        const seenIds = new Set<string>();

        if (Array.isArray(consumables) && consumables.length > 0) {
            consumables.forEach((c: any) => {
                if (!c) return;
                const invItem = inventoryLookups.findItem(c);
                const wip = findWipItem(c) || (invItem ? findWipItem(invItem) : undefined);
                const wipStock = Number(wip?.pendingWipQty ?? 0);
                const shopfloorWip = Number(wip?.shopfloorWipQty ?? 0);
                const jobWorkWip = Number(wip?.jobWorkWipQty ?? 0);

                const idKey = String(c._id);
                seenIds.add(idKey);
                if (invItem?._id) seenIds.add(String(invItem._id));

                const currentStock = invItem 
                    ? (invItem.currentStock !== undefined ? invItem.currentStock : (invItem.quantity || 0)) 
                    : (c.currentStock !== undefined ? c.currentStock : (c.quantity || 0));

                const qcPending = invItem?.qcPendingStock || 0;
                const qcRejected = invItem?.rejectedStock || 0;

                list.push({
                    ...c,
                    _id: invItem?._id || c._id,
                    materialId: c,
                    materialName: c.name,
                    materialCode: c.code || invItem?.materialCode || 'N/A',
                    itemType: 'Consumable',
                    description: c.descriptions || c.description || invItem?.description || '-',
                    descriptions: c.descriptions || c.description || invItem?.description || '-',
                    currentStock,
                    qcPendingStock: qcPending,
                    rejectedStock: qcRejected,
                    wipStock,
                    shopfloorWip,
                    jobWorkWip,
                    reorderLevel: c.minimumStock !== undefined ? c.minimumStock : (invItem?.reorderLevel || 0),
                    unit: c.unit || (c.categoryId as any)?.unit || invItem?.unit || 'PCS',
                    hasSecondaryUnit: Boolean(c.hasSecondaryUnit || invItem?.hasSecondaryUnit),
                    secondaryUnit: c.secondaryUnit || invItem?.secondaryUnit || '',
                    conversionFactor: c.conversionFactor !== undefined ? Number(c.conversionFactor) : (invItem?.conversionFactor !== undefined ? Number(invItem.conversionFactor) : 1),
                    category: c.categoryId,
                    location: c.locationId,
                    monthlyData: invItem?.monthlyData ? {
                        openingStock: invItem.monthlyData.openingStock || 0,
                        totalInwardQuantity: invItem.monthlyData.totalInwardQuantity || invItem.monthlyData.received || 0,
                        totalOutwardQuantity: invItem.monthlyData.totalOutwardQuantity || invItem.monthlyData.issued || 0,
                        received: invItem.monthlyData.received || invItem.monthlyData.totalInwardQuantity || 0,
                        issued: invItem.monthlyData.issued || invItem.monthlyData.totalOutwardQuantity || 0,
                        closingStock: invItem.monthlyData.closingStock || currentStock || 0
                    } : {
                        openingStock: 0,
                        totalInwardQuantity: 0,
                        totalOutwardQuantity: 0,
                        received: 0,
                        issued: 0,
                        closingStock: currentStock || 0
                    }
                });
            });
        }

        // Also add any inventory items tagged as Consumable that weren't in the consumables master list
        if (Array.isArray(combinedInventoryList)) {
            combinedInventoryList.forEach((inv: any) => {
                if (!inv) return;
                const type = (inv.itemType || '').toString().trim().toLowerCase();
                if (type === 'consumable' || type === 'consumables') {
                    const invId = String(inv._id);
                    const matId = inv.materialId ? String(typeof inv.materialId === 'object' ? inv.materialId._id : inv.materialId) : null;
                    if (!seenIds.has(invId) && (!matId || !seenIds.has(matId))) {
                        seenIds.add(invId);
                        if (matId) seenIds.add(matId);

                        const wip = findWipItem(inv);
                        const wipStock = Number(wip?.pendingWipQty ?? 0);
                        const shopfloorWip = Number(wip?.shopfloorWipQty ?? 0);
                        const jobWorkWip = Number(wip?.jobWorkWipQty ?? 0);

                        list.push({
                            ...inv,
                            materialName: inv.materialName || inv.name,
                            materialCode: inv.materialCode || inv.code || 'N/A',
                            itemType: 'Consumable',
                            description: inv.descriptions || inv.description || '-',
                            descriptions: inv.descriptions || inv.description || '-',
                            currentStock: inv.currentStock !== undefined ? inv.currentStock : (inv.quantity || 0),
                            qcPendingStock: inv.qcPendingStock || 0,
                            rejectedStock: inv.rejectedStock || 0,
                            wipStock,
                            shopfloorWip,
                            jobWorkWip,
                            reorderLevel: inv.reorderLevel || 0,
                            unit: inv.unit || 'PCS',
                            category: inv.categoryId || inv.category,
                            location: inv.locationId || inv.location,
                            monthlyData: inv.monthlyData || {
                                openingStock: 0,
                                totalInwardQuantity: 0,
                                totalOutwardQuantity: 0,
                                received: 0,
                                issued: 0,
                                closingStock: inv.currentStock || 0
                            }
                        });
                    }
                }
            });
        }

        return list;
    }, [consumables, combinedInventoryList, inventoryLookups, wipLookupMap]);

    // Map In-House / FG items with live WIP stock (O(N) with Map lookup)
    const mappedInHouseComponents = useMemo(() => {
        if (!Array.isArray(inHouseComponents)) return [];
        return inHouseComponents.map((item: any) => {
            const wip = findWipItem(item);
            const wipStock = Number(wip?.pendingWipQty ?? 0);
            const shopfloorWip = Number(wip?.shopfloorWipQty ?? 0);
            const jobWorkWip = Number(wip?.jobWorkWipQty ?? 0);

            return {
                ...item,
                qcPendingStock: Number(item.qcPendingStock || 0),
                rejectedStock: Number(item.rejectedStock || 0),
                wipStock,
                shopfloorWip,
                jobWorkWip,
            };
        });
    }, [inHouseComponents, wipLookupMap]);

    // Unified All Inventory list combining RM, BO, Consumables, and Finished Goods (computed only when activeSubTab === 'all')
    const mappedAllInventory = useMemo(() => {
        if (activeSubTab !== 'all') return [];
        const combined: any[] = [];
        const seen = new Set<string>();

        const pushUnique = (item: any, invType: 'rm' | 'bo' | 'consumable' | 'fg', invLabel: string) => {
            if (!item) return;
            const rawId = item._id || item.id;
            const key = rawId ? `${invType}:${String(rawId)}` : `${invType}:${item.materialName || item.name || combined.length}`;
            if (seen.has(key)) return;
            seen.add(key);
            combined.push({
                ...item,
                inventoryType: invType,
                inventoryTypeLabel: invLabel,
                isFgItem: invType === 'fg',
            });
        };

        mappedRmInventory.forEach((it: any) => pushUnique(it, 'rm', 'Raw Material'));
        mappedBoInventory.forEach((it: any) => pushUnique(it, 'bo', 'Bought Out'));
        mappedConsumableInventory.forEach((it: any) => pushUnique(it, 'consumable', 'Consumable'));
        mappedInHouseComponents.forEach((it: any) => {
            const normalizedFg = {
                ...it,
                materialName: it.name || it.componentName || it.materialName || 'Finished Good',
                materialCode: it.code || it.componentCode || it.materialCode || 'N/A',
                itemType: 'Finished Good',
                description: it.description || it.descriptions || '-',
                descriptions: it.descriptions || it.description || '-',
                currentStock: it.currentStock !== undefined ? Number(it.currentStock) : Number(it.quantity || 0),
                qcPendingStock: Number(it.qcPendingStock || 0),
                rejectedStock: Number(it.rejectedStock || 0),
                reorderLevel: it.minimumStock !== undefined ? Number(it.minimumStock) : Number(it.reorderLevel || 0),
                unit: it.unit || 'Nos',
                category: it.categoryId || it.category || 'Finished Good',
                location: it.locationId || it.location || '-',
            };
            pushUnique(normalizedFg, 'fg', 'Finished Good');
        });

        return combined;
    }, [activeSubTab, mappedRmInventory, mappedBoInventory, mappedConsumableInventory, mappedInHouseComponents]);

    // All store inventory materials across RM, BO, and Consumables for multi-category GRNs
    const allStoreMaterials = useMemo(() => {
        const combined = [
            ...(Array.isArray(effectiveRmList) ? effectiveRmList : []),
            ...(Array.isArray(effectiveBoList) ? effectiveBoList : []),
            ...(Array.isArray(consumables) ? consumables : [])
        ];
        const seen = new Set<string>();
        return combined.filter(item => {
            if (!item || !item._id) return false;
            const idStr = String(item._id);
            if (seen.has(idStr)) return false;
            seen.add(idStr);
            return true;
        });
    }, [effectiveRmList, effectiveBoList, consumables]);

    // Active materials for GRN modal
    const activeGrnMaterials = useMemo(() => {
        if (activeSubTab === 'inhouse' || activeSubTab === 'fg-history') {
            return inHouseComponents || [];
        }
        // For commercial GRNs (RM, BO, Consumables), provide all store materials so any Outward PO item is resolved
        return allStoreMaterials.length > 0 ? allStoreMaterials : (effectiveRmList || []);
    }, [activeSubTab, allStoreMaterials, inHouseComponents, effectiveRmList]);

    const activeGrnType = editingGRN?.type 
        ? editingGRN.type 
        : (activeSubTab === 'bo' 
            ? 'bo' 
            : (activeSubTab === 'consumable' 
                ? 'consumable' 
                : (activeSubTab === 'inhouse' || activeSubTab === 'fg-history' ? 'inhouse' : 'rm')));

    // Helper to handle GRN Submit
    const onGRNSubmit = async (grnData: any) => {
        try {
            let payload = grnData;
            if (!(payload instanceof FormData)) {
                payload = { ...grnData, type: grnData.type || activeGrnType };
            } else if (!payload.get('type')) {
                payload.set('type', activeGrnType);
            }

            if (editingGRN && editingGRN._id) {
                await handleGRNUpdate(editingGRN._id, payload);
            } else {
                await handleGRNSubmit(payload);
            }
            setShowGRNModal(false);
            setEditingGRN(undefined);
            refetch();
            Swal.fire('Success', 'GRN submitted successfully!', 'success');
        } catch (err: any) {
            console.error("GRN Submit Error:", err, "message:", err?.data?.message || err?.message);
            const errorMessage = 
                err?.data?.message || 
                err?.data?.error || 
                err?.error || 
                err?.message || 
                (typeof err === 'string' ? err : "Failed to submit GRN");
            Swal.fire('Error', errorMessage, 'error');
            throw err;
        }
    };

    const handleMasterEdit = (item: any) => {
        // If in history mode, it's GRN edit
        if (activeSubTab === 'history') {
            const grnData = {
                ...item,
                _id: item._id,
                grnNumber: item.grnNumber,
                date: item.date,
                material: item.items?.[0]?.material?._id || item.items?.[0]?.material || '',
                materialName: item.items?.[0]?.materialName,
                quantity: item.items?.[0]?.quantity,
                unit: item.items?.[0]?.unit,
                supplier: item.supplier?._id || item.supplier || '',
                locationId: '',
                category: item.items?.[0]?.material?.category?.name || '',
                type: item.type || (item.grnType ? (item.grnType === 'FG' ? 'inhouse' : item.grnType.toLowerCase()) : 'rm'),
                taxRate: item.taxRate || 0,
                items: item.items || [],
            };
            setEditingGRN(grnData);
            setShowGRNModal(true);
        } else {
            handleEdit(item);
        }
    };

    return (
        <div className="h-full flex-1 min-h-0 flex flex-col overflow-hidden">
            {activeSubTab === 'ledger' ? (
                <div className="h-full flex-1 min-h-0 flex flex-col overflow-y-auto">
                    <StockTransactionLedgerTable token={token} />
                </div>
            ) : activeSubTab === 'history' || activeSubTab === 'fg-history' ? (
                <div className="h-full flex-1 min-h-0 flex flex-col overflow-y-auto">
                    <UnifiedGrnHistoryTable
                        onEdit={handleMasterEdit}
                        onDelete={handleDelete}
                        initialTypeFilter={activeSubTab === 'fg-history' ? 'FG' : 'all'}
                    />
                </div>
            ) : (
                    <InventoryTable
                        data={activeSubTab === 'all' ? mappedAllInventory : activeSubTab === 'consumable' ? mappedConsumableInventory : activeSubTab === 'rm' ? mappedRmInventory : activeSubTab === 'bo' ? mappedBoInventory : []}
                        inHouseData={activeSubTab === 'inhouse' ? mappedInHouseComponents : []}
                        wipLookupMap={wipLookupMap}
                        vendorPriceLists={vendorPriceLists}
                        priceLists={priceLists}
                        onEdit={handleMasterEdit}
                        onDelete={handleDelete}
                        activeSubTab={activeSubTab === 'all' ? 'all' : activeSubTab === 'inhouse' ? 'inhouse' : activeSubTab === 'consumable' ? 'consumable' : (activeSubTab === 'rm' ? 'rm' : 'bo')}
                        onSubTabChange={() => {}}
                        hideTabs={true}
                        onItemClick={(item) => {
                            setSelectedItem(item);
                            setShowDetails(true);
                        }}
                        refetch={() => {
                            if (storeData.fetchData) storeData.fetchData();
                            if (refetch) refetch();
                            fetchWipData();
                        }}
                        onCreateGRN={() => {
                            if (onOpenGrnModal) onOpenGrnModal();
                            setEditingGRN(undefined);
                            setShowGRNModal(true);
                        }}
                    />
                )}


            {/* Modals */}
            <GRNModal
                isOpen={showGRNModal}
                onClose={() => {
                    setShowGRNModal(false);
                    setEditingGRN(undefined);
                }}
                onSubmit={onGRNSubmit}
                materials={activeGrnMaterials}
                vendors={vendors}
                locations={locations}
                categories={categories}
                loading={loading}
                initialData={editingGRN}
                isEditing={!!editingGRN}
                type={activeGrnType}
                customers={customers}
            />

            <ItemDetailsModal
                isOpen={showDetails}
                onClose={() => {
                    setShowDetails(false);
                    setSelectedItem(null);
                }}
                item={selectedItem}
                type={
                    activeSubTab === 'all'
                        ? (selectedItem?.inventoryType === 'fg' ? 'inhouse' : (selectedItem?.inventoryType || 'rm'))
                        : (activeSubTab === 'inhouse' ? 'inhouse' : activeSubTab === 'consumable' ? 'consumable' : (activeSubTab === 'rm' ? 'rm' : 'bo'))
                }
            />
        </div>
    );
}
