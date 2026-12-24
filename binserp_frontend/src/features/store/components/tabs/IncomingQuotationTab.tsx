import React, { useState, useEffect, useMemo } from 'react';
import { FileText, Plus, Search, Calendar, User, Eye, CheckCircle2, Clock, Filter, ArrowRight, X, Building2, Printer, LayoutGrid, List, BarChart3, ShoppingCart, Award, Download, FileSpreadsheet, Trash2, IndianRupee } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiGet, apiPost, apiPut } from '@/src/lib/api';
import SearchableSelect from '../SearchableSelect';
import TablePaginationBar from '@/src/components/TablePaginationBar';
import { generateFrontendVendorQuotationPDF } from '@/src/utils/frontendPdfHelper';
import PoGenerationModal from '../modals/PoGenerationModal';
import MasterExcelImportModal from '../modals/MasterExcelImportModal';
import { downloadMasterExcelTemplate } from '@/src/utils/excelMasterHelper';
import { ItemNameAndDescription, formatItemSelectLabel, getItemDescription } from '@/src/utils/itemDisplayHelper';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { computeDualUomLinePricing, syncQuantities, switchRateUnit } from '@/src/utils/dualUomHelper';

interface IncomingQuotationTabProps {
    token: string | null;
    onError: (msg: string) => void;
    onSuccess: (msg: string) => void;
}

