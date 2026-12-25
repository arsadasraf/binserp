/**
 * DC Modal Component
 * Modal form for creating and editing Delivery Challans (DC)
 * Top-Level Material Category Selector: FG, Raw Material (RM), Bought-Out (BO), and Consumables
 * Strict Single Material Category Rule: Only one type of material can be in a DC at once
 * High-performance debounced on-demand keyword search avoiding bulk item downloads
 * Strict Item Display Standard: Item Name with Technical Description (Never raw item codes)
 * Live Customer Open PO selection & undispatched item auto-population
 * Inline "Add Item" at the bottom of the item list
 * Company Bank Details auto-populated from Master with per-DC override
 * Customizable Terms & Conditions with quick preset chips
 */

"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
    X, Plus, Trash2, Package, User, Calendar, Hash, FileText, Truck,
    CheckCircle2, AlertTriangle, Cog, Layers, FlaskConical,
    ArrowRightLeft, ShoppingCart, Building2, RotateCcw, Eye
} from "lucide-react";
import { DCModalProps, RmBoItem, CompanyInfo } from "@/src/features/store/types/store.types";
import SearchableSelect, { SearchableOption } from "../SearchableSelect";
import { getCurrencySymbol, CURRENCY_OPTIONS, convertToINR } from "@/src/utils/currencyHelper";
import { computeProfessionalTotalWithRoundOff, RoundingMode } from "@/src/utils/roundingHelper";
import { apiGet, apiRequest } from "@/src/lib/api";
import { showConfirmDialog } from "@/src/features/store/utils/storeDialogHelper";

interface ExtendedDCModalProps extends DCModalProps {
    materials?: RmBoItem[];
    inHouseItems?: any[];
    fgItems?: any[];
    companyInfo?: CompanyInfo;
}

export type ItemCategoryType = 'fg' | 'rm' | 'bo' | 'consumable' | 'jobwork' | 'service';
export type DCType = 'sales' | 'jobwork' | 'service';

interface DCItemEntry {
    itemType: ItemCategoryType;
    poId?: string;
    poNumber?: string;
    poItemId?: string;
    fgItem?: string;
    rawMaterial?: string;
    boughtOut?: string;
    consumableItem?: string;
    material?: string;
    component?: string;
    itemCode?: string;
    materialName: string;
    hsnCode?: string;
    quantity: number;
    unit: string;
    rate?: number;
    amount?: number;
    availableStock?: number;
    description?: string;
}

