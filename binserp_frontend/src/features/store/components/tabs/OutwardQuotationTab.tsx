import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { FileText, Plus, Search, Calendar, User, Eye, CheckCircle2, Clock, Filter, ArrowRight, X, Building2, Printer, LayoutGrid, List, Edit2, Trash2, UserCheck, History, ShieldCheck, Download, ShoppingCart, AlertTriangle, IndianRupee, ChevronDown, ChevronUp, RotateCcw, Tag, Settings, FileSpreadsheet } from 'lucide-react';
import { apiGet, apiPost, apiPut, apiDelete } from '@/src/lib/api';
import SearchableSelect from '../SearchableSelect';
import SearchableMultiSelect from '../SearchableMultiSelect';
import { generateFrontendOutwardQuotationPDF } from '@/src/utils/frontendPdfHelper';
import { getCurrencySymbol, CURRENCY_OPTIONS, normalizeCurrencyCode } from '@/src/utils/currencyHelper';
import { useExchangeRates } from '@/src/hooks/useExchangeRates';
import { isSpaceFreeMatch } from '@/src/utils/spaceFreeSearchHelper';
import { showDestructiveConfirm, showSuccessToast, showErrorDialog } from '@/src/features/store/utils/storeDialogHelper';
import TablePaginationBar from '@/src/components/TablePaginationBar';
import ColumnFilter from '../tables/ColumnFilter';
import { exportOutwardQuotationsToExcel } from '@/src/utils/salesTabsExcelHelper';
import { getFinancialYearOptions, isDateInFinancialYear } from '@/src/utils/financialYearHelper';

interface OutwardQuotationTabProps {
    token: string | null;
    initialRfqId?: string | null;
    onError: (msg: string) => void;
    onSuccess: (msg: string) => void;
}