export default function IncomingQuotationTab({ token, onError, onSuccess }: IncomingQuotationTabProps) {
    const [loading, setLoading] = useState(true);
    const [quotations, setQuotations] = useState<any[]>([]);
    const [rfqs, setRfqs] = useState<any[]>([]);
    const [vendors, setVendors] = useState<any[]>([]);
    const [companyInfo, setCompanyInfo] = useState<any>(null);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('All');
    const [filterVendor, setFilterVendor] = useState<string>('All');
    const [showDashboard, setShowDashboard] = useState<boolean>(false);

    // PO Generation Modal State
    const [poModalQuote, setPoModalQuote] = useState<any | null>(null);
    const [poSubmitting, setPoSubmitting] = useState(false);

    // Create Modal State
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [selectedRfqId, setSelectedRfqId] = useState<string>('');
    const [newQuote, setNewQuote] = useState({
        quotationNumber: '',
        rfqId: '',
        rfqNumber: '',
        vendorId: '',
        vendorName: '',
        vendorAddress: '',
        vendorEmail: '',
        vendorPhone: '',
        date: new Date().toISOString().slice(0, 10),
        validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        termsAndConditions: '',
        items: [] as any[],
        subtotal: 0,
        totalTax: 0,
        grandTotal: 0
    });

    // View / Preview Modal State
    const [selectedQuote, setSelectedQuote] = useState<any | null>(null);

    const [rawMaterials, setRawMaterials] = useState<any[]>([]);
    const [boughtOuts, setBoughtOuts] = useState<any[]>([]);
    const [consumables, setConsumables] = useState<any[]>([]);

    const fetchData = async () => {
        if (!token) return;
        try {
            setLoading(true);
            const [quotRes, rfqRes, rmRes, boRes, conRes, venRes, compRes] = await Promise.all([
                apiGet('/api/purchase/quotation', token).catch(() => ({ data: [] })),
                apiGet('/api/purchase/rfq', token).catch(() => ({ data: [] })),
                apiGet('/api/store/raw-material', token).catch(() => []),
                apiGet('/api/store/bought-out', token).catch(() => []),
                apiGet('/api/store/consumable-item', token).catch(() => []),
                apiGet('/api/store/vendor', token).catch(() => []),
                apiGet('/api/store/company-info', token).catch(() => null)
            ]);

            const quotList = Array.isArray(quotRes?.data) ? quotRes.data : (Array.isArray(quotRes) ? quotRes : []);
            const rfqList = Array.isArray(rfqRes?.data) ? rfqRes.data : (Array.isArray(rfqRes?.rfqs) ? rfqRes.rfqs : (Array.isArray(rfqRes) ? rfqRes : []));
            const venList = Array.isArray(venRes?.vendors) ? venRes.vendors : (Array.isArray(venRes) ? venRes : []);

            setQuotations(quotList);
            setRfqs(rfqList);
            setRawMaterials(Array.isArray(rmRes) ? rmRes : (rmRes?.rawMaterials || []));
            setBoughtOuts(Array.isArray(boRes) ? boRes : (boRes?.boughtOuts || []));
            setConsumables(Array.isArray(conRes) ? conRes : (conRes?.consumables || conRes?.consumableItems || []));
            setVendors(venList);
            setCompanyInfo(compRes?.companyInfo || compRes);
        } catch (err: any) {
            console.error("Fetch quotations error:", err);
            onError(err.message || "Failed to fetch Vendor Quotations");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, [token]);

    const generateQuoteNo = () => {
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        return `VQ-${dateStr}-${randomNum}`;
    };

    const handleOpenCreateModal = () => {
        setSelectedRfqId('');
        setNewQuote({
            quotationNumber: generateQuoteNo(),
            rfqId: '',
            rfqNumber: '',
            vendorId: '',
            vendorName: '',
            vendorAddress: '',
            vendorEmail: '',
            vendorPhone: '',
            date: new Date().toISOString().slice(0, 10),
            validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
            termsAndConditions: '',
            items: [],
            subtotal: 0,
            totalTax: 0,
            grandTotal: 0
        });
        setIsCreateModalOpen(true);
    };

    // Auto-fetch materials & vendors when an Outward RFQ is selected
    const handleSelectRfq = (rfqId: string) => {
        setSelectedRfqId(rfqId);
        const selectedRfq = (Array.isArray(rfqs) ? rfqs : []).find((r: any) => r._id === rfqId);
        if (!selectedRfq) return;

        // Auto-detect and populate vendor details if assigned on RFQ
        let detectedVendorId = '';
        let detectedVendorName = selectedRfq.vendorName || '';
        let detectedVendorEmail = selectedRfq.vendorEmail || '';
        let detectedVendorPhone = selectedRfq.vendorPhone || '';
        let detectedVendorAddress = '';

        const v0 = Array.isArray(selectedRfq.vendorIds) && selectedRfq.vendorIds.length > 0 ? selectedRfq.vendorIds[0] : null;
        if (v0) {
            if (typeof v0 === 'object' && v0._id) {
                detectedVendorId = v0._id.toString();
                detectedVendorName = v0.name || detectedVendorName;
                detectedVendorEmail = v0.email || detectedVendorEmail;
                detectedVendorPhone = v0.phone || v0.contactNumber || detectedVendorPhone;
                detectedVendorAddress = v0.address || v0.billingAddress || '';
            } else if (typeof v0 === 'string') {
                detectedVendorId = v0;
                const matchedVen = (Array.isArray(vendors) ? vendors : []).find((v: any) => v._id === v0);
                if (matchedVen) {
                    detectedVendorName = matchedVen.name || detectedVendorName;
                    detectedVendorEmail = matchedVen.email || detectedVendorEmail;
                    detectedVendorPhone = matchedVen.phone || matchedVen.contactNumber || detectedVendorPhone;
                    detectedVendorAddress = matchedVen.address || matchedVen.billingAddress || '';
                }
            }
        } else if (detectedVendorName) {
            const matchedVen = (Array.isArray(vendors) ? vendors : []).find((v: any) => v.name?.trim().toLowerCase() === detectedVendorName.trim().toLowerCase());
            if (matchedVen) {
                detectedVendorId = matchedVen._id;
                detectedVendorAddress = matchedVen.address || matchedVen.billingAddress || '';
                detectedVendorEmail = matchedVen.email || detectedVendorEmail;
                detectedVendorPhone = matchedVen.phone || matchedVen.contactNumber || detectedVendorPhone;
            }
        }

        // Combine master items for fallback resolution
        const allMasters = [
            ...(Array.isArray(rawMaterials) ? rawMaterials.map(m => ({ ...m, _itemType: 'rm' })) : []),
            ...(Array.isArray(boughtOuts) ? boughtOuts.map(m => ({ ...m, _itemType: 'bo' })) : []),
            ...(Array.isArray(consumables) ? consumables.map(m => ({ ...m, _itemType: 'consumable' })) : [])
        ];

        const autoItems = (selectedRfq.items || []).map((it: any) => {
            const matIdStr = (typeof it.materialId === 'object' && it.materialId?._id)
                ? it.materialId._id.toString()
                : (it.materialId ? it.materialId.toString() : '');
            const foundMaster = matIdStr ? allMasters.find(m => (m._id || m.id)?.toString() === matIdStr) : null;

            const name = it.materialName || foundMaster?.name || (typeof it.materialId === 'object' ? it.materialId?.name : '') || 'Material Item';
            const desc = it.description || (foundMaster ? getItemDescription(foundMaster) : '') || (typeof it.materialId === 'object' ? getItemDescription(it.materialId) : '') || '';
            const itemType = it.itemType || foundMaster?._itemType || 'rm';
            const unit = it.unit || it.uom || foundMaster?.unit || foundMaster?.uom || (typeof foundMaster?.category === 'object' ? foundMaster?.category?.unit : '') || 'PCS';
            const qty = Number(it.quantity) || 1;
            const hasSecondaryUnit = Boolean(it.hasSecondaryUnit ?? foundMaster?.hasSecondaryUnit);
            const secondaryUnit = it.secondaryUnit || foundMaster?.secondaryUnit || '';
            const conversionFactor = Number(it.conversionFactor ?? foundMaster?.conversionFactor ?? 1);
            const secQty = hasSecondaryUnit
                ? (it.secondaryQuantity !== undefined && !isNaN(Number(it.secondaryQuantity)) && Number(it.secondaryQuantity) > 0
                    ? Number(it.secondaryQuantity)
                    : syncQuantities('quantity', qty, conversionFactor).secondaryQuantity)
                : undefined;
            const rateUnit = (it.rateUnit === 'secondary' && secondaryUnit) ? 'secondary' : 'primary';

            const rate = Number(it.targetPrice ?? it.unitPrice ?? foundMaster?.standardCost ?? foundMaster?.rate ?? 0);
            const taxPct = 18;

            const pricing = computeDualUomLinePricing({
                quantity: qty,
                unit,
                hasSecondaryUnit,
                secondaryUnit,
                conversionFactor,
                secondaryQuantity: secQty,
                rateUnit,
                rate,
            });

            const total = parseFloat((pricing.amount * (1 + taxPct / 100)).toFixed(2));

            return {
                fromRfq: true,
                materialId: matIdStr || (foundMaster ? (foundMaster._id || foundMaster.id)?.toString() : ''),
                materialName: name,
                description: desc,
                itemType,
                quantity: pricing.quantity,
                unit,
                hasSecondaryUnit,
                secondaryUnit,
                conversionFactor,
                secondaryQuantity: pricing.secondaryQuantity,
                rateUnit: pricing.rateUnit,
                primaryRate: pricing.primaryRate,
                secondaryRate: pricing.secondaryRate,
                unitPrice: pricing.rate,
                tax: taxPct,
                total,
                remarks: it.remarks || ''
            };
        });

        let sub = 0;
        let tax = 0;
        autoItems.forEach((it: any) => {
            const lineSub = it.rateUnit === 'secondary' && it.hasSecondaryUnit
                ? (Number(it.secondaryQuantity) || 0) * (Number(it.unitPrice) || 0)
                : (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
            const lineTax = lineSub * ((Number(it.tax) || 0) / 100);
            sub += lineSub;
            tax += lineTax;
        });

        setNewQuote(prev => ({
            ...prev,
            rfqId,
            rfqNumber: selectedRfq.rfqNumber || '',
            vendorId: detectedVendorId || prev.vendorId,
            vendorName: detectedVendorName || prev.vendorName,
            vendorAddress: detectedVendorAddress || prev.vendorAddress,
            vendorEmail: detectedVendorEmail || prev.vendorEmail,
            vendorPhone: detectedVendorPhone || prev.vendorPhone,
            items: autoItems,
            subtotal: sub,
            totalTax: tax,
            grandTotal: sub + tax
        }));
    };

    const handleSelectVendor = (vendorId: string) => {
        const selectedVen = (Array.isArray(vendors) ? vendors : []).find((v: any) => v._id === vendorId);
        if (!selectedVen) return;

        setNewQuote(prev => ({
            ...prev,
            vendorId,
            vendorName: selectedVen.name || '',
            vendorAddress: selectedVen.address || selectedVen.billingAddress || '',
            vendorEmail: selectedVen.email || '',
            vendorPhone: selectedVen.phone || selectedVen.contactNumber || '',
        }));
    };

    const handleAddQuoteItem = () => {
        setNewQuote(prev => ({
            ...prev,
            items: [...prev.items, {
                fromRfq: false,
                itemType: 'rm',
                materialId: '',
                materialName: '',
                description: '',
                quantity: 1,
                unit: 'PCS',
                hasSecondaryUnit: false,
                secondaryUnit: '',
                conversionFactor: 1,
                secondaryQuantity: 0,
                rateUnit: 'primary',
                primaryRate: 0,
                secondaryRate: 0,
                unitPrice: 0,
                tax: 18,
                total: 0,
                remarks: ''
            }]
        }));
    };

    const handleRemoveQuoteItem = (index: number) => {
        setNewQuote(prev => {
            const updated = prev.items.filter((_, i) => i !== index);
            let sub = 0;
            let tax = 0;
            updated.forEach((it: any) => {
                const lineSub = it.rateUnit === 'secondary' && it.hasSecondaryUnit
                    ? (Number(it.secondaryQuantity) || 0) * (Number(it.unitPrice) || 0)
                    : (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
                const lineTax = lineSub * ((Number(it.tax) || 0) / 100);
                sub += lineSub;
                tax += lineTax;
            });
            return {
                ...prev,
                items: updated,
                subtotal: sub,
                totalTax: tax,
                grandTotal: sub + tax
            };
        });
    };

    const handleItemTypeChange = (index: number, newType: string) => {
        const updatedItems = [...newQuote.items];
        updatedItems[index] = {
            ...updatedItems[index],
            itemType: newType,
            materialId: '',
            materialName: '',
            description: '',
            unit: 'PCS',
            hasSecondaryUnit: false,
            secondaryUnit: '',
            conversionFactor: 1,
            secondaryQuantity: 0,
            rateUnit: 'primary',
            primaryRate: 0,
            secondaryRate: 0,
            unitPrice: 0,
            total: 0
        };
        setNewQuote(prev => ({ ...prev, items: updatedItems }));
    };

    const handleItemMaterialSelect = (index: number, selectedId: string) => {
        const updatedItems = [...newQuote.items];
        const entryType = updatedItems[index].itemType || 'rm';
        let sourceList: any[] = rawMaterials;
        if (entryType === 'bo') sourceList = boughtOuts;
        else if (entryType === 'consumable') sourceList = consumables;

        const found = (Array.isArray(sourceList) ? sourceList : []).find((m: any) => (m._id || m.id)?.toString() === selectedId?.toString());
        const autoName = found?.name || found?.materialName || 'Material';
        const autoDesc = found ? getItemDescription(found) : '';
        const autoUnit = found?.unit || found?.uom || (typeof found?.category === 'object' ? found?.category?.unit : '') || 'PCS';
        const autoRate = updatedItems[index].unitPrice || Number(found?.standardCost || found?.rate || 0);

        const hasSec = Boolean(found?.hasSecondaryUnit);
        const secUnit = found?.secondaryUnit || '';
        const convFactor = Number(found?.conversionFactor) || 1;
        const qty = Number(updatedItems[index].quantity) || 1;
        const secQty = hasSec && convFactor > 0 ? Number((qty / convFactor).toFixed(4)) : (Number(updatedItems[index].secondaryQuantity) || 0);
        const rateUnit = (updatedItems[index].rateUnit === 'secondary' && hasSec) ? 'secondary' : 'primary';
        const taxPct = Number(updatedItems[index].tax) || 18;

        const lineSub = rateUnit === 'secondary' && hasSec ? (secQty * autoRate) : (qty * autoRate);
        const lineTotal = lineSub * (1 + taxPct / 100);

        const primaryRate = rateUnit === 'secondary' && hasSec
            ? (qty > 0 ? Number((lineSub / qty).toFixed(4)) : (convFactor > 0 ? Number((autoRate / convFactor).toFixed(4)) : autoRate))
            : autoRate;
        const secondaryRate = rateUnit === 'secondary' && hasSec
            ? autoRate
            : (secQty > 0 ? Number((lineSub / secQty).toFixed(4)) : Number((autoRate * convFactor).toFixed(4)));

        updatedItems[index] = {
            ...updatedItems[index],
            materialId: selectedId,
            materialName: autoName,
            description: autoDesc,
            unit: autoUnit,
            hasSecondaryUnit: hasSec,
            secondaryUnit: secUnit,
            conversionFactor: convFactor,
            secondaryQuantity: secQty,
            rateUnit,
            primaryRate,
            secondaryRate,
            unitPrice: autoRate,
            total: lineTotal
        };

        let sub = 0;
        let tax = 0;
        updatedItems.forEach((it: any) => {
            const lSub = it.rateUnit === 'secondary' && it.hasSecondaryUnit
                ? (Number(it.secondaryQuantity) || 0) * (Number(it.unitPrice) || 0)
                : (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0);
            const lTax = lSub * ((Number(it.tax) || 0) / 100);
            sub += lSub;
            tax += lTax;
        });

        setNewQuote(prev => ({
            ...prev,
            items: updatedItems,
            subtotal: sub,
            totalTax: tax,
            grandTotal: sub + tax
        }));
    };

    const handleItemPriceChange = (index: number, field: string, value: any) => {
        const updatedItems = [...newQuote.items];
        const curItem = { ...updatedItems[index] };
        const conv = Number(curItem.conversionFactor) || 1;
        const hasSec = Boolean(curItem.hasSecondaryUnit);

        if (field === 'rateUnit') {
            const targetUnit = (value === 'secondary' && hasSec) ? 'secondary' : 'primary';
            curItem.rateUnit = targetUnit;
            curItem.unitPrice = switchRateUnit(
                targetUnit,
                Number(curItem.unitPrice) || 0,
                curItem.primaryRate,
                curItem.secondaryRate,
                conv
            );
        } else if (field === 'quantity') {
            const synced = syncQuantities('quantity', parseFloat(value) || 0, conv);
            curItem.quantity = synced.quantity;
            if (hasSec) {
                curItem.secondaryQuantity = synced.secondaryQuantity;
            }
        } else if (field === 'secondaryQuantity') {
            const synced = syncQuantities('secondaryQuantity', parseFloat(value) || 0, conv);
            curItem.secondaryQuantity = synced.secondaryQuantity;
            if (hasSec) {
                curItem.quantity = synced.quantity;
            }
        } else if (field === 'unitPrice' || field === 'tax') {
            curItem[field] = parseFloat(value) || 0;
        } else {
            curItem[field] = value;
        }

        const pricing = computeDualUomLinePricing({
            quantity: Number(curItem.quantity) || 0,
            unit: curItem.unit || 'PCS',
            hasSecondaryUnit: hasSec,
            secondaryUnit: curItem.secondaryUnit || '',
            conversionFactor: conv,
            secondaryQuantity: hasSec ? Number(curItem.secondaryQuantity) : undefined,
            rateUnit: curItem.rateUnit,
            rate: Number(curItem.unitPrice) || 0,
        });

        const taxPct = Number(curItem.tax) || 0;
        curItem.quantity = pricing.quantity;
        curItem.secondaryQuantity = pricing.secondaryQuantity;
        curItem.rateUnit = pricing.rateUnit;
        curItem.primaryRate = pricing.primaryRate;
        curItem.secondaryRate = pricing.secondaryRate;
        curItem.unitPrice = pricing.rate;
        curItem.total = parseFloat((pricing.amount * (1 + taxPct / 100)).toFixed(2));

        updatedItems[index] = curItem;

        let sub = 0;
        let tax = 0;
        updatedItems.forEach((it: any) => {
            const lPricing = computeDualUomLinePricing({
                quantity: Number(it.quantity) || 0,
                unit: it.unit || 'PCS',
                hasSecondaryUnit: Boolean(it.hasSecondaryUnit),
                secondaryUnit: it.secondaryUnit || '',
                conversionFactor: Number(it.conversionFactor) || 1,
                secondaryQuantity: it.hasSecondaryUnit ? Number(it.secondaryQuantity) : undefined,
                rateUnit: it.rateUnit,
                rate: Number(it.unitPrice) || 0,
            });
            const lTax = lPricing.amount * ((Number(it.tax) || 0) / 100);
            sub += lPricing.amount;
            tax += lTax;
        });

        setNewQuote(prev => ({
            ...prev,
            items: updatedItems,
            subtotal: parseFloat(sub.toFixed(2)),
            totalTax: parseFloat(tax.toFixed(2)),
            grandTotal: parseFloat((sub + tax).toFixed(2))
        }));
    };

    const handleCreateQuoteSubmit = async () => {
        if (!newQuote.vendorName) {
            onError("Please select a vendor for the incoming quotation");
            return;
        }

        setSubmitting(true);
        try {
            const payload = {
                ...newQuote,
                rfq: newQuote.rfqId || undefined,
                vendor: newQuote.vendorId || undefined
            };
            await apiPost('/api/purchase/quotation', payload, token);
            onSuccess("Inward Vendor Quotation logged successfully");
            setIsCreateModalOpen(false);
            fetchData();
        } catch (err: any) {
            onError(err.message || "Failed to log inward vendor quotation");
        } finally {
            setSubmitting(false);
        }
    };

    const handleOpenPoModal = (quote: any) => {
        setPoModalQuote(quote);
    };

    const handlePoModalSubmit = async (poPayload: any) => {
        if (!poModalQuote) return;
        setPoSubmitting(true);
        try {
            // 1. Mark Quotation as Approved
            await apiPut(`/api/purchase/quotation/${poModalQuote._id}`, { status: 'Approved' }, token);

            // 2. Create Outward Purchase Order (PO)
            await apiPost('/api/purchase/po', poPayload, token);

            onSuccess(`Outward PO ${poPayload.poNumber} created successfully for quotation ${poModalQuote.quotationNumber} and listed under Outward PO.`);
            setPoModalQuote(null);
            fetchData();
        } catch (err: any) {
            console.error("PO Generation submit error:", err);
            onError(err.message || "Failed to generate Outward PO");
        } finally {
            setPoSubmitting(false);
        }
    };

    const handlePrintQuotePdf = (quote: any) => {
        generateFrontendVendorQuotationPDF({
            quotation: quote,
            vendor: quote.vendor,
            companyInfo
        });
    };

    // Calculate L1 / L2 Bid Rank map for all quotations sharing the same RFQ
    const rfqRankMap = useMemo(() => {
        const groups: { [rfqKey: string]: any[] } = {};

        (Array.isArray(quotations) ? quotations : []).forEach((q: any) => {
            const key = (q.rfqNumber || q.rfq?._id || q.rfq || 'direct').toString();
            if (!groups[key]) groups[key] = [];
            groups[key].push(q);
        });

        const map = new Map<string, { rank: string; l1Total: number; totalQuotes: number }>();

        Object.keys(groups).forEach(key => {
            const sorted = [...groups[key]].sort((a: any, b: any) =>
                (Number(a.grandTotal || a.subtotal) || 0) - (Number(b.grandTotal || b.subtotal) || 0)
            );
            const l1Total = Number(sorted[0]?.grandTotal || sorted[0]?.subtotal) || 0;
            sorted.forEach((q: any, idx: number) => {
                const qId = (q._id || q.id || q.quotationNumber)?.toString();
                if (qId) {
                    map.set(qId, {
                        rank: `L${idx + 1}`,
                        l1Total,
                        totalQuotes: sorted.length
                    });
                }
            });
        });

        return map;
    }, [quotations]);

    const filteredQuotations = useMemo(() => {
        return (Array.isArray(quotations) ? quotations : []).filter((q: any) => {
            const term = searchTerm?.trim() || "";
            const matchSearch =
                !term ||
                isSpaceFreeMatch(q.quotationNumber, term) ||
                isSpaceFreeMatch(q.rfqNumber, term) ||
                isSpaceFreeMatch(q.vendorName, term) ||
                (q.items && q.items.some((it: any) =>
                    isSpaceFreeMatch(it.materialName, term) ||
                    isSpaceFreeMatch(it.materialDescription || it.description, term)
                ));

            const matchStatus = filterStatus === 'All' || q.status === filterStatus;

            let matchVendor = true;
            if (filterVendor !== 'All') {
                const vId = typeof q.vendor === 'string' ? q.vendor : (q.vendor?._id || q.vendorId);
                matchVendor = vId?.toString() === filterVendor?.toString() || q.vendorName?.toLowerCase().includes(filterVendor.toLowerCase());
            }

            return matchSearch && matchStatus && matchVendor;
        });
    }, [quotations, searchTerm, filterStatus, filterVendor]);

    // 50-Row Default Pagination for Inward Quotations
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(50);
    const totalPages = Math.max(1, Math.ceil(filteredQuotations.length / pageSize));
    useEffect(() => {
        setCurrentPage(1);
    }, [searchTerm, filterStatus, filterVendor, pageSize]);
    useEffect(() => {
        if (currentPage > totalPages) setCurrentPage(1);
    }, [filteredQuotations.length, totalPages, currentPage]);

    // Lazy KPI metrics for Inward Vendor Quotations (calculated only when KPIs panel is open)
    const quoteMetrics = useMemo(() => {
        if (!showDashboard) return null;
        let totalActual = 0;
        let totalTax = 0;
        let totalWithTax = 0;
        let approvedActual = 0;
        let approvedTax = 0;
        let approvedWithTax = 0;
        let pendingCount = 0;
        let approvedCount = 0;
        let rejectedCount = 0;
        const distinctVendors = new Set<string>();

        filteredQuotations.forEach((q: any) => {
            const sub = Number(q.subtotal || 0);
            const tax = Number(q.totalTax ?? q.taxAmount ?? 0);
            const grand = Number(q.grandTotal || (sub + tax));
            const actual = sub > 0 ? sub : Math.max(0, grand - tax);

            totalActual += actual;
            totalTax += tax;
            totalWithTax += grand;

            if (q.status === 'Approved' || q.status === 'PO Generated' || q.status === 'Converted') {
                approvedCount++;
                approvedActual += actual;
                approvedTax += tax;
                approvedWithTax += grand;
            } else if (q.status === 'Rejected') {
                rejectedCount++;
            } else {
                pendingCount++;
            }

            const vKey = (typeof q.vendor === 'string' ? q.vendor : (q.vendor?._id || q.vendorName || '')).toString();
            if (vKey) distinctVendors.add(vKey);
        });

        const round2 = (n: number) => Math.round(n * 100) / 100;
        return {
            totalCount: filteredQuotations.length,
            totalActual: round2(totalActual),
            totalTax: round2(totalTax),
            totalWithTax: round2(totalWithTax),
            approvedActual: round2(approvedActual),
            approvedTax: round2(approvedTax),
            approvedWithTax: round2(approvedWithTax),
            pendingCount,
            approvedCount,
            rejectedCount,
            vendorCount: distinctVendors.size,
        };
    }, [showDashboard, filteredQuotations]);

    return (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden animate-in fade-in duration-300">

            {/* Collapsible KPI Summary Cards (Actual on Top + Taxes & With Taxes Below) */}
            {showDashboard && quoteMetrics && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
                    {/* 1. Total Quoted Value */}
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block truncate">
                                    Total Quoted Value
                                </span>
                                <div className="text-lg font-black text-cyan-600 dark:text-cyan-400 mt-0.5 font-mono truncate">
                                    ₹{quoteMetrics.totalActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                                <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                                    Actual (Excl. Tax) • {quoteMetrics.totalCount} Quotes
                                </span>
                            </div>
                            <span className="p-2 rounded-xl bg-cyan-50 dark:bg-cyan-950/60 text-cyan-600 dark:text-cyan-400 shrink-0">
                                <IndianRupee size={16} />
                            </span>
                        </div>
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
                            <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                                    ₹{quoteMetrics.totalTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                            <div className="bg-cyan-50/70 dark:bg-cyan-950/40 px-2 py-1 rounded-lg">
                                <span className="text-cyan-600 dark:text-cyan-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                <span className="font-mono font-bold text-cyan-700 dark:text-cyan-300">
                                    ₹{quoteMetrics.totalWithTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* 2. Approved / Converted Value */}
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex flex-col justify-between gap-2">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block truncate">
                                    Approved Value
                                </span>
                                <div className="text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5 font-mono truncate">
                                    ₹{quoteMetrics.approvedActual.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                                <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                                    Actual (Excl. Tax) • {quoteMetrics.approvedCount} Approved
                                </span>
                            </div>
                            <span className="p-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 shrink-0">
                                <CheckCircle2 size={16} />
                            </span>
                        </div>
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-1.5 text-[10.5px]">
                            <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                                    ₹{quoteMetrics.approvedTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                            <div className="bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">
                                    ₹{quoteMetrics.approvedWithTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* 3. Status Pipeline */}
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex items-center justify-between">
                        <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block truncate">
                                Approval Pipeline
                            </span>
                            <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                                <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800">
                                    Pending: {quoteMetrics.pendingCount}
                                </span>
                                <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                                    Appr: {quoteMetrics.approvedCount}
                                </span>
                                <span className="px-2 py-0.5 rounded-md text-[10.5px] font-bold bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800">
                                    Rej: {quoteMetrics.rejectedCount}
                                </span>
                            </div>
                            <span className="text-[10px] text-slate-400 block mt-1.5 font-medium">
                                Total in filter: {quoteMetrics.totalCount}
                            </span>
                        </div>
                        <span className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 shrink-0">
                            <Clock size={16} />
                        </span>
                    </div>

                    {/* 4. Participating Vendors */}
                    <div className="bg-white dark:bg-slate-900 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-2xs flex items-center justify-between">
                        <div className="min-w-0">
                            <span className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block truncate">
                                Vendors Quoted
                            </span>
                            <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-1 font-mono">
                                {quoteMetrics.vendorCount}
                            </div>
                            <span className="text-[10px] text-slate-400 block mt-0.5 font-medium">
                                Across {quoteMetrics.totalCount} bid{quoteMetrics.totalCount === 1 ? '' : 's'}
                            </span>
                        </div>
                        <span className="p-2 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 shrink-0">
                            <Building2 size={16} />
                        </span>
                    </div>
                </div>
            )}

            {/* Search, Filter & Action Toolbar */}
            <div className="bg-white dark:bg-slate-900 p-3 sm:p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col xl:flex-row justify-between items-stretch xl:items-center gap-3">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 min-w-0">
                    <div className="relative flex-1 min-w-[200px]">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                        <input
                            type="text"
                            placeholder="Search Quote #, RFQ #, or Vendor..."
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            className="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500/20 bg-slate-50/50 dark:bg-slate-800/50"
                        />
                    </div>

                    {/* Vendor Filter Dropdown */}
                    <div className="flex items-center gap-2 shrink-0">
                        <label className="text-xs font-bold text-slate-500 dark:text-slate-400 whitespace-nowrap">Vendor:</label>
                        <select
                            value={filterVendor}
                            onChange={(e) => setFilterVendor(e.target.value)}
                            className="w-full sm:w-auto px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 outline-none cursor-pointer focus:ring-2 focus:ring-cyan-500/20 max-w-[220px] truncate"
                        >
                            <option value="All">All Vendors</option>
                            {(Array.isArray(vendors) ? vendors : []).map((v: any) => (
                                <option key={v._id || v.id} value={(v._id || v.id)?.toString()}>
                                    {v.name || v.companyName} {v.code ? `(${v.code})` : ''}
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Right Side: Status Filter + Log Inward Quote Button */}
                <div className="flex flex-wrap sm:flex-nowrap items-center justify-between sm:justify-end gap-2 shrink-0">
                    <div className="flex bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold overflow-x-auto no-scrollbar max-w-full shrink-0">
                        {['All', 'Pending Approval', 'Approved', 'Rejected'].map(status => (
                            <button
                                key={status}
                                onClick={() => setFilterStatus(status)}
                                className={`px-3 py-1.5 rounded-lg whitespace-nowrap transition-all cursor-pointer ${filterStatus === status ? 'bg-white dark:bg-slate-900 text-cyan-600 shadow-sm font-bold' : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'}`}
                            >
                                {status}
                            </button>
                        ))}
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowDashboard((prev) => !prev)}
                        title={showDashboard ? "Hide KPI Dashboard" : "Show KPI Dashboard"}
                        className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                            showDashboard
                                ? 'bg-cyan-50 border-cyan-200 text-cyan-700 dark:bg-cyan-950/60 dark:border-cyan-800 dark:text-cyan-300'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                        }`}
                    >
                        <BarChart3 size={14} />
                        <span>{showDashboard ? 'Hide' : 'KPIs'}</span>
                    </button>

                    <button
                        onClick={handleOpenCreateModal}
                        className="px-4 py-2 bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                        <Plus size={15} /> Log Inward Quote
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="flex justify-center p-16 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-cyan-600"></div>
                </div>
            ) : filteredQuotations.length === 0 ? (
                <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                    <FileText className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                    <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">No Inward Vendor Quotations Found</h3>
                    <p className="text-xs text-slate-500 mt-1">Select an Outward RFQ and log vendor quoted rates to auto-compare bids.</p>
                </div>
            ) : (
                /* Table & Mobile Cards Views */
                <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                    {/* Desktop Table View - Single Scrollable List with Sticky Column & Row Headers */}
                    <div className="hidden md:block flex-1 min-h-0 overflow-auto">
                        <table className="w-full text-sm text-left border-collapse relative">
                            <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 shadow-2xs text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                                <tr className="bg-slate-100 dark:bg-slate-800">
                                    <th className="px-5 py-3.5 sticky top-0 left-0 z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200/80 dark:border-slate-700/80">Quotation #</th>
                                    <th className="px-5 py-3.5 bg-slate-100 dark:bg-slate-800">Linked RFQ #</th>
                                    <th className="px-5 py-3.5 bg-slate-100 dark:bg-slate-800">Vendor Name</th>
                                    <th className="px-5 py-3.5 text-center bg-slate-100 dark:bg-slate-800">Date</th>
                                    <th className="px-5 py-3.5 text-center bg-slate-100 dark:bg-slate-800">Bid Rank</th>
                                    <th className="px-5 py-3.5 text-right bg-slate-100 dark:bg-slate-800">Grand Total</th>
                                    <th className="px-5 py-3.5 text-center bg-slate-100 dark:bg-slate-800">Status</th>
                                    <th className="px-5 py-3.5 text-right bg-slate-100 dark:bg-slate-800">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {filteredQuotations.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((q) => {
                                    const qId = (q._id || q.id || q.quotationNumber)?.toString();
                                    const rankInfo = rfqRankMap.get(qId) || { rank: 'L1', l1Total: Number(q.grandTotal || q.subtotal || 0), totalQuotes: 1 };
                                    const isL1 = rankInfo.rank === 'L1';
                                    const isL2 = rankInfo.rank === 'L2';

                                    return (
                                        <tr key={q._id || q.quotationNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors">
                                            <td className="px-5 py-4 font-mono font-bold text-cyan-600 dark:text-cyan-400 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                                                {q.quotationNumber}
                                            </td>

                                            <td className="px-5 py-4 font-mono text-slate-700 dark:text-slate-300 font-bold">
                                                {q.rfqNumber || 'Direct'}
                                            </td>

                                            <td className="px-5 py-4 font-bold text-slate-800 dark:text-slate-200">
                                                {q.vendorName}
                                            </td>

                                            <td className="px-5 py-4 text-center font-semibold text-slate-600 dark:text-slate-400 text-xs">
                                                {new Date(q.date || q.createdAt || Date.now()).toLocaleDateString('en-GB')}
                                            </td>

                                            <td className="px-5 py-4 text-center">
                                                {isL1 ? (
                                                    <span className="px-2.5 py-1 bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 rounded-full font-black text-xs inline-flex items-center gap-1 shadow-sm">
                                                        <Award size={13} className="text-emerald-600" /> L1 (Lowest)
                                                    </span>
                                                ) : isL2 ? (
                                                    <span className="px-2.5 py-1 bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded-full font-extrabold text-xs inline-flex items-center gap-1">
                                                        L2 (2nd Lowest)
                                                    </span>
                                                ) : (
                                                    <span className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded-full font-bold text-xs">
                                                        {rankInfo.rank}
                                                    </span>
                                                )}
                                            </td>

                                            <td className="px-5 py-4 text-right font-extrabold text-cyan-600 dark:text-cyan-400 font-mono text-sm">
                                                ₹{Number(q.grandTotal || q.subtotal || 0).toLocaleString()}
                                            </td>

                                            <td className="px-5 py-4 text-center">
                                                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${q.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                                    }`}>
                                                    {q.status || 'Pending'}
                                                </span>
                                            </td>

                                            <td className="px-5 py-4 text-right space-x-1.5">
                                                <button
                                                    onClick={() => setSelectedQuote(q)}
                                                    title="Preview Quotation Details & L1/L2 Rate Comparison"
                                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1"
                                                >
                                                    <Eye size={13} /> View
                                                </button>

                                                <button
                                                    onClick={() => handlePrintQuotePdf(q)}
                                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1"
                                                >
                                                    <Printer size={13} /> PDF
                                                </button>

                                                <button
                                                    onClick={() => handleOpenPoModal(q)}
                                                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition-all shadow-md shadow-emerald-600/20 inline-flex items-center gap-1.5"
                                                >
                                                    <ShoppingCart size={13} /> {q.status === 'Approved' ? 'Re-Gen PO' : 'Generate PO'}
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Cards View */}
                    <div className="block md:hidden flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-gray-50/50 dark:bg-slate-900/40">
                        {filteredQuotations.slice((currentPage - 1) * pageSize, currentPage * pageSize).map((q) => {
                            const qId = (q._id || q.id || q.quotationNumber)?.toString();
                            const rankInfo = rfqRankMap.get(qId) || { rank: 'L1', l1Total: Number(q.grandTotal || q.subtotal || 0), totalQuotes: 1 };
                            const isL1 = rankInfo.rank === 'L1';
                            const isL2 = rankInfo.rank === 'L2';

                            return (
                                <div key={q._id || q.quotationNumber} className="bg-white dark:bg-slate-900 rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
                                    <div className="flex justify-between items-start">
                                        <div>
                                            <span onClick={() => setSelectedQuote(q)} className="text-xs font-mono font-extrabold text-cyan-600 dark:text-cyan-400 cursor-pointer block">
                                                {q.quotationNumber}
                                            </span>
                                            <h4 className="font-bold text-slate-800 dark:text-slate-200 text-sm mt-0.5">{q.vendorName}</h4>
                                            <div className="text-[11px] text-slate-400">
                                                {new Date(q.date || q.createdAt || Date.now()).toLocaleDateString('en-GB')}
                                            </div>
                                        </div>

                                        <div className="flex flex-col items-end gap-1">
                                            {isL1 ? (
                                                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 rounded-full font-black text-[10px]">
                                                    L1 (Lowest)
                                                </span>
                                            ) : isL2 ? (
                                                <span className="px-2 py-0.5 bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 rounded-full font-bold text-[10px]">
                                                    L2 (2nd Lowest)
                                                </span>
                                            ) : null}
                                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${q.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                                }`}>
                                                {q.status || 'Pending'}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="bg-slate-50 dark:bg-slate-800/60 p-2.5 rounded-xl text-xs space-y-1.5 border border-slate-100 dark:border-slate-800">
                                        <div className="flex justify-between">
                                            <span className="text-slate-500 font-semibold">Linked RFQ:</span>
                                            <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                                                {q.rfqNumber || 'Direct'}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center pt-1 border-t border-slate-200/60 dark:border-slate-700/60">
                                            <span className="font-bold text-slate-700 dark:text-slate-300">Grand Total:</span>
                                            <span className="font-extrabold text-cyan-600 dark:text-cyan-400 font-mono text-sm">
                                                ₹{Number(q.grandTotal || q.subtotal || 0).toLocaleString()}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-1.5 pt-1">
                                        <button
                                            onClick={() => setSelectedQuote(q)}
                                            className="flex-1 py-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl flex items-center justify-center gap-1"
                                        >
                                            <Eye size={14} /> View
                                        </button>
                                        <button
                                            onClick={() => handlePrintQuotePdf(q)}
                                            className="p-2 text-xs font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 rounded-xl flex items-center justify-center"
                                            title="PDF"
                                        >
                                            <Printer size={15} />
                                        </button>
                                        <button
                                            onClick={() => handleOpenPoModal(q)}
                                            className="flex-1 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center justify-center gap-1 shadow-sm"
                                        >
                                            <ShoppingCart size={14} /> {q.status === 'Approved' ? 'Re-Gen PO' : 'Gen PO'}
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* 50-Row Default Pagination Bar */}
                    <TablePaginationBar
                        currentPage={currentPage}
                        pageSize={pageSize}
                        totalItems={filteredQuotations.length}
                        onPageChange={setCurrentPage}
                        onPageSizeChange={(size) => {
                            setPageSize(size);
                            setCurrentPage(1);
                        }}
                        itemLabel="quotations"
                    />
                </div>
            )}

            {/* Preview Quotation & Multi-Vendor Bid Evaluation Modal */}
            {selectedQuote && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-[95vw] xl:max-w-6xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[94vh]">

                        {/* Header Banner */}
                        <div className="p-6 bg-gradient-to-r from-slate-900 via-cyan-950 to-slate-900 text-white flex justify-between items-center flex-shrink-0 border-b border-cyan-900">
                            <div className="flex items-center gap-3">
                                <div className="w-11 h-11 bg-cyan-900/80 rounded-2xl flex items-center justify-center border border-cyan-700 text-cyan-300 shadow-inner">
                                    <FileText size={22} />
                                </div>
                                <div>
                                    <h2 className="text-lg font-extrabold tracking-tight flex items-center gap-2">
                                        Vendor Bid Comparison: <span className="font-mono text-cyan-300">{selectedQuote.rfqNumber || selectedQuote.quotationNumber}</span>
                                    </h2>
                                    <p className="text-xs text-cyan-300/80 mt-0.5">
                                        Evaluating all vendor rate quotes logged for RFQ #{selectedQuote.rfqNumber || 'Direct'}. Select any vendor to generate an Outward PO.
                                    </p>
                                </div>
                            </div>
                            <button onClick={() => setSelectedQuote(null)} className="w-8 h-8 rounded-full bg-cyan-900/80 hover:bg-cyan-800 flex items-center justify-center text-white transition-colors">
                                <X size={18} />
                            </button>
                        </div>

                        {/* Modal Body: Multi-Vendor Bid Cards */}
                        <div className="p-6 overflow-y-auto flex-1 space-y-6 text-sm">
                            {(() => {
                                const targetKey = selectedQuote.rfqNumber || (typeof selectedQuote.rfq === 'string' ? selectedQuote.rfq : selectedQuote.rfq?._id);

                                const rfqBids = (Array.isArray(quotations) ? quotations : []).filter((q: any) => {
                                    if (!targetKey) return q._id === selectedQuote._id;
                                    const curKey = q.rfqNumber || (typeof q.rfq === 'string' ? q.rfq : q.rfq?._id);
                                    return curKey?.toString() === targetKey?.toString();
                                }).sort((a: any, b: any) => (Number(a.grandTotal || a.subtotal) || 0) - (Number(b.grandTotal || b.subtotal) || 0));

                                const displayBids = rfqBids.length > 0 ? rfqBids : [selectedQuote];
                                const l1Total = Number(displayBids[0]?.grandTotal || displayBids[0]?.subtotal) || 0;

                                return (
                                    <div className="space-y-6">
                                        <div className="flex justify-between items-center bg-cyan-50 dark:bg-cyan-950/40 p-4 rounded-2xl border border-cyan-200 dark:border-cyan-800">
                                            <div className="flex items-center gap-2">
                                                <Award className="text-emerald-600" size={20} />
                                                <span className="text-xs font-extrabold text-cyan-900 dark:text-cyan-200">
                                                    {displayBids.length} Vendor Quote(s) Submitted for RFQ #{selectedQuote.rfqNumber || 'Direct'}
                                                </span>
                                            </div>
                                            <span className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950 px-3 py-1 rounded-xl">
                                                Lowest Bid (L1): ₹{l1Total.toLocaleString()}
                                            </span>
                                        </div>

                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                            {displayBids.map((quote: any, rankIdx: number) => {
                                                const rank = `L${rankIdx + 1}`;
                                                const isL1 = rankIdx === 0;
                                                const isL2 = rankIdx === 1;
                                                const quoteTotal = Number(quote.grandTotal || quote.subtotal) || 0;
                                                const diffFromL1 = quoteTotal - l1Total;

                                                return (
                                                    <div
                                                        key={quote._id || quote.quotationNumber}
                                                        className={`rounded-3xl border p-5 shadow-sm transition-all flex flex-col justify-between space-y-4 ${isL1
                                                                ? 'bg-emerald-50/50 border-emerald-300 dark:bg-emerald-950/40 dark:border-emerald-800 ring-2 ring-emerald-500/20'
                                                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                                                            }`}
                                                    >
                                                        {/* Vendor & Rank Header */}
                                                        <div className="space-y-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                                                            <div className="flex justify-between items-start">
                                                                <div>
                                                                    <div className="flex items-center gap-2">
                                                                        {isL1 ? (
                                                                            <span className="px-2.5 py-1 bg-emerald-600 text-white rounded-xl font-black text-xs inline-flex items-center gap-1 shadow-sm">
                                                                                <Award size={13} /> L1 (Lowest Bid)
                                                                            </span>
                                                                        ) : isL2 ? (
                                                                            <span className="px-2.5 py-1 bg-amber-600 text-white rounded-xl font-extrabold text-xs inline-flex items-center gap-1">
                                                                                L2 (2nd Lowest)
                                                                            </span>
                                                                        ) : (
                                                                            <span className="px-2.5 py-1 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-xl font-bold text-xs">
                                                                                {rank}
                                                                            </span>
                                                                        )}

                                                                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${quote.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                                                                            }`}>
                                                                            {quote.status || 'Pending'}
                                                                        </span>
                                                                    </div>

                                                                    <h3 className="font-extrabold text-slate-900 dark:text-white text-base mt-2">
                                                                        {quote.vendorName}
                                                                    </h3>
                                                                    <span className="text-[10px] font-mono text-slate-400 block">
                                                                        Quote #: {quote.quotationNumber}
                                                                    </span>
                                                                </div>

                                                                <div className="text-right font-mono">
                                                                    <div className="text-lg font-black text-cyan-600 dark:text-cyan-400">
                                                                        ₹{quoteTotal.toLocaleString()}
                                                                    </div>
                                                                    {!isL1 && diffFromL1 > 0 && (
                                                                        <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 block">
                                                                            +₹{diffFromL1.toLocaleString()} vs L1
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>

                                                            {/* Vendor Brief */}
                                                            <div className="text-xs text-slate-500 dark:text-slate-400 space-y-0.5 pt-1">
                                                                {quote.vendorAddress && <div>📍 {quote.vendorAddress}</div>}
                                                                {quote.vendorPhone && <div>📞 {quote.vendorPhone}</div>}
                                                            </div>
                                                        </div>

                                                        {/* Items Table */}
                                                        <div className="space-y-1.5 flex-1">
                                                            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                                                                Quoted Item Rates ({(quote.items || []).length} items)
                                                            </div>
                                                            <div className="bg-slate-50 dark:bg-slate-800/60 rounded-2xl p-3 border border-slate-100 dark:border-slate-800 space-y-1.5 max-h-48 overflow-y-auto">
                                                                {(quote.items || []).map((it: any, idx: number) => (
                                                                    <div key={idx} className="flex justify-between items-center text-xs py-1.5 border-b border-slate-100 dark:border-slate-800/60 last:border-0">
                                                                        <div className="truncate max-w-[190px]">
                                                                            <ItemNameAndDescription
                                                                                name={it.materialName || 'Material'}
                                                                                description={it.description}
                                                                                nameClassName="font-bold text-slate-800 dark:text-slate-200 text-xs truncate block"
                                                                                descClassName="text-[10px] text-slate-500 dark:text-slate-400 italic truncate block"
                                                                            />
                                                                            <div className="text-[10px] text-slate-400 mt-0.5">
                                                                                Qty: <span className="font-semibold text-slate-700 dark:text-slate-300">{it.quantity} {it.unit || 'PCS'}</span>
                                                                                {it.hasSecondaryUnit && it.secondaryQuantity ? (
                                                                                    <span className="text-cyan-600 dark:text-cyan-400 ml-1">({it.secondaryQuantity} {it.secondaryUnit})</span>
                                                                                ) : null}
                                                                            </div>
                                                                        </div>
                                                                        <div className="text-right shrink-0 ml-2">
                                                                            <div className="font-bold text-slate-900 dark:text-white font-mono">
                                                                                ₹{Number(it.unitPrice || 0).toLocaleString()} <span className="text-[10px] text-slate-400">/{it.rateUnit === 'secondary' && it.secondaryUnit ? it.secondaryUnit : (it.unit || 'PCS')}</span>
                                                                            </div>
                                                                            {it.hasSecondaryUnit && (
                                                                                <div className="text-[9.5px] text-slate-500 font-mono">
                                                                                    {it.rateUnit === 'secondary' && it.primaryRate
                                                                                        ? `(~₹${Number(it.primaryRate).toFixed(2)}/${it.unit || 'PCS'})`
                                                                                        : it.secondaryRate
                                                                                            ? `(~₹${Number(it.secondaryRate).toFixed(2)}/${it.secondaryUnit})`
                                                                                            : null
                                                                                    }
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        </div>

                                                        {/* Actions Per Vendor Card */}
                                                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between items-center gap-2">
                                                            <button
                                                                onClick={() => handlePrintQuotePdf(quote)}
                                                                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1"
                                                            >
                                                                <Printer size={14} /> PDF
                                                            </button>

                                                            <button
                                                                onClick={() => {
                                                                    setSelectedQuote(null);
                                                                    handleOpenPoModal(quote);
                                                                }}
                                                                className={`px-4 py-2 text-white text-xs font-extrabold rounded-xl transition-all shadow-md inline-flex items-center gap-1.5 ${isL1
                                                                        ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/30 ring-2 ring-emerald-400/40'
                                                                        : 'bg-cyan-600 hover:bg-cyan-700 shadow-cyan-600/20'
                                                                    }`}
                                                            >
                                                                <ShoppingCart size={15} /> Generate PO for {quote.vendorName.split(' ')[0]}
                                                            </button>
                                                        </div>

                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                );
                            })()}
                        </div>

                        {/* Modal Footer */}
                        <div className="p-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex justify-end flex-shrink-0">
                            <button
                                onClick={() => setSelectedQuote(null)}
                                className="px-5 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 font-bold text-xs hover:bg-slate-100"
                            >
                                Close Comparison View
                            </button>
                        </div>

                    </div>
                </div>
            )}

            {/* Create Inward Quotation Modal */}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl w-full max-w-[96vw] lg:max-w-6xl xl:max-w-7xl overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[94vh]">

                        <div className="p-6 bg-cyan-950 text-white flex justify-between items-center flex-shrink-0 border-b border-cyan-900">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-cyan-900 rounded-xl flex items-center justify-center border border-cyan-700">
                                    <FileText size={20} className="text-cyan-300" />
                                </div>
                                <div>
                                    <h2 className="text-xl font-extrabold tracking-tight">Log Incoming Vendor Quotation</h2>
                                    <p className="text-xs text-cyan-300/80 mt-0.5">Quote #: <span className="font-mono font-bold text-white">{newQuote.quotationNumber}</span></p>
                                </div>
                            </div>
                            <button onClick={() => setIsCreateModalOpen(false)} className="w-8 h-8 rounded-full bg-cyan-900 hover:bg-cyan-800 flex items-center justify-center text-white transition-colors">
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-6 overflow-y-auto flex-1 space-y-6">

                            {/* Step 1: Select Linked Outward RFQ */}
                            <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-2">
                                <label className="block text-xs font-extrabold text-cyan-700 dark:text-cyan-300 uppercase tracking-wider">
                                    Select Linked Outward RFQ (Auto-Fetches Materials & Vendor)
                                </label>
                                <SearchableSelect
                                    options={(Array.isArray(rfqs) ? rfqs : []).map((r: any) => ({
                                        value: r._id,
                                        label: `${r.rfqNumber} (${Array.isArray(r.items) ? r.items.length : 0} Items | Due: ${r.dueDate ? new Date(r.dueDate).toLocaleDateString('en-GB') : 'Immediate'})`
                                    }))}
                                    value={selectedRfqId}
                                    onChange={(val: any) => handleSelectRfq(val)}
                                    placeholder="Select Outward RFQ to Auto-Fill..."
                                />
                            </div>

                            {/* Step 2: Vendor Selection */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                        Select Vendor Submitting Quote <span className="text-red-500">*</span>
                                    </label>
                                    <SearchableSelect
                                        options={(Array.isArray(vendors) ? vendors : []).map((v: any) => ({ value: v._id, label: `${v.name} (${v.city || 'Supplier'})` }))}
                                        value={newQuote.vendorId}
                                        displayLabel={newQuote.vendorName || undefined}
                                        allowCustom={true}
                                        onChange={(val: any) => handleSelectVendor(val)}
                                        placeholder="Select Vendor..."
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">
                                        Quotation Valid Until
                                    </label>
                                    <input
                                        type="date"
                                        value={newQuote.validUntil}
                                        onChange={(e) => setNewQuote({ ...newQuote, validUntil: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-cyan-500/20"
                                    />
                                </div>
                            </div>

                            {/* Step 3: Quoted Material Rates Table */}
                            <div className="space-y-3">
                                <div className="flex justify-between items-center">
                                    <h3 className="text-xs font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                        Materials Quoted & Vendor Rates
                                    </h3>
                                    <button
                                        type="button"
                                        onClick={handleAddQuoteItem}
                                        className="text-xs font-bold text-cyan-600 dark:text-cyan-400 hover:underline bg-cyan-50 dark:bg-cyan-950/60 px-3 py-1 rounded-lg border border-cyan-200 dark:border-cyan-800 cursor-pointer"
                                    >
                                        + Add Quoted Item
                                    </button>
                                </div>

                                <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto shadow-sm">
                                    <table className="w-full min-w-[980px] text-xs text-left">
                                        <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600 dark:text-slate-400 uppercase border-b border-slate-200 dark:border-slate-700">
                                            <tr>
                                                <th className="px-3 py-3 w-28">Category</th>
                                                <th className="px-3 py-3 min-w-[280px] sm:min-w-[340px]">Material Item</th>
                                                <th className="px-3 py-3 text-center w-44">Req Qty & Unit</th>
                                                <th className="px-3 py-3 text-right w-52">Quoted Rate</th>
                                                <th className="px-3 py-3 text-center w-24">GST %</th>
                                                <th className="px-3 py-3 text-right w-32">Total (₹)</th>
                                                <th className="px-2 py-3 text-center w-12"></th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900">
                                            {newQuote.items.map((item, idx) => {
                                                const currentType = (item as any).itemType || 'rm';
                                                let sourceList: any[] = rawMaterials;
                                                if (currentType === 'bo') sourceList = boughtOuts;
                                                else if (currentType === 'consumable') sourceList = consumables;

                                                const itemOptions = (Array.isArray(sourceList) ? sourceList : []).map(m => ({
                                                    value: (m._id || m.id)?.toString(),
                                                    label: formatItemSelectLabel(m),
                                                    description: getItemDescription(m)
                                                })).filter(o => o.value);

                                                return (
                                                    <tr key={idx} className="hover:bg-slate-50/50">
                                                        {/* Category Switch */}
                                                        <td className="px-2 py-2">
                                                            <select
                                                                value={currentType}
                                                                onChange={(e) => handleItemTypeChange(idx, e.target.value)}
                                                                className="w-full px-2 py-1 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-[11px] font-bold cursor-pointer"
                                                            >
                                                                <option value="rm">RM</option>
                                                                <option value="bo">BO</option>
                                                                <option value="consumable">Consumable</option>
                                                            </select>
                                                        </td>

                                                        {/* Material Name / Dropdown */}
                                                        <td className="px-2 py-2 min-w-[280px] sm:min-w-[340px]">
                                                            {(item as any).fromRfq || (selectedRfqId && item.materialName) ? (
                                                                <ItemNameAndDescription
                                                                    name={item.materialName || 'Material Item'}
                                                                    description={(item as any).description}
                                                                />
                                                            ) : (
                                                                <SearchableSelect
                                                                    options={itemOptions}
                                                                    value={item.materialId || ''}
                                                                    displayLabel={item.materialName ? formatItemSelectLabel({ name: item.materialName, description: (item as any).description }) : undefined}
                                                                    allowCustom={true}
                                                                    onChange={(val: any) => handleItemMaterialSelect(idx, val)}
                                                                    placeholder="Select Item..."
                                                                />
                                                            )}
                                                        </td>

                                                        {/* Qty & Units */}
                                                        <td className="px-2 py-2">
                                                            <div className="space-y-1">
                                                                <div className="flex items-center gap-1">
                                                                    <input
                                                                        type="number"
                                                                        min="0.001"
                                                                        step="any"
                                                                        value={item.quantity || ''}
                                                                        onChange={(e) => handleItemPriceChange(idx, 'quantity', e.target.value)}
                                                                        placeholder="Qty"
                                                                        className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg font-bold text-center text-xs"
                                                                    />
                                                                    <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded shrink-0">
                                                                        {item.unit || 'PCS'}
                                                                    </span>
                                                                </div>
                                                                {item.hasSecondaryUnit && (
                                                                    <div className="flex items-center gap-1">
                                                                        <input
                                                                            type="number"
                                                                            min="0.001"
                                                                            step="any"
                                                                            value={item.secondaryQuantity || ''}
                                                                            onChange={(e) => handleItemPriceChange(idx, 'secondaryQuantity', e.target.value)}
                                                                            placeholder="Sec Qty"
                                                                            className="w-full px-2 py-0.5 bg-cyan-50/50 dark:bg-cyan-950/30 border border-cyan-300 dark:border-cyan-800 rounded font-semibold text-center text-[11px] text-cyan-700 dark:text-cyan-300"
                                                                        />
                                                                        <span className="text-[10px] font-bold text-cyan-700 dark:text-cyan-300 px-1 py-0.5 bg-cyan-100/60 dark:bg-cyan-900/60 rounded shrink-0">
                                                                            {item.secondaryUnit}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </td>

                                                        {/* Rate & Unit */}
                                                        <td className="px-2 py-2">
                                                            <div className="space-y-1">
                                                                <div className="flex items-center gap-1">
                                                                    <input
                                                                        type="number"
                                                                        min="0"
                                                                        step="any"
                                                                        value={item.unitPrice || ''}
                                                                        onChange={(e) => handleItemPriceChange(idx, 'unitPrice', e.target.value)}
                                                                        placeholder="0.00"
                                                                        className="w-full px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg font-bold text-right text-xs"
                                                                    />
                                                                    {item.hasSecondaryUnit ? (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleItemPriceChange(idx, 'rateUnit', item.rateUnit === 'secondary' ? 'primary' : 'secondary')}
                                                                            className={`px-1.5 py-1 rounded text-[10px] font-extrabold uppercase shrink-0 transition-colors border cursor-pointer ${item.rateUnit === 'secondary'
                                                                                    ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950 dark:text-amber-200'
                                                                                    : 'bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950 dark:text-cyan-200'
                                                                                }`}
                                                                            title="Click to toggle rate per Primary or Secondary Unit"
                                                                        >
                                                                            /{item.rateUnit === 'secondary' ? item.secondaryUnit : (item.unit || 'PCS')}
                                                                        </button>
                                                                    ) : (
                                                                        <span className="text-[10px] font-bold text-slate-500 px-1 shrink-0">
                                                                            /{item.unit || 'PCS'}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {item.hasSecondaryUnit && (
                                                                    <div className="text-[9.5px] text-slate-500 font-mono text-right italic">
                                                                        {item.rateUnit === 'secondary'
                                                                            ? `~₹${Number(item.primaryRate || 0).toFixed(2)}/${item.unit || 'PCS'}`
                                                                            : `~₹${Number(item.secondaryRate || 0).toFixed(2)}/${item.secondaryUnit}`
                                                                        }
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </td>

                                                        {/* GST */}
                                                        <td className="px-2 py-2">
                                                            <input
                                                                type="number"
                                                                min="0"
                                                                step="any"
                                                                value={item.tax || ''}
                                                                onChange={(e) => handleItemPriceChange(idx, 'tax', e.target.value)}
                                                                placeholder="18"
                                                                className="w-full px-1 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-center"
                                                            />
                                                        </td>

                                                        {/* Total */}
                                                        <td className="px-3 py-2 text-right font-extrabold text-cyan-600 font-mono">
                                                            ₹{Number(item.total || 0).toLocaleString()}
                                                        </td>

                                                        {/* Delete */}
                                                        <td className="px-2 py-2 text-center">
                                                            {newQuote.items.length > 1 && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveQuoteItem(idx)}
                                                                    className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
                                                                >
                                                                    <Trash2 size={14} />
                                                                </button>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Total Summary */}
                            <div className="flex justify-end bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
                                <div className="w-64 space-y-1.5 text-xs">
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400"><span>Subtotal:</span> <span className="font-bold">₹{Number(newQuote.subtotal).toLocaleString()}</span></div>
                                    <div className="flex justify-between text-slate-600 dark:text-slate-400"><span>Total GST:</span> <span className="font-bold">₹{Number(newQuote.totalTax).toLocaleString()}</span></div>
                                    <div className="flex justify-between text-sm font-extrabold text-slate-900 dark:text-white pt-1 border-t">
                                        <span>Grand Total:</span> <span className="text-cyan-600 font-mono">₹{Number(newQuote.grandTotal).toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>

                        </div>

                        <div className="p-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-3 flex-shrink-0">
                            <button onClick={() => setIsCreateModalOpen(false)} className="px-5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 font-semibold text-sm">
                                Cancel
                            </button>
                            <button
                                onClick={handleCreateQuoteSubmit}
                                disabled={submitting || !newQuote.vendorName}
                                className="px-6 py-2.5 bg-cyan-600 hover:bg-cyan-700 text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-cyan-600/20 flex items-center gap-2"
                            >
                                <CheckCircle2 size={16} />
                                {submitting ? 'Logging Quote...' : 'Submit Vendor Quotation'}
                            </button>
                        </div>

                    </div>
                </div>
            )}

            {/* PO Generation Modal */}
            {poModalQuote && (
                <PoGenerationModal
                    isOpen={!!poModalQuote}
                    onClose={() => setPoModalQuote(null)}
                    onSubmit={handlePoModalSubmit}
                    quotation={poModalQuote}
                    vendors={vendors}
                    submitting={poSubmitting}
                />
            )}

        </div>
    );
}