export default function DCModal({
    isOpen,
    onClose,
    onSubmit,
    customers = [],
    loading,
    initialData,
    isEditing = false,
    companyInfo,
}: ExtendedDCModalProps) {
    const [dcNumber, setDcNumber] = useState("");
    const [dcType, setDcType] = useState<DCType>("sales");
    const [date, setDate] = useState(new Date().toISOString().split("T")[0]);
    const [customer, setCustomer] = useState("");
    const [partyType, setPartyType] = useState<"customer" | "vendor">("customer");
    const [vendorMasterList, setVendorMasterList] = useState<any[]>([]);
    const [customerName, setCustomerName] = useState("");
    const [customerAddress, setCustomerAddress] = useState("");
    const [customerPoReference, setCustomerPoReference] = useState("");
    const [selectedCustomerPoNumbers, setSelectedCustomerPoNumbers] = useState<string[]>([]);
    const [showPoItemsPreview, setShowPoItemsPreview] = useState(false);
    const [selectedPoItemKeys, setSelectedPoItemKeys] = useState<string[]>([]);
    const [currency, setCurrency] = useState("INR");
    const [customExchangeRate, setCustomExchangeRate] = useState<number | undefined>(undefined);
    const [isEditingExchangeRate, setIsEditingExchangeRate] = useState(false);

    // Single DC-Level Material Type on Top
    const [dcMaterialType, setDcMaterialType] = useState<ItemCategoryType>('fg');

    const [transportationType, setTransportationType] = useState("Road Transport");
    const [transportationCharges, setTransportationCharges] = useState(0);
    const [vehicleNumber, setVehicleNumber] = useState("");
    const [packagingType, setPackagingType] = useState("Standard Packaging");
    const [packagingCharges, setPackagingCharges] = useState(0);
    const [discount, setDiscount] = useState(0);
    const [otherDetails, setOtherDetails] = useState("");
    const [status, setStatus] = useState("Draft");
    const [reduceStock, setReduceStock] = useState(true);
    const [isRoundOffEnabled, setIsRoundOffEnabled] = useState<boolean>(true);
    const [roundingMode, setRoundingMode] = useState<RoundingMode>('nearest');
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Company Master Resolution & Defaults
    const [fetchedCompany, setFetchedCompany] = useState<any>(null);

    // Active fetch on modal open to ensure company master data & bank details are loaded
    useEffect(() => {
        if (!isOpen) return;

        let isMounted = true;
        const fetchMasterCompany = async () => {
            try {
                const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
                const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
                const res = await fetch(`${API_BASE_URL}/api/store/company-info`, {
                    headers: token ? { Authorization: `Bearer ${token}` } : {}
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data && (data.companyName || data.bankDetails) && isMounted) {
                        setFetchedCompany(data);
                        try {
                            localStorage.setItem("storeCompanyInfo", JSON.stringify(data));
                        } catch (e) {}
                    }
                }
            } catch (err) {
                console.error("DCModal: Error fetching company info master:", err);
            }
        };

        fetchMasterCompany();

        // Lazily fetch Vendor Master so Sales DC can also search & select Vendors
        const fetchVendors = async () => {
            try {
                const token = typeof window !== 'undefined' ? getSessionAuthFlag() : null;
                if (!token) return;
                const data = await apiGet('/api/store/vendor', token);
                const list = Array.isArray(data) ? data : (Array.isArray(data?.vendors) ? data.vendors : (Array.isArray(data?.data) ? data.data : []));
                if (isMounted) setVendorMasterList(list);
            } catch (err) {
                console.warn("DCModal: Could not fetch vendors:", err);
            }
        };
        fetchVendors();

        return () => {
            isMounted = false;
        };
    }, [isOpen]);

    const resolvedCompany = useMemo(() => {
        if (fetchedCompany && (fetchedCompany.companyName || fetchedCompany.bankDetails)) return fetchedCompany;
        if (companyInfo && (companyInfo.companyName || companyInfo.bankDetails)) return companyInfo;
        try {
            const stored = typeof window !== 'undefined' ? (localStorage.getItem("storeCompanyInfo") || localStorage.getItem("companyInfo")) : null;
            if (stored) {
                const parsed = JSON.parse(stored);
                if (parsed && (parsed.companyName || parsed.bankDetails)) return parsed;
            }
        } catch (e) {}
        return fetchedCompany || companyInfo;
    }, [fetchedCompany, companyInfo]);

    const getMasterBankDetails = useCallback(() => {
        const bd = resolvedCompany?.bankDetails || {};
        return {
            accountName: bd.accountName || resolvedCompany?.companyName || "",
            bankName: bd.bankName || (resolvedCompany as any)?.bankName || "",
            accountNumber: bd.accountNumber || (resolvedCompany as any)?.accountNumber || "",
            ifscCode: bd.ifscCode || (resolvedCompany as any)?.ifscCode || "",
            branch: bd.branch || bd.branchName || (resolvedCompany as any)?.branchName || ""
        };
    }, [resolvedCompany]);

    const DEFAULT_DC_TERMS = 
`1. Material delivered against this Delivery Challan is subject to terms agreed in the purchase contract.
2. Goods must be verified and acknowledged upon receipt by an authorized receiver.
3. Any discrepancy or damage must be notified within 24 hours of delivery.
4. Subject to local jurisdiction only.`;

    const getMasterTerms = useCallback(() => {
        return resolvedCompany?.printSettings?.dc?.termsAndConditions || resolvedCompany?.printSettings?.invoice?.termsAndConditions || resolvedCompany?.commercialTerms || DEFAULT_DC_TERMS;
    }, [resolvedCompany]);

    const [bankDetails, setBankDetails] = useState({
        accountName: "",
        bankName: "",
        accountNumber: "",
        ifscCode: "",
        branch: ""
    });

    const [termsAndConditions, setTermsAndConditions] = useState("");

    // Keep bank details & terms in sync with company master whenever master data arrives
    useEffect(() => {
        if (!resolvedCompany) return;
        const masterBank = getMasterBankDetails();

        setBankDetails(prev => {
            const hasExisting = Boolean(prev.bankName || prev.accountNumber);
            if (!hasExisting && (masterBank.bankName || masterBank.accountNumber)) {
                return masterBank;
            }
            return prev;
        });

        setTermsAndConditions(prev => {
            if (!prev || !prev.trim()) {
                return getMasterTerms();
            }
            return prev;
        });
    }, [resolvedCompany, getMasterBankDetails, getMasterTerms]);

    // Customer Open POs state
    const [customerPOs, setCustomerPOs] = useState<any[]>([]);
    const [isLoadingCustomerPOs, setIsLoadingCustomerPOs] = useState(false);

    // Unified all-material search state (FG, RM, BO, Consumables — no category switcher needed)
    const [initialItemOptions, setInitialItemOptions] = useState<SearchableOption[]>([]);
    const itemDetailsCacheRef = useRef<Map<string, any>>(new Map());
    const searchCacheRef = useRef<Map<string, SearchableOption[]>>(new Map());
    const searchAbortRef = useRef<AbortController | null>(null);

    const clearError = (key: string) => {
        setFormErrors(prev => {
            if (!prev[key]) return prev;
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const [items, setItems] = useState<DCItemEntry[]>([{
        itemType: 'fg',
        fgItem: "",
        materialName: "",
        hsnCode: "",
        quantity: 1,
        unit: "PCS",
        rate: 0,
        amount: 0,
        description: ""
    }]);

    const generateDCNumber = () => {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, "0");
        const day = String(now.getDate()).padStart(2, "0");
        const hours = String(now.getHours()).padStart(2, "0");
        const mins = String(now.getMinutes()).padStart(2, "0");
        return `DC/${year}${month}${day}-${hours}${mins}`;
    };

    // Performance-optimized unified keyword search across FG, RM, BO, and Consumables
    const searchItemsAsync = useCallback(async (query: string): Promise<SearchableOption[]> => {
        const cleanQ = (query || '').trim().toLowerCase();
        const cachedResults = searchCacheRef.current.get(cleanQ);
        if (cachedResults) return cachedResults;

        if (searchAbortRef.current) {
            searchAbortRef.current.abort();
        }
        const controller = new AbortController();
        searchAbortRef.current = controller;

        const formatTypeBadge = (cat?: string) => {
            const c = (cat || 'fg').toLowerCase();
            if (c === 'rm') return 'RM';
            if (c === 'bo') return 'BO';
            if (c === 'consumable') return 'Consumable';
            return 'FG';
        };

        try {
            const res = await apiRequest(
                `/api/store/items/search?type=all&lite=1&query=${encodeURIComponent(query)}&limit=36&_t=${Date.now()}`,
                { signal: controller.signal }
            );
            if (!res.ok) return [];
            const data = await res.json();
            const fetched = (data.items || []).map((item: any) => {
                const descStr = item.description || item.descriptions || '';
                const cat = (item.itemCategory || 'fg').toLowerCase() as ItemCategoryType;
                const stockVal = item.currentStock !== undefined ? item.currentStock : (item.quantity || 0);
                const unitStr = item.unit || 'PCS';
                const option: SearchableOption = {
                    value: String(item.value || item._id),
                    label: item.name,
                    description: descStr,
                    code: '',
                    name: item.name,
                    unit: unitStr,
                    hsnCode: item.hsnCode || '',
                    currentStock: stockVal,
                    rate: Number(item.rate || item.price || item.sellingPrice || 0),
                    badge: formatTypeBadge(cat),
                    subBadge: stockVal > 0 ? `Stock: ${stockVal} ${unitStr}` : 'Out of Stock',
                    itemCategory: cat,
                    rawItem: item
                };
                itemDetailsCacheRef.current.set(String(option.value), option);
                return option;
            });
            searchCacheRef.current.set(cleanQ, fetched);
            return fetched;
        } catch (err: any) {
            if (err?.name === 'AbortError') return [];
            console.warn("Error searching store items for DC:", err?.message || err);
            return [];
        }
    }, []);

    // Load fresh balanced top items (FG + RM + BO + Consumable) with live stock on modal open
    const preloadAllOptions = useCallback(async () => {
        searchCacheRef.current.clear();
        const initial = await searchItemsAsync("");
        setInitialItemOptions(initial);
    }, [searchItemsAsync]);

    // Preload unified options on modal open
    useEffect(() => {
        if (isOpen) {
            preloadAllOptions();
        }
        return () => {
            if (searchAbortRef.current) searchAbortRef.current.abort();
        };
    }, [isOpen, preloadAllOptions]);

    // Fetch customer open POs when customer is selected
    const fetchOpenCustomerPOs = useCallback(async (customerId: string) => {
        if (!customerId) {
            setCustomerPOs([]);
            return;
        }
        setIsLoadingCustomerPOs(true);
        try {
            const res = await apiRequest(`/api/sales/incoming-po?customer=${encodeURIComponent(customerId)}&openFor=dc`);
            if (res.ok) {
                const data = await res.json();
                setCustomerPOs(data.pos || []);
            } else {
                setCustomerPOs([]);
            }
        } catch (err) {
            console.error("Failed to load customer open POs for DC:", err);
            setCustomerPOs([]);
        } finally {
            setIsLoadingCustomerPOs(false);
        }
    }, []);

    const partyOptions = useMemo<SearchableOption[]>(() => {
        const custOpts: SearchableOption[] = (customers || []).map((c: any) => ({
            value: `customer:${c._id || c.id}`,
            label: c.name || c.customerName || c.companyName || "Unnamed Customer",
            code: c.customerCode || "",
            badge: "Customer",
            description: [c.city, c.phone, c.gstNumber || c.gstin].filter(Boolean).join(" • "),
        }));
        const vendOpts: SearchableOption[] = (vendorMasterList || []).map((v: any) => ({
            value: `vendor:${v._id || v.id}`,
            label: v.name || v.vendorName || v.companyName || "Unnamed Vendor",
            code: v.code || "",
            badge: "Vendor",
            description: [v.city, v.phone, v.gstNumber || v.gstin || v.gst].filter(Boolean).join(" • "),
        }));
        return [...custOpts, ...vendOpts];
    }, [customers, vendorMasterList]);

    // Handle Customer / Vendor Selection
    const handleCustomerChange = (rawVal: string) => {
        if (!rawVal) {
            setCustomer("");
            setPartyType("customer");
            setCustomerName("");
            setCustomerAddress("");
            setCustomerPoReference("");
            setSelectedCustomerPoNumbers([]);
            setShowPoItemsPreview(false);
            setSelectedPoItemKeys([]);
            setCustomerPOs([]);
            clearError("customer");
            return;
        }

        const isVendor = rawVal.startsWith("vendor:");
        const nextPartyType: "customer" | "vendor" = isVendor ? "vendor" : "customer";
        const idVal = rawVal.replace(/^(customer|vendor):/, "");

        setPartyType(nextPartyType);
        setCustomer(idVal);

        if (isVendor) {
            const vend: any = vendorMasterList.find((v: any) => (v._id || v.id) === idVal);
            if (vend) {
                setCustomerName(vend.name || vend.vendorName || vend.companyName || "");
                setCustomerAddress(vend.address || vend.billingAddress || "");
            } else {
                setCustomerName("");
                setCustomerAddress("");
            }
            setCustomerPOs([]);
        } else {
            const cust: any = customers.find((c: any) => (c._id || c.id) === idVal);
            if (cust) {
                setCustomerName(cust.name || cust.customerName || cust.companyName || "");
                setCustomerAddress(cust.address || cust.billingAddress || cust.shippingAddress || "");
            } else {
                setCustomerName("");
                setCustomerAddress("");
            }
            fetchOpenCustomerPOs(idVal);
        }

        setCustomerPoReference("");
        setSelectedCustomerPoNumbers([]);
        setShowPoItemsPreview(false);
        setSelectedPoItemKeys([]);
        clearError("customer");
    };

    // Selected POs undispatched items memo (supports multiple linked Customer POs; on-demand Preview & Fetch)
    const selectedPoUndispatchedItems = useMemo(() => {
        const activePoNumbers = selectedCustomerPoNumbers.length > 0
            ? selectedCustomerPoNumbers
            : (customerPoReference ? customerPoReference.split(",").map(s => s.trim()).filter(Boolean) : []);
        if (activePoNumbers.length === 0) return [];

        const results: Array<{
            key: string;
            poId: string;
            poNumber: string;
            poItem: any;
            orderedQty: number;
            dispatchedQty: number;
            remainingQty: number;
        }> = [];

        activePoNumbers.forEach((poNum) => {
            const matchedPO = customerPOs.find(p => p.poNumber === poNum);
            if (!matchedPO || !Array.isArray(matchedPO.items)) return;

            matchedPO.items.forEach((poItem: any, idx: number) => {
                const orderedQty = Number(poItem.quantity || 0);
                const dispatchedQty = Number(poItem.dispatchedQuantity || 0);
                const remainingQty = Math.max(0, orderedQty - dispatchedQty);
                if (remainingQty > 0) {
                    const key = `${matchedPO._id || poNum}_${String(poItem._id || idx)}`;
                    results.push({
                        key,
                        poId: String(matchedPO._id || ""),
                        poNumber: matchedPO.poNumber,
                        poItem,
                        orderedQty,
                        dispatchedQty,
                        remainingQty
                    });
                }
            });
        });

        return results;
    }, [selectedCustomerPoNumbers, customerPoReference, customerPOs]);

    // Handle Customer PO Selection (multi-PO additive selector)
    const handleCustomerPoSelect = (poNumber: string) => {
        const trimmed = (poNumber || "").trim();
        if (!trimmed) {
            setSelectedCustomerPoNumbers([]);
            setCustomerPoReference("");
            setShowPoItemsPreview(false);
            setSelectedPoItemKeys([]);
            return;
        }

        const nextList = selectedCustomerPoNumbers.includes(trimmed)
            ? selectedCustomerPoNumbers
            : [...selectedCustomerPoNumbers, trimmed];

        setSelectedCustomerPoNumbers(nextList);
        setCustomerPoReference(nextList.join(", "));

        const selectedPO = customerPOs.find(p => p.poNumber === trimmed);
        if (selectedPO && Array.isArray(selectedPO.items)) {
            const newKeys = selectedPO.items
                .map((poItem: any, idx: number) => {
                    const remaining = Math.max(0, Number(poItem.quantity || 0) - Number(poItem.dispatchedQuantity || 0));
                    return remaining > 0 ? `${selectedPO._id || trimmed}_${String(poItem._id || idx)}` : null;
                })
                .filter(Boolean) as string[];
            setSelectedPoItemKeys(prev => Array.from(new Set([...prev, ...newKeys])));
            if (newKeys.length > 0) {
                setShowPoItemsPreview(true);
            }
        }
    };

    const handleRemoveCustomerPo = (poNumToRemove: string) => {
        const nextList = selectedCustomerPoNumbers.filter(p => p !== poNumToRemove);
        setSelectedCustomerPoNumbers(nextList);
        setCustomerPoReference(nextList.join(", "));

        const removedPO = customerPOs.find(p => p.poNumber === poNumToRemove);
        const prefix = `${removedPO?._id || poNumToRemove}_`;
        setSelectedPoItemKeys(prev => prev.filter(k => !k.startsWith(prefix)));
        if (nextList.length === 0) {
            setShowPoItemsPreview(false);
        }
    };

    // On-demand fetch of selected PO items into the DC line item list
    const handleFetchSelectedPoItems = () => {
        const toImport = selectedPoUndispatchedItems.filter((entry) => selectedPoItemKeys.includes(entry.key));
        if (toImport.length === 0) return;

        const populatedRows: DCItemEntry[] = toImport.map(({ poId, poNumber, poItem, remainingQty }) => {
            let detectedType: ItemCategoryType = 'fg';
            if (poItem.rawMaterial) detectedType = 'rm';
            else if (poItem.boughtOut) detectedType = 'bo';
            else if (poItem.consumableItem) detectedType = 'consumable';

            const itemId = poItem.fgItem?._id || poItem.fgItem || poItem.rawMaterial?._id || poItem.rawMaterial || poItem.boughtOut?._id || poItem.boughtOut || poItem.consumableItem?._id || poItem.consumableItem || poItem.material || "";
            const rate = Number(poItem.rate || poItem.unitPrice || poItem.price || 0);
            const amt = remainingQty * rate;
            const name = poItem.materialName || poItem.productName || poItem.fgItem?.name || poItem.name || "Product Item";
            const desc = poItem.description || poItem.fgItem?.description || poItem.descriptions || "";

            if (itemId) {
                itemDetailsCacheRef.current.set(String(itemId), {
                    value: String(itemId),
                    label: desc ? `${name} — ${desc}` : name,
                    name,
                    description: desc,
                    unit: poItem.unit || "PCS",
                    hsnCode: poItem.hsnCode || poItem.fgItem?.hsnCode || "",
                    currentStock: poItem.fgItem?.quantity !== undefined ? Number(poItem.fgItem.quantity) : undefined,
                    rate
                });
            }

            return {
                itemType: detectedType,
                poId: poId || undefined,
                poNumber: poNumber || undefined,
                poItemId: poItem._id || poItem.id,
                fgItem: detectedType === 'fg' ? itemId || undefined : undefined,
                rawMaterial: detectedType === 'rm' ? itemId || undefined : undefined,
                boughtOut: detectedType === 'bo' ? itemId || undefined : undefined,
                consumableItem: detectedType === 'consumable' ? itemId || undefined : undefined,
                itemCode: poItem.itemCode || poItem.code || poItem.fgItem?.code || "",
                materialName: name,
                hsnCode: poItem.hsnCode || poItem.fgItem?.hsnCode || "",
                quantity: remainingQty,
                unit: poItem.unit || "PCS",
                rate,
                amount: amt,
                description: desc,
                availableStock: poItem.fgItem?.quantity !== undefined ? Number(poItem.fgItem.quantity) : undefined
            };
        });

        const isDefaultBlank = items.length === 1 && !items[0].materialName && !items[0].fgItem && !items[0].rawMaterial && !items[0].boughtOut && !items[0].consumableItem;
        if (isDefaultBlank) {
            setItems(populatedRows);
        } else {
            const existingKeys = new Set(items.filter(it => it.poItemId).map(it => `${it.poId || it.poNumber || ""}_${it.poItemId}`));
            const freshRows = populatedRows.filter(r => !r.poItemId || !existingKeys.has(`${r.poId || r.poNumber || ""}_${r.poItemId}`));
            setItems(freshRows.length > 0 ? [...items, ...freshRows] : items);
        }
        setShowPoItemsPreview(false);
    };

    // Form Initialization / Editing setup
    useEffect(() => {
        if (!isOpen) return;

        if (initialData) {
            setDcNumber(initialData.dcNumber || "");
            setDate(initialData.date ? new Date(initialData.date).toISOString().split("T")[0] : new Date().toISOString().split("T")[0]);
            const initIsVendor = (initialData as any).partyType === 'vendor' || Boolean((initialData as any).vendor && !initialData.customer);
            const rawVendor = (initialData as any).vendor;
            const vendId = typeof rawVendor === 'object' ? rawVendor?._id : rawVendor || "";
            const custId = typeof initialData.customer === 'object' ? (initialData.customer as any)?._id : initialData.customer || "";
            setPartyType(initIsVendor ? 'vendor' : 'customer');
            setCustomer(initIsVendor ? vendId : custId);
            setCustomerName(initialData.customerName || (initIsVendor ? (rawVendor?.name || rawVendor?.vendorName) : ((initialData.customer as any)?.name || (initialData.customer as any)?.companyName)) || "");
            setCustomerAddress(initialData.customerAddress || (initIsVendor ? rawVendor?.address : (initialData.customer as any)?.address) || "");
            const initDcType = (initialData as any).dcType;
            setDcType(initDcType === 'jobwork' || initDcType === 'service' ? initDcType : 'sales');
            const initPoRefs: string[] = Array.isArray((initialData as any).customerPoReferences) && (initialData as any).customerPoReferences.length > 0
                ? (initialData as any).customerPoReferences.map((s: any) => String(s).trim()).filter(Boolean)
                : (initialData.customerPoReference
                    ? String(initialData.customerPoReference).split(",").map(s => s.trim()).filter(Boolean)
                    : []);
            setSelectedCustomerPoNumbers(initPoRefs);
            setCustomerPoReference(initPoRefs.join(", "));
            setShowPoItemsPreview(false);
            setSelectedPoItemKeys([]);
            setCurrency(initialData.currency || (initialData as any).po?.currency || "INR");
            setCustomExchangeRate((initialData as any).exchangeRateToINR);
            setTransportationType((initialData as any).transportationType || "Road Transport");
            setTransportationCharges((initialData as any).transportationCharges || 0);
            setVehicleNumber((initialData as any).vehicleNumber || "");
            setPackagingType((initialData as any).packagingType || "Standard Packaging");
            setPackagingCharges((initialData as any).packagingCharges || 0);
            setDiscount(initialData.discount || 0);
            if ((initialData as any).isRoundOff !== undefined) {
                setIsRoundOffEnabled(Boolean((initialData as any).isRoundOff));
            }
            if ((initialData as any).roundingMode) {
                setRoundingMode((initialData as any).roundingMode);
            }
            setOtherDetails(initialData.otherDetails || (initialData as any).remarks || "");
            setStatus(initialData.status || "Draft");
            setReduceStock((initialData as any)?.reduceStock !== false);

            // Detect material category from existing items
            const firstType = (initialData.items?.[0] as any)?.itemType?.toLowerCase();
            const detectedType: ItemCategoryType = (firstType === "rm" || firstType === "bo" || firstType === "consumable") ? firstType : "fg";
            setDcMaterialType(detectedType);

            if (custId) {
                fetchOpenCustomerPOs(custId);
            }

            if (initialData.items && initialData.items.length > 0) {
                setItems(initialData.items.map((i: any) => {
                    const itemId = i.fgItem?._id || i.fgItem || i.rawMaterial?._id || i.rawMaterial || i.boughtOut?._id || i.boughtOut || i.consumableItem?._id || i.consumableItem || i.material || "";
                    const qty = i.quantity || 1;
                    const rate = i.rate || i.pricePerQuantity || 0;
                    const amt = qty * rate;
                    const name = i.materialName || i.productName || i.name || "";
                    const desc = i.description || i.descriptions || "";

                    if (itemId) {
                        itemDetailsCacheRef.current.set(String(itemId), {
                            value: String(itemId),
                            label: desc ? `${name} — ${desc}` : name,
                            name,
                            description: desc,
                            unit: i.unit || "PCS",
                            hsnCode: i.hsnCode || "",
                            currentStock: i.fgItem?.quantity !== undefined ? Number(i.fgItem.quantity) : undefined
                        });
                    }

                    return {
                        itemType: detectedType,
                        poId: i.poId || undefined,
                        poNumber: i.poNumber || undefined,
                        poItemId: i.poItemId,
                        fgItem: detectedType === 'fg' ? itemId : undefined,
                        rawMaterial: detectedType === 'rm' ? itemId : undefined,
                        boughtOut: detectedType === 'bo' ? itemId : undefined,
                        consumableItem: detectedType === 'consumable' ? itemId : undefined,
                        itemCode: i.itemCode || "",
                        materialName: name,
                        hsnCode: i.hsnCode || "",
                        quantity: qty,
                        unit: i.unit || "PCS",
                        rate: rate,
                        amount: amt,
                        description: desc,
                        availableStock: i.fgItem?.quantity !== undefined ? Number(i.fgItem.quantity) : undefined
                    };
                }));
            } else {
                setItems([{
                    itemType: detectedType, fgItem: "", materialName: "", hsnCode: "", quantity: 1, unit: "PCS", rate: 0, amount: 0, description: ""
                }]);
            }

            if ((initialData as any).bankDetails && ((initialData as any).bankDetails.bankName || (initialData as any).bankDetails.accountNumber)) {
                setBankDetails({
                    accountName: (initialData as any).bankDetails.accountName || "",
                    bankName: (initialData as any).bankDetails.bankName || "",
                    accountNumber: (initialData as any).bankDetails.accountNumber || "",
                    ifscCode: (initialData as any).bankDetails.ifscCode || "",
                    branch: (initialData as any).bankDetails.branch || (initialData as any).bankDetails.branchName || ""
                });
            } else {
                setBankDetails(getMasterBankDetails());
            }

            if (initialData.termsAndConditions) {
                setTermsAndConditions(initialData.termsAndConditions);
            } else {
                setTermsAndConditions(getMasterTerms());
            }
        } else {
            setDcNumber(generateDCNumber());
            setDcType("sales");
            setDate(new Date().toISOString().split("T")[0]);
            setCustomer("");
            setPartyType("customer");
            setCustomerName("");
            setCustomerAddress("");
            setCustomerPoReference("");
            setSelectedCustomerPoNumbers([]);
            setShowPoItemsPreview(false);
            setSelectedPoItemKeys([]);
            setCurrency("INR");
            setCustomExchangeRate(undefined);
            setTransportationType("Road Transport");
            setTransportationCharges(0);
            setVehicleNumber("");
            setPackagingType("Standard Packaging");
            setPackagingCharges(0);
            setDiscount(0);
            setOtherDetails("");
            setStatus("Draft");
            setReduceStock(true);
            setCustomerPOs([]);
            setBankDetails(getMasterBankDetails());
            setTermsAndConditions(getMasterTerms());
            setSubmitError(null);
            setItems([{
                itemType: 'fg', fgItem: "", materialName: "", hsnCode: "", quantity: 1, unit: "PCS", rate: 0, amount: 0, description: ""
            }]);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialData, isOpen]);

    // Item Selection Handler (automatically detects itemType per row: fg | rm | bo | consumable)
    const handleItemSelection = (index: number, selectedId: string) => {
        const newItems = [...items];
        const currentItem = newItems[index];

        const cached = itemDetailsCacheRef.current.get(String(selectedId));
        const resolvedType: ItemCategoryType = (cached?.itemCategory || cached?.rawItem?.itemCategory || currentItem.itemType || 'fg') as ItemCategoryType;
        const name = cached?.name || "";
        const code = cached?.rawItem?.code || cached?.code || "";
        const hsn = cached?.hsnCode || "";
        const unit = cached?.unit || "PCS";
        const desc = cached?.description || "";
        const stock = cached?.currentStock ?? 0;
        const rate = cached?.rate || currentItem.rate || 0;
        const qty = currentItem.quantity || 1;
        const amt = qty * rate;

        newItems[index] = {
            ...currentItem,
            itemType: resolvedType,
            fgItem: resolvedType === 'fg' ? selectedId : undefined,
            rawMaterial: resolvedType === 'rm' ? selectedId : undefined,
            boughtOut: resolvedType === 'bo' ? selectedId : undefined,
            consumableItem: resolvedType === 'consumable' ? selectedId : undefined,
            materialName: name,
            itemCode: code,
            hsnCode: hsn,
            unit: unit,
            rate: rate,
            amount: amt,
            description: desc,
            availableStock: stock
        };

        setItems(newItems);
        if (submitError) setSubmitError(null);
        clearError(`item_${index}_id`);
    };

    const updateItem = (index: number, field: keyof DCItemEntry, val: any) => {
        const newItems = [...items];
        newItems[index] = { ...newItems[index], [field]: val };

        if (field === 'quantity' || field === 'rate') {
            const qty = Number(field === 'quantity' ? val : newItems[index].quantity || 0);
            const rate = Number(field === 'rate' ? val : newItems[index].rate || 0);
            const amt = qty * rate;
            newItems[index].amount = amt;
        }

        setItems(newItems);
        if (submitError) setSubmitError(null);
        clearError(`item_${index}_${field}`);
    };

    const addItem = () => {
        const isJobWork = dcType === 'jobwork';
        const isService = dcType === 'service';
        setItems(prev => [
            ...prev,
            {
                itemType: isJobWork ? 'jobwork' : isService ? 'service' : dcMaterialType,
                fgItem: "",
                rawMaterial: "",
                boughtOut: "",
                consumableItem: "",
                materialName: "",
                hsnCode: "",
                quantity: 1,
                unit: dcMaterialType === 'rm' ? 'KGS' : 'PCS',
                rate: 0,
                amount: 0,
                description: ""
            }
        ]);
    };

    const removeItem = (index: number) => {
        if (items.length <= 1) {
            setItems([{
                itemType: dcMaterialType,
                fgItem: "",
                rawMaterial: "",
                boughtOut: "",
                consumableItem: "",
                materialName: "",
                hsnCode: "",
                quantity: 1,
                unit: dcMaterialType === 'rm' ? 'KGS' : 'PCS',
                rate: 0,
                amount: 0,
                description: ""
            }]);
            return;
        }
        setItems(items.filter((_, i) => i !== index));
    };

    // Financial Computations
    const subtotal = useMemo(() => {
        return items.reduce((acc, item) => acc + (Number(item.amount) || 0), 0);
    }, [items]);

    const rounding = useMemo(() => {
        return computeProfessionalTotalWithRoundOff({
            subtotal,
            totalTax: 0,
            transportationCharges: Number(transportationCharges || 0),
            packagingCharges: Number(packagingCharges || 0),
            discount: Number(discount || 0),
            isRoundOffEnabled,
            roundingMode,
            currency
        });
    }, [subtotal, transportationCharges, packagingCharges, discount, isRoundOffEnabled, roundingMode, currency]);

    const totalAmount = rounding.roundedGrandTotal;

    const inrConversion = useMemo(() => {
        return convertToINR(totalAmount, currency, customExchangeRate);
    }, [totalAmount, currency, customExchangeRate]);

    const materialTypeLabelMap: Record<ItemCategoryType, string> = {
        fg: "Finished Goods (FG)",
        rm: "Raw Materials (RM)",
        bo: "Bought-Out Components (BO)",
        consumable: "Consumables",
        jobwork: "Job Work",
        service: "Service"
    };

    const validateForm = () => {
        const errors: Record<string, string> = {};
        let stockErrorMsg: string | null = null;

        if (!customer) errors.customer = "Customer selection is required";
        if (!dcNumber.trim()) errors.dcNumber = "DC number is required";
        if (!date) errors.date = "DC date is required";

        const categoryLabelMap: Record<ItemCategoryType, string> = {
            fg: "FG inventory",
            rm: "Raw Material (RM)",
            bo: "Bought-Out (BO)",
            consumable: "Consumable",
            jobwork: "Job Work",
            service: "Service"
        };
        const isNonInventoryDC = dcType === 'jobwork' || dcType === 'service';

        items.forEach((item, idx) => {
            const hasId = item.fgItem || item.rawMaterial || item.boughtOut || item.consumableItem;
            if (!hasId && !item.materialName.trim()) {
                errors[`item_${idx}_id`] = isNonInventoryDC ? "Process / Service name is required" : "Please select an item";
            }
            if (Number(item.quantity) <= 0) {
                errors[`item_${idx}_quantity`] = "Quantity must be greater than 0";
            } else if (!isNonInventoryDC && !isEditing && reduceStock && status !== "Cancelled" && item.availableStock !== undefined && Number(item.quantity) > Number(item.availableStock)) {
                const msg = `Requested quantity (${Number(item.quantity)} ${item.unit || 'PCS'}) exceeds available ${categoryLabelMap[item.itemType || 'fg'] || 'inventory'} stock (${Number(item.availableStock)} ${item.unit || 'PCS'}) for '${item.materialName || 'Item'}'.`;
                errors[`item_${idx}_quantity`] = `Max available: ${Number(item.availableStock)} ${item.unit || 'PCS'}`;
                if (!stockErrorMsg) stockErrorMsg = msg;
            }
        });

        setFormErrors(errors);
        if (Object.keys(errors).length > 0) {
            setSubmitError(stockErrorMsg || "Please fill all required fields highlighted in red before saving.");
            return false;
        }
        return true;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSubmitError(null);
        if (!validateForm()) return;

        const isNonInventoryDC = dcType === 'jobwork' || dcType === 'service';
        const payloadItems = items.map(entry => {
            const resolvedItemType = dcType === 'jobwork' ? 'jobwork' : dcType === 'service' ? 'service' : (entry.itemType || 'fg');
            const itemPayload: any = {
                itemType: resolvedItemType,
                poId: entry.poId || undefined,
                poNumber: entry.poNumber || undefined,
                poItemId: entry.poItemId,
                materialName: entry.materialName,
                itemCode: entry.itemCode || "",
                hsnCode: entry.hsnCode || "",
                sacCode: isNonInventoryDC ? (entry.hsnCode || "") : undefined,
                quantity: Number(entry.quantity),
                unit: entry.unit,
                rate: Number(entry.rate || 0),
                amount: Number(entry.amount || 0),
                description: entry.description || ""
            };

            if (!isNonInventoryDC) {
                if (entry.fgItem) itemPayload.fgItem = entry.fgItem;
                if (entry.rawMaterial) itemPayload.rawMaterial = entry.rawMaterial;
                if (entry.boughtOut) itemPayload.boughtOut = entry.boughtOut;
                if (entry.consumableItem) itemPayload.consumableItem = entry.consumableItem;
            }
            return itemPayload;
        });

        const finalPoRefs = selectedCustomerPoNumbers.length > 0
            ? selectedCustomerPoNumbers
            : (customerPoReference ? customerPoReference.split(",").map(s => s.trim()).filter(Boolean) : []);
        const resolvedPoIds = finalPoRefs
            .map(poNum => customerPOs.find(p => p.poNumber === poNum)?._id)
            .filter(Boolean);

        const payload: any = {
            dcNumber,
            dcType,
            date,
            customerName,
            customerAddress,
            currency,
            exchangeRateToINR: inrConversion.rate,
            transportationType,
            transportationCharges,
            vehicleNumber,
            packagingType,
            packagingCharges,
            items: payloadItems,
            subtotal,
            preRoundTotal: rounding.preRoundTotal,
            isRoundOff: isRoundOffEnabled,
            roundOff: rounding.roundOff,
            roundingMode,
            totalAmount: rounding.roundedGrandTotal,
            discount,
            otherDetails,
            status,
            reduceStock: isNonInventoryDC ? false : reduceStock,
            customerPoReference: finalPoRefs.join(", "),
            customerPoReferences: finalPoRefs,
            incomingPOs: resolvedPoIds,
            incomingPO: resolvedPoIds[0] || undefined,
            bankDetails,
            termsAndConditions
        };

        payload.partyType = partyType;
        if (customer) {
            if (partyType === "vendor") {
                payload.vendor = customer;
            } else {
                payload.customer = customer;
            }
        }

        try {
            setIsSubmitting(true);
            const result = await onSubmit(payload);
            if (result && typeof result === "object" && "error" in result && result.error) {
                setSubmitError(String(result.error));
            }
        } catch (err: any) {
            const rawMsg = err?.data?.message || err?.response?.data?.message || err?.error || err?.message || "Failed to save Delivery Challan.";
            setSubmitError(typeof rawMsg === "string" ? rawMsg : JSON.stringify(rawMsg));
        } finally {
            setIsSubmitting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-[98vw] xl:max-w-7xl 2xl:max-w-[1600px] max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                
                {/* Modal Header */}
                <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 sticky top-0 z-20 shrink-0">
                    <div className="flex items-center gap-3">
                        <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
                            <Truck size={20} />
                        </div>
                        <div>
                            <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                                <span>{isEditing ? "Edit Delivery Challan" : "Create Delivery Challan"}</span>
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                Issue outward material dispatch documents and track stock movement
                            </p>
                        </div>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-95"
                    >
                        <X size={18} />
                    </button>
                </div>

                {/* Segmented Floating Pill DC Type Selector (Sales / Job Work / Service) */}
                <div className="px-6 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-2 shrink-0">
                    <div className="flex overflow-x-auto max-w-full no-scrollbar bg-slate-50 dark:bg-slate-950 p-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs gap-1 scroll-smooth touch-pan-x shrink-0 w-fit">
                        {(
                            [
                                { id: 'sales', label: 'Sales DC' },
                                { id: 'jobwork', label: 'Job Work DC' },
                                { id: 'service', label: 'Service DC' },
                            ] as Array<{ id: DCType; label: string }>
                        ).map((t) => {
                            const isActive = dcType === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => {
                                        setDcType(t.id);
                                        if (t.id === 'jobwork' || t.id === 'service') {
                                            const nextItemType: ItemCategoryType = t.id;
                                            setItems(prev => prev.map(it => ({
                                                ...it,
                                                itemType: nextItemType,
                                                unit: t.id === 'service' && (!it.unit || it.unit === 'PCS') ? 'Nos' : it.unit,
                                                hsnCode: t.id === 'jobwork' && !it.hsnCode ? '9988' : it.hsnCode,
                                                availableStock: undefined
                                            })));
                                        }
                                    }}
                                    className={`flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 cursor-pointer ${
                                        isActive
                                            ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                                    }`}
                                >
                                    <span>{t.label}</span>
                                </button>
                            );
                        })}
                    </div>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {dcType === 'sales'
                            ? 'Standard dispatch challan with inventory stock tracking'
                            : dcType === 'jobwork'
                            ? 'Subcontract / Job Work dispatch challan (no stock deduction)'
                            : 'Service / Returnable / Misc dispatch challan (no stock deduction)'}
                    </span>
                </div>

                <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-4 sm:space-y-6">

                    {/* DC Metadata Header Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 bg-slate-50/50 dark:bg-slate-800/30 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                                <span>DC Number <span className="text-red-500">*</span></span>
                                {formErrors.dcNumber && <span className="text-[10px] text-rose-500">{formErrors.dcNumber}</span>}
                            </label>
                            <input
                                type="text"
                                value={dcNumber}
                                onChange={(e) => { setDcNumber(e.target.value); clearError("dcNumber"); }}
                                placeholder="DC/20260307-..."
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono font-bold dark:text-white"
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                                <span>DC Date <span className="text-red-500">*</span></span>
                                {formErrors.date && <span className="text-[10px] text-rose-500">{formErrors.date}</span>}
                            </label>
                            <input
                                type="date"
                                value={date}
                                onChange={(e) => { setDate(e.target.value); clearError("date"); }}
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold dark:text-white"
                            />
                        </div>

                        {/* Customer / Vendor Searchable Dropdown */}
                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                                <span className="flex items-center gap-1.5">
                                    <span>Customer / Vendor <span className="text-red-500">*</span></span>
                                    {customer && (
                                        <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-bold border ${
                                            partyType === "vendor"
                                                ? "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
                                                : "bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
                                        }`}>
                                            {partyType === "vendor" ? "Vendor" : "Customer"}
                                        </span>
                                    )}
                                </span>
                                {formErrors.customer && <span className="text-[10px] text-rose-500">{formErrors.customer}</span>}
                            </label>
                            <SearchableSelect
                                options={partyOptions}
                                value={customer ? `${partyType}:${customer}` : ""}
                                displayLabel={customerName || undefined}
                                onChange={handleCustomerChange}
                                placeholder="Search customer or vendor..."
                                hasError={!!formErrors.customer}
                            />
                        </div>

                        {/* Customer Open PO Selector (Multi-PO Additive) */}
                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                                <span className="flex items-center gap-1">
                                    <ShoppingCart size={13} className="text-blue-500" /> Customer PO Ref
                                </span>
                                {isLoadingCustomerPOs ? (
                                    <span className="text-[10px] text-blue-500 animate-pulse">Loading POs...</span>
                                ) : customer && customerPOs.length > 0 ? (
                                    <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-200 dark:border-emerald-800">
                                        {customerPOs.length} Open
                                    </span>
                                ) : null}
                            </label>
                            <SearchableSelect
                                options={customerPOs.map((p: any) => ({
                                    value: p.poNumber,
                                    label: `${p.poNumber} (${p.status || 'Open'}) — ${new Date(p.poDate || p.createdAt).toLocaleDateString()}`,
                                    code: p.poNumber
                                }))}
                                value=""
                                onChange={handleCustomerPoSelect}
                                placeholder={
                                    !customer
                                        ? "Select customer first"
                                        : isLoadingCustomerPOs
                                            ? "Loading open POs..."
                                            : customerPOs.length === 0
                                                ? "Type or add PO ref..."
                                                : selectedCustomerPoNumbers.length > 0
                                                    ? `+ Add another PO (${selectedCustomerPoNumbers.length} linked)...`
                                                    : "Select / Add Customer PO(s)..."
                                }
                                disabled={!customer}
                                allowCustom={true}
                            />
                        </div>

                        <div className="space-y-1">
                            <label className="text-xs font-bold text-slate-700 dark:text-slate-300">Currency</label>
                            <select
                                value={currency}
                                onChange={(e) => {
                                    setCurrency(e.target.value);
                                    setCustomExchangeRate(undefined);
                                }}
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-semibold dark:text-white"
                            >
                                {CURRENCY_OPTIONS.map(opt => (
                                    <option key={opt.code} value={opt.code}>{opt.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Multi-PO Banner & On-Demand PO Items Preview/Fetch */}
                    {selectedCustomerPoNumbers.length > 0 && (
                        <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 px-4 py-2.5 rounded-xl text-xs text-indigo-900 dark:text-indigo-200">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-slate-600 dark:text-slate-300 mr-1">
                                        Linked PO{selectedCustomerPoNumbers.length > 1 ? `s (${selectedCustomerPoNumbers.length})` : ""}:
                                    </span>
                                    {selectedCustomerPoNumbers.map((poNum) => (
                                        <span
                                            key={poNum}
                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-mono font-bold text-[11px] shadow-2xs"
                                        >
                                            <span>{poNum}</span>
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveCustomerPo(poNum)}
                                                className="text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                                                title={`Unlink ${poNum}`}
                                            >
                                                <X size={11} />
                                            </button>
                                        </span>
                                    ))}
                                    {selectedPoUndispatchedItems.length > 0 && (
                                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 ml-1">
                                            {selectedPoUndispatchedItems.length} Pending Item{selectedPoUndispatchedItems.length > 1 ? "s" : ""}
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2">
                                    {selectedPoUndispatchedItems.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setShowPoItemsPreview((prev) => !prev)}
                                            className="px-3 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer active:scale-95"
                                        >
                                            <Eye size={13} />
                                            <span>{showPoItemsPreview ? "Hide PO Items" : `Preview PO Items (${selectedPoUndispatchedItems.length})`}</span>
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedCustomerPoNumbers([]);
                                            setCustomerPoReference("");
                                            setShowPoItemsPreview(false);
                                            setSelectedPoItemKeys([]);
                                        }}
                                        className="text-indigo-600 dark:text-indigo-400 hover:underline font-bold text-[11px] ml-1 cursor-pointer"
                                    >
                                        Clear All
                                    </button>
                                </div>
                            </div>

                            {showPoItemsPreview && selectedPoUndispatchedItems.length > 0 && (
                                <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800 shadow-sm space-y-3 animate-in fade-in duration-150">
                                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                                        <div className="flex items-center gap-2">
                                            <Package size={15} className="text-indigo-600" />
                                            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                                                Linked PO{selectedCustomerPoNumbers.length > 1 ? "s" : ""} ({selectedCustomerPoNumbers.join(", ")}) — Pending Dispatch Items
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    setSelectedPoItemKeys(
                                                        selectedPoItemKeys.length === selectedPoUndispatchedItems.length
                                                            ? []
                                                            : selectedPoUndispatchedItems.map((e) => e.key)
                                                    )
                                                }
                                                className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                                            >
                                                {selectedPoItemKeys.length === selectedPoUndispatchedItems.length ? "Deselect All" : "Select All"}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={selectedPoItemKeys.length === 0}
                                                onClick={handleFetchSelectedPoItems}
                                                className="px-3.5 py-1.5 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                            >
                                                Fetch Selected ({selectedPoItemKeys.length}) into DC
                                            </button>
                                        </div>
                                    </div>

                                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                                        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                                            <thead className="bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 uppercase font-bold text-[10px]">
                                                <tr>
                                                    <th className="px-3 py-2 text-center w-10">Pick</th>
                                                    <th className="px-3 py-2 text-left w-32">PO #</th>
                                                    <th className="px-3 py-2 text-left">Item Name &amp; Description</th>
                                                    <th className="px-3 py-2 text-right">Ordered</th>
                                                    <th className="px-3 py-2 text-right">Pending Qty</th>
                                                    <th className="px-3 py-2 text-right">Rate ({getCurrencySymbol(currency)})</th>
                                                </tr>
                                            </thead>
                                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                                {selectedPoUndispatchedItems.map((entry) => {
                                                    const { key, poNumber, poItem, orderedQty, remainingQty } = entry;
                                                    const isChecked = selectedPoItemKeys.includes(key);
                                                    const pName = poItem.productName || poItem.fgItem?.name || poItem.materialName || "Product Item";
                                                    const pDesc = poItem.description || poItem.fgItem?.description || poItem.descriptions || "";
                                                    const pRate = Number(poItem.rate || poItem.pricePerQuantity || 0);
                                                    return (
                                                        <tr
                                                            key={key}
                                                            onClick={() =>
                                                                setSelectedPoItemKeys((prev) =>
                                                                    prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
                                                                )
                                                            }
                                                            className={`cursor-pointer transition-colors ${isChecked ? "bg-indigo-50/40 dark:bg-indigo-950/30" : "hover:bg-slate-50 dark:hover:bg-slate-800/40"}`}
                                                        >
                                                            <td className="px-3 py-2 text-center">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={isChecked}
                                                                    onChange={() => {}}
                                                                    className="w-3.5 h-3.5 text-indigo-600 rounded cursor-pointer"
                                                                />
                                                            </td>
                                                            <td className="px-3 py-2">
                                                                <span className="inline-block px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-mono font-bold text-[10px] border border-indigo-200/70 dark:border-indigo-800">
                                                                    {poNumber}
                                                                </span>
                                                            </td>
                                                            <td className="px-3 py-2">
                                                                <div className="font-bold text-slate-900 dark:text-white">{pName}</div>
                                                                {pDesc && <div className="text-[11px] text-slate-500 italic line-clamp-2">{pDesc}</div>}
                                                            </td>
                                                            <td className="px-3 py-2 text-right font-mono text-slate-500">
                                                                {orderedQty} {poItem.unit || "PCS"}
                                                            </td>
                                                            <td className="px-3 py-2 text-right font-mono font-bold text-indigo-700 dark:text-indigo-300">
                                                                {remainingQty} {poItem.unit || "PCS"}
                                                            </td>
                                                            <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 dark:text-white">
                                                                {getCurrencySymbol(currency)}{pRate.toFixed(2)}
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
                    )}

                    {/* Items Section */}
                    <div className="space-y-4">
                        <div className="flex justify-between items-center pb-2 border-b border-slate-200 dark:border-slate-800">
                            <div>
                                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                                    <Package className="w-5 h-5 text-blue-600" />
                                    DC Line Items ({items.length})
                                </h3>
                            </div>
                        </div>

                        {/* Items Table / Cards */}
                        <div className="space-y-3">
                            {items.map((entry, index) => {
                                const selectedValue = entry.fgItem || entry.rawMaterial || entry.boughtOut || entry.consumableItem || '';
                                return (
                                    <div
                                        key={index}
                                        className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xs hover:border-blue-300 dark:hover:border-blue-700 transition-all space-y-3"
                                    >
                                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2">
                                            <div className="flex items-center gap-2">
                                                <span className="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-bold text-xs flex items-center justify-center">
                                                    {index + 1}
                                                </span>
                                                <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${
                                                    entry.itemType === 'rm'
                                                        ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                                                        : entry.itemType === 'bo'
                                                        ? 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
                                                        : entry.itemType === 'consumable'
                                                        ? 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800'
                                                        : 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
                                                }`}>
                                                    {entry.materialName ? materialTypeLabelMap[entry.itemType || 'fg'] : 'All Material Types (FG / RM / BO / Consumable)'}
                                                </span>
                                            </div>

                                            <div className="flex items-center gap-1.5">
                                                {index === items.length - 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={addItem}
                                                        className="px-2.5 py-1 text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/40 hover:bg-blue-100 dark:hover:bg-blue-900/70 border border-blue-200 dark:border-blue-800 rounded-xl flex items-center gap-1 transition-all shadow-2xs cursor-pointer"
                                                        title="Add Next Line Item"
                                                    >
                                                        <Plus size={14} />
                                                        <span>Add Item</span>
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => removeItem(index)}
                                                    className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition-colors cursor-pointer"
                                                    title="Remove Item"
                                                >
                                                    <Trash2 size={16} />
                                                </button>
                                            </div>
                                        </div>

                                        {/* Row Inputs */}
                                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                                            {/* Item Searchable Keyword Dropdown */}
                                            <div className="md:col-span-5 space-y-1">
                                                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase flex items-center justify-between">
                                                    <span>Item Description <span className="text-red-500">*</span></span>
                                                    {formErrors[`item_${index}_id`] && (
                                                        <span className="text-[10px] text-rose-500 font-normal">
                                                            {formErrors[`item_${index}_id`]}
                                                        </span>
                                                    )}
                                                </label>
                                                {(dcType === 'jobwork' || dcType === 'service') ? (
                                                    <input
                                                        type="text"
                                                        value={entry.materialName || ''}
                                                        onChange={(e) => {
                                                            updateItem(index, 'materialName', e.target.value);
                                                            clearError(`item_${index}_id`);
                                                        }}
                                                        placeholder={dcType === 'jobwork' ? 'Enter Job Work Process / Component Name...' : 'Enter Service / Returnable Item Name...'}
                                                        className={`w-full px-3 py-2 bg-white dark:bg-slate-900 border rounded-xl text-xs font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                                                            formErrors[`item_${index}_id`] ? 'border-rose-400' : 'border-slate-200 dark:border-slate-700'
                                                        }`}
                                                    />
                                                ) : (
                                                    <SearchableSelect
                                                        options={initialItemOptions}
                                                        asyncSearch={searchItemsAsync}
                                                        value={selectedValue}
                                                        displayLabel={entry.materialName ? (entry.description ? `${entry.materialName} — ${entry.description}` : entry.materialName) : undefined}
                                                        onChange={(val) => handleItemSelection(index, val)}
                                                        placeholder="Search any FG, RM, BO or Consumable item..."
                                                        hasError={!!formErrors[`item_${index}_id`]}
                                                    />
                                                )}

                                                {/* Editable Technical Description input directly below item name */}
                                                <input
                                                    type="text"
                                                    value={entry.description || ''}
                                                    onChange={(e) => updateItem(index, 'description', e.target.value)}
                                                    placeholder="Technical Description / Specification..."
                                                    className="w-full px-2.5 py-1 bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-lg text-[11px] text-slate-600 dark:text-slate-300 italic placeholder:not-italic focus:ring-1 focus:ring-indigo-500/30"
                                                    title="Item Technical Description"
                                                />

                                                {/* Source PO & Stock Status Pills */}
                                                <div className="pt-0.5 flex flex-wrap items-center gap-1.5">
                                                    {entry.poNumber && (
                                                        <span className="text-[10px] font-bold font-mono text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-800 inline-flex items-center gap-1">
                                                            PO: {entry.poNumber}
                                                        </span>
                                                    )}
                                                    {entry.materialName && entry.availableStock !== undefined && (
                                                        (entry.availableStock || 0) <= 0 ? (
                                                            <span className="text-[10px] font-bold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 rounded-md border border-rose-200 dark:border-rose-800 inline-flex items-center gap-1">
                                                                <AlertTriangle size={11} /> Current Stock: 0 {entry.unit}
                                                            </span>
                                                        ) : (
                                                            <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800 inline-flex items-center gap-1">
                                                                <CheckCircle2 size={11} /> In Stock: {entry.availableStock} {entry.unit}
                                                            </span>
                                                        )
                                                    )}
                                                </div>
                                            </div>

                                            {/* HSN Code */}
                                            <div className="md:col-span-2 space-y-1">
                                                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase">
                                                    HSN Code
                                                </label>
                                                <input
                                                    type="text"
                                                    value={entry.hsnCode || ""}
                                                    onChange={(e) => updateItem(index, 'hsnCode', e.target.value)}
                                                    placeholder="HSN / SAC"
                                                    className="w-full px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-mono"
                                                />
                                            </div>

                                            {/* Quantity & Unit */}
                                            <div className="md:col-span-2 space-y-1">
                                                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase flex items-center justify-between">
                                                    <span>Quantity <span className="text-red-500">*</span></span>
                                                    {formErrors[`item_${index}_quantity`] && (
                                                        <span className="text-[10px] text-rose-500">
                                                            {formErrors[`item_${index}_quantity`]}
                                                        </span>
                                                    )}
                                                </label>
                                                <div className="flex gap-1.5">
                                                    <input
                                                        type="number"
                                                        min="0.01"
                                                        step="any"
                                                        value={entry.quantity}
                                                        onChange={(e) => updateItem(index, 'quantity', parseFloat(e.target.value) || 0)}
                                                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold dark:text-white"
                                                    />
                                                    <input
                                                        type="text"
                                                        value={entry.unit}
                                                        onChange={(e) => updateItem(index, 'unit', e.target.value)}
                                                        className="w-16 px-2 py-1.5 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold uppercase text-center dark:text-white"
                                                    />
                                                </div>
                                            </div>

                                            {/* Unit Rate */}
                                            <div className="md:col-span-1 space-y-1">
                                                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase">
                                                    Rate
                                                </label>
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="any"
                                                    value={entry.rate || 0}
                                                    onChange={(e) => updateItem(index, 'rate', parseFloat(e.target.value) || 0)}
                                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-semibold dark:text-white"
                                                />
                                            </div>

                                            {/* Line Amount */}
                                            <div className="md:col-span-2 space-y-1">
                                                <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 uppercase">
                                                    Amount
                                                </label>
                                                <div className="px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-extrabold text-slate-900 dark:text-white">
                                                    {getCurrencySymbol(currency)} {(entry.amount || 0).toFixed(2)}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>

                        {/* Bottom Add Item Area */}
                        <div className="pt-2">
                            <button
                                type="button"
                                onClick={addItem}
                                className="w-full py-3 px-4 border-2 border-dashed border-blue-200 hover:border-blue-500 dark:border-blue-800/80 dark:hover:border-blue-500 bg-blue-50/40 hover:bg-blue-50 dark:bg-blue-950/20 dark:hover:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-bold rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-2xs cursor-pointer active:scale-[0.99] group"
                            >
                                <Plus size={16} className="text-blue-600 dark:text-blue-400 group-hover:scale-110 transition-transform" />
                                <span>+ Add Another Line Item</span>
                            </button>
                        </div>
                    </div>

                    {/* Company Bank Details Card */}
                    <div className="bg-slate-50/80 dark:bg-slate-800/40 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/80 pb-3">
                            <div className="flex items-center gap-2.5">
                                <div className="p-2 bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-400 rounded-xl">
                                    <Building2 size={18} />
                                </div>
                                <div>
                                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                                        Company Bank Details
                                    </h4>
                                </div>
                            </div>

                            <button
                                type="button"
                                onClick={() => setBankDetails(getMasterBankDetails())}
                                className="px-3 py-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700 dark:text-blue-400 bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 rounded-lg shadow-xs hover:bg-blue-50 dark:hover:bg-blue-950/50 transition-all flex items-center gap-1.5 cursor-pointer"
                            >
                                <RotateCcw size={13} /> Reset to Master
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                            <div className="space-y-1">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Account Holder Name</label>
                                <input
                                    type="text"
                                    value={bankDetails.accountName}
                                    onChange={e => setBankDetails(prev => ({ ...prev, accountName: e.target.value }))}
                                    placeholder="Company Name"
                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-medium"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Bank Name</label>
                                <input
                                    type="text"
                                    value={bankDetails.bankName}
                                    onChange={e => setBankDetails(prev => ({ ...prev, bankName: e.target.value }))}
                                    placeholder="e.g. HDFC Bank"
                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-medium"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Account Number</label>
                                <input
                                    type="text"
                                    value={bankDetails.accountNumber}
                                    onChange={e => setBankDetails(prev => ({ ...prev, accountNumber: e.target.value }))}
                                    placeholder="Account Number"
                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-mono font-bold"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">IFSC Code</label>
                                <input
                                    type="text"
                                    value={bankDetails.ifscCode}
                                    onChange={e => setBankDetails(prev => ({ ...prev, ifscCode: e.target.value.toUpperCase() }))}
                                    placeholder="IFSC Code"
                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-mono font-bold uppercase"
                                />
                            </div>
                            <div className="space-y-1">
                                <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Branch Name</label>
                                <input
                                    type="text"
                                    value={bankDetails.branch}
                                    onChange={e => setBankDetails(prev => ({ ...prev, branch: e.target.value }))}
                                    placeholder="Branch Name"
                                    className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-medium"
                                />
                            </div>
                        </div>
                    </div>

                    {/* Custom Terms & Conditions & Logistics Grid */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                        {/* LEFT: Custom Terms & Conditions */}
                        <div className="lg:col-span-7 bg-slate-50/80 dark:bg-slate-800/40 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <FileText size={16} className="text-blue-600 dark:text-blue-400" />
                                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                                        Dispatch Terms & Conditions
                                    </h4>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setTermsAndConditions(getMasterTerms())}
                                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline font-bold flex items-center gap-1 cursor-pointer"
                                >
                                    <RotateCcw size={11} /> Reset to Default
                                </button>
                            </div>

                            {/* Quick Clause Chips */}
                            <div className="flex flex-wrap gap-1.5 items-center">
                                <span className="text-[10px] text-slate-400 font-bold uppercase mr-1">Quick Presets:</span>
                                {[
                                    { label: "+ 30-Day Returnable", text: "\n• Material is returnable within 30 days of dispatch." },
                                    { label: "+ Transit Insurance", text: "\n• Transit insurance is arranged and borne by the consignee." },
                                    { label: "+ Defective Replacement", text: "\n• Defective goods will be replaced upon receipt and verification." },
                                    { label: "+ Local Jurisdiction", text: "\n• Any disputes are subject to local jurisdiction only." }
                                ].map((preset, pIdx) => (
                                    <button
                                        key={pIdx}
                                        type="button"
                                        onClick={() => {
                                            if (!termsAndConditions.includes(preset.text.trim())) {
                                                setTermsAndConditions(prev => (prev ? `${prev}${preset.text}` : preset.text.trim()));
                                            }
                                        }}
                                        className="text-[10px] font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-600 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>

                            <textarea
                                rows={4}
                                value={termsAndConditions}
                                onChange={e => setTermsAndConditions(e.target.value)}
                                placeholder="Enter specific delivery challan terms..."
                                className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono dark:text-white focus:ring-2 focus:ring-blue-500/20 leading-relaxed"
                            />
                        </div>

                        {/* RIGHT: Logistics Details */}
                        <div className="lg:col-span-5 bg-slate-50/80 dark:bg-slate-800/40 p-5 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
                            <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                <Truck size={16} className="text-blue-600" />
                                Logistics & Freight
                            </h4>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div className="space-y-1">
                                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Transportation Mode</label>
                                    <input
                                        type="text"
                                        value={transportationType}
                                        onChange={(e) => setTransportationType(e.target.value)}
                                        placeholder="e.g. Road Transport"
                                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-medium"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Vehicle / Tracking No.</label>
                                    <input
                                        type="text"
                                        value={vehicleNumber}
                                        onChange={(e) => setVehicleNumber(e.target.value)}
                                        placeholder="e.g. KA-01-AB-1234"
                                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-mono uppercase font-bold"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Freight Charges ({getCurrencySymbol(currency)})</label>
                                    <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={transportationCharges}
                                        onChange={(e) => setTransportationCharges(parseFloat(e.target.value) || 0)}
                                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-semibold"
                                    />
                                </div>
                                <div className="space-y-1">
                                    <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Packaging Charges ({getCurrencySymbol(currency)})</label>
                                    <input
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={packagingCharges}
                                        onChange={(e) => setPackagingCharges(parseFloat(e.target.value) || 0)}
                                        className="w-full px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-xs dark:text-white font-semibold"
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Multi-Currency and Financial Totals */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 pt-4 border-t border-slate-200 dark:border-slate-800">
                        {/* LEFT: Multi-Currency preview if foreign */}
                        <div className="lg:col-span-7">
                            {inrConversion.isForeign ? (
                                <div className="bg-gradient-to-br from-blue-50 via-indigo-50 to-emerald-50 dark:from-slate-800/90 dark:to-slate-800/40 border border-blue-200/80 dark:border-slate-700 rounded-2xl p-5 shadow-sm space-y-3">
                                    <div className="flex items-center justify-between">
                                        <h4 className="font-extrabold text-sm text-blue-900 dark:text-blue-200 flex items-center gap-2">
                                            <ArrowRightLeft size={16} className="text-blue-600 dark:text-blue-400" />
                                            Live Multi-Currency Conversion to INR (₹)
                                        </h4>
                                        <span className="text-[10px] font-bold px-2 py-0.5 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 rounded-md border border-blue-200 dark:border-blue-800">
                                            Currency Conversion
                                        </span>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                                        <div className="bg-white/80 dark:bg-slate-900/80 border border-blue-100 dark:border-slate-700/60 p-3 rounded-xl">
                                            <span className="text-[10px] text-slate-500 dark:text-slate-400 uppercase font-bold block mb-0.5">
                                                Exchange Rate (1 {currency})
                                            </span>
                                            {isEditingExchangeRate ? (
                                                <div className="flex items-center gap-2 mt-1">
                                                    <span className="text-sm font-bold text-slate-700 dark:text-slate-300">₹</span>
                                                    <input
                                                        type="number"
                                                        step="0.01"
                                                        value={customExchangeRate ?? inrConversion.rate}
                                                        onChange={(e) => setCustomExchangeRate(parseFloat(e.target.value) || 1)}
                                                        className="w-24 px-2 py-1 bg-white dark:bg-slate-800 border rounded-lg text-xs font-bold"
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={() => setIsEditingExchangeRate(false)}
                                                        className="text-xs text-blue-600 font-bold cursor-pointer"
                                                    >
                                                        Save
                                                    </button>
                                                </div>
                                            ) : (
                                                <div className="flex items-center justify-between mt-0.5">
                                                    <span className="text-base font-extrabold text-blue-700 dark:text-blue-300">
                                                        ₹{inrConversion.rate.toFixed(2)} INR
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => setIsEditingExchangeRate(true)}
                                                        className="text-[11px] text-slate-500 hover:text-blue-600 underline font-medium cursor-pointer"
                                                    >
                                                        Custom Rate
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        <div className="bg-white/80 dark:bg-slate-900/80 border border-emerald-100 dark:border-slate-700/60 p-3 rounded-xl">
                                            <span className="text-[10px] text-emerald-700 dark:text-emerald-400 uppercase font-bold block mb-0.5">
                                                Equivalent INR Total
                                            </span>
                                            <span className="text-lg font-black text-emerald-700 dark:text-emerald-400 mt-0.5 block">
                                                {inrConversion.formattedINR}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            ) : null}
                        </div>

                        {/* RIGHT: Financial Totals Summary */}
                        <div className="lg:col-span-5 space-y-2 bg-slate-50/80 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs">
                            <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                <span>Subtotal:</span>
                                <span className="font-bold text-slate-900 dark:text-white">
                                    {getCurrencySymbol(currency)} {subtotal.toFixed(2)}
                                </span>
                            </div>

                            {Number(transportationCharges) > 0 && (
                                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                    <span>Freight Charges:</span>
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                        + {getCurrencySymbol(currency)} {Number(transportationCharges).toFixed(2)}
                                    </span>
                                </div>
                            )}

                            {Number(packagingCharges) > 0 && (
                                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                                    <span>Packaging Charges:</span>
                                    <span className="font-semibold text-slate-900 dark:text-white">
                                        + {getCurrencySymbol(currency)} {Number(packagingCharges).toFixed(2)}
                                    </span>
                                </div>
                            )}

                            {Number(discount) > 0 && (
                                <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                                    <span>Discount:</span>
                                    <span className="font-semibold">
                                        - {getCurrencySymbol(currency)} {Number(discount).toFixed(2)}
                                    </span>
                                </div>
                            )}

                            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs">
                                <label className="flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-300">
                                    <input
                                        type="checkbox"
                                        checked={isRoundOffEnabled}
                                        onChange={(e) => setIsRoundOffEnabled(e.target.checked)}
                                        className="w-3.5 h-3.5 text-blue-600 rounded focus:ring-blue-500 cursor-pointer"
                                    />
                                    <span>Round Off Total Value</span>
                                </label>
                                {isRoundOffEnabled && rounding.roundOff !== 0 && (
                                    <span className={`font-mono font-bold ${rounding.roundOff >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`}>
                                        {rounding.roundOff > 0 ? '+' : ''}{getCurrencySymbol(currency)} {rounding.roundOff.toFixed(2)}
                                    </span>
                                )}
                            </div>

                            <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex justify-between text-sm font-extrabold text-slate-900 dark:text-white">
                                <span>Total Value:</span>
                                <span className="text-base text-blue-600 dark:text-blue-400">
                                    {getCurrencySymbol(currency)} {totalAmount.toFixed(2)}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Inline Alert Banner for Stock / Validation / API Errors */}
                    {submitError && (
                        <div
                            role="alert"
                            className="flex items-start gap-3 px-4 py-3 mt-4 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200 shadow-sm animate-in fade-in duration-150"
                        >
                            <AlertTriangle size={18} className="text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                            <div className="flex-1 text-xs sm:text-sm font-semibold leading-snug">
                                {submitError}
                            </div>
                            <button
                                type="button"
                                onClick={() => setSubmitError(null)}
                                className="p-1 text-rose-500 hover:text-rose-700 dark:hover:text-rose-200 rounded-lg hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer"
                                title="Dismiss alert"
                            >
                                <X size={15} />
                            </button>
                        </div>
                    )}

                    {/* Bottom Actions */}
                    <div className="flex items-center justify-end gap-3 px-6 py-4 -mx-3.5 sm:-mx-6 -mb-3.5 sm:-mb-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 shrink-0 mt-6">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={isSubmitting}
                            className="px-4.5 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={loading || isSubmitting}
                            className="px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 hover:shadow-lg hover:shadow-indigo-500/35 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                            {(loading || isSubmitting) && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                            <span>{(loading || isSubmitting) ? "Saving..." : (isEditing ? "Update Delivery Challan" : "Create Delivery Challan")}</span>
                        </button>
                    </div>

                </form>
            </div>
        </div>
    );
}