export default function OutwardQuotationTab({ token, initialRfqId, onError, onSuccess }: OutwardQuotationTabProps) {
    const { exchangeRates, convertToINR } = useExchangeRates(token);
    const [loading, setLoading] = useState(true);
    const [quotations, setQuotations] = useState<any[]>([]);
    const [rfqs, setRfqs] = useState<any[]>([]);
    const [fgItems, setFgItems] = useState<any[]>([]);
    const [customers, setCustomers] = useState<any[]>([]);
    const [companyInfo, setCompanyInfo] = useState<any>(null);

    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('All');
    const [filterCustomers, setFilterCustomers] = useState<string[]>([]);
    const [showDashboard, setShowDashboard] = useState<boolean>(false);
    const [showFilters, setShowFilters] = useState<boolean>(false);
    const [filterDateType, setFilterDateType] = useState<'entry' | 'validity' | 'either'>('entry');
    const [filterMonth, setFilterMonth] = useState<string>('');
    const [filterFy, setFilterFy] = useState<string>('');
    const financialYearOptions = useMemo(() => getFinancialYearOptions(5, true), []);
    const [currentPage, setCurrentPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(50);
    const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);
    const [colFilters, setColFilters] = useState<Record<string, string[]>>({});
    const [sortConfig, setSortConfig] = useState<{ key: string; direction: 'asc' | 'desc' } | null>(null);
    const mastersLoadedRef = React.useRef<boolean>(false);

    const handleColFilterChange = (col: string, vals: string[]) => {
        setColFilters(prev => {
            const next = { ...prev };
            if (!vals || vals.length === 0) delete next[col];
            else next[col] = vals;
            return next;
        });
    };

    const handleSortChange = (key: string, direction: 'asc' | 'desc') => {
        setSortConfig(prev => (prev?.key === key && prev?.direction === direction ? null : { key, direction }));
    };

    const getQuoteColValues = (q: any, col: string): string[] => {
        switch (col) {
            case 'quotationNumber': return [q.quotationNumber || '-'];
            case 'rfqNumber': return [q.rfqNumber || q.rfq?.rfqNumber || 'Direct'];
            case 'customer': return [q.customerName || q.customer?.name || '-'];
            case 'date': return [q.date || q.createdAt ? new Date(q.date || q.createdAt).toLocaleDateString('en-GB') : '-'];
            case 'totalAmount': return [Number(q.totalAmount || q.grandTotal || q.subtotal || 0).toFixed(2)];
            case 'status': return [q.status || 'Draft'];
            case 'preparedBy': return [getUserName(q.preparedBy || q.createdBy)];
            default: return ['-'];
        }
    };

    const customerOptions = useMemo(() => {
        return (Array.isArray(customers) ? customers : []).map((c: any) => ({
            value: (c._id || c.id)?.toString(),
            label: c.name || c.companyName || 'Customer',
            subLabel: c.code ? `Code: ${c.code}` : undefined
        })).filter(o => o.value);
    }, [customers]);

    // Create / Edit Modal State
    const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
    const [editingQuote, setEditingQuote] = useState<any | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [selectedRfqId, setSelectedRfqId] = useState<string>('');
    const [formErrors, setFormErrors] = useState<Record<string, string>>({});

    const clearError = (field: string) => {
        setFormErrors(prev => {
            const next = { ...prev };
            delete next[field];
            delete next.server_error;
            return next;
        });
    };

    const [newQuote, setNewQuote] = useState({
        quotationNumber: '',
        rfq: '',
        rfqId: '',
        rfqNumber: '',
        customer: '',
        customerName: '',
        customerAddress: '',
        customerEmail: '',
        customerPhone: '',
        currency: 'INR',
        date: new Date().toISOString().slice(0, 10),
        validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
        transportationType: 'Included',
        transportationCharges: 0,
        packagingType: 'Standard',
        packagingCharges: 0,
        otherDetails: '',
        status: 'Draft',
        items: [] as any[],
        subtotal: 0,
        taxAmount: 0,
        totalAmount: 0
    });

    const [priceLists, setPriceLists] = useState<any[]>([]);
    const hasAutoOpenedRfq = React.useRef(false);

    // View Modal State
    const [selectedQuote, setSelectedQuote] = useState<any | null>(null);

    // Lazy-load heavy master lists (RFQs, FG Items, Customers, Price List) only when Modal, Filters, or deep-link RFQ is active
    const loadModalMasters = React.useCallback(async () => {
        if (!token || mastersLoadedRef.current) return null;
        mastersLoadedRef.current = true;
        try {
            const [rfqRes, fgRes, custRes, priceRes] = await Promise.all([
                apiGet('/api/sales/incoming-rfq', token).catch(() => ({ rfqs: [] })),
                apiGet('/api/store/fg-item', token).catch(() => []),
                apiGet('/api/store/customer', token).catch(() => []),
                apiGet('/api/sales/price-list', token).catch(() => ({ priceLists: [] }))
            ]);
            const rfqList = Array.isArray(rfqRes?.rfqs) ? rfqRes.rfqs : (Array.isArray(rfqRes?.data) ? rfqRes.data : (Array.isArray(rfqRes) ? rfqRes : []));
            const fgList = Array.isArray(fgRes?.fgItems) ? fgRes.fgItems : (Array.isArray(fgRes) ? fgRes : []);
            const custList = Array.isArray(custRes?.customers) ? custRes.customers : (Array.isArray(custRes) ? custRes : []);
            const priceList = Array.isArray(priceRes?.priceLists) ? priceRes.priceLists : (Array.isArray(priceRes?.data) ? priceRes.data : (Array.isArray(priceRes) ? priceRes : []));
            setRfqs(rfqList);
            setFgItems(fgList);
            setCustomers(custList);
            setPriceLists(priceList);
            return { rfqList, fgList, custList, priceList };
        } catch (err) {
            mastersLoadedRef.current = false;
            console.error("Failed to load Quotation master data:", err);
            return null;
        }
    }, [token]);

    const fetchData = async () => {
        if (!token) return;
        try {
            setLoading(true);
            const [quotRes, compRes] = await Promise.all([
                apiGet('/api/sales/quotation', token).catch(() => ({ quotations: [] })),
                apiGet('/api/store/company-info', token).catch(() => null),
            ]);

            const quotList = Array.isArray(quotRes?.quotations) ? quotRes.quotations : (Array.isArray(quotRes?.data) ? quotRes.data : (Array.isArray(quotRes) ? quotRes : []));
            setQuotations(quotList);
            setCompanyInfo(compRes?.companyInfo || compRes);

            // Auto-trigger Create Modal ONLY ONCE if initialRfqId was passed in URL query
            if (initialRfqId && !hasAutoOpenedRfq.current) {
                hasAutoOpenedRfq.current = true;
                const loaded = await loadModalMasters();
                if (loaded) {
                    const targetRfq = loaded.rfqList.find((r: any) => r._id === initialRfqId);
                    if (targetRfq) {
                        handleOpenCreateModalWithRfq(targetRfq, loaded.custList, loaded.fgList);
                    }
                }
            }
        } catch (err: any) {
            console.error("Fetch Outward Quotations error:", err);
            onError(err.message || "Failed to fetch Outward Sales Quotations");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        mastersLoadedRef.current = false;
        fetchData();
    }, [token]);

    useEffect(() => {
        if (isCreateModalOpen || showFilters) {
            loadModalMasters();
        }
    }, [isCreateModalOpen, showFilters, loadModalMasters]);

    const generateQuoteNo = () => {
        const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
        const randomNum = Math.floor(1000 + Math.random() * 9000);
        return `QT-OUT-${dateStr}-${randomNum}`;
    };

    const getUserName = (userObj: any) => {
        if (!userObj) return 'Sales User';
        if (typeof userObj === 'string') return userObj;
        return userObj.name || userObj.email || 'User';
    };

    const handlePrintQuotePdf = (quote: any) => {
        try {
            const customerObj = (Array.isArray(customers) ? customers : []).find(
                (c: any) => (c._id || c.id)?.toString() === (quote.customer?._id || quote.customer)?.toString()
            ) || { name: quote.customerName, email: quote.customerEmail, phone: quote.customerPhone, address: quote.customerAddress };

            generateFrontendOutwardQuotationPDF({ quotation: quote, customer: customerObj, companyInfo });
            onSuccess(`Outward Quotation PDF generated for ${quote.customerName || 'Customer'}`);
        } catch (err: any) {
            onError(err.message || "Failed to generate PDF");
        }
    };

    const handleOpenCreateModal = () => {
        setEditingQuote(null);
        setSelectedRfqId('');
        setNewQuote({
            quotationNumber: generateQuoteNo(),
            rfq: '',
            rfqId: '',
            rfqNumber: '',
            customer: '',
            customerName: '',
            customerAddress: '',
            customerEmail: '',
            customerPhone: '',
            currency: 'INR',
            date: new Date().toISOString().slice(0, 10),
            validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
            transportationType: 'Included',
            transportationCharges: 0,
            packagingType: 'Standard',
            packagingCharges: 0,
            otherDetails: '',
            status: 'Draft',
            items: [{ fgItem: '', hsnCode: '', productName: '', description: '', quantity: 1, unit: 'PCS', rate: 0, taxRate: 18, amount: 0 }],
            subtotal: 0,
            taxAmount: 0,
            totalAmount: 0
        });
        setIsCreateModalOpen(true);
    };

    const fgOptions = useMemo(() => {
        return (Array.isArray(fgItems) ? fgItems : [])
            .map(m => {
                const pEntry = (Array.isArray(priceLists) ? priceLists : []).find((p: any) => {
                    const pFgId = typeof p.fgItem === 'string' ? p.fgItem : (p.fgItem?._id || p.fgItem?.id);
                    return pFgId?.toString() === (m._id || m.id)?.toString();
                });
                const rate = pEntry && pEntry.price != null ? Number(pEntry.price) : (Number(m.sellingPrice || m.unitPrice || 0));
                const priceText = rate > 0 ? ` — ${getCurrencySymbol(newQuote.currency || 'INR')}${rate}` : '';
                const descText = m.description ? ` (${m.description})` : '';
                const codeText = m.code ? ` [${m.code}]` : '';
                return {
                    value: (m._id || m.id)?.toString(),
                    label: `${m.name || m.itemName || 'FG Item'}${codeText}${descText}${priceText}`,
                    rate: rate,
                    raw: m,
                    priceEntry: pEntry
                };
            })
            .filter(o => o.value);
    }, [fgItems, priceLists, newQuote.currency]);

    const handleSelectCustomer = (custId: string) => {
        clearError('customer');
        const selectedCust = (Array.isArray(customers) ? customers : []).find((c: any) => (c._id || c.id)?.toString() === custId?.toString());
        if (selectedCust) {
            setNewQuote(prev => ({
                ...prev,
                customer: custId,
                customerName: selectedCust.name || selectedCust.companyName || '',
                customerAddress: selectedCust.address || selectedCust.billingAddress || '',
                customerEmail: selectedCust.email || '',
                customerPhone: selectedCust.phone || ''
            }));
        } else {
            setNewQuote(prev => ({ ...prev, customer: custId }));
        }
    };

    const handleOpenCreateModalWithRfq = (targetRfq: any, customersList: any[], fgsList: any[]) => {
        setEditingQuote(null);
        setSelectedRfqId(targetRfq._id);
        setFormErrors({});

        const custId = targetRfq.customer?._id || targetRfq.customer || '';
        const matchedCust = (Array.isArray(customersList) ? customersList : []).find(c => (c._id || c.id)?.toString() === custId?.toString());

        const autoItems = (targetRfq.items || []).map((it: any) => {
            const fgId = it.fgItem?._id || it.fgItem || '';
            const matchedFg = (Array.isArray(fgsList) ? fgsList : []).find((f: any) => (f._id || f.id)?.toString() === fgId?.toString());
            const qty = Number(it.quantity || 1);
            const pEntry = (Array.isArray(priceLists) ? priceLists : []).find((p: any) => {
                const pFgId = typeof p.fgItem === 'string' ? p.fgItem : (p.fgItem?._id || p.fgItem?.id);
                return pFgId?.toString() === fgId?.toString();
            });
            const rate = Number(it.targetPrice) > 0 ? Number(it.targetPrice) : (pEntry && pEntry.price != null ? Number(pEntry.price) : Number(matchedFg?.sellingPrice || 0));
            const taxRate = pEntry && pEntry.taxRate != null ? Number(pEntry.taxRate) : Number(matchedFg?.taxRate || 18);
            const hsn = it.hsnCode || matchedFg?.hsnCode || pEntry?.hsnCode || '';
            const prodName = matchedFg?.name || it.fgItem?.name || it.itemName || 'FG Item';
            const lineSub = qty * rate;
            const lineTax = lineSub * (taxRate / 100);
            const lineTotal = lineSub + lineTax;

            return {
                fgItem: fgId,
                productName: prodName,
                hsnCode: hsn,
                description: it.description || matchedFg?.description || '',
                quantity: qty,
                unit: it.unit || matchedFg?.unit || 'PCS',
                rate: rate,
                taxRate: taxRate,
                taxAmount: lineTax,
                amount: lineSub,
                total: lineTotal
            };
        });

        const initialItems = autoItems.length > 0 ? autoItems : [{ fgItem: '', hsnCode: '', productName: '', description: '', quantity: 1, unit: 'PCS', rate: 0, taxRate: 18, amount: 0, taxAmount: 0, total: 0 }];

        let sub = 0;
        let taxSum = 0;
        initialItems.forEach((it: any) => {
            const qty = Number(it.quantity) || 0;
            const rate = Number(it.rate) || 0;
            const tax = Number(it.taxRate != null ? it.taxRate : 18);
            const lineSub = qty * rate;
            const lineTax = lineSub * (tax / 100);
            sub += lineSub;
            taxSum += lineTax;
        });

        setNewQuote({
            quotationNumber: generateQuoteNo(),
            rfq: targetRfq._id,
            rfqId: targetRfq._id,
            rfqNumber: targetRfq.rfqNumber || '',
            customer: custId,
            customerName: targetRfq.customerName || matchedCust?.name || matchedCust?.companyName || '',
            customerAddress: matchedCust?.address || matchedCust?.billingAddress || '',
            customerEmail: targetRfq.customerEmail || matchedCust?.email || '',
            customerPhone: targetRfq.customerPhone || matchedCust?.phone || '',
            currency: targetRfq.currency || 'INR',
            date: new Date().toISOString().slice(0, 10),
            validUntil: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
            transportationType: 'Included',
            transportationCharges: 0,
            packagingType: 'Standard',
            packagingCharges: 0,
            otherDetails: targetRfq.remarks ? `Customer RFQ Remarks: ${targetRfq.remarks}` : '',
            status: 'Draft',
            items: initialItems,
            subtotal: sub,
            taxAmount: taxSum,
            totalAmount: sub + taxSum
        });

        setIsCreateModalOpen(true);
    };

    const handleSelectRfq = (rfqId: string) => {
        setSelectedRfqId(rfqId);
        const targetRfq = (Array.isArray(rfqs) ? rfqs : []).find(r => r._id === rfqId);
        if (!targetRfq) return;

        const custId = targetRfq.customer?._id || targetRfq.customer || '';
        const matchedCust = (Array.isArray(customers) ? customers : []).find(c => (c._id || c.id)?.toString() === custId?.toString());

        const autoItems = (targetRfq.items || []).map((it: any) => {
            const fgId = it.fgItem?._id || it.fgItem || '';
            const matchedFg = (Array.isArray(fgItems) ? fgItems : []).find((f: any) => (f._id || f.id)?.toString() === fgId?.toString());
            const qty = Number(it.quantity || 1);
            const pEntry = (Array.isArray(priceLists) ? priceLists : []).find((p: any) => {
                const pFgId = typeof p.fgItem === 'string' ? p.fgItem : (p.fgItem?._id || p.fgItem?.id);
                return pFgId?.toString() === fgId?.toString();
            });
            const rate = Number(it.targetPrice) > 0 ? Number(it.targetPrice) : (pEntry && pEntry.price != null ? Number(pEntry.price) : Number(matchedFg?.sellingPrice || 0));
            const taxRate = pEntry && pEntry.taxRate != null ? Number(pEntry.taxRate) : Number(matchedFg?.taxRate || 18);
            const hsn = it.hsnCode || matchedFg?.hsnCode || pEntry?.hsnCode || '';
            const prodName = matchedFg?.name || it.fgItem?.name || it.itemName || 'FG Item';
            const lineSub = qty * rate;
            const lineTax = lineSub * (taxRate / 100);
            const lineTotal = lineSub + lineTax;

            return {
                fgItem: fgId,
                productName: prodName,
                hsnCode: hsn,
                description: it.description || matchedFg?.description || '',
                quantity: qty,
                unit: it.unit || matchedFg?.unit || 'PCS',
                rate: rate,
                taxRate: taxRate,
                taxAmount: lineTax,
                amount: lineSub,
                total: lineTotal
            };
        });

        const initialItems = autoItems.length > 0 ? autoItems : [{ fgItem: '', hsnCode: '', productName: '', description: '', quantity: 1, unit: 'PCS', rate: 0, taxRate: 18, amount: 0, taxAmount: 0, total: 0 }];

        let sub = 0;
        let taxSum = 0;
        initialItems.forEach((it: any) => {
            const qty = Number(it.quantity) || 0;
            const rate = Number(it.rate) || 0;
            const tax = Number(it.taxRate != null ? it.taxRate : 18);
            const lineSub = qty * rate;
            const lineTax = lineSub * (tax / 100);
            sub += lineSub;
            taxSum += lineTax;
        });

        setNewQuote(prev => {
            const trans = Number(prev.transportationCharges || 0);
            const pack = Number(prev.packagingCharges || 0);
            return {
                ...prev,
                rfq: targetRfq._id,
                rfqId: targetRfq._id,
                rfqNumber: targetRfq.rfqNumber || '',
                customer: custId || prev.customer,
                customerName: targetRfq.customerName || matchedCust?.name || matchedCust?.companyName || prev.customerName,
                customerAddress: matchedCust?.address || matchedCust?.billingAddress || prev.customerAddress,
                customerEmail: targetRfq.customerEmail || matchedCust?.email || prev.customerEmail,
                customerPhone: targetRfq.customerPhone || matchedCust?.phone || prev.customerPhone,
                currency: targetRfq.currency || prev.currency || 'INR',
                items: initialItems,
                subtotal: sub,
                taxAmount: taxSum,
                totalAmount: sub + taxSum + trans + pack
            };
        });
    };

    const handleOpenEditModal = (quote: any) => {
        setEditingQuote(quote);
        setSelectedRfqId(quote.rfq?._id || quote.rfq || '');
        setFormErrors({});

        let initSub = 0;
        let initTax = 0;
        const mappedItems = Array.isArray(quote.items) && quote.items.length > 0
            ? quote.items.map((it: any) => {
                const q = Number(it.quantity || 1);
                const r = Number(it.rate || 0);
                const lSub = q * r;
                const tRate = Number(it.taxRate != null ? it.taxRate : 18);
                const lTax = it.taxAmount != null ? Number(it.taxAmount) : (lSub * (tRate / 100));
                initSub += lSub;
                initTax += lTax;

                return {
                    fgItem: it.fgItem?._id || it.fgItem || it.material || it.component || '',
                    productName: it.productName || it.fgItem?.name || it.materialName || '',
                    hsnCode: it.hsnCode || '',
                    description: it.description || '',
                    quantity: q,
                    unit: it.unit || 'PCS',
                    rate: r,
                    taxRate: tRate,
                    taxAmount: lTax,
                    amount: lSub,
                    total: lSub + lTax
                };
            })
            : [{ fgItem: '', hsnCode: '', productName: '', description: '', quantity: 1, unit: 'PCS', rate: 0, taxRate: 18, amount: 0, taxAmount: 0, total: 0 }];

        const trans = Number(quote.transportationCharges || 0);
        const pack = Number(quote.packagingCharges || 0);
        const calcSub = quote.subtotal != null && Number(quote.subtotal) > 0 ? Number(quote.subtotal) : initSub;
        const calcTax = quote.taxAmount != null && Number(quote.taxAmount) > 0 ? Number(quote.taxAmount) : initTax;
        const calcGrand = quote.totalAmount != null && Number(quote.totalAmount) > 0 ? Number(quote.totalAmount) : (calcSub + calcTax + trans + pack);

        setNewQuote({
            quotationNumber: quote.quotationNumber || '',
            rfq: quote.rfq?._id || quote.rfq || '',
            rfqId: quote.rfq?._id || quote.rfq || '',
            rfqNumber: quote.rfqNumber || quote.rfq?.rfqNumber || '',
            customer: quote.customer?._id || quote.customer || '',
            customerName: quote.customerName || quote.customer?.name || '',
            customerAddress: quote.customerAddress || '',
            customerEmail: quote.customerEmail || quote.customer?.email || '',
            customerPhone: quote.customerPhone || quote.customer?.phone || '',
            currency: quote.currency || 'INR',
            date: quote.date ? new Date(quote.date).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10),
            validUntil: quote.validUntil ? new Date(quote.validUntil).toISOString().slice(0, 10) : new Date(Date.now() + 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
            transportationType: quote.transportationType || 'Included',
            transportationCharges: trans,
            packagingType: quote.packagingType || 'Standard',
            packagingCharges: pack,
            otherDetails: quote.otherDetails || '',
            status: quote.status || 'Draft',
            items: mappedItems,
            subtotal: calcSub,
            taxAmount: calcTax,
            totalAmount: calcGrand
        });

        setIsCreateModalOpen(true);
    };

    const handleAddItem = () => {
        setNewQuote(prev => ({
            ...prev,
            items: [...prev.items, { fgItem: '', hsnCode: '', productName: '', description: '', quantity: 1, unit: 'PCS', rate: 0, taxRate: 18, amount: 0, taxAmount: 0, total: 0 }]
        }));
    };

    const handleRemoveItem = (index: number) => {
        const updated = newQuote.items.filter((_, i) => i !== index);
        recalculateTotals(updated);
    };

    const handleItemChange = (index: number, field: string, value: any) => {
        clearError(`item_${index}_${field}`);
        const updated = [...newQuote.items];
        if (field === 'fgItem') {
            const selectedFg = (Array.isArray(fgItems) ? fgItems : []).find((m: any) => (m._id || m.id)?.toString() === value?.toString());
            const autoName = selectedFg?.name || selectedFg?.itemName || '';
            const autoDesc = selectedFg?.description || selectedFg?.details || autoName;
            const autoUnit = selectedFg?.unit || selectedFg?.uom || 'PCS';

            // Auto-fetch unit rate, tax rate, and HSN code from FG Price List or FG master
            const priceEntry = (Array.isArray(priceLists) ? priceLists : []).find((p: any) => {
                const pFgId = typeof p.fgItem === 'string' ? p.fgItem : (p.fgItem?._id || p.fgItem?.id);
                return pFgId?.toString() === value?.toString();
            });

            const autoRate = priceEntry && priceEntry.price != null ? Number(priceEntry.price) : (Number(selectedFg?.sellingPrice || selectedFg?.unitPrice || selectedFg?.rate || 0));
            const autoTax = priceEntry && priceEntry.taxRate != null ? Number(priceEntry.taxRate) : (Number(selectedFg?.taxRate || selectedFg?.gstRate || 18));
            const autoHsn = (selectedFg as any)?.hsnCode || (selectedFg as any)?.hsn || priceEntry?.hsnCode || '';

            updated[index] = {
                ...updated[index],
                fgItem: value,
                productName: autoName,
                hsnCode: autoHsn || updated[index].hsnCode || '',
                description: autoDesc,
                unit: autoUnit,
                rate: autoRate,
                taxRate: autoTax
            };
        } else {
            updated[index] = { ...updated[index], [field]: value };
        }

        recalculateTotals(updated);
    };

    const recalculateTotals = (
        itemsList: any[],
        chargesOverride?: { transportationCharges?: number; packagingCharges?: number }
    ) => {
        let sub = 0;
        let taxSum = 0;

        const updatedItems = itemsList.map(it => {
            const qty = Number(it.quantity) || 0;
            const rate = Number(it.rate) || 0;
            const taxPct = Number(it.taxRate != null ? it.taxRate : 18);
            const lineSub = qty * rate;
            const lineTax = lineSub * (taxPct / 100);
            const lineTotal = lineSub + lineTax;

            sub += lineSub;
            taxSum += lineTax;

            return {
                ...it,
                quantity: qty,
                rate: rate,
                taxRate: taxPct,
                subtotal: lineSub,
                amount: lineSub,
                taxAmount: lineTax,
                total: lineTotal
            };
        });

        const trans = chargesOverride?.transportationCharges !== undefined
            ? Number(chargesOverride.transportationCharges)
            : Number(newQuote.transportationCharges || 0);
        const pack = chargesOverride?.packagingCharges !== undefined
            ? Number(chargesOverride.packagingCharges)
            : Number(newQuote.packagingCharges || 0);

        const grand = sub + taxSum + trans + pack;

        setNewQuote(prev => ({
            ...prev,
            items: updatedItems,
            subtotal: sub,
            taxAmount: taxSum,
            totalAmount: grand,
            ...(chargesOverride?.transportationCharges !== undefined ? { transportationCharges: trans } : {}),
            ...(chargesOverride?.packagingCharges !== undefined ? { packagingCharges: pack } : {})
        }));
    };

    const handleStatusChange = async (quoteId: string, newStatus: string) => {
        try {
            const res = await apiPut(`/api/sales/quotation/${quoteId}`, { status: newStatus }, token);
            onSuccess(`Outward Quotation status updated to ${newStatus}`);
            const updated = res.quotation || res.data || res;
            if (selectedQuote && selectedQuote._id === quoteId) {
                setSelectedQuote(updated);
            }
            fetchData();
        } catch (err: any) {
            onError(err.message || "Failed to update quotation status");
        }
    };

    const handleDeleteQuote = async (quote: any) => {
        if (!quote || !quote._id) return;
        const confirmed = await showDestructiveConfirm({
            title: "Delete Outward Quotation",
            text: `Are you sure you want to delete Outward Quotation #${quote.quotationNumber}? This action cannot be undone.`,
            confirmButtonText: "Yes, Delete"
        });
        if (confirmed) {
            try {
                await apiDelete(`/api/sales/quotation/${quote._id}`, token);
                showSuccessToast(`Outward Quotation #${quote.quotationNumber} deleted successfully`);
                onSuccess(`Outward Quotation #${quote.quotationNumber} deleted successfully`);
                if (selectedQuote && selectedQuote._id === quote._id) {
                    setSelectedQuote(null);
                }
                fetchData();
            } catch (err: any) {
                const errMsg = err.message || "Failed to delete quotation";
                await showErrorDialog("Delete Failed", errMsg);
                onError(errMsg);
            }
        }
    };

    const handleCreateQuoteSubmit = async () => {
        const errors: Record<string, string> = {};
        if (!newQuote.customer && !newQuote.customerName.trim()) {
            errors.customer = "Please select or enter Customer";
        }
        if (!newQuote.date) {
            errors.date = "Quotation date is required";
        }
        if (!newQuote.items || newQuote.items.length === 0) {
            errors.items = "At least one item is required";
        } else {
            newQuote.items.forEach((it, idx) => {
                if (!it.fgItem) {
                    errors[`item_${idx}_fgItem`] = "Select FG Item";
                }
                if (!it.quantity || Number(it.quantity) <= 0) {
                    errors[`item_${idx}_quantity`] = "Qty > 0 required";
                }
                if (it.rate === undefined || it.rate === null || Number(it.rate) <= 0) {
                    errors[`item_${idx}_rate`] = "Rate > 0 required";
                }
            });
        }

        if (Object.keys(errors).length > 0) {
            setFormErrors(errors);
            setTimeout(() => {
                const firstErr = document.querySelector('[data-has-error="true"]');
                if (firstErr) {
                    firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    (firstErr.querySelector('input, select, button') as HTMLElement)?.focus?.();
                }
            }, 50);
            return;
        }

        setFormErrors({});
        setSubmitting(true);
        try {
            if (editingQuote && editingQuote._id) {
                await apiPut(`/api/sales/quotation/${editingQuote._id}`, newQuote, token);
                onSuccess(`Outward Quotation #${newQuote.quotationNumber} updated successfully`);
            } else {
                await apiPost('/api/sales/quotation', newQuote, token);
                onSuccess("Outward Quotation created successfully");
            }
            hasAutoOpenedRfq.current = true;
            setIsCreateModalOpen(false);
            setEditingQuote(null);
            if (typeof window !== 'undefined' && window.history.replaceState) {
                window.history.replaceState({}, '', window.location.pathname);
            }
            fetchData();
        } catch (err: any) {
            setFormErrors({ server_error: err.message || "Failed to save Outward Quotation" });
        } finally {
            setSubmitting(false);
        }
    };

    const filteredQuotations = useMemo(() => {
        return (Array.isArray(quotations) ? quotations : []).filter((q: any) => {
            const term = searchTerm?.trim() || "";
            const matchSearch =
                !term ||
                isSpaceFreeMatch(q.quotationNumber, term) ||
                isSpaceFreeMatch(q.rfqNumber, term) ||
                isSpaceFreeMatch(q.customerName, term) ||
                (q.items && q.items.some((i: any) => 
                    isSpaceFreeMatch(i.productName, term) ||
                    isSpaceFreeMatch(i.description, term) ||
                    isSpaceFreeMatch(i.fgItem?.name, term)
                ));

            const matchStatus = filterStatus === 'All' || q.status === filterStatus;

            let matchCustomer = true;
            if (filterCustomers.length > 0 && !filterCustomers.includes('All') && !filterCustomers.includes('all')) {
                const custId = (q.customer?._id || q.customer)?.toString();
                matchCustomer = filterCustomers.includes(custId);
            }

            let matchMonth = true;
            if (filterMonth) {
                const entryMonth = q.date ? new Date(q.date).toISOString().slice(0, 7) : '';
                const validMonth = q.validUntil ? new Date(q.validUntil).toISOString().slice(0, 7) : '';
                if (filterDateType === 'entry') {
                    matchMonth = entryMonth === filterMonth;
                } else if (filterDateType === 'validity') {
                    matchMonth = validMonth === filterMonth;
                } else {
                    matchMonth = entryMonth === filterMonth || validMonth === filterMonth;
                }
            } else if (filterFy) {
                if (filterDateType === 'entry') {
                    matchMonth = isDateInFinancialYear(q.date || q.createdAt, filterFy);
                } else if (filterDateType === 'validity') {
                    matchMonth = isDateInFinancialYear(q.validUntil, filterFy);
                } else {
                    matchMonth = isDateInFinancialYear(q.date || q.createdAt, filterFy) || isDateInFinancialYear(q.validUntil, filterFy);
                }
            }

            if (!matchSearch || !matchStatus || !matchCustomer || !matchMonth) return false;

            for (const [col, selected] of Object.entries(colFilters)) {
                if (selected && selected.length > 0) {
                    const rowVals = getQuoteColValues(q, col);
                    if (!rowVals.some(v => selected.includes(v))) return false;
                }
            }
            return true;
        });
    }, [quotations, searchTerm, filterStatus, filterCustomers, filterMonth, filterFy, filterDateType, colFilters]);

    const sortedFilteredQuotations = useMemo(() => {
        if (!sortConfig) return filteredQuotations;
        const { key, direction } = sortConfig;
        const mult = direction === 'asc' ? 1 : -1;
        return [...filteredQuotations].sort((a, b) => {
            if (key === 'totalAmount') {
                return (Number(a.totalAmount || a.grandTotal || a.subtotal || 0) - Number(b.totalAmount || b.grandTotal || b.subtotal || 0)) * mult;
            }
            if (key === 'date') {
                const ta = a.date || a.createdAt ? new Date(a.date || a.createdAt).getTime() : 0;
                const tb = b.date || b.createdAt ? new Date(b.date || b.createdAt).getTime() : 0;
                return (ta - tb) * mult;
            }
            const va = getQuoteColValues(a, key)[0] || '';
            const vb = getQuoteColValues(b, key)[0] || '';
            return va.localeCompare(vb, undefined, { numeric: true }) * mult;
        });
    }, [filteredQuotations, sortConfig]);

    useEffect(() => {
        setCurrentPage(1);
    }, [searchTerm, filterStatus, filterCustomers, filterMonth, filterFy, filterDateType, colFilters, sortConfig, pageSize]);

    const paginatedQuotations = useMemo(() => {
        if (pageSize <= 0) return sortedFilteredQuotations;
        const start = (currentPage - 1) * pageSize;
        return sortedFilteredQuotations.slice(start, start + pageSize);
    }, [sortedFilteredQuotations, currentPage, pageSize]);

    const activeFilterCount = useMemo(() => {
        let count = 0;
        if (filterStatus !== 'All') count++;
        if (filterCustomers.length > 0 && !filterCustomers.includes('All') && !filterCustomers.includes('all')) count++;
        if (filterMonth || filterFy) count++;
        if (searchTerm.trim()) count++;
        return count;
    }, [filterStatus, filterCustomers, filterMonth, filterFy, searchTerm]);

    const isFiltered = activeFilterCount > 0;

    // Scoped quotations based on active search, customer, and date/month filters (used for live status dropdown counts)
    const scopedQuotations = useMemo(() => {
        return (Array.isArray(quotations) ? quotations : []).filter((q: any) => {
            const matchSearch =
                !searchTerm ||
                (q.quotationNumber && q.quotationNumber.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (q.rfqNumber && q.rfqNumber.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (q.customerName && q.customerName.toLowerCase().includes(searchTerm.toLowerCase())) ||
                (q.items && q.items.some((i: any) => (i.productName || i.description || i.fgItem?.name || '').toLowerCase().includes(searchTerm.toLowerCase())));

            let matchCustomer = true;
            if (filterCustomers.length > 0 && !filterCustomers.includes('All') && !filterCustomers.includes('all')) {
                const custId = (q.customer?._id || q.customer)?.toString();
                matchCustomer = filterCustomers.includes(custId);
            }

            let matchMonth = true;
            if (filterMonth) {
                const entryMonth = q.date ? new Date(q.date).toISOString().slice(0, 7) : '';
                const validMonth = q.validUntil ? new Date(q.validUntil).toISOString().slice(0, 7) : '';
                if (filterDateType === 'entry') {
                    matchMonth = entryMonth === filterMonth;
                } else if (filterDateType === 'validity') {
                    matchMonth = validMonth === filterMonth;
                } else {
                    matchMonth = entryMonth === filterMonth || validMonth === filterMonth;
                }
            } else if (filterFy) {
                if (filterDateType === 'entry') {
                    matchMonth = isDateInFinancialYear(q.date || q.createdAt, filterFy);
                } else if (filterDateType === 'validity') {
                    matchMonth = isDateInFinancialYear(q.validUntil, filterFy);
                } else {
                    matchMonth = isDateInFinancialYear(q.date || q.createdAt, filterFy) || isDateInFinancialYear(q.validUntil, filterFy);
                }
            }

            return matchSearch && matchCustomer && matchMonth;
        });
    }, [quotations, searchTerm, filterCustomers, filterMonth, filterFy, filterDateType]);

    const statusCounts = useMemo(() => {
        const counts: Record<string, number> = {
            All: scopedQuotations.length,
            Draft: 0,
            'Pending Approval': 0,
            Approved: 0,
            Sent: 0,
            Closed: 0,
            Rejected: 0
        };
        scopedQuotations.forEach((q: any) => {
            const st = q.status || 'Draft';
            if (counts[st] !== undefined) {
                counts[st] = (counts[st] || 0) + 1;
            } else {
                counts[st] = 1;
            }
        });
        return counts;
    }, [scopedQuotations]);

    // Dynamic Quotation Pipeline Financials in INR calculated on filtered quotations
    const overallQuoteFinancials = useMemo(() => {
        let totalPipelineInr = 0;
        let sentActiveInr = 0;
        let pendingApprovalInr = 0;
        let approvedInr = 0;
        let totalPipelineActualInr = 0;
        let totalPipelineTaxInr = 0;
        let sentActiveActualInr = 0;
        let sentActiveTaxInr = 0;
        let pendingApprovalActualInr = 0;
        let pendingApprovalTaxInr = 0;
        let approvedActualInr = 0;
        let approvedTaxInr = 0;

        let totalPipelineCount = 0;
        let sentActiveCount = 0;
        let pendingApprovalCount = 0;
        let approvedCount = 0;

        const currencyTotals: Record<string, number> = {};
        const currencyInrTotals: Record<string, number> = {};

        (Array.isArray(filteredQuotations) ? filteredQuotations : []).forEach((q: any) => {
            const amt = Number(q.totalAmount || q.grandTotal || q.subtotal || 0);
            const taxRaw = Number(
                q.taxAmount ??
                q.totalTax ??
                (Array.isArray(q.items) ? q.items.reduce((s: number, it: any) => s + Number(it.taxAmount || 0), 0) : 0)
            ) || 0;
            const actualRaw = q.subtotal != null && Number(q.subtotal) > 0
                ? Number(q.subtotal)
                : Math.max(0, amt - taxRaw);

            const curr = normalizeCurrencyCode(q.currency);
            const inrVal = convertToINR(amt, curr).inrAmount;
            const inrActualVal = convertToINR(actualRaw, curr).inrAmount;
            const inrTaxVal = convertToINR(taxRaw, curr).inrAmount;
            const status = q.status || 'Draft';

            if (status !== 'Rejected' && status !== 'Closed') {
                totalPipelineInr += inrVal;
                totalPipelineActualInr += inrActualVal;
                totalPipelineTaxInr += inrTaxVal;
                totalPipelineCount += 1;

                currencyTotals[curr] = (currencyTotals[curr] || 0) + amt;
                currencyInrTotals[curr] = (currencyInrTotals[curr] || 0) + inrVal;
            }

            if (status === 'Sent') {
                sentActiveInr += inrVal;
                sentActiveActualInr += inrActualVal;
                sentActiveTaxInr += inrTaxVal;
                sentActiveCount += 1;
            } else if (status === 'Pending Approval' || status === 'Draft') {
                pendingApprovalInr += inrVal;
                pendingApprovalActualInr += inrActualVal;
                pendingApprovalTaxInr += inrTaxVal;
                pendingApprovalCount += 1;
            } else if (status === 'Approved') {
                approvedInr += inrVal;
                approvedActualInr += inrActualVal;
                approvedTaxInr += inrTaxVal;
                approvedCount += 1;
            }
        });

        const fmtInr = (v: number) => `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

        return {
            totalPipelineInr,
            formattedTotalPipelineInr: fmtInr(totalPipelineInr),
            formattedTotalPipelineActualInr: fmtInr(totalPipelineActualInr),
            formattedTotalPipelineTaxInr: fmtInr(totalPipelineTaxInr),
            totalPipelineCount,
            sentActiveInr,
            formattedSentActiveInr: fmtInr(sentActiveInr),
            formattedSentActiveActualInr: fmtInr(sentActiveActualInr),
            formattedSentActiveTaxInr: fmtInr(sentActiveTaxInr),
            sentActiveCount,
            pendingApprovalInr,
            formattedPendingApprovalInr: fmtInr(pendingApprovalInr),
            formattedPendingApprovalActualInr: fmtInr(pendingApprovalActualInr),
            formattedPendingApprovalTaxInr: fmtInr(pendingApprovalTaxInr),
            pendingApprovalCount,
            approvedInr,
            formattedApprovedInr: fmtInr(approvedInr),
            formattedApprovedActualInr: fmtInr(approvedActualInr),
            formattedApprovedTaxInr: fmtInr(approvedTaxInr),
            approvedCount,
            currencyTotals,
            currencyInrTotals,
            hasForeign: Object.keys(currencyTotals).some(c => c !== 'INR' && currencyTotals[c] > 0)
        };
    }, [filteredQuotations, convertToINR]);

    const handleResetFilters = () => {
        setSearchTerm('');
        setFilterStatus('All');
        setFilterCustomers([]);
        setFilterMonth('');
        setFilterFy('');
        setFilterDateType('entry');
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden animate-in fade-in duration-300">
            
            {/* Executive KPI Overview (Shown only on demand) */}
            {showDashboard && (
                <div className="space-y-3 shrink-0">
                    {/* Top Dashboard Header with Title and Accessible Hide / Collapse Button */}
                        <div className="flex items-center justify-between pb-1 px-1">
                            <div className="flex items-center gap-2">
                                <span className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-300">Executive Quotation Dashboard</span>
                                {isFiltered && (
                                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-300">
                                        Filtered ({filteredQuotations.length} of {quotations.length})
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowDashboard(false)}
                                className="px-2.5 py-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 rounded-lg transition-colors flex items-center gap-1 cursor-pointer border border-slate-200 dark:border-slate-700"
                                title="Hide Executive KPI Dashboard"
                            >
                                <ChevronUp size={14} />
                                <span>Hide</span>
                            </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                            {/* Card 1: Total Pipeline Value (Actual on Top + Taxes & With Taxes Below) */}
                            <div className="bg-gradient-to-br from-indigo-50/90 via-white to-slate-50 dark:from-indigo-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 shadow-xs relative overflow-hidden flex flex-col justify-between gap-2">
                                <div>
                                    <div className="flex items-center justify-between text-indigo-600 dark:text-indigo-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Pipeline Value</span>
                                        <div className="w-8 h-8 rounded-xl bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center">
                                            <IndianRupee size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white font-mono tracking-tight truncate">
                                        {overallQuoteFinancials.formattedTotalPipelineActualInr}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                        <span>Actual (Excl. Tax)</span>
                                        <span className="font-bold text-indigo-600 dark:text-indigo-400">{filteredQuotations.length} Quotes</span>
                                    </div>
                                </div>
                                <div className="pt-2 border-t border-indigo-100/80 dark:border-indigo-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{overallQuoteFinancials.formattedTotalPipelineTaxInr}</span>
                                    </div>
                                    <div className="bg-indigo-50/70 dark:bg-indigo-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-indigo-600 dark:text-indigo-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">{overallQuoteFinancials.formattedTotalPipelineInr}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 2: Sent / Active Proposals (Actual on Top + Taxes & With Taxes Below) */}
                            <div 
                                onClick={() => setFilterStatus(filterStatus === 'Sent' ? 'All' : 'Sent')}
                                className="bg-gradient-to-br from-blue-50/90 via-white to-slate-50 dark:from-blue-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-blue-100 dark:border-blue-900/40 shadow-xs relative overflow-hidden cursor-pointer group hover:border-blue-400 dark:hover:border-blue-600 transition-colors flex flex-col justify-between gap-2"
                                title="Click to filter Active / Sent Quotes"
                            >
                                <div>
                                    <div className="flex items-center justify-between text-blue-600 dark:text-blue-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Active / Sent Quotes</span>
                                        <div className="w-8 h-8 rounded-xl bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center group-hover:scale-105 transition-transform">
                                            <ArrowRight size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-blue-600 dark:text-blue-400 font-mono tracking-tight truncate">
                                        {overallQuoteFinancials.formattedSentActiveActualInr}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                        <span>Actual (Excl. Tax)</span>
                                        <span className="font-bold text-blue-600 dark:text-blue-400">{overallQuoteFinancials.sentActiveCount} Sent</span>
                                    </div>
                                </div>
                                <div className="pt-2 border-t border-blue-100/80 dark:border-blue-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{overallQuoteFinancials.formattedSentActiveTaxInr}</span>
                                    </div>
                                    <div className="bg-blue-50/70 dark:bg-blue-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-blue-600 dark:text-blue-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-blue-700 dark:text-blue-300">{overallQuoteFinancials.formattedSentActiveInr}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 3: Pending Approvals (Actual on Top + Taxes & With Taxes Below) */}
                            <div 
                                onClick={() => setFilterStatus(filterStatus === 'Pending Approval' ? 'All' : 'Pending Approval')}
                                className="bg-gradient-to-br from-amber-50/90 via-white to-slate-50 dark:from-amber-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-amber-100 dark:border-amber-900/40 shadow-xs relative overflow-hidden cursor-pointer group hover:border-amber-400 dark:hover:border-amber-600 transition-colors flex flex-col justify-between gap-2"
                                title="Click to filter Pending Approval Quotes"
                            >
                                <div>
                                    <div className="flex items-center justify-between text-amber-600 dark:text-amber-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Pending Approval</span>
                                        <div className="w-8 h-8 rounded-xl bg-amber-100 dark:bg-amber-900/50 flex items-center justify-center group-hover:scale-105 transition-transform">
                                            <Clock size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-amber-600 dark:text-amber-400 font-mono tracking-tight truncate">
                                        {overallQuoteFinancials.formattedPendingApprovalActualInr}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                        <span>Actual (Excl. Tax)</span>
                                        <span className="font-bold text-amber-600 dark:text-amber-400">{overallQuoteFinancials.pendingApprovalCount} Review</span>
                                    </div>
                                </div>
                                <div className="pt-2 border-t border-amber-100/80 dark:border-amber-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{overallQuoteFinancials.formattedPendingApprovalTaxInr}</span>
                                    </div>
                                    <div className="bg-amber-50/70 dark:bg-amber-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-amber-600 dark:text-amber-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-amber-700 dark:text-amber-300">{overallQuoteFinancials.formattedPendingApprovalInr}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Card 4: Approved / Converted (Actual on Top + Taxes & With Taxes Below) */}
                            <div 
                                onClick={() => setFilterStatus(filterStatus === 'Approved' ? 'All' : 'Approved')}
                                className="bg-gradient-to-br from-emerald-50/90 via-white to-slate-50 dark:from-emerald-950/30 dark:via-slate-900 dark:to-slate-900 p-4 rounded-2xl border border-emerald-100 dark:border-emerald-900/40 shadow-xs relative overflow-hidden cursor-pointer group hover:border-emerald-400 dark:hover:border-emerald-600 transition-colors flex flex-col justify-between gap-2"
                                title="Click to filter Approved Quotes"
                            >
                                <div>
                                    <div className="flex items-center justify-between text-emerald-600 dark:text-emerald-400 mb-1.5">
                                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">Approved / Converted</span>
                                        <div className="w-8 h-8 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center group-hover:scale-105 transition-transform">
                                            <CheckCircle2 size={16} />
                                        </div>
                                    </div>
                                    <div className="text-xl sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 font-mono tracking-tight truncate">
                                        {overallQuoteFinancials.formattedApprovedActualInr}
                                    </div>
                                    <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-slate-400">
                                        <span>Actual (Excl. Tax)</span>
                                        <span className="font-bold text-emerald-600 dark:text-emerald-400">{overallQuoteFinancials.approvedCount} Won</span>
                                    </div>
                                </div>
                                <div className="pt-2 border-t border-emerald-100/80 dark:border-emerald-900/40 grid grid-cols-2 gap-1.5 text-[10.5px]">
                                    <div className="bg-slate-50 dark:bg-slate-800/60 px-2 py-1 rounded-lg">
                                        <span className="text-slate-400 font-semibold block text-[9.5px] uppercase">Taxes (GST)</span>
                                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">{overallQuoteFinancials.formattedApprovedTaxInr}</span>
                                    </div>
                                    <div className="bg-emerald-50/70 dark:bg-emerald-950/40 px-2 py-1 rounded-lg">
                                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold block text-[9.5px] uppercase">With Taxes</span>
                                        <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300">{overallQuoteFinancials.formattedApprovedInr}</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Benchmark Exchange Rates & Store Prefix Setting Link */}
                        <div className="bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-slate-400">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                                    <Tag size={12} className="text-indigo-500" />
                                    <span>Store Prefix Conversion Active:</span>
                                </span>
                                <span className="font-mono text-[11px]">
                                    USD: ₹{exchangeRates.USD?.toFixed(2) || '84.50'} | EUR: ₹{exchangeRates.EUR?.toFixed(2) || '92.00'} | GBP: ₹{exchangeRates.GBP?.toFixed(2) || '108.00'}
                                </span>
                            </div>

                            <Link 
                                href="/dashboard/store/masters/prefix-settings"
                                className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 hover:underline shrink-0"
                            >
                                <Settings size={11} />
                                <span>Manage Exchange Rates</span>
                            </Link>
                        </div>

                        {/* Foreign Currency Breakdown (if quotations have foreign currencies) */}
                        {overallQuoteFinancials.hasForeign && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800">
                                <span className="text-[11px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider mr-1">Foreign Breakdown:</span>
                                {Object.keys(overallQuoteFinancials.currencyTotals).map(curr => {
                                    const amt = overallQuoteFinancials.currencyTotals[curr];
                                    if (amt <= 0) return null;
                                    const sym = getCurrencySymbol(curr);
                                    const isForeign = curr !== 'INR';
                                    return (
                                        <div key={curr} className="px-2 py-0.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] font-medium flex items-center gap-1">
                                            <span className="font-bold text-slate-700 dark:text-slate-200">{sym}{amt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {curr}</span>
                                            {isForeign && (
                                                <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold font-mono">
                                                    (≈ ₹{(overallQuoteFinancials.currencyInrTotals[curr] || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })})
                                                </span>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                </div>
            )}
            
            {/* Search, Filter & Action Toolbar */}
            <div className="bg-white dark:bg-slate-900 p-2.5 sm:p-3 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-2.5">
                {/* Main Control Row - Fits in a SINGLE line on Desktop (`lg:flex`) */}
                <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2 sm:gap-2.5">
                    {/* Left & Center: Search + Desktop Inline Filters */}
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                        {/* Search Input: Compact on desktop so filters fit in the same line */}
                        <div className="relative flex-1 lg:flex-initial lg:w-48 xl:w-56 shrink-0">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                            <input
                                type="text"
                                placeholder="Search Quote, RFQ, customer, item..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 bg-slate-50/50 dark:bg-slate-800/50"
                            />
                            {searchTerm && (
                                <button
                                    type="button"
                                    onClick={() => setSearchTerm('')}
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                                    title="Clear search"
                                >
                                    <X size={13} />
                                </button>
                            )}
                        </div>

                        {/* Inline Filters on Desktop (`lg:flex`) */}
                        <div className="hidden lg:flex items-center gap-2 flex-wrap min-w-0">
                            {/* Customer Select */}
                            <SearchableMultiSelect
                                options={customerOptions}
                                selectedValues={filterCustomers}
                                onChange={setFilterCustomers}
                                placeholder="All Customers"
                                searchPlaceholder="Search customer..."
                                className="w-40 xl:w-52"
                            />

                            {/* Status Select */}
                            <select
                                value={filterStatus}
                                onChange={(e) => setFilterStatus(e.target.value)}
                                className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 outline-none cursor-pointer focus:ring-2 focus:ring-indigo-500/20 max-w-[140px] xl:max-w-[160px]"
                                title="Filter by Status"
                            >
                                <option value="All">All Statuses ({statusCounts.All || 0})</option>
                                <option value="Draft">Draft ({statusCounts.Draft || 0})</option>
                                <option value="Pending Approval">Pending Approval ({statusCounts['Pending Approval'] || 0})</option>
                                <option value="Approved">Approved ({statusCounts.Approved || 0})</option>
                                <option value="Sent">Sent ({statusCounts.Sent || 0})</option>
                                <option value="Closed">Closed ({statusCounts.Closed || 0})</option>
                                <option value="Rejected">Rejected ({statusCounts.Rejected || 0})</option>
                            </select>

                            {/* Month / Financial Year Filter */}
                            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                                <Calendar size={13} className="text-slate-400 shrink-0" />
                                <select
                                    value={filterDateType}
                                    onChange={(e) => setFilterDateType(e.target.value as any)}
                                    className="bg-transparent text-xs font-bold text-slate-600 dark:text-slate-300 outline-none cursor-pointer pr-1"
                                    title="Date basis"
                                >
                                    <option value="entry">Quote</option>
                                    <option value="validity">Valid</option>
                                    <option value="either">Any</option>
                                </select>
                                <select
                                    value={filterFy}
                                    onChange={(e) => { setFilterFy(e.target.value); if (e.target.value) setFilterMonth(''); }}
                                    className="px-1.5 py-0.5 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 rounded border border-slate-200 dark:border-slate-700 outline-none cursor-pointer"
                                    title="Filter by Financial Year (Apr–Mar)"
                                >
                                    <option value="">All FY</option>
                                    {financialYearOptions.map((fy) => (
                                        <option key={fy.value} value={fy.value}>{fy.label}</option>
                                    ))}
                                </select>
                                <input
                                    type="month"
                                    value={filterMonth}
                                    onChange={(e) => { setFilterMonth(e.target.value); if (e.target.value) setFilterFy(''); }}
                                    className="px-1.5 py-0.5 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 rounded border border-slate-200 dark:border-slate-700 outline-none cursor-pointer text-center"
                                    title="Choose month"
                                />
                                {(filterMonth || filterFy) && (
                                    <button
                                        type="button"
                                        onClick={() => { setFilterMonth(''); setFilterFy(''); }}
                                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-0.5 cursor-pointer"
                                        title="Clear date filter"
                                    >
                                        <X size={12} />
                                    </button>
                                )}
                            </div>

                            {/* Reset Button (only when filters active) */}
                            {isFiltered && (
                                <button
                                    type="button"
                                    onClick={handleResetFilters}
                                    className="p-1.5 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-800 transition-all flex items-center gap-1 cursor-pointer shrink-0 text-xs font-bold"
                                    title="Reset all filters"
                                >
                                    <RotateCcw size={13} />
                                    <span className="hidden xl:inline">Reset</span>
                                </button>
                            )}
                        </div>
                    </div>

                    {/* Right Action Group: Mobile Toggles + Dashboard Toggle + Action Button */}
                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 self-end lg:self-auto">
                        {/* Mobile Only: Small Filter Toggle Icon */}
                        <button
                            type="button"
                            onClick={() => setShowFilters(prev => !prev)}
                            className={`lg:hidden p-2 rounded-xl transition-all flex items-center justify-center gap-1 cursor-pointer border ${
                                showFilters || activeFilterCount > 0
                                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-950/60 dark:border-indigo-800 dark:text-indigo-300'
                                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                            title={showFilters ? "Hide Filters" : "Show Filters"}
                            aria-label="Toggle Filters"
                        >
                            <Filter size={15} />
                            {activeFilterCount > 0 && (
                                <span className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[10px] flex items-center justify-center font-bold">
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* Dashboard Toggle: Small icon on mobile, compact labeled button on desktop */}
                        <button
                            type="button"
                            onClick={() => setShowDashboard(prev => !prev)}
                            className={`p-2 sm:px-2.5 sm:py-1.5 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer border ${
                                showDashboard
                                    ? 'bg-indigo-50 border-indigo-300 text-indigo-700 dark:bg-indigo-950/60 dark:border-indigo-800 dark:text-indigo-300'
                                    : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                            }`}
                            title={showDashboard ? "Hide Executive KPI Dashboard" : "Show Executive KPI Dashboard"}
                            aria-label="Toggle Dashboard"
                        >
                            <LayoutGrid size={15} />
                            <span className="hidden sm:inline">{showDashboard ? "Hide" : "Dashboard"}</span>
                        </button>

                        {/* Primary Action Button */}
                        <button
                            type="button"
                            disabled={isExportingExcel || filteredQuotations.length === 0}
                            onClick={async () => {
                                if (filteredQuotations.length === 0) return;
                                setIsExportingExcel(true);
                                try {
                                    await exportOutwardQuotationsToExcel({
                                        quotations: filteredQuotations,
                                        companyInfo,
                                        filters: {
                                            searchTerm,
                                            status: filterStatus,
                                            month: filterMonth || (filterFy ? filterFy.replace('FY-', 'FY ') : ''),
                                            customerCount: filterCustomers.length,
                                        },
                                    });
                                    showSuccessToast(`Exported ${filteredQuotations.length} Quotation(s) to Excel`);
                                } catch (err: any) {
                                    onError(err?.message || 'Failed to export Quotations');
                                } finally {
                                    setIsExportingExcel(false);
                                }
                            }}
                            title={`Export ${filteredQuotations.length} filtered Quotation(s) to Excel`}
                            className="px-2.5 sm:px-3 py-1.5 sm:py-2 bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-bold text-xs rounded-xl shadow-2xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                            <FileSpreadsheet size={15} />
                            <span className="hidden sm:inline">{isExportingExcel ? 'Exporting...' : 'Export Excel'}</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleOpenCreateModal}
                            className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                            <Plus size={15} />
                            <span className="hidden sm:inline">Create Outward Quote</span>
                            <span className="sm:hidden">Create</span>
                        </button>
                    </div>
                </div>

                {/* Mobile Collapsible Filter Drawer (Hidden on desktop because filters are inline) */}
                {showFilters && (
                    <div className="lg:hidden pt-2 border-t border-slate-100 dark:border-slate-800/80 space-y-2 animate-in fade-in duration-200">
                        <div className="flex items-center justify-between pb-1">
                            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Filter Options</span>
                            <button
                                type="button"
                                onClick={() => setShowFilters(false)}
                                className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center gap-0.5"
                            >
                                <ChevronUp size={13} />
                                <span>Close</span>
                            </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {/* Mobile Customer Select */}
                            <div className="flex flex-col gap-1">
                                <label className="text-[10px] font-bold text-slate-500">Customer:</label>
                                <SearchableMultiSelect
                                    options={customerOptions}
                                    selectedValues={filterCustomers}
                                    onChange={setFilterCustomers}
                                    placeholder="All Customers"
                                    searchPlaceholder="Search customer..."
                                    className="w-full"
                                />
                            </div>

                            {/* Mobile Status Select */}
                            <div className="flex flex-col gap-1">
                                <label className="text-[10px] font-bold text-slate-500">Status:</label>
                                <select
                                    value={filterStatus}
                                    onChange={(e) => setFilterStatus(e.target.value)}
                                    className="w-full px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-bold rounded-xl border border-slate-200 dark:border-slate-700 outline-none"
                                >
                                    <option value="All">All Statuses ({statusCounts.All || 0})</option>
                                    <option value="Draft">Draft ({statusCounts.Draft || 0})</option>
                                    <option value="Pending Approval">Pending Approval ({statusCounts['Pending Approval'] || 0})</option>
                                    <option value="Approved">Approved ({statusCounts.Approved || 0})</option>
                                    <option value="Sent">Sent ({statusCounts.Sent || 0})</option>
                                    <option value="Closed">Closed ({statusCounts.Closed || 0})</option>
                                    <option value="Rejected">Rejected ({statusCounts.Rejected || 0})</option>
                                </select>
                            </div>

                            {/* Mobile Month / Financial Year Filter */}
                            <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1.5 rounded-xl border border-slate-200 dark:border-slate-700">
                                <Calendar size={13} className="text-slate-400 shrink-0" />
                                <select
                                    value={filterDateType}
                                    onChange={(e) => setFilterDateType(e.target.value as any)}
                                    className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-300 outline-none"
                                >
                                    <option value="entry">Quote Date</option>
                                    <option value="validity">Valid Until</option>
                                    <option value="either">Either Date</option>
                                </select>
                                <select
                                    value={filterFy}
                                    onChange={(e) => { setFilterFy(e.target.value); if (e.target.value) setFilterMonth(''); }}
                                    className="px-2 py-0.5 bg-white dark:bg-slate-900 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 outline-none"
                                >
                                    <option value="">All FY</option>
                                    {financialYearOptions.map((fy) => (
                                        <option key={fy.value} value={fy.value}>{fy.label}</option>
                                    ))}
                                </select>
                                <input
                                    type="month"
                                    value={filterMonth}
                                    onChange={(e) => { setFilterMonth(e.target.value); if (e.target.value) setFilterFy(''); }}
                                    className="flex-1 px-2 py-0.5 bg-white dark:bg-slate-900 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 outline-none"
                                />
                                {(filterMonth || filterFy) && (
                                    <button
                                        type="button"
                                        onClick={() => { setFilterMonth(''); setFilterFy(''); }}
                                        className="text-slate-400 p-0.5"
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                        </div>

                        {isFiltered && (
                            <button
                                type="button"
                                onClick={handleResetFilters}
                                className="w-full py-1.5 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-center gap-1 cursor-pointer"
                            >
                                <RotateCcw size={13} />
                                <span>Reset All Filters</span>
                            </button>
                        )}
                    </div>
                )}
            </div>

            {loading ? (
                <div className="flex justify-center p-16 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-indigo-600"></div>
                </div>
            ) : filteredQuotations.length === 0 ? (
                <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
                    <FileText className="mx-auto h-12 w-12 text-slate-300 mb-3" />
                    <h3 className="text-base font-bold text-slate-800 dark:text-slate-200">
                        {isFiltered ? "No Quotations Match Your Filters" : "No Outward Sales Quotations Found"}
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">
                        {isFiltered ? "Try adjusting or clearing your search, status, customer, or month filter." : "Create an Outward Quotation to send formal pricing proposals to customers."}
                    </p>
                    {isFiltered && (
                        <button
                            type="button"
                            onClick={handleResetFilters}
                            className="mt-3.5 px-4 py-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold text-xs rounded-xl border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                        >
                            <RotateCcw size={13} />
                            <span>Reset All Filters</span>
                        </button>
                    )}
                </div>
            ) : (
                /* Table & Cards View */
                <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
                    {/* Desktop Table View - Single Scrollable List with Sticky Column & Row Headers */}
                    <div className="hidden md:block flex-1 min-h-0 overflow-auto">
                        <table className="w-full text-sm text-left">
                            <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700 shadow-2xs">
                                <tr>
                                    <th className="px-4 py-3.5 sticky top-0 left-0 z-30 bg-slate-100 dark:bg-slate-800 border-r border-slate-200/80 dark:border-slate-700/80">
                                        <ColumnFilter column="quotationNumber" title="Quotation #" data={quotations} currentFilters={colFilters.quotationNumber || []} onFilterChange={(v) => handleColFilterChange('quotationNumber', v)} getValue={(q) => getQuoteColValues(q, 'quotationNumber')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5">
                                        <ColumnFilter column="rfqNumber" title="Linked RFQ #" data={quotations} currentFilters={colFilters.rfqNumber || []} onFilterChange={(v) => handleColFilterChange('rfqNumber', v)} getValue={(q) => getQuoteColValues(q, 'rfqNumber')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5">
                                        <ColumnFilter column="customer" title="Customer Name" data={quotations} currentFilters={colFilters.customer || []} onFilterChange={(v) => handleColFilterChange('customer', v)} getValue={(q) => getQuoteColValues(q, 'customer')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-center">
                                        <ColumnFilter column="date" title="Quote Date" data={quotations} currentFilters={colFilters.date || []} onFilterChange={(v) => handleColFilterChange('date', v)} getValue={(q) => getQuoteColValues(q, 'date')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-right">
                                        <ColumnFilter column="totalAmount" title="Grand Total" data={quotations} currentFilters={colFilters.totalAmount || []} onFilterChange={(v) => handleColFilterChange('totalAmount', v)} getValue={(q) => getQuoteColValues(q, 'totalAmount')[0]} isNumeric sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-center">
                                        <ColumnFilter column="status" title="Status" data={quotations} currentFilters={colFilters.status || []} onFilterChange={(v) => handleColFilterChange('status', v)} getValue={(q) => getQuoteColValues(q, 'status')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-center">
                                        <ColumnFilter column="preparedBy" title="Prepared By" data={quotations} currentFilters={colFilters.preparedBy || []} onFilterChange={(v) => handleColFilterChange('preparedBy', v)} getValue={(q) => getQuoteColValues(q, 'preparedBy')[0]} sortConfig={sortConfig} onSortChange={handleSortChange} />
                                    </th>
                                    <th className="px-4 py-3.5 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                                {paginatedQuotations.map((quote) => {
                                    const total = Number(quote.totalAmount || quote.grandTotal || quote.subtotal || 0);

                                    return (
                                        <tr key={quote._id || quote.quotationNumber} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors">
                                            <td className="px-4 py-3.5 font-mono font-bold text-indigo-600 dark:text-indigo-400 sticky left-0 z-10 bg-white dark:bg-slate-900 border-r border-slate-100 dark:border-slate-800 whitespace-nowrap">
                                                {quote.quotationNumber}
                                                <span className="block text-[10px] text-slate-400 font-sans font-normal">{new Date(quote.date || quote.createdAt || Date.now()).toLocaleDateString('en-GB')}</span>
                                            </td>

                                            <td className="px-4 py-3.5 font-mono font-bold text-slate-700 dark:text-slate-300 text-xs">
                                                {quote.rfqNumber || quote.rfq?.rfqNumber ? (
                                                    <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 rounded-md border border-indigo-200 dark:border-indigo-800">
                                                        {quote.rfqNumber || quote.rfq?.rfqNumber}
                                                    </span>
                                                ) : (
                                                    <span className="text-slate-400 font-normal">Direct</span>
                                                )}
                                            </td>

                                            <td className="px-4 py-3.5 font-bold text-slate-800 dark:text-slate-200 text-xs">
                                                <div className="flex items-center gap-1.5">
                                                    <Building2 size={13} className="text-indigo-500 shrink-0" />
                                                    <span className="truncate max-w-[180px]">{quote.customerName || quote.customer?.name || 'Customer'}</span>
                                                </div>
                                            </td>

                                            <td className="px-4 py-3.5 text-center font-bold text-slate-700 dark:text-slate-300 text-xs">
                                                {quote.date ? new Date(quote.date).toLocaleDateString('en-GB') : 'N/A'}
                                            </td>

                                            <td className="px-4 py-3.5 text-right font-mono text-sm">
                                                <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                                    <span className="font-extrabold text-indigo-600 dark:text-indigo-400">
                                                        {getCurrencySymbol(quote.currency)}{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </span>
                                                    <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                                        {normalizeCurrencyCode(quote.currency)}
                                                    </span>
                                                </div>
                                                {(() => {
                                                    const inr = convertToINR(total, quote.currency);
                                                    if (inr.isForeign) {
                                                        return (
                                                            <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-0.5" title={`Rate: 1 ${quote.currency} = ₹${inr.rate.toFixed(2)}`}>
                                                                ≈ {inr.formattedINR} <span className="font-normal text-slate-400">(@ ₹{inr.rate.toFixed(2)})</span>
                                                            </div>
                                                        );
                                                    }
                                                    return (
                                                        <div className="text-[10px] font-medium text-slate-400 mt-0.5">
                                                            Consolidated: ₹{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                        </div>
                                                    );
                                                })()}
                                            </td>

                                            <td className="px-4 py-3.5 text-center">
                                                <select
                                                    value={quote.status || 'Draft'}
                                                    onChange={(e) => handleStatusChange(quote._id, e.target.value)}
                                                    className={`px-2.5 py-1 rounded-full text-xs font-bold border-none outline-none cursor-pointer ${
                                                        quote.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' :
                                                        quote.status === 'Sent' ? 'bg-blue-100 text-blue-800' :
                                                        quote.status === 'Closed' ? 'bg-slate-100 text-slate-600' :
                                                        quote.status === 'Rejected' ? 'bg-rose-100 text-rose-800' :
                                                        'bg-amber-100 text-amber-800'
                                                    }`}
                                                >
                                                    <option value="Draft">Draft</option>
                                                    <option value="Pending Approval">Pending Approval</option>
                                                    <option value="Approved">Approved</option>
                                                    <option value="Sent">Sent</option>
                                                    <option value="Rejected">Rejected</option>
                                                    <option value="Closed">Closed</option>
                                                </select>
                                            </td>

                                            <td className="px-4 py-3.5 text-center text-xs font-medium text-slate-600 dark:text-slate-400">
                                                <div className="flex items-center justify-center gap-1 font-bold text-slate-700 dark:text-slate-300">
                                                    <User size={13} className="text-indigo-500" />
                                                    {getUserName(quote.preparedBy || quote.createdBy)}
                                                </div>
                                                {quote.createdAt && <div className="text-[10px] text-slate-400">{new Date(quote.createdAt).toLocaleDateString('en-GB')}</div>}
                                            </td>

                                            <td className="px-4 py-3.5 text-right space-x-1.5">
                                                <button
                                                    onClick={() => setSelectedQuote(quote)}
                                                    title="View Details"
                                                    className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1"
                                                >
                                                    <Eye size={13} /> View
                                                </button>

                                                <button
                                                    onClick={() => handleOpenEditModal(quote)}
                                                    title="Edit Quotation"
                                                    className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1"
                                                >
                                                    <Edit2 size={13} /> Edit
                                                </button>

                                                <button
                                                    onClick={() => handlePrintQuotePdf(quote)}
                                                    className="px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl transition-colors inline-flex items-center gap-1 shadow-sm"
                                                >
                                                    <Printer size={13} /> PDF
                                                </button>

                                                <button
                                                    onClick={() => handleDeleteQuote(quote)}
                                                    title="Delete Quotation"
                                                    className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400 text-xs font-bold rounded-xl transition-colors inline-flex items-center"
                                                >
                                                    <Trash2 size={13} />
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile Card View - Scrollable */}
                    <div className="block md:hidden flex-1 min-h-0 overflow-y-auto p-3 space-y-3 bg-gray-50/50 dark:bg-slate-900/40">
                        {paginatedQuotations.map((quote) => {
                            const total = Number(quote.totalAmount || quote.grandTotal || quote.subtotal || 0);

                            return (
                                <div
                                    key={quote._id || quote.quotationNumber}
                                    className="bg-white dark:bg-slate-800 p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm flex flex-col gap-3"
                                >
                                    <div className="flex items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-700 pb-2.5">
                                        <div>
                                            <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 text-sm block">{quote.quotationNumber}</span>
                                            <span className="text-[10px] text-slate-400">{new Date(quote.date || quote.createdAt || Date.now()).toLocaleDateString('en-GB')}</span>
                                        </div>
                                        <select
                                            value={quote.status || 'Draft'}
                                            onChange={(e) => handleStatusChange(quote._id, e.target.value)}
                                            className={`px-2.5 py-1 rounded-full text-xs font-bold border-none outline-none cursor-pointer ${
                                                quote.status === 'Approved' ? 'bg-emerald-100 text-emerald-800' :
                                                quote.status === 'Sent' ? 'bg-blue-100 text-blue-800' :
                                                quote.status === 'Closed' ? 'bg-slate-100 text-slate-600' :
                                                quote.status === 'Rejected' ? 'bg-rose-100 text-rose-800' :
                                                'bg-amber-100 text-amber-800'
                                            }`}
                                        >
                                            <option value="Draft">Draft</option>
                                            <option value="Pending Approval">Pending Approval</option>
                                            <option value="Approved">Approved</option>
                                            <option value="Sent">Sent</option>
                                            <option value="Rejected">Rejected</option>
                                            <option value="Closed">Closed</option>
                                        </select>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 text-xs">
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase">Customer</span>
                                            <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">{quote.customerName || quote.customer?.name || 'Customer'}</p>
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase">Linked RFQ</span>
                                            <p className="font-mono text-slate-700 dark:text-slate-300 font-semibold">{quote.rfqNumber || quote.rfq?.rfqNumber || "Direct Quote"}</p>
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase">Prepared By</span>
                                            <p className="text-slate-600 dark:text-slate-400">{getUserName(quote.preparedBy || quote.createdBy)}</p>
                                        </div>
                                        <div>
                                            <span className="text-[10px] font-bold text-slate-400 uppercase">Grand Total</span>
                                            <p className="font-extrabold text-sm text-indigo-600 dark:text-indigo-400 font-mono flex items-center gap-1.5 flex-wrap">
                                                <span>{getCurrencySymbol(quote.currency)}{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                                <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                                                    {normalizeCurrencyCode(quote.currency)}
                                                </span>
                                            </p>
                                            {(() => {
                                                const inr = convertToINR(total, quote.currency);
                                                if (inr.isForeign) {
                                                    return (
                                                        <div className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                                                            ≈ {inr.formattedINR} <span className="font-normal text-slate-400">(@ ₹{inr.rate.toFixed(2)})</span>
                                                        </div>
                                                    );
                                                }
                                                return (
                                                    <div className="text-[10px] font-medium text-slate-400 mt-0.5">
                                                        Consolidated: ₹{total.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-700">
                                        <button
                                            onClick={() => setSelectedQuote(quote)}
                                            className="flex-1 py-1.5 text-xs font-bold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-700 rounded-lg flex items-center justify-center gap-1"
                                        >
                                            <Eye size={13} /> View
                                        </button>
                                        <button
                                            onClick={() => handlePrintQuotePdf(quote)}
                                            className="flex-1 py-1.5 text-xs font-bold text-white bg-indigo-600 rounded-lg flex items-center justify-center gap-1 shadow-sm"
                                        >
                                            <Printer size={13} /> PDF
                                        </button>
                                        <button
                                            onClick={() => handleOpenEditModal(quote)}
                                            className="py-1.5 px-2.5 text-xs font-bold text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 rounded-lg border border-indigo-200 dark:border-indigo-800"
                                        >
                                            <Edit2 size={13} />
                                        </button>
                                        <button
                                            onClick={() => handleDeleteQuote(quote)}
                                            className="py-1.5 px-2.5 text-xs font-bold text-rose-600 bg-rose-50 dark:bg-rose-900/30 rounded-lg border border-rose-200 dark:border-rose-800"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <TablePaginationBar
                        totalItems={filteredQuotations.length}
                        currentPage={currentPage}
                        pageSize={pageSize}
                        onPageChange={setCurrentPage}
                        onPageSizeChange={(size) => {
                            setPageSize(size);
                            setCurrentPage(1);
                        }}
                        itemLabel="quotations"
                    />
                </div>
            )}

            {/* Create / Edit Outward Quotation Modal */}
            {isCreateModalOpen && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-[98vw] xl:max-w-7xl 2xl:max-w-[1550px] overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh]">
                        
                        <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-white flex justify-between items-center flex-shrink-0 border-b border-slate-200 dark:border-slate-800">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                                    {editingQuote ? <Edit2 size={20} /> : <FileText size={20} />}
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base sm:text-lg font-black tracking-tight truncate">
                                        {editingQuote ? 'Edit Outward Sales Quotation' : 'Create Outward Sales Quotation'}
                                    </h2>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">Quotation #: <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{newQuote.quotationNumber}</span></p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => { setIsCreateModalOpen(false); setEditingQuote(null); }}
                                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 ml-2"
                                title="Close"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-3.5 sm:p-6 overflow-y-auto flex-1 space-y-4 sm:space-y-6">
                            
                            {/* In-Form Error Guidance Banner */}
                            {Object.keys(formErrors).length > 0 && (
                                <div className="p-4 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/80 rounded-2xl flex items-center justify-between gap-3 text-rose-800 dark:text-rose-300 animate-in fade-in duration-150 shadow-xs">
                                    <div className="flex items-center gap-2.5">
                                        <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                                        <span className="text-xs font-bold">
                                            {formErrors.server_error || `Please fill in the compulsory field${Object.keys(formErrors).length > 1 ? 's' : ''} highlighted in red below.`}
                                        </span>
                                    </div>
                                    {!formErrors.server_error && (
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-200 dark:bg-rose-900 text-rose-900 dark:text-rose-200">
                                            {Object.keys(formErrors).length} required
                                        </span>
                                    )}
                                </div>
                            )}

                            {/* Step 1: Linked RFQ & Customer Logistics */}
                            <div className="bg-slate-50/80 dark:bg-slate-800/40 p-4 sm:p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 space-y-3 sm:space-y-4">
                                <h3 className="text-xs font-extrabold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                                    1. Linked Inward RFQ & Customer Details
                                </h3>

                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                                    <div className="sm:col-span-2">
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Linked Inward RFQ <span className="text-slate-400 font-normal">(Optional - Direct Quotation if empty)</span>
                                        </label>
                                        <SearchableSelect
                                            options={[
                                                { value: '', label: '-- None (Direct Customer Quotation) --' },
                                                ...(Array.isArray(rfqs) ? rfqs : []).map(r => ({
                                                    value: r._id,
                                                    label: `${r.rfqNumber} - ${r.customerName || 'Customer'} (${r.items?.length || 0} Items)`
                                                }))
                                            ]}
                                            value={selectedRfqId}
                                            onChange={(val: any) => {
                                                if (!val) {
                                                    setSelectedRfqId('');
                                                    setNewQuote(prev => ({
                                                        ...prev,
                                                        rfq: '',
                                                        rfqId: '',
                                                        rfqNumber: ''
                                                    }));
                                                } else {
                                                    handleSelectRfq(val);
                                                }
                                            }}
                                            placeholder="Select Linked Inward RFQ (Optional)..."
                                        />
                                    </div>

                                    <div className="sm:col-span-2 space-y-1" data-has-error={!!formErrors.customer}>
                                        <label className="flex justify-between items-center text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            <span>Customer / Client <span className="text-rose-500">*</span></span>
                                            {formErrors.customer && <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">{formErrors.customer}</span>}
                                        </label>
                                        <SearchableSelect
                                            options={(Array.isArray(customers) ? customers : []).map(c => ({
                                                value: (c._id || c.id)?.toString(),
                                                label: `${c.name || c.companyName} ${c.code ? `(${c.code})` : ''} ${c.city ? `- ${c.city}` : ''}`.trim()
                                            }))}
                                            value={newQuote.customer}
                                            hasError={!!formErrors.customer}
                                            onChange={(val: any) => handleSelectCustomer(val)}
                                            placeholder="Select Customer..."
                                        />
                                        {!newQuote.customer && (
                                            <input
                                                type="text"
                                                value={newQuote.customerName}
                                                onChange={(e) => {
                                                    setNewQuote({ ...newQuote, customerName: e.target.value });
                                                    if (e.target.value) clearError('customer');
                                                }}
                                                placeholder="Or type customer name directly..."
                                                className={`w-full mt-2 px-3.5 py-2 rounded-xl text-sm font-semibold outline-none transition-all ${
                                                    formErrors.customer
                                                        ? 'bg-rose-50/50 dark:bg-rose-950/40 border border-rose-500 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400'
                                                        : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500/20'
                                                }`}
                                            />
                                        )}
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-indigo-600 dark:text-indigo-400 mb-1.5">
                                            Currency *
                                        </label>
                                        <select
                                            value={newQuote.currency || 'INR'}
                                            onChange={(e) => setNewQuote({ ...newQuote, currency: e.target.value })}
                                            className="w-full px-3.5 py-2 bg-indigo-50/50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl text-sm font-bold text-indigo-700 dark:text-indigo-300 outline-none focus:ring-2 focus:ring-indigo-500/20"
                                        >
                                            {CURRENCY_OPTIONS.map((c) => (
                                                <option key={c.code} value={c.code}>
                                                    {c.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className="space-y-1" data-has-error={!!formErrors.date}>
                                        <label className="flex justify-between items-center text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            <span>Quotation Date <span className="text-rose-500">*</span></span>
                                            {formErrors.date && <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold">{formErrors.date}</span>}
                                        </label>
                                        <input
                                            type="date"
                                            value={newQuote.date}
                                            onChange={(e) => {
                                                setNewQuote({ ...newQuote, date: e.target.value });
                                                if (e.target.value) clearError('date');
                                            }}
                                            className={`w-full px-3.5 py-2 rounded-xl text-sm font-semibold outline-none transition-all ${
                                                formErrors.date
                                                    ? 'bg-rose-50/50 dark:bg-rose-950/40 border border-rose-500 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400'
                                                    : 'bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500/20'
                                            }`}
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Quotation Valid Until
                                        </label>
                                        <input
                                            type="date"
                                            value={newQuote.validUntil}
                                            onChange={(e) => setNewQuote({ ...newQuote, validUntil: e.target.value })}
                                            className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-indigo-500/20"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Transportation / Freight Mode
                                        </label>
                                        <select
                                            value={newQuote.transportationType}
                                            onChange={(e) => setNewQuote({ ...newQuote, transportationType: e.target.value })}
                                            className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none"
                                        >
                                            <option value="Road Freight">Road Freight (By Truck)</option>
                                            <option value="Air Freight">Air Freight (Express)</option>
                                            <option value="Sea Freight">Sea Freight (Cargo)</option>
                                            <option value="Courier Service">Courier Service</option>
                                            <option value="Included">Freight Included in Price</option>
                                            <option value="Ex-Works">Ex-Works (Customer Pickup)</option>
                                        </select>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Freight Charges ({getCurrencySymbol(newQuote.currency)})
                                        </label>
                                        <input
                                            type="number"
                                            min="0"
                                            value={newQuote.transportationCharges}
                                            onChange={(e) => {
                                                const val = Number(e.target.value) || 0;
                                                recalculateTotals(newQuote.items, { transportationCharges: val });
                                            }}
                                            placeholder="0"
                                            className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none"
                                        />
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Packaging Type
                                        </label>
                                        <select
                                            value={newQuote.packagingType}
                                            onChange={(e) => setNewQuote({ ...newQuote, packagingType: e.target.value })}
                                            className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none"
                                        >
                                            <option value="Standard">Standard Box Packing</option>
                                            <option value="Wooden Crate">Wooden Crate Packing</option>
                                            <option value="Palletized">Palletized Stretch Wrap</option>
                                            <option value="Bubble Wrap">Bubble Wrap & Heavy Box</option>
                                            <option value="Custom Export">Custom Export Packing</option>
                                            <option value="None">No Special Packing</option>
                                        </select>
                                    </div>

                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                                            Packaging Charges ({getCurrencySymbol(newQuote.currency)})
                                        </label>
                                        <input
                                            type="number"
                                            min="0"
                                            value={newQuote.packagingCharges}
                                            onChange={(e) => {
                                                const val = Number(e.target.value) || 0;
                                                recalculateTotals(newQuote.items, { packagingCharges: val });
                                            }}
                                            placeholder="0"
                                            className="w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-800 dark:text-slate-200 outline-none"
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* Step 2: Quoted Product Items - All in 1 Line on Desktop */}
                            <div className="bg-slate-50/80 dark:bg-slate-800/40 p-4 sm:p-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 space-y-3">
                                <div className="flex justify-between items-center">
                                    <h3 className="text-xs font-extrabold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                                        2. Quoted Product Items & Rates
                                    </h3>
                                    <button
                                        type="button"
                                        onClick={handleAddItem}
                                        className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-950/80 bg-indigo-50 dark:bg-indigo-950/60 px-3.5 py-1.5 rounded-xl border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                                    >
                                        + Add Item
                                    </button>
                                </div>

                                {/* Desktop Table Header */}
                                <div className="hidden lg:grid grid-cols-12 gap-3 px-3 py-1.5 text-[11px] font-extrabold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                                    <div className="col-span-3">FG Item * (Price List)</div>
                                    <div className="col-span-2">Specifications</div>
                                    <div className="col-span-1 text-center">HSN</div>
                                    <div className="col-span-1 text-center">Qty</div>
                                    <div className="col-span-1 text-center">Unit</div>
                                    <div className="col-span-2 text-right">Unit Rate ({getCurrencySymbol(newQuote.currency)})</div>
                                    <div className="col-span-1 text-center">GST %</div>
                                    <div className="col-span-1 text-right">Action</div>
                                </div>

                                {/* Items Rows */}
                                <div className="space-y-2.5">
                                    {newQuote.items.map((item, idx) => (
                                        <div key={idx} className="p-3 sm:p-3.5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
                                            <div className="grid grid-cols-12 gap-2.5 sm:gap-3 items-center">
                                                
                                                {/* FG Item Column */}
                                                <div className="col-span-12 lg:col-span-3" data-has-error={!!formErrors[`item_${idx}_fgItem`]}>
                                                    <label className="flex justify-between items-center lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        <span>FG Item <span className="text-rose-500">*</span></span>
                                                        {formErrors[`item_${idx}_fgItem`] && <span className="text-[9px] text-rose-600 dark:text-rose-400 font-bold">{formErrors[`item_${idx}_fgItem`]}</span>}
                                                    </label>
                                                    <SearchableSelect
                                                        options={fgOptions}
                                                        value={item.fgItem}
                                                        hasError={!!formErrors[`item_${idx}_fgItem`]}
                                                        onChange={(val: any) => handleItemChange(idx, 'fgItem', val)}
                                                        placeholder="Select FG Item..."
                                                    />
                                                </div>

                                                {/* Specifications */}
                                                <div className="col-span-12 sm:col-span-6 lg:col-span-2">
                                                    <label className="block lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        Specifications
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={item.description || ''}
                                                        onChange={(e) => handleItemChange(idx, 'description', e.target.value)}
                                                        placeholder="Specs, grade, dimensions..."
                                                        className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-medium text-slate-800 dark:text-slate-200 outline-none focus:ring-1 focus:ring-indigo-500"
                                                    />
                                                </div>

                                                {/* HSN Code Column */}
                                                <div className="col-span-6 sm:col-span-3 lg:col-span-1">
                                                    <label className="block lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        HSN
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={item.hsnCode || ''}
                                                        onChange={(e) => handleItemChange(idx, 'hsnCode', e.target.value)}
                                                        placeholder="HSN"
                                                        className="w-full px-2 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-800 dark:text-slate-200 text-center outline-none focus:ring-1 focus:ring-indigo-500"
                                                    />
                                                </div>

                                                {/* Qty */}
                                                <div className="col-span-6 sm:col-span-3 lg:col-span-1" data-has-error={!!formErrors[`item_${idx}_quantity`]}>
                                                    <label className="flex justify-between items-center lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        <span>Qty <span className="text-rose-500">*</span></span>
                                                        {formErrors[`item_${idx}_quantity`] && <span className="text-[9px] text-rose-600 dark:text-rose-400 font-bold">{formErrors[`item_${idx}_quantity`]}</span>}
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min="1"
                                                        value={item.quantity}
                                                        onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                                                        className={`w-full px-2 py-2 border rounded-xl text-xs font-bold text-center outline-none transition-all ${
                                                            formErrors[`item_${idx}_quantity`]
                                                                ? 'bg-rose-50/50 dark:bg-rose-950/40 border-rose-500 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400'
                                                                : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
                                                        }`}
                                                    />
                                                </div>

                                                {/* Unit */}
                                                <div className="col-span-6 sm:col-span-3 lg:col-span-1">
                                                    <label className="block lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        Unit
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={item.unit || 'PCS'}
                                                        onChange={(e) => handleItemChange(idx, 'unit', e.target.value)}
                                                        className="w-full px-2 py-2 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 text-center"
                                                    />
                                                </div>

                                                {/* Rate */}
                                                <div className="col-span-6 sm:col-span-4 lg:col-span-2" data-has-error={!!formErrors[`item_${idx}_rate`]}>
                                                    <label className="flex justify-between items-center lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        <span>Rate <span className="text-rose-500">*</span></span>
                                                        {formErrors[`item_${idx}_rate`] && <span className="text-[9px] text-rose-600 dark:text-rose-400 font-bold">{formErrors[`item_${idx}_rate`]}</span>}
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="0.01"
                                                        value={item.rate}
                                                        onChange={(e) => handleItemChange(idx, 'rate', e.target.value)}
                                                        placeholder={`Rate ${getCurrencySymbol(newQuote.currency)}`}
                                                        className={`w-full px-3 py-2 border rounded-xl text-xs font-extrabold text-right font-mono outline-none transition-all ${
                                                            formErrors[`item_${idx}_rate`]
                                                                ? 'bg-rose-50/50 dark:bg-rose-950/40 border-rose-500 text-rose-900 dark:text-rose-100 ring-1 ring-rose-400'
                                                                : 'bg-slate-50 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-indigo-600 dark:text-indigo-400'
                                                        }`}
                                                    />
                                                </div>

                                                {/* GST % */}
                                                <div className="col-span-4 sm:col-span-3 lg:col-span-1">
                                                    <label className="block lg:hidden text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                                                        GST %
                                                    </label>
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        max="28"
                                                        value={item.taxRate}
                                                        onChange={(e) => handleItemChange(idx, 'taxRate', e.target.value)}
                                                        className="w-full px-2 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 text-center"
                                                    />
                                                </div>

                                                {/* Action Column */}
                                                <div className="col-span-2 sm:col-span-2 lg:col-span-1 flex justify-end items-end pb-0.5 gap-1.5">
                                                    {idx === newQuote.items.length - 1 && (
                                                        <button
                                                            type="button"
                                                            onClick={handleAddItem}
                                                            className="p-2 text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 dark:hover:bg-indigo-900 border border-indigo-200 dark:border-indigo-800 rounded-xl transition-colors cursor-pointer shadow-2xs"
                                                            title="Add Next Line Item"
                                                        >
                                                            <Plus size={18} />
                                                        </button>
                                                    )}
                                                    {newQuote.items.length > 1 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveItem(idx)}
                                                            className="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition-colors cursor-pointer"
                                                            title="Remove Item"
                                                        >
                                                            <X size={18} />
                                                        </button>
                                                    )}
                                                </div>

                                            </div>
                                        </div>
                                    ))}
                                </div>

                                {/* Bottom Add Line Item Bar */}
                                <div className="pt-1.5">
                                    <button
                                        type="button"
                                        onClick={handleAddItem}
                                        className="w-full py-3 px-4 border-2 border-dashed border-indigo-200 hover:border-indigo-500 dark:border-indigo-800/80 dark:hover:border-indigo-500 bg-indigo-50/40 hover:bg-indigo-50 dark:bg-indigo-950/20 dark:hover:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-bold rounded-2xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-2xs cursor-pointer active:scale-[0.99] group"
                                    >
                                        <Plus size={16} className="text-indigo-600 dark:text-indigo-400 group-hover:scale-110 transition-transform" />
                                        <span>+ Add New Line Item</span>
                                    </button>
                                </div>
                            </div>

                            {/* Summary Card */}
                            <div className="bg-indigo-50/70 dark:bg-indigo-950/40 p-4 sm:p-5 rounded-2xl border border-indigo-200 dark:border-indigo-800 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
                                <div className="text-xs space-y-1.5">
                                    <div className="font-bold text-slate-700 dark:text-slate-300">
                                        Taxable Subtotal: <span className="font-mono text-slate-900 dark:text-white">{getCurrencySymbol(newQuote.currency)}{newQuote.subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                    <div className="font-bold text-slate-700 dark:text-slate-300">
                                        Total Tax (GST): <span className="font-mono text-slate-900 dark:text-white">{getCurrencySymbol(newQuote.currency)}{newQuote.taxAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                    </div>
                                    {Number(newQuote.transportationCharges || 0) > 0 && (
                                        <div className="font-bold text-slate-700 dark:text-slate-300">
                                            Freight / Transport ({newQuote.transportationType || 'Transport'}): <span className="font-mono text-slate-900 dark:text-white">+{getCurrencySymbol(newQuote.currency)}{Number(newQuote.transportationCharges).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    )}
                                    {Number(newQuote.packagingCharges || 0) > 0 && (
                                        <div className="font-bold text-slate-700 dark:text-slate-300">
                                            Packaging ({newQuote.packagingType || 'Packaging'}): <span className="font-mono text-slate-900 dark:text-white">+{getCurrencySymbol(newQuote.currency)}{Number(newQuote.packagingCharges).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                                        </div>
                                    )}
                                </div>
                                <div className="text-left sm:text-right">
                                    <span className="text-[10px] font-bold text-indigo-600 uppercase tracking-wider block">Grand Total ({newQuote.currency || 'INR'})</span>
                                    <span className="text-xl sm:text-2xl font-black text-indigo-600 dark:text-indigo-400 font-mono">
                                        {getCurrencySymbol(newQuote.currency)}{newQuote.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </span>
                                </div>
                            </div>

                        </div>

                        <div className="p-3.5 sm:p-5 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-800 flex flex-col-reverse sm:flex-row justify-end gap-2.5 sm:gap-3 flex-shrink-0">
                            <button onClick={() => { setIsCreateModalOpen(false); setEditingQuote(null); }} className="w-full sm:w-auto px-5 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-700 dark:text-slate-300 font-semibold text-sm hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer">
                                Cancel
                            </button>
                            <button
                                onClick={handleCreateQuoteSubmit}
                                disabled={submitting}
                                className="w-full sm:w-auto px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl transition-all shadow-md shadow-indigo-600/20 flex items-center justify-center gap-2 cursor-pointer"
                            >
                                <FileText size={16} />
                                {submitting ? 'Saving...' : (editingQuote ? 'Update Outward Quote' : 'Save Outward Quote')}
                            </button>
                        </div>

                    </div>
                </div>
            )}

            {/* View Quotation & User Audit Details Modal */}
            {selectedQuote && (
                <div className="fixed inset-0 z-[200] flex items-center justify-center p-2 sm:p-4 md:p-6 bg-slate-950/75 backdrop-blur-md animate-in fade-in duration-200">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl w-full max-w-[98vw] xl:max-w-7xl 2xl:max-w-[1550px] overflow-hidden border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh]">
                        
                        <div className="p-4 sm:p-5 bg-white dark:bg-slate-900 text-slate-900 dark:text-white flex justify-between items-center flex-shrink-0 border-b border-slate-200 dark:border-slate-800">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                                    <FileText size={20} />
                                </div>
                                <div className="min-w-0">
                                    <h2 className="text-base sm:text-lg font-black font-mono tracking-tight text-indigo-600 dark:text-indigo-400 truncate">{selectedQuote.quotationNumber}</h2>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">Outward Sales Quotation & User Audit Details</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedQuote(null)}
                                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 ml-2"
                                title="Close"
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div className="p-3.5 sm:p-6 overflow-y-auto space-y-4 sm:space-y-5">
                            
                            {/* General Status & Interactive Control */}
                            <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 text-xs bg-slate-50 dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700">
                                <div>
                                    <span className="text-slate-400 block mb-0.5">Linked RFQ Number:</span>
                                    <strong className="text-indigo-600 dark:text-indigo-400 font-mono font-bold">
                                        {selectedQuote.rfqNumber || selectedQuote.rfq?.rfqNumber || 'Direct'}
                                    </strong>
                                </div>

                                <div>
                                    <span className="text-slate-400 block mb-0.5">Quotation Date:</span>
                                    <strong className="text-slate-800 dark:text-slate-200 font-bold">
                                        {selectedQuote.date ? new Date(selectedQuote.date).toLocaleDateString('en-GB') : 'N/A'}
                                    </strong>
                                </div>

                                <div>
                                    <span className="text-slate-400 block mb-0.5">Valid Until:</span>
                                    <strong className="text-rose-600 font-bold">
                                        {selectedQuote.validUntil ? new Date(selectedQuote.validUntil).toLocaleDateString('en-GB') : 'N/A'}
                                    </strong>
                                </div>

                                <div>
                                    <span className="text-slate-400 block mb-0.5">Currency:</span>
                                    <strong className="text-indigo-600 dark:text-indigo-400 font-bold">
                                        {selectedQuote.currency || 'INR'} ({getCurrencySymbol(selectedQuote.currency)})
                                    </strong>
                                </div>

                                <div>
                                    <span className="text-slate-400 block mb-0.5">Current Status:</span>
                                    <select
                                        value={selectedQuote.status || 'Draft'}
                                        onChange={(e) => handleStatusChange(selectedQuote._id, e.target.value)}
                                        className="px-3 py-1 rounded-xl text-xs font-bold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-300 dark:border-indigo-700 outline-none cursor-pointer"
                                    >
                                        <option value="Draft">Draft</option>
                                        <option value="Pending Approval">Pending Approval</option>
                                        <option value="Approved">Approved</option>
                                        <option value="Sent">Sent</option>
                                        <option value="Rejected">Rejected</option>
                                        <option value="Closed">Closed</option>
                                    </select>
                                </div>
                            </div>

                            {/* User Audit Information Box */}
                            <div className="p-4 bg-indigo-50/60 dark:bg-indigo-950/40 rounded-2xl border border-indigo-200 dark:border-indigo-800 space-y-3">
                                <h4 className="text-xs font-extrabold text-indigo-900 dark:text-indigo-200 uppercase tracking-wider flex items-center gap-1.5">
                                    <ShieldCheck size={16} className="text-indigo-600 dark:text-indigo-400" />
                                    User Audit Tracking & Ownership
                                </h4>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                                    <div className="flex items-center gap-2 bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-indigo-100 dark:border-indigo-900">
                                        <User size={16} className="text-indigo-600 shrink-0" />
                                        <div className="truncate">
                                            <span className="text-[10px] text-slate-400 block">Prepared / Created By User</span>
                                            <strong className="text-slate-800 dark:text-slate-200 font-bold truncate block">{getUserName(selectedQuote.preparedBy || selectedQuote.createdBy)}</strong>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-2 bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-indigo-100 dark:border-indigo-900">
                                        <UserCheck size={16} className="text-emerald-600 shrink-0" />
                                        <div className="truncate">
                                            <span className="text-[10px] text-slate-400 block">Last Updated By User</span>
                                            <strong className="text-slate-800 dark:text-slate-200 font-bold truncate block">{getUserName(selectedQuote.updatedBy || selectedQuote.preparedBy || selectedQuote.createdBy)}</strong>
                                        </div>
                                    </div>
                                </div>

                                {/* Status Audit History Log */}
                                {Array.isArray(selectedQuote.statusHistory) && selectedQuote.statusHistory.length > 0 && (
                                    <div className="pt-2 border-t border-indigo-100 dark:border-indigo-900 space-y-2">
                                        <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1">
                                            <History size={13} /> Status Audit History Log
                                        </span>
                                        <div className="space-y-1.5 max-h-32 overflow-y-auto custom-scrollbar">
                                            {selectedQuote.statusHistory.map((h: any, idx: number) => (
                                                <div key={idx} className="flex justify-between items-center text-[11px] bg-white/80 dark:bg-slate-900/80 px-3 py-1.5 rounded-lg border border-indigo-100/60 dark:border-indigo-900/60">
                                                    <div className="flex items-center gap-2">
                                                        <span className="font-bold px-2 py-0.5 bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-200 rounded text-[10px]">
                                                            {h.status}
                                                        </span>
                                                        <span className="text-slate-600 dark:text-slate-400 font-medium">By: {getUserName(h.updatedBy)}</span>
                                                    </div>
                                                    <span className="text-slate-400 font-mono text-[10px]">
                                                        {h.updatedAt ? new Date(h.updatedAt).toLocaleString('en-GB') : ''}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Customer Info Card */}
                            <div className="p-4 bg-slate-50 dark:bg-slate-800 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs">
                                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                                    <Building2 size={14} className="text-indigo-500" /> Customer Information
                                </h4>
                                <div className="font-extrabold text-slate-900 dark:text-white text-sm">
                                    {selectedQuote.customerName || selectedQuote.customer?.name || 'Customer'}
                                </div>
                                <div className="text-slate-500 font-medium space-x-3">
                                    {selectedQuote.customerEmail && <span>Email: {selectedQuote.customerEmail}</span>}
                                    {selectedQuote.customerPhone && <span>Phone: {selectedQuote.customerPhone}</span>}
                                </div>
                            </div>

                            {/* Requested Items Section */}
                            <div>
                                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Quoted Items & Pricing Breakdown</h4>
                                <div className="border rounded-xl overflow-hidden">
                                    <table className="w-full text-xs text-left">
                                        <thead className="bg-slate-100 dark:bg-slate-800 font-bold text-slate-600">
                                            <tr>
                                                <th className="p-3">Product / FG Item</th>
                                                <th className="p-3 text-center">HSN</th>
                                                <th className="p-3 text-center">Quantity</th>
                                                <th className="p-3 text-right">Unit Rate ({selectedQuote.currency || 'INR'})</th>
                                                <th className="p-3 text-right">Taxable Value ({selectedQuote.currency || 'INR'})</th>
                                                <th className="p-3 text-center">GST %</th>
                                                <th className="p-3 text-right">Line Total ({selectedQuote.currency || 'INR'})</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y">
                                            {(selectedQuote.items || []).map((item: any, idx: number) => {
                                                const qty = Number(item.quantity) || 1;
                                                const rate = Number(item.rate || item.unitPrice) || 0;
                                                const lineSub = qty * rate;
                                                const tax = Number(item.taxRate != null ? item.taxRate : 18);
                                                const lineTax = item.taxAmount != null ? Number(item.taxAmount) : (lineSub * (tax / 100));
                                                const lineTotal = lineSub + lineTax;
                                                const itemDesc = item.description || item.fgItem?.description || '';

                                                return (
                                                    <tr key={idx}>
                                                        <td className="p-3 font-bold">
                                                            <div>{item.fgItem?.name || item.productName || 'FG Item'}</div>
                                                            {itemDesc && <div className="text-[11px] font-normal italic text-slate-500 mt-0.5">{itemDesc}</div>}
                                                        </td>
                                                        <td className="p-3 text-center font-mono text-xs text-slate-600 dark:text-slate-400">{item.hsnCode || item.hsn || '-'}</td>
                                                        <td className="p-3 text-center font-bold text-indigo-600">{qty} {item.unit || 'PCS'}</td>
                                                        <td className="p-3 text-right font-bold font-mono">{getCurrencySymbol(selectedQuote.currency)}{rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                        <td className="p-3 text-right font-mono font-bold text-slate-700 dark:text-slate-300">{getCurrencySymbol(selectedQuote.currency)}{lineSub.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                        <td className="p-3 text-center font-bold text-slate-600">{tax}%</td>
                                                        <td className="p-3 text-right font-extrabold font-mono text-indigo-600">{getCurrencySymbol(selectedQuote.currency)}{lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                                {(() => {
                                    let cSub = 0;
                                    let cTax = 0;
                                    (selectedQuote.items || []).forEach((it: any) => {
                                        const q = Number(it.quantity || 0);
                                        const r = Number(it.rate || it.unitPrice || 0);
                                        const ls = q * r;
                                        const tx = Number(it.taxRate != null ? it.taxRate : 18);
                                        const lt = it.taxAmount != null ? Number(it.taxAmount) : (ls * (tx / 100));
                                        cSub += ls;
                                        cTax += lt;
                                    });
                                    const sub = selectedQuote.subtotal != null && Number(selectedQuote.subtotal) > 0 ? Number(selectedQuote.subtotal) : cSub;
                                    const tax = selectedQuote.taxAmount != null && Number(selectedQuote.taxAmount) > 0 ? Number(selectedQuote.taxAmount) : cTax;
                                    const trans = Number(selectedQuote.transportationCharges || 0);
                                    const pack = Number(selectedQuote.packagingCharges || 0);
                                    const grand = selectedQuote.totalAmount != null && Number(selectedQuote.totalAmount) > 0 ? Number(selectedQuote.totalAmount) : (sub + tax + trans + pack);

                                    return (
                                        <div className="mt-3 p-3.5 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row justify-between items-start sm:items-center text-xs gap-2">
                                            <div className="space-y-1">
                                                <div>Taxable Subtotal: <span className="font-bold font-mono">{getCurrencySymbol(selectedQuote.currency)}{sub.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
                                                <div>Total GST: <span className="font-bold font-mono">{getCurrencySymbol(selectedQuote.currency)}{tax.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>
                                                {trans > 0 && <div>Freight ({selectedQuote.transportationType || 'Transport'}): <span className="font-bold font-mono">+{getCurrencySymbol(selectedQuote.currency)}{trans.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>}
                                                {pack > 0 && <div>Packaging ({selectedQuote.packagingType || 'Packaging'}): <span className="font-bold font-mono">+{getCurrencySymbol(selectedQuote.currency)}{pack.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>}
                                            </div>
                                            <div className="sm:text-right">
                                                <span className="text-[10px] font-bold text-slate-500 uppercase block">Grand Total</span>
                                                <span className="text-base sm:text-lg font-black font-mono text-indigo-600 dark:text-indigo-400">
                                                    {getCurrencySymbol(selectedQuote.currency)}{grand.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>

                        <div className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-800 flex flex-wrap gap-2.5 justify-between items-center border-t border-slate-200 dark:border-slate-700">
                            <div className="flex flex-wrap gap-2">
                                <button
                                    onClick={() => handlePrintQuotePdf(selectedQuote)}
                                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl transition-colors flex items-center gap-1 shadow-sm cursor-pointer"
                                >
                                    <Printer size={14} /> Print PDF
                                </button>
                                <button
                                    onClick={() => {
                                        const quoteToEdit = selectedQuote;
                                        setSelectedQuote(null);
                                        handleOpenEditModal(quoteToEdit);
                                    }}
                                    className="px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 font-bold text-xs rounded-xl transition-colors flex items-center gap-1 cursor-pointer"
                                >
                                    <Edit2 size={14} /> Edit Quotation
                                </button>
                                <button
                                    onClick={() => handleDeleteQuote(selectedQuote)}
                                    className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400 font-bold text-xs rounded-xl transition-colors flex items-center gap-1 cursor-pointer"
                                >
                                    <Trash2 size={14} /> Delete
                                </button>
                            </div>
                            <button onClick={() => setSelectedQuote(null)} className="px-5 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white font-bold text-xs rounded-xl transition-colors cursor-pointer">
                                Close
                            </button>
                        </div>

                    </div>
                </div>
            )}

        </div>
    );
}
