import { getSessionAuthFlag } from "@/src/lib/session";
/**
 * Client-Side Frontend PDF & Document Generator
 * Renders Returnable Delivery Challan in 3 Copies (Consignee, Transporter, Consignor)
 * Fully populating Vendor address, GST, PAN, and Company details directly in the browser.
 */

import { getCurrencySymbol, convertAmountToWords, formatCurrencyAmount } from "./currencyHelper";
import { API_BASE_URL } from "./config";
import { resolveLineItemDisplay, resolveGrnLineItemDisplay } from "./dualUomHelper";

let _memoryCompanyInfo: any = null;

export const resolveCompanyInfo = (companyInfo?: any): any => {
    let resolved = companyInfo && (companyInfo.companyName || companyInfo.name || companyInfo.legalName) ? { ...companyInfo } : null;

    if (!resolved && _memoryCompanyInfo) {
        resolved = { ..._memoryCompanyInfo };
    }

    if (!resolved && typeof window !== 'undefined') {
        try {
            const storeCached = localStorage.getItem("storeCompanyInfo");
            const storedCompany = localStorage.getItem("companyInfo");
            const storedUser = localStorage.getItem("userInfo");

            if (storeCached) {
                resolved = JSON.parse(storeCached);
            } else if (storedCompany) {
                resolved = JSON.parse(storedCompany);
            } else if (storedUser) {
                const parsedUser = JSON.parse(storedUser);
                resolved = parsedUser.company || parsedUser;
            }
        } catch (e) {
            console.warn("Could not parse company info from localStorage:", e);
        }
    }

    if (companyInfo && typeof companyInfo === 'object') {
        resolved = { ...(resolved || {}), ...companyInfo };
    }

    if (resolved && (resolved.companyName || resolved.name || resolved.legalName)) {
        _memoryCompanyInfo = resolved;
    }

    return resolved || {};
};

export const fetchCompanyInfoFromApi = async (): Promise<any> => {
    try {
        if (typeof window === 'undefined') return null;
        const token = getSessionAuthFlag();
        if (!token) return null;
        const res = await fetch(`${API_BASE_URL}/api/store/company-info`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.ok) {
            const data = await res.json();
            if (data && (data.companyName || data.name || data.legalName)) {
                _memoryCompanyInfo = data;
                try {
                    localStorage.setItem('storeCompanyInfo', JSON.stringify(data));
                } catch (e) {}
                return data;
            }
        }
    } catch (e) {
        console.error("Failed to fetch company info from API:", e);
    }
    return null;
};

export interface PrintDocumentData {
    doc: any;
    companyInfo?: any;
    vendors?: any[];
}

export const generateFrontendReturnableDCPDF = (data: any) => {
    const rawData = Array.isArray(data) ? (data[0] || {}) : (data || {});
    const doc = rawData.doc || rawData;
    const vendors = rawData.vendors || [];

    if (!doc) {
        alert("No document data provided for PDF generation");
        return;
    }

    // 1. Resolve Vendor Details
    let vendorObj: any = doc.vendor;
    if (typeof doc.vendor === 'string') {
        vendorObj = vendors.find((v: any) => v._id === doc.vendor) || { name: doc.vendor };
    }

    const vendorName = vendorObj?.name || vendorObj?.vendorName || doc.vendorName || 'SUPPLIER / CONSIGNEE';
    const vendorAddress = vendorObj?.address || vendorObj?.billingAddress || vendorObj?.street || '';
    const vendorCityState = `${vendorObj?.city || ''} ${vendorObj?.state || ''} ${vendorObj?.pincode ? '-' + vendorObj?.pincode : ''}`.trim();
    const vendorGst = vendorObj?.gst || vendorObj?.gstNumber || vendorObj?.gstin || 'N/A';
    const vendorPan = vendorObj?.pan || vendorObj?.panNumber || 'N/A';
    const vendorPhone = vendorObj?.phone || vendorObj?.contactNumber || vendorObj?.mobile || '';
    const vendorEmail = vendorObj?.email || '';

    // 2. Resolve Company Details
    const comp = resolveCompanyInfo(data.companyInfo);
    const compName = comp?.companyName || comp?.name || comp?.legalName || comp?.tradeName || 'COMPANY NAME';
    const compAddress = comp?.billingAddress || comp?.address || [comp?.city, comp?.state, comp?.pincode].filter(Boolean).join(', ') || '';
    const compPhone = comp?.contactNumber || comp?.phone || '';
    const compEmail = comp?.email || '';
    const compGst = comp?.gstNumber || comp?.gstin || comp?.gst || 'N/A';
    const compPan = comp?.panNumber || comp?.pan || 'N/A';

    const copyTypes = [
        'ORIGINAL FOR CONSIGNEE',
        'DUPLICATE FOR TRANSPORTER',
        'TRIPLICATE FOR CONSIGNOR / FILE COPY'
    ];

    const isAssemblyMode = doc.operationMode === 'assembly';
    const assemblyOutput = doc.assemblyOutputItem;

    // Build Items Section HTML
    let totalSentQty = 0;
    let totalExpectedQty = 0;
    let totalProcessValue = 0;
    let totalJwCharges = 0;
    let itemsSectionHtml = '';

    const items = doc.items || [];

    if (isAssemblyMode) {
        let compRows = '';
        if (items.length > 0) {
            items.forEach((item: any, idx: number) => {
                const isSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit && item.selectedUnit === item.secondaryUnit);
                const sentQty = isSec 
                    ? (Number(item.secondaryQuantitySent) || (Number(item.quantitySent || 0) * Number(item.conversionFactor || 1))) 
                    : Number(item.quantitySent || 0);
                const sentUnit = isSec ? item.secondaryUnit : (item.unit || 'PCS');
                totalSentQty += sentQty;

                const matVal = Number(item.unitPrice != null ? item.unitPrice : item.processRate) || 0;
                const lineVal = item.processAmount != null && Number(item.processAmount) > 0
                    ? Number(item.processAmount)
                    : (sentQty * matVal);
                totalProcessValue += lineVal;

                compRows += `
                    <tr>
                        <td style="text-align: center; padding: 5px 3px;">${idx + 1}</td>
                        <td style="text-align: left; font-weight: bold; padding: 5px 6px;">
                            ${item.itemName || ''}
                            ${item.description ? `<div style="font-size: 8px; color: #475569; font-weight: normal; font-style: italic; margin-top: 2px;">${item.description}</div>` : ''}
                        </td>
                        <td style="text-align: center; font-weight: bold; padding: 5px 4px;">
                            ${sentQty} ${sentUnit}
                        </td>
                        <td style="text-align: left; padding: 5px 6px;"><b>${item.processType || (doc.purpose === 'Others' && doc.otherPurpose ? doc.otherPurpose : doc.purpose) || 'Job Work'}</b></td>
                        <td style="text-align: center; font-family: monospace; font-weight: bold; padding: 5px 4px;">${matVal > 0 ? '₹' + matVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                        <td style="text-align: right; font-family: monospace; font-weight: bold; padding: 5px 6px;">${lineVal > 0 ? '₹' + lineVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}</td>
                    </tr>
                `;
            });

            for (let i = items.length; i < 4; i++) {
                compRows += `<tr><td style="height: 22px;"></td><td></td><td></td><td></td><td></td><td></td></tr>`;
            }
        } else {
            compRows = `<tr><td colspan="6" style="text-align: center; padding: 30px;">No components listed</td></tr>`;
        }

        const isOutSec = Boolean(assemblyOutput?.hasSecondaryUnit && assemblyOutput?.secondaryUnit && assemblyOutput?.selectedUnit === assemblyOutput?.secondaryUnit);
        totalExpectedQty = isOutSec 
            ? Number(assemblyOutput?.secondaryQuantityToBeReceived || (Number(assemblyOutput?.quantityToBeReceived || 0) * Number(assemblyOutput?.conversionFactor || 1))) 
            : Number(assemblyOutput?.quantityToBeReceived || 0);
        const outUnit = isOutSec ? assemblyOutput?.secondaryUnit : (assemblyOutput?.receivingUnit || 'PCS');

        const asmbRate = Number(assemblyOutput?.processRate) || 0;
        const asmbAmt = (assemblyOutput?.processAmount != null && Number(assemblyOutput.processAmount) > 0)
            ? Number(assemblyOutput.processAmount)
            : (totalExpectedQty * asmbRate);
        totalJwCharges = asmbAmt;

        itemsSectionHtml = `
            <!-- Components Sent Table -->
            <div style="font-weight: bold; font-size: 10px; color: #334155; margin-bottom: 4px; text-transform: uppercase;">
                1. Dispatched Components / Kit Bill of Materials:
            </div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 10px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #f1f5f9; text-transform: uppercase; font-weight: bold;">
                    <tr>
                        <th style="width: 5%; padding: 6px 3px; text-align: center;">Sl</th>
                        <th style="width: 45%; padding: 6px 6px; text-align: left;">Component / Material Dispatched</th>
                        <th style="width: 15%; padding: 6px 4px; text-align: center;">Dispatched Qty</th>
                        <th style="width: 15%; padding: 6px 6px; text-align: left;">Process</th>
                        <th style="width: 10%; padding: 6px 4px; text-align: center;">Mat Val (₹)</th>
                        <th style="width: 10%; padding: 6px 6px; text-align: right;">Amount (₹)</th>
                    </tr>
                </thead>
                <tbody>
                    ${compRows}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #64748b;">
                    <tr>
                        <td colspan="2" style="padding: 6px 8px; text-align: right;">Total Components Sent Qty =</td>
                        <td style="padding: 6px 4px; text-align: center;">${totalSentQty}</td>
                        <td colspan="2" style="padding: 6px 8px; text-align: right;">Total Est. Material Value =</td>
                        <td style="padding: 6px 6px; text-align: right; font-family: monospace; font-size: 11px;">₹${totalProcessValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                </tfoot>
            </table>

            <!-- Target Consolidated Return Box -->
            <div style="border: 2px solid #1e3a8a; background: #f8fafc; border-radius: 4px; padding: 8px 12px; margin-bottom: 12px;">
                <div style="font-size: 9px; font-weight: 800; color: #1e3a8a; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: 1px solid #cbd5e1; padding-bottom: 3px; margin-bottom: 5px;">
                    2. Inward Material (Expected Return Deliverable)
                </div>
                <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                    <tr>
                        <td style="width: 50%; vertical-align: top;">
                            <div style="font-size: 9px; color: #64748b; font-weight: bold; text-transform: uppercase;">Finished Product / Sub-Assembly:</div>
                            <div style="font-weight: 800; font-size: 13px; color: #0f172a; margin-top: 2px;">${assemblyOutput?.itemName || 'Consolidated Assembly Product'}</div>
                            ${assemblyOutput?.description ? `<div style="font-size: 9px; color: #475569; font-style: italic; margin-top: 2px;">${assemblyOutput.description}</div>` : ''}
                            ${assemblyOutput?.processType ? `<div style="font-size: 9px; color: #1e3a8a; font-weight: bold; margin-top: 3px;">Process: ${assemblyOutput.processType}</div>` : ''}
                        </td>
                        <td style="width: 25%; vertical-align: top; text-align: center;">
                            <div style="font-size: 9px; color: #64748b; font-weight: bold; text-transform: uppercase;">Expected Return Qty:</div>
                            <div style="font-weight: 900; font-size: 15px; color: #1e3a8a; margin-top: 2px;">
                                ${totalExpectedQty} ${outUnit}
                            </div>
                            <div style="font-size: 9px; color: #475569; margin-top: 3px;">
                                Stock Receipt: <b style="color: #0f172a;">Shopfloor WIP FG</b>
                            </div>
                        </td>
                        <td style="width: 25%; vertical-align: top; text-align: right;">
                            <div style="font-size: 9px; color: #64748b; font-weight: bold; text-transform: uppercase;">JW Rate:</div>
                            <div style="font-weight: 900; font-size: 13px; color: #0f172a; margin-top: 2px; font-family: monospace;">
                                ${asmbRate > 0 ? '₹' + asmbRate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                            </div>
                            <div style="font-size: 9px; color: #1e3a8a; font-weight: bold; margin-top: 4px; font-family: monospace;">
                                JW Charges: ₹${asmbAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </div>
                        </td>
                    </tr>
                </table>
            </div>
        `;
    } else {
        let rowIdx = 0;
        let itemsTableRowsHtml = '';

        if (items.length > 0) {
            items.forEach((item: any, idx: number) => {
                const isItemSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit && item.selectedUnit === item.secondaryUnit);
                const sentQty = isItemSec
                    ? (Number(item.secondaryQuantitySent) || (Number(item.quantitySent || 0) * Number(item.conversionFactor || 1)))
                    : Number(item.quantitySent || 0);
                const sentUnit = isItemSec ? item.secondaryUnit : (item.unit || 'PCS');
                totalSentQty += sentQty;

                const matVal = Number(item.unitPrice || 0);
                totalProcessValue += (sentQty * matVal);

                const retList = (item.returningItems && item.returningItems.length > 0)
                    ? item.returningItems
                    : [{
                        receivedItemName: item.receivedItemName || item.itemToBeReceived || item.itemName,
                        quantityToBeReceived: item.quantityToBeReceived || item.quantitySent,
                        receivingUnit: item.receivingUnit || item.unit || 'PCS',
                        hasSecondaryUnit: item.hasSecondaryUnit,
                        secondaryUnit: item.secondaryUnit,
                        conversionFactor: item.conversionFactor,
                        secondaryQuantityToBeReceived: item.secondaryQuantityToBeReceived,
                        selectedUnit: item.selectedUnit,
                        processRate: item.processRate,
                        processAmount: item.processAmount,
                        description: item.description
                    }];

                retList.forEach((ret: any, rIdx: number) => {
                    rowIdx++;
                    const isRetSec = Boolean(ret.hasSecondaryUnit && ret.secondaryUnit && (ret.selectedUnit === ret.secondaryUnit || (!ret.selectedUnit && item.selectedUnit === item.secondaryUnit)));
                    const expQty = isRetSec
                        ? (Number(ret.secondaryQuantityToBeReceived) || (Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : (retList.length === 1 ? (item.quantityToBeReceived || item.quantitySent) : 0)) * Number(ret.conversionFactor || 1)))
                        : Number(ret.quantityToBeReceived != null ? ret.quantityToBeReceived : (retList.length === 1 ? (item.quantityToBeReceived || item.quantitySent) : 0)) || 0;
                    const expUnit = isRetSec ? ret.secondaryUnit : (ret.receivingUnit || ret.unit || 'PCS');
                    totalExpectedQty += expQty;

                    const retRate = Number(
                        ret.processRate != null 
                            ? ret.processRate 
                            : (rIdx === 0 && retList.length === 1 ? (item.processRate != null ? item.processRate : item.unitPrice) : 0)
                    ) || 0;
                    const retAmount = (ret.processAmount != null && Number(ret.processAmount) > 0)
                        ? Number(ret.processAmount)
                        : (expQty * retRate);
                    totalJwCharges += retAmount;

                    let procStr = `<b>${item.processType || (doc.purpose === 'Others' && doc.otherPurpose ? doc.otherPurpose : doc.purpose) || 'Job Work'}</b>`;
                    if (item.unitPrice && Number(item.unitPrice) > 0) {
                        procStr += `<div style="font-size: 8px; color: #475569; margin-top: 2px;">Mat Val: ₹${Number(item.unitPrice).toFixed(2)}/${sentUnit || item.unit || 'unit'}</div>`;
                    }

                    itemsTableRowsHtml += `
                        <tr>
                            ${rIdx === 0 ? `<td rowspan="${retList.length}" style="text-align: center; padding: 5px 3px;">${idx + 1}</td>` : ''}
                            ${rIdx === 0 ? `<td rowspan="${retList.length}" style="text-align: left; font-weight: bold; padding: 5px 6px;">
                                ${item.itemName || ''}
                                ${item.description ? `<div style="font-size: 8px; color: #475569; font-weight: normal; font-style: italic; margin-top: 2px;">${item.description}</div>` : ''}
                            </td>` : ''}
                            ${rIdx === 0 ? `<td rowspan="${retList.length}" style="text-align: center; font-weight: bold; padding: 5px 4px;">
                                ${sentQty} ${sentUnit}
                            </td>` : ''}
                            <td style="text-align: left; font-weight: bold; color: #1e3a8a; padding: 5px 6px;">
                                ${ret.receivedItemName || ''}
                                ${ret.description ? `<div style="font-size: 8px; color: #475569; font-weight: normal; font-style: italic; margin-top: 2px;">${ret.description}</div>` : ''}
                            </td>
                            <td style="text-align: center; padding: 5px 4px;">
                                <b>${expQty} ${expUnit}</b>
                            </td>
                            <td style="text-align: right; font-family: monospace; font-weight: bold; padding: 5px 6px; color: #0f172a;">
                                ${retRate > 0 ? '₹' + retRate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                            </td>
                            <td style="text-align: right; font-family: monospace; font-weight: 900; padding: 5px 6px; color: #1e3a8a;">
                                ${retAmount > 0 ? '₹' + retAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'}
                            </td>
                            ${rIdx === 0 ? `<td rowspan="${retList.length}" style="text-align: left; padding: 5px 6px;">${procStr}</td>` : ''}
                        </tr>
                    `;
                });
            });

            // Fill blank rows for full page rendering
            for (let i = rowIdx; i < 5; i++) {
                itemsTableRowsHtml += `
                    <tr>
                        <td style="height: 24px;"></td>
                        <td></td><td></td><td></td><td></td><td></td><td></td><td></td>
                    </tr>
                `;
            }
        } else {
            itemsTableRowsHtml = `<tr><td colspan="8" style="text-align: center; padding: 40px;">No items listed</td></tr>`;
        }

        itemsSectionHtml = `
            <!-- Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #f1f5f9; text-transform: uppercase; font-weight: bold;">
                    <tr>
                        <th style="width: 4%; padding: 6px 3px; text-align: center;">Sl</th>
                        <th style="width: 22%; padding: 6px 6px; text-align: left;">Items Sent</th>
                        <th style="width: 10%; padding: 6px 4px; text-align: center;">Sent Qty</th>
                        <th style="width: 22%; padding: 6px 6px; text-align: left;">Items to be Received</th>
                        <th style="width: 10%; padding: 6px 4px; text-align: center;">Expected Qty</th>
                        <th style="width: 10%; padding: 6px 6px; text-align: right;">JW Rate (₹)</th>
                        <th style="width: 10%; padding: 6px 6px; text-align: right;">JW Amount (₹)</th>
                        <th style="width: 12%; padding: 6px 6px; text-align: left;">Process / Purpose</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #64748b;">
                    <tr>
                        <td colspan="2" style="padding: 6px 8px; text-align: right;">Total Sent Qty =</td>
                        <td style="padding: 6px 4px; text-align: center;">${totalSentQty}</td>
                        <td style="padding: 6px 8px; text-align: right;">Total Exp Qty =</td>
                        <td style="padding: 6px 4px; text-align: center;">${totalExpectedQty}</td>
                        <td style="padding: 6px 8px; text-align: right;">Total JW:</td>
                        <td style="padding: 6px 6px; text-align: right; font-family: monospace; font-size: 11px; color: #1e3a8a;">₹${totalJwCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td></td>
                    </tr>
                </tfoot>
            </table>
        `;
    }

    // Resolve Important Notes (Serial-wise)
    const docNotes: string[] = (Array.isArray(doc.notes) && doc.notes.filter((n: any) => typeof n === 'string' && n.trim().length > 0).length > 0)
        ? doc.notes.filter((n: any) => typeof n === 'string' && n.trim().length > 0)
        : (doc.remarks
            ? [doc.remarks]
            : [
                "Material sent on Returnable Delivery Challan for job-work processing only and not for sale.",
                doc.expectedReturnDate 
                    ? `Please arrange to return the material back to us on or before ${new Date(doc.expectedReturnDate).toLocaleDateString('en-GB')}.`
                    : "Please process and return the finished items on or before the agreed expected delivery date.",
                "Process scrap, turnings, and rejections (if any) must be accounted for and returned along with the processed goods.",
                "Kindly quote our Delivery Challan number and date on all your return challans, delivery notes, and service invoices.",
                "The subcontractor/consignee shall be held liable for any loss, damage, or shortage while the material is under custody."
            ]
        );

    const notesListHtml = docNotes.map((note: string) => `
        <li style="margin-bottom: 2px;">${note}</li>
    `).join('');

    // Build 3-Copy HTML Pages (HTML only, no raw JSX comments)
    const pagesHtml = copyTypes.map(copyType => `
        <div class="page" style="page-break-after: always; padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; margin-bottom: 20px; font-family: Arial, sans-serif; font-size: 11px; color: #111;">
            
            <!-- Copy Header Badge -->
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #1e3a8a; padding-bottom: 10px; margin-bottom: 10px;">
                <div>
                    <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #1e3a8a; text-transform: uppercase;">${compName}</h1>
                    <div style="font-size: 10px; color: #444; margin-top: 3px;">
                        ${compAddress}<br>
                        ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                    </div>
                </div>
                <div style="text-align: right;">
                    <span style="display: inline-block; background: #1e3a8a; color: #fff; font-size: 9px; font-weight: bold; padding: 4px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        ${copyType}
                    </span>
                    <div style="font-size: 9px; color: #666; margin-top: 4px;">GSTIN: <b>${compGst}</b> | PAN: <b>${compPan}</b></div>
                </div>
            </div>

            <!-- Document Title Bar -->
            <div style="text-align: center; background: #f1f5f9; border: 1px solid #cbd5e1; font-weight: bold; font-size: 13px; padding: 6px; text-transform: uppercase; letter-spacing: 1px; color: #0f172a; margin-bottom: 12px;">
                RETURNABLE - DELIVERY CHALLAN
            </div>

            <!-- Address & Logistics Panel -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 11px;">
                <tr>
                    <!-- Consignee / Vendor Details -->
                    <td style="width: 50%; vertical-align: top; border: 1px solid #94a3b8; padding: 10px; background: #fafafa;">
                        <div style="font-weight: bold; color: #64748b; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">TO (CONSIGNEE / SUBCONTRACTOR)</div>
                        <div style="font-size: 13px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${vendorName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${vendorAddress ? vendorAddress + '<br>' : ''}
                            ${vendorCityState ? vendorCityState + '<br>' : ''}
                            ${vendorPhone ? '<b>Ph:</b> ' + vendorPhone + '<br>' : ''}
                            ${vendorEmail ? '<b>Email:</b> ' + vendorEmail + '<br>' : ''}
                        </div>
                        <div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px;">
                            <b>Party GSTIN:</b> ${vendorGst}<br>
                            <b>Party PAN:</b> ${vendorPan}
                        </div>
                    </td>

                    <!-- Challan Logistics Details -->
                    <td style="width: 50%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 10px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>DC NO:</b></td>
                                <td style="padding: 3px 0; font-weight: 900; font-size: 13px; color: #1e3a8a;">${doc.challanNumber || '-'}</td>
                                <td style="padding: 3px 0; color: #64748b; text-align: right;"><b>Date:</b></td>
                                <td style="padding: 3px 0; text-align: right; font-weight: bold;">${new Date(doc.date || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #1e3a8a;"><b>Purpose:</b></td>
                                <td colspan="3" style="padding: 3px 0; font-weight: bold; font-size: 11px; color: #1e3a8a;">${doc.purpose === 'Others' && doc.otherPurpose ? doc.otherPurpose : (doc.purpose || doc.items?.[0]?.processType || 'Job Work')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>E-Way Bill:</b></td>
                                <td colspan="3" style="padding: 3px 0; font-weight: bold; font-size: 12px; color: #0f172a;">${doc.ewayBillNo || 'N/A'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Our PO No:</b></td>
                                <td style="padding: 3px 0;">${doc.poNumber || '-'}</td>
                                <td style="padding: 3px 0; color: #64748b; text-align: right;"><b>Vehicle:</b></td>
                                <td style="padding: 3px 0; text-align: right;">${doc.vehicleNo || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Freight:</b></td>
                                <td style="padding: 3px 0;">${doc.freightType || 'To Pay'}</td>
                                <td style="padding: 3px 0; color: #64748b; text-align: right;"><b>Due Date:</b></td>
                                <td style="padding: 3px 0; text-align: right; font-weight: bold; color: #b91c1c;">${doc.expectedReturnDate ? new Date(doc.expectedReturnDate).toLocaleDateString('en-GB') : '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Est. Weight:</b></td>
                                <td style="padding: 3px 0;">${doc.estimatedWeight ? doc.estimatedWeight + ' Kgs' : '-'}</td>
                                <td style="padding: 3px 0; color: #64748b; text-align: right;"><b>Est. Mat. Value:</b></td>
                                <td style="padding: 3px 0; text-align: right; font-weight: bold;">${doc.estimatedPrice ? '₹' + Number(doc.estimatedPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : (totalProcessValue > 0 ? '₹' + totalProcessValue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-')}</td>
                            </tr>
                            ${(doc.totalJobWorkCharges || totalJwCharges) ? `
                            <tr>
                                <td colspan="2" style="padding: 3px 0;"></td>
                                <td style="padding: 3px 0; color: #1e3a8a; text-align: right;"><b>Total JW Charges:</b></td>
                                <td style="padding: 3px 0; text-align: right; font-weight: 900; color: #1e3a8a; font-family: monospace;">₹${Number(doc.totalJobWorkCharges || totalJwCharges).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                        </table>
                    </td>
                </tr>
            </table>

            ${itemsSectionHtml}

            <!-- Footer Terms & Signatures -->
            <div style="border: 1px solid #94a3b8; padding: 6px 12px; background: #fafafa; margin-bottom: 10px; font-size: 8.5px; line-height: 1.4; border-radius: 4px;">
                <div style="font-weight: 800; color: #1e3a8a; font-size: 9px; text-transform: uppercase; margin-bottom: 3px; letter-spacing: 0.5px;">
                    Important Notes & Delivery Challan Conditions:
                </div>
                <ol style="margin: 0; padding-left: 18px; color: #334155;">
                    ${notesListHtml}
                </ol>
            </div>

            <table style="width: 100%; border: none; font-size: 10px; margin-top: 15px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="border-top: 1px solid #333; width: 180px; padding-top: 4px; text-align: center;">
                            Receiver's Signature & Stamp
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                            Authorised Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `).join('');

    // Open Print Window in Browser directly on Frontend!
    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to download/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Returnable_DC_${doc.challanNumber || 'Document'}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; page-break-after: always; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Returnable DC PDF Ready (3 Copies)</span>
                <button onclick="window.print()" style="background: #2563eb; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${pagesHtml}
            </div>
            <script>
                // Auto trigger print prompt
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

export const generateFrontendRfqPDF = (data: { rfq: any; vendor?: any; companyInfo?: any }) => {
    const { rfq, vendor, companyInfo } = data;

    if (!rfq) {
        alert("No RFQ data provided for PDF generation");
        return;
    }

    // Resolve Vendor Details
    const vendorName = vendor?.name || rfq.vendorName || 'SUPPLIER / VENDOR';
    const vendorAddress = vendor?.address || vendor?.billingAddress || vendor?.street || '';
    const vendorCityState = `${vendor?.city || ''} ${vendor?.state || ''} ${vendor?.pincode ? '-' + vendor?.pincode : ''}`.trim();
    const vendorGst = vendor?.gst || vendor?.gstNumber || vendor?.gstin || 'N/A';
    const vendorPan = vendor?.pan || vendor?.panNumber || 'N/A';
    const vendorPhone = vendor?.phone || vendor?.contactNumber || vendor?.mobile || rfq.vendorPhone || '';
    const vendorEmail = vendor?.email || rfq.vendorEmail || '';

    // Resolve Company Details
    const comp = resolveCompanyInfo(companyInfo);
    const compName = comp?.companyName || comp?.name || comp?.legalName || comp?.tradeName || 'COMPANY NAME';
    const compAddress = comp?.billingAddress || comp?.address || [comp?.city, comp?.state, comp?.pincode].filter(Boolean).join(', ') || '';
    const compPhone = comp?.contactNumber || comp?.phone || '';
    const compEmail = comp?.email || '';
    const compGst = comp?.gstNumber || comp?.gstin || comp?.gst || 'N/A';
    const compPan = comp?.panNumber || comp?.pan || 'N/A';

    const stripMrpTextFromLine = (raw?: string): string => {
        if (!raw) return '';
        return String(raw)
            .replace(/Consolidated\s+MRP\s+Shortage\s*\([^)]*\)/gi, '')
            .replace(/(?:Generated\s+)?From\s+MRP\s*:?\s*MRP[-/A-Za-z0-9_,\s]*/gi, '')
            .replace(/(?:Generated\s+from\s+)?MRP\s*(?:Requirement\s+for|Consolidated:|Plan:?|Shortage:?)\s*MRP[-/A-Za-z0-9_,\s]*/gi, '')
            .replace(/\(\s*MRP[-/A-Za-z0-9_,\s]*\)/gi, '')
            .replace(/\bMRP[-/][A-Za-z0-9_-]+\b/gi, '')
            .replace(/^[|,;\s-]+|[|,;\s-]+$/g, '')
            .replace(/\s{2,}/g, ' ')
            .trim();
    };

    const items = rfq.items || [];
    let totalQty = 0;
    let itemsTableRowsHtml = '';

    if (items.length > 0) {
        items.forEach((item: any, idx: number) => {
            const qty = Number(item.quantity || 0);
            const hasSec = Boolean(item.hasSecondaryUnit && item.secondaryUnit);
            const secQty = Number(item.secondaryQuantity || 0);
            const secUnit = item.secondaryUnit || '';
            const rateUnit = item.rateUnit || 'primary';
            const unitLabel = item.unit || item.uom || 'PCS';

            // Strictly display ONLY ONE unit per line item (based on user-selected UOM when dual UOM exists)
            const useSecondary = rateUnit === 'secondary' && hasSec && secQty > 0;
            const displayQty = useSecondary ? secQty : qty;
            const displayUnit = useSecondary ? secUnit : unitLabel;
            totalQty += displayQty;

            const qtyHtml = `${displayQty} ${displayUnit}`;

            const targetPriceHtml = item.targetPrice 
                ? `<div style="font-size: 8.5px; color: #0369a1; font-weight: bold; margin-top: 2px;">Target: ₹${Number(item.targetPrice).toLocaleString(undefined, { minimumFractionDigits: 2 })} / ${displayUnit}</div>`
                : '';

            const cleanDescription = stripMrpTextFromLine(item.description || item.descriptions || '');
            const cleanRemarks = stripMrpTextFromLine(item.remarks || '');

            itemsTableRowsHtml += `
                <tr>
                    <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                    <td style="text-align: left; font-weight: bold; padding: 6px;">
                        ${item.materialName || item.itemName || ''}
                        ${cleanDescription ? `<div style="font-size: 9px; color: #475569; font-weight: normal; font-style: italic;">${cleanDescription}</div>` : ''}
                    </td>
                    <td style="text-align: center; font-weight: bold; padding: 6px;">${qtyHtml}</td>
                    <td style="text-align: left; padding: 6px;">
                        ${cleanRemarks}
                        ${targetPriceHtml}
                    </td>
                    <td style="text-align: center; padding: 6px; border-left: 2px solid #0284c7; background: #fafafa;">&nbsp;</td>
                </tr>
            `;
        });

        // Fill empty rows for neat spacing
        for (let i = items.length; i < 6; i++) {
            itemsTableRowsHtml += `
                <tr>
                    <td style="height: 28px;"></td>
                    <td></td><td></td><td></td>
                    <td style="border-left: 2px solid #0284c7; background: #fafafa;"></td>
                </tr>
            `;
        }
    } else {
        itemsTableRowsHtml = `<tr><td colspan="5" style="text-align: center; padding: 30px;">No materials specified</td></tr>`;
    }

    const htmlContent = `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; font-family: Arial, sans-serif; font-size: 11px; color: #111;">
            
            <!-- Header -->
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0284c7; padding-bottom: 12px; margin-bottom: 12px;">
                <div>
                    <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #0369a1; text-transform: uppercase;">${compName}</h1>
                    <div style="font-size: 10px; color: #444; margin-top: 4px; line-height: 1.4;">
                        ${compAddress}<br>
                        ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                    </div>
                </div>
                <div style="text-align: right;">
                    <span style="display: inline-block; background: #0284c7; color: #fff; font-size: 10px; font-weight: bold; padding: 4px 12px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        REQUEST FOR QUOTATION
                    </span>
                    ${compGst && compGst !== 'N/A' ? `<div style="font-size: 9px; color: #666; margin-top: 4px;">GSTIN: <b>${compGst}</b></div>` : ''}
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #f0f9ff; border: 1px solid #bae6fd; font-weight: bold; font-size: 14px; padding: 8px; text-transform: uppercase; letter-spacing: 1px; color: #0369a1; margin-bottom: 14px;">
                REQUEST FOR QUOTATION (RFQ)
            </div>

            <!-- Address & RFQ Logistics -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 12px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #0284c7; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">TO (TARGET VENDOR / SUPPLIER)</div>
                        <div style="font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${vendorName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${vendorAddress ? vendorAddress + '<br>' : ''}
                            ${vendorCityState ? vendorCityState + '<br>' : ''}
                            ${vendorPhone ? '<b>Ph:</b> ' + vendorPhone + '<br>' : ''}
                            ${vendorEmail ? '<b>Email:</b> ' + vendorEmail + '<br>' : ''}
                        </div>
                        ${(vendorGst && vendorGst !== 'N/A') ? `<div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px;"><b>GSTIN:</b> ${vendorGst}</div>` : ''}
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 12px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>RFQ No:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; font-size: 13px; color: #0369a1;">${rfq.rfqNumber || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>RFQ Date:</b></td>
                                <td style="padding: 4px 0; font-weight: bold;">${new Date(rfq.date || rfq.createdAt || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Response Due Date:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; color: #b91c1c;">${rfq.dueDate ? new Date(rfq.dueDate).toLocaleDateString('en-GB') : 'Immediate'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>RFQ Status:</b></td>
                                <td style="padding: 4px 0; font-weight: bold; color: #0369a1;">${rfq.status || 'Sent'}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Requested Materials Table -->
            <div style="font-weight: bold; color: #334155; font-size: 11px; margin-bottom: 6px;">REQUESTED MATERIAL SPECIFICATIONS & VENDOR QUOTE SHEET</div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #f0f9ff; text-transform: uppercase; font-weight: bold; color: #0369a1;">
                    <tr>
                        <th style="width: 5%; padding: 7px 4px; text-align: center;">S.No</th>
                        <th style="width: 40%; padding: 7px 8px; text-align: left;">Item Description & Specifications</th>
                        <th style="width: 15%; padding: 7px 4px; text-align: center;">Req. Qty</th>
                        <th style="width: 20%; padding: 7px 8px; text-align: left;">Remarks / Specs</th>
                        <th style="width: 20%; padding: 7px 8px; text-align: center; background: #e0f2fe;">Vendor Quoted Rate (₹)</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #0284c7;">
                    <tr>
                        <td colspan="2" style="padding: 6px 8px; text-align: right;">Total Required Quantity =</td>
                        <td style="padding: 6px; text-align: center;">${totalQty}</td>
                        <td colspan="2"></td>
                    </tr>
                </tfoot>
            </table>

            <!-- Special Instructions & Terms -->
            <div style="border: 1px solid #94a3b8; padding: 10px; background: #fafafa; margin-bottom: 14px; font-size: 9.5px; line-height: 1.4;">
                <b style="color: #0369a1; font-size: 10px;">Vendor Response Instructions:</b><br>
                1. Please mention your best unit rate (excluding / including GST), HSN code, and lead time.<br>
                2. Indicate validity of quotation, payment terms, and freight charges.<br>
                ${rfq.remarks ? `3. <b>Special Note:</b> ${rfq.remarks}<br>` : ''}
            </div>

            <!-- Signatures -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 20px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Prepared By: <b>Purchase Department</b>
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                            Authorized Purchase Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `;

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Outward_RFQ_${rfq.rfqNumber || 'Document'}_${vendorName.replace(/[^a-zA-Z0-9]/g, '_')}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Vendor RFQ PDF: ${vendorName}</span>
                <button onclick="window.print()" style="background: #0284c7; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${htmlContent}
            </div>
            <script>
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

export const generateFrontendInwardRfqPDF = (data: { rfq: any; customer?: any; companyInfo?: any }) => {
    const { rfq, customer, companyInfo } = data;

    if (!rfq) {
        alert("No Inward RFQ data provided for PDF generation");
        return;
    }

    // Resolve Customer Details
    const custObj = customer || rfq.customer;
    const custName = custObj?.name || custObj?.companyName || rfq.customerName || 'CUSTOMER / CLIENT';
    const custAddress = custObj?.address || custObj?.billingAddress || custObj?.street || '';
    const custCityState = `${custObj?.city || ''} ${custObj?.state || ''} ${custObj?.pincode ? '-' + custObj?.pincode : ''}`.trim();
    const custGst = custObj?.gst || custObj?.gstNumber || custObj?.gstin || rfq.customerGst || 'N/A';
    const custPhone = custObj?.phone || custObj?.contactNumber || custObj?.mobile || rfq.customerPhone || '';
    const custEmail = custObj?.email || rfq.customerEmail || '';

    // Resolve Company Details
    const comp = resolveCompanyInfo(companyInfo);
    const compName = comp?.companyName || comp?.name || comp?.legalName || comp?.tradeName || 'COMPANY NAME';
    const compAddress = comp?.billingAddress || comp?.address || [comp?.city, comp?.state, comp?.pincode].filter(Boolean).join(', ') || '';
    const compPhone = comp?.contactNumber || comp?.phone || '';
    const compEmail = comp?.email || '';
    const compGst = comp?.gstNumber || comp?.gstin || comp?.gst || 'N/A';

    const rfqCurrSym = getCurrencySymbol(rfq.currency);
    const rfqCurrCode = rfq.currency || 'INR';

    const items = rfq.items || [];
    let totalQty = 0;
    let itemsTableRowsHtml = '';

    if (items.length > 0) {
        items.forEach((item: any, idx: number) => {
            const qty = Number(item.quantity || 0);
            totalQty += qty;
            const itemName = item.fgItem?.name || item.itemName || 'FG Item';

            itemsTableRowsHtml += `
                <tr>
                    <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                    <td style="text-align: left; font-weight: bold; padding: 6px;">
                        ${itemName}
                        ${item.description ? `<div style="font-size: 9px; color: #475569; font-weight: normal;">${item.description}</div>` : ''}
                    </td>
                    <td style="text-align: center; font-weight: bold; padding: 6px;">${qty} ${item.unit || item.uom || 'PCS'}</td>
                    <td style="text-align: center; padding: 6px; color: #0f172a; font-weight: 600;">${item.targetPrice ? `${rfqCurrSym}${Number(item.targetPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '-'}</td>
                    <td style="text-align: left; padding: 6px;">${item.remarks || item.specifications || ''}</td>
                </tr>
            `;
        });

        // Fill empty rows for neat spacing
        for (let i = items.length; i < 5; i++) {
            itemsTableRowsHtml += `
                <tr>
                    <td style="height: 28px;"></td>
                    <td></td><td></td><td></td><td></td>
                </tr>
            `;
        }
    } else {
        itemsTableRowsHtml = `<tr><td colspan="5" style="text-align: center; padding: 30px;">No items specified</td></tr>`;
    }

    const htmlContent = `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; font-family: Arial, sans-serif; font-size: 11px; color: #111;">
            
            <!-- Header -->
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 12px;">
                <div>
                    <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #3730a3; text-transform: uppercase;">${compName}</h1>
                    <div style="font-size: 10px; color: #444; margin-top: 4px; line-height: 1.4;">
                        ${compAddress}<br>
                        ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                    </div>
                </div>
                <div style="text-align: right;">
                    <span style="display: inline-block; background: #4f46e5; color: #fff; font-size: 10px; font-weight: bold; padding: 4px 12px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        INWARD CUSTOMER RFQ
                    </span>
                    ${compGst && compGst !== 'N/A' ? `<div style="font-size: 9px; color: #666; margin-top: 4px;">GSTIN: <b>${compGst}</b></div>` : ''}
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #eef2ff; border: 1px solid #c7d2fe; font-weight: bold; font-size: 14px; padding: 8px; text-transform: uppercase; letter-spacing: 1px; color: #3730a3; margin-bottom: 14px;">
                INWARD REQUEST FOR QUOTATION (INWARD RFQ)
            </div>

            <!-- Customer & RFQ Logistics -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 12px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #4f46e5; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">FROM (CUSTOMER / CLIENT)</div>
                        <div style="font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${custName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${custAddress ? custAddress + '<br>' : ''}
                            ${custCityState ? custCityState + '<br>' : ''}
                            ${custPhone ? '<b>Ph:</b> ' + custPhone + '<br>' : ''}
                            ${custEmail ? '<b>Email:</b> ' + custEmail + '<br>' : ''}
                        </div>
                        ${(custGst && custGst !== 'N/A') ? `<div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px;"><b>GSTIN:</b> ${custGst}</div>` : ''}
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 12px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>RFQ No:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; font-size: 13px; color: #3730a3;">${rfq.rfqNumber || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>RFQ Date:</b></td>
                                <td style="padding: 4px 0; font-weight: bold;">${new Date(rfq.date || rfq.createdAt || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Expected Delivery:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; color: #b91c1c;">${rfq.dueDate || rfq.expectedDeliveryDate ? new Date(rfq.dueDate || rfq.expectedDeliveryDate).toLocaleDateString('en-GB') : 'Immediate'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Currency:</b></td>
                                <td style="padding: 4px 0; font-weight: bold; color: #0284c7;">${rfqCurrCode} (${rfqCurrSym})</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Status:</b></td>
                                <td style="padding: 4px 0; font-weight: bold; color: #4f46e5;">${rfq.status || 'Open'}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Requested Materials Table -->
            <div style="font-weight: bold; color: #334155; font-size: 11px; margin-bottom: 6px;">CUSTOMER REQUESTED ITEMS & SPECIFICATIONS</div>
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #eef2ff; text-transform: uppercase; font-weight: bold; color: #3730a3;">
                    <tr>
                        <th style="width: 5%; padding: 7px 4px; text-align: center;">S.No</th>
                        <th style="width: 40%; padding: 7px 8px; text-align: left;">Item Description & Specifications</th>
                        <th style="width: 15%; padding: 7px 4px; text-align: center;">Req. Qty</th>
                        <th style="width: 15%; padding: 7px 4px; text-align: center;">Target Rate (${rfqCurrCode})</th>
                        <th style="width: 25%; padding: 7px 8px; text-align: left;">Remarks / Specs</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #4f46e5;">
                    <tr>
                        <td colspan="2" style="padding: 6px 8px; text-align: right;">Total Required Quantity =</td>
                        <td style="padding: 6px; text-align: center;">${totalQty}</td>
                        <td colspan="2"></td>
                    </tr>
                </tfoot>
            </table>

            <!-- Special Instructions & Terms -->
            <div style="border: 1px solid #94a3b8; padding: 10px; background: #fafafa; margin-bottom: 14px; font-size: 9.5px; line-height: 1.4;">
                <b style="color: #3730a3; font-size: 10px;">Customer Notes / Instructions:</b><br>
                ${rfq.remarks ? `${rfq.remarks}<br>` : 'Standard Customer Inquiry'}
            </div>

            <!-- Signatures -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 20px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Received By: <b>Sales Department</b>
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                            Authorized Sales Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `;

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Inward_RFQ_${rfq.rfqNumber || 'Document'}_${custName.replace(/[^a-zA-Z0-9]/g, '_')}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Inward Customer RFQ PDF: ${custName}</span>
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${htmlContent}
            </div>
            <script>
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

export const generateFrontendOutwardQuotationPDF = (data: { quotation: any; customer?: any; companyInfo?: any }) => {
    const { quotation, customer, companyInfo } = data;

    if (!quotation) {
        alert("No Outward Quotation data provided for PDF generation");
        return;
    }

    // Resolve Customer Details
    const custObj = customer || quotation.customer;
    const custName = custObj?.name || custObj?.companyName || quotation.customerName || 'CUSTOMER / CLIENT';
    const custAddress = custObj?.address || custObj?.billingAddress || quotation.customerAddress || '';
    const custCityState = `${custObj?.city || ''} ${custObj?.state || ''} ${custObj?.pincode ? '-' + custObj?.pincode : ''}`.trim();
    const custGst = custObj?.gst || custObj?.gstNumber || custObj?.gstin || quotation.customerGst || 'N/A';
    const custPhone = custObj?.phone || custObj?.contactNumber || custObj?.mobile || quotation.customerPhone || '';
    const custEmail = custObj?.email || quotation.customerEmail || '';

    // Resolve Company Details
    const comp = resolveCompanyInfo(companyInfo);
    const compName = comp?.companyName || comp?.name || comp?.legalName || comp?.tradeName || 'COMPANY NAME';
    const compAddress = comp?.billingAddress || comp?.address || [comp?.city, comp?.state, comp?.pincode].filter(Boolean).join(', ') || '';
    const compPhone = comp?.contactNumber || comp?.phone || '';
    const compEmail = comp?.email || '';
    const compGst = comp?.gstNumber || comp?.gstin || comp?.gst || 'N/A';

    const quotCurrSym = getCurrencySymbol(quotation.currency);
    const quotCurrCode = quotation.currency || 'INR';

    const items = quotation.items || [];
    let totalQty = 0;
    let computedSubtotal = 0;
    let computedTaxAmount = 0;
    let itemsTableRowsHtml = '';

    if (items.length > 0) {
        items.forEach((item: any, idx: number) => {
            const qty = Number(item.quantity || 0);
            const rate = Number(item.rate || item.unitPrice || 0);
            const lineSubtotal = qty * rate;
            const tax = Number(item.taxRate != null ? item.taxRate : (item.tax != null ? item.tax : 18));
            const lineTax = item.taxAmount != null && Number(item.taxAmount) > 0 ? Number(item.taxAmount) : (lineSubtotal * (tax / 100));
            const lineTotal = lineSubtotal + lineTax;
            const itemName = item.fgItem?.name || item.productName || 'FG Item';
            const itemDesc = item.description || item.fgItem?.description || '';
            const itemHsn = item.hsnCode || item.hsn || '-';

            totalQty += qty;
            computedSubtotal += lineSubtotal;
            computedTaxAmount += lineTax;

            itemsTableRowsHtml += `
                <tr>
                    <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                    <td style="text-align: left; font-weight: bold; padding: 6px;">
                        ${itemName}
                        ${itemDesc ? `<div style="font-size: 9px; color: #475569; font-weight: normal; font-style: italic; margin-top: 2px;">${itemDesc}</div>` : ''}
                    </td>
                    <td style="text-align: center; font-family: monospace; padding: 6px;">${itemHsn}</td>
                    <td style="text-align: center; font-weight: bold; padding: 6px;">${qty} ${item.unit || 'PCS'}</td>
                    <td style="text-align: right; padding: 6px; font-weight: bold; font-family: monospace;">${quotCurrSym}${rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style="text-align: right; padding: 6px; font-weight: bold; font-family: monospace; color: #334155;">${quotCurrSym}${lineSubtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td style="text-align: center; padding: 6px;">${tax > 0 ? tax + '%' : '-'}</td>
                    <td style="text-align: right; padding: 6px; font-weight: 800; font-family: monospace; color: #0f172a;">${quotCurrSym}${lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
            `;
        });
    } else {
        itemsTableRowsHtml = `<tr><td colspan="8" style="text-align: center; padding: 30px;">No quoted items specified</td></tr>`;
    }

    const subtotal = quotation.subtotal != null && Number(quotation.subtotal) > 0 ? Number(quotation.subtotal) : computedSubtotal;
    const taxAmount = quotation.taxAmount != null && Number(quotation.taxAmount) > 0 ? Number(quotation.taxAmount) : (quotation.totalTax != null && Number(quotation.totalTax) > 0 ? Number(quotation.totalTax) : computedTaxAmount);
    const transCharges = Number(quotation.transportationCharges || 0);
    const packCharges = Number(quotation.packagingCharges || 0);
    const discount = Number(quotation.discount || 0);
    const grandTotal = quotation.totalAmount != null && Number(quotation.totalAmount) > 0 ? Number(quotation.totalAmount) : (quotation.grandTotal != null && Number(quotation.grandTotal) > 0 ? Number(quotation.grandTotal) : (subtotal + taxAmount + transCharges + packCharges - discount));

    const transMode = quotation.transportationType || 'Standard Freight';
    const packType = quotation.packagingType || 'Standard Packing';

    // State code resolution for GST breakdown
    const compGstClean = (compGst || '').replace(/[^a-zA-Z0-9]/g, '');
    const custGstClean = (custGst || '').replace(/[^a-zA-Z0-9]/g, '');
    const isInterState = quotation.gstType === 'inter_state' || (compGstClean.length >= 2 && custGstClean.length >= 2 && compGstClean.slice(0, 2) !== custGstClean.slice(0, 2));

    const htmlContent = `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; font-family: Arial, sans-serif; font-size: 11px; color: #111;">
            
            <!-- Header -->
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #4f46e5; padding-bottom: 12px; margin-bottom: 12px;">
                <div>
                    <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #3730a3; text-transform: uppercase;">${compName}</h1>
                    <div style="font-size: 10px; color: #444; margin-top: 4px; line-height: 1.4;">
                        ${compAddress}<br>
                        ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                    </div>
                </div>
                <div style="text-align: right;">
                    <div style="font-size: 10px; color: #475569; font-weight: bold;">GSTIN: <b>${compGst}</b></div>
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #eef2ff; border: 1px solid #c7d2fe; font-weight: bold; font-size: 15px; padding: 8px; text-transform: uppercase; letter-spacing: 1px; color: #3730a3; margin-bottom: 14px;">
                QUOTATION
            </div>

            <!-- Address & Quotation Details -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 12px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #4f46e5; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">QUOTATION PREPARED FOR (CUSTOMER / CLIENT)</div>
                        <div style="font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${custName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${custAddress ? custAddress + '<br>' : ''}
                            ${custCityState ? custCityState + '<br>' : ''}
                            ${custPhone ? '<b>Ph:</b> ' + custPhone + '<br>' : ''}
                            ${custEmail ? '<b>Email:</b> ' + custEmail + '<br>' : ''}
                        </div>
                        ${custGst && custGst !== 'N/A' ? `<div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px;"><b>GSTIN:</b> ${custGst}</div>` : ''}
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 12px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Quote No:</b></td>
                                <td style="padding: 3px 0; font-weight: 900; font-size: 13px; color: #3730a3;">${quotation.quotationNumber || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Linked RFQ No:</b></td>
                                <td style="padding: 3px 0; font-weight: bold; color: #4f46e5;">${quotation.rfqNumber || quotation.rfq?.rfqNumber || 'Direct'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Quote Date:</b></td>
                                <td style="padding: 3px 0; font-weight: bold;">${new Date(quotation.date || quotation.createdAt || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Valid Until:</b></td>
                                <td style="padding: 3px 0; font-weight: bold; color: #b91c1c;">${quotation.validUntil ? new Date(quotation.validUntil).toLocaleDateString('en-GB') : 'N/A'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Currency:</b></td>
                                <td style="padding: 3px 0; font-weight: bold; color: #0284c7;">${quotCurrCode} (${quotCurrSym})</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Transportation:</b></td>
                                <td style="padding: 3px 0; font-weight: bold;">${transMode}</td>
                            </tr>
                            <tr>
                                <td style="padding: 3px 0; color: #64748b;"><b>Packaging:</b></td>
                                <td style="padding: 3px 0; font-weight: bold;">${packType}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Quoted Material Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #eef2ff; text-transform: uppercase; font-weight: bold; color: #3730a3;">
                    <tr>
                        <th style="width: 4%; padding: 7px 3px; text-align: center;">S.No</th>
                        <th style="width: 30%; padding: 7px 8px; text-align: left;">Product / Item Description</th>
                        <th style="width: 10%; padding: 7px 4px; text-align: center;">HSN</th>
                        <th style="width: 10%; padding: 7px 4px; text-align: center;">Quantity</th>
                        <th style="width: 13%; padding: 7px 6px; text-align: right;">Unit Rate (${quotCurrCode})</th>
                        <th style="width: 14%; padding: 7px 6px; text-align: right;">Taxable Value (${quotCurrCode})</th>
                        <th style="width: 9%; padding: 7px 4px; text-align: center;">GST %</th>
                        <th style="width: 16%; padding: 7px 6px; text-align: right;">Total Amount (${quotCurrCode})</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #4f46e5;">
                    <tr>
                        <td colspan="7" style="padding: 5px 8px; text-align: right; color: #475569;">Taxable Subtotal =</td>
                        <td style="padding: 5px 8px; text-align: right; font-family: monospace;">${quotCurrSym}${subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ${taxAmount > 0 ? (
                        isInterState ? `
                            <tr>
                                <td colspan="7" style="padding: 5px 8px; text-align: right; color: #475569;">Integrated GST (IGST) =</td>
                                <td style="padding: 5px 8px; text-align: right; font-family: monospace; color: #0891b2;">${quotCurrSym}${taxAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                        ` : `
                            <tr>
                                <td colspan="7" style="padding: 4px 8px; text-align: right; color: #475569;">Central GST (CGST) =</td>
                                <td style="padding: 4px 8px; text-align: right; font-family: monospace; color: #0891b2;">${quotCurrSym}${(taxAmount / 2).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            <tr>
                                <td colspan="7" style="padding: 4px 8px; text-align: right; color: #475569;">State GST (SGST) =</td>
                                <td style="padding: 4px 8px; text-align: right; font-family: monospace; color: #0891b2;">${quotCurrSym}${(taxAmount / 2).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                        `
                    ) : ''}
                    ${transCharges > 0 ? `
                        <tr>
                            <td colspan="7" style="padding: 5px 8px; text-align: right; color: #475569;">Freight / Transport Charges (${transMode}) =</td>
                            <td style="padding: 5px 8px; text-align: right; font-family: monospace;">+ ${quotCurrSym}${transCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    ` : ''}
                    ${packCharges > 0 ? `
                        <tr>
                            <td colspan="7" style="padding: 5px 8px; text-align: right; color: #475569;">Packaging Charges (${packType}) =</td>
                            <td style="padding: 5px 8px; text-align: right; font-family: monospace;">+ ${quotCurrSym}${packCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    ` : ''}
                    ${discount > 0 ? `
                        <tr>
                            <td colspan="7" style="padding: 5px 8px; text-align: right; color: #475569;">Discount =</td>
                            <td style="padding: 5px 8px; text-align: right; font-family: monospace;">- ${quotCurrSym}${discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    ` : ''}
                    <tr style="font-size: 11px; background: #eef2ff; color: #3730a3;">
                        <td colspan="7" style="padding: 7px 8px; text-align: right; font-weight: bold;">Grand Total (${quotCurrCode}) =</td>
                        <td style="padding: 7px 8px; text-align: right; font-weight: 900; font-family: monospace;">${quotCurrSym}${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                </tfoot>
            </table>

            <!-- Amount in Words -->
            <div style="margin-bottom: 12px; padding: 6px 10px; background: #f8fafc; border: 1px solid #cbd5e1; font-size: 10px; font-weight: bold; color: #0f172a; font-style: italic;">
                Amount in Words: ${convertAmountToWords(grandTotal, quotation.currency)}
            </div>

            <!-- Special Instructions & Commercial Terms -->
            <div style="border: 1px solid #94a3b8; padding: 10px; background: #fafafa; margin-bottom: 14px; font-size: 9.5px; line-height: 1.4;">
                <b style="color: #3730a3; font-size: 10px;">Terms & Conditions:</b><br>
                ${quotation.otherDetails || quotation.remarks || quotation.termsAndConditions || 'Standard Sales Commercial Terms Apply'}
            </div>

            <!-- Signatures -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 25px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Prepared By: <b>Sales Department</b>
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                            Authorized Sales Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `;

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Outward_Quotation_${quotation.quotationNumber || 'Document'}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Outward Sales Quotation PDF: ${custName}</span>
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${htmlContent}
            </div>
            <script>
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

export const generateFrontendVendorQuotationPDF = (data: { quotation: any; vendor?: any; companyInfo?: any }) => {
    const { quotation, vendor, companyInfo } = data;

    if (!quotation) {
        alert("No Quotation data provided for PDF generation");
        return;
    }

    // Resolve Vendor Details
    const vendorObj = vendor || quotation.vendor;
    const vendorName = vendorObj?.name || quotation.vendorName || 'SUPPLIER / VENDOR';
    const vendorAddress = vendorObj?.address || vendorObj?.billingAddress || quotation.vendorAddress || '';
    const vendorCityState = `${vendorObj?.city || ''} ${vendorObj?.state || ''} ${vendorObj?.pincode ? '-' + vendorObj?.pincode : ''}`.trim();
    const vendorGst = vendorObj?.gst || vendorObj?.gstNumber || quotation.vendorGst || 'N/A';
    const vendorPan = vendorObj?.pan || vendorObj?.panNumber || 'N/A';
    const vendorPhone = vendorObj?.phone || vendorObj?.contactNumber || quotation.vendorPhone || '';
    const vendorEmail = vendorObj?.email || quotation.vendorEmail || '';

    // Resolve Company Details
    const comp = resolveCompanyInfo(companyInfo);
    const compName = comp?.companyName || comp?.name || comp?.legalName || comp?.tradeName || 'COMPANY NAME';
    const compAddress = comp?.billingAddress || comp?.address || [comp?.city, comp?.state, comp?.pincode].filter(Boolean).join(', ') || '';
    const compPhone = comp?.contactNumber || comp?.phone || '';
    const compEmail = comp?.email || '';
    const compGst = comp?.gstNumber || comp?.gstin || comp?.gst || 'N/A';

    const items = quotation.items || [];
    let totalQty = 0;
    let itemsTableRowsHtml = '';

    if (items.length > 0) {
        items.forEach((item: any, idx: number) => {
            const qty = Number(item.quantity || 0);
            const rate = Number(item.unitPrice || 0);
            const tax = Number(item.tax || 0);
            const hasSec = Boolean(item.hasSecondaryUnit);
            const secQty = Number(item.secondaryQuantity || 0);
            const secUnit = item.secondaryUnit || '';
            const rateUnit = item.rateUnit || 'primary';
            const unitLabel = item.unit || item.uom || 'PCS';
            const isSecRate = rateUnit === 'secondary' && hasSec;

            const lineSub = isSecRate ? (secQty * rate) : (qty * rate);
            const lineTotal = item.total ? Number(item.total) : (lineSub * (1 + tax / 100));

            totalQty += qty;

            const qtyHtml = `${qty} ${unitLabel}${hasSec && secQty ? `<br><span style="font-size: 8.5px; color: #0891b2; font-weight: normal;">(${secQty} ${secUnit})</span>` : ''}`;

            const activeRateUnit = isSecRate && secUnit ? secUnit : unitLabel;
            const reciprocalText = isSecRate && item.primaryRate
                ? `<br><span style="font-size: 8px; color: #64748b; font-weight: normal;">(~₹${Number(item.primaryRate).toFixed(2)} / ${unitLabel})</span>`
                : (!isSecRate && hasSec && item.secondaryRate
                    ? `<br><span style="font-size: 8px; color: #64748b; font-weight: normal;">(~₹${Number(item.secondaryRate).toFixed(2)} / ${secUnit})</span>`
                    : '');

            itemsTableRowsHtml += `
                <tr>
                    <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                    <td style="text-align: left; font-weight: bold; padding: 6px;">
                        ${item.materialName || item.itemName || ''}
                        ${item.description ? `<div style="font-size: 9px; color: #475569; font-weight: normal; font-style: italic;">${item.description}</div>` : ''}
                    </td>
                    <td style="text-align: center; font-weight: bold; padding: 6px;">${qtyHtml}</td>
                    <td style="text-align: right; padding: 6px; font-weight: bold;">
                        ₹${rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${activeRateUnit}
                        ${reciprocalText}
                    </td>
                    <td style="text-align: center; padding: 6px;">${tax > 0 ? tax + '%' : '-'}</td>
                    <td style="text-align: right; padding: 6px; font-weight: 800; color: #0f172a;">₹${lineTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
            `;
        });
    } else {
        itemsTableRowsHtml = `<tr><td colspan="6" style="text-align: center; padding: 30px;">No quoted materials specified</td></tr>`;
    }

    const htmlContent = `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; font-family: Arial, sans-serif; font-size: 11px; color: #111;">
            
            <!-- Header -->
            <div style="display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0891b2; padding-bottom: 12px; margin-bottom: 12px;">
                <div>
                    <h1 style="margin: 0; font-size: 22px; font-weight: 900; color: #0e7490; text-transform: uppercase;">${compName}</h1>
                    <div style="font-size: 10px; color: #444; margin-top: 4px; line-height: 1.4;">
                        ${compAddress}<br>
                        ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                    </div>
                </div>
                <div style="text-align: right;">
                    <span style="display: inline-block; background: #0891b2; color: #fff; font-size: 10px; font-weight: bold; padding: 4px 12px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        INCOMING VENDOR QUOTATION
                    </span>
                    <div style="font-size: 9px; color: #666; margin-top: 4px;">GSTIN: <b>${compGst}</b></div>
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #ecfeff; border: 1px solid #a5f3fc; font-weight: bold; font-size: 14px; padding: 8px; text-transform: uppercase; letter-spacing: 1px; color: #0e7490; margin-bottom: 14px;">
                VENDOR QUOTATION RATE SHEET
            </div>

            <!-- Address & Quotation Details -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 12px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #0891b2; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">QUOTATION FROM VENDOR</div>
                        <div style="font-size: 14px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${vendorName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${vendorAddress ? vendorAddress + '<br>' : ''}
                            ${vendorCityState ? vendorCityState + '<br>' : ''}
                            ${vendorPhone ? '<b>Ph:</b> ' + vendorPhone + '<br>' : ''}
                            ${vendorEmail ? '<b>Email:</b> ' + vendorEmail + '<br>' : ''}
                        </div>
                        <div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px;">
                            <b>GSTIN:</b> ${vendorGst} | <b>PAN:</b> ${vendorPan}
                        </div>
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 12px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Quote No:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; font-size: 13px; color: #0e7490;">${quotation.quotationNumber || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Linked RFQ No:</b></td>
                                <td style="padding: 4px 0; font-weight: bold; color: #0284c7;">${quotation.rfqNumber || 'N/A'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Quote Date:</b></td>
                                <td style="padding: 4px 0; font-weight: bold;">${new Date(quotation.date || quotation.createdAt || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Valid Until:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; color: #b91c1c;">${quotation.validUntil ? new Date(quotation.validUntil).toLocaleDateString('en-GB') : 'N/A'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b;"><b>Approval Status:</b></td>
                                <td style="padding: 4px 0; font-weight: bold; color: #16a34a;">${quotation.status || 'Pending Approval'}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Quoted Material Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #ecfeff; text-transform: uppercase; font-weight: bold; color: #0e7490;">
                    <tr>
                        <th style="width: 5%; padding: 7px 4px; text-align: center;">S.No</th>
                        <th style="width: 35%; padding: 7px 8px; text-align: left;">Item Description</th>
                        <th style="width: 12%; padding: 7px 4px; text-align: center;">Quantity</th>
                        <th style="width: 15%; padding: 7px 8px; text-align: right;">Unit Rate</th>
                        <th style="width: 11%; padding: 7px 4px; text-align: center;">GST %</th>
                        <th style="width: 22%; padding: 7px 8px; text-align: right;">Total Amount</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot style="background: #f8fafc; font-weight: bold; border-top: 2px solid #0891b2;">
                    ${quotation.subtotal ? `
                        <tr>
                            <td colspan="5" style="padding: 5px 8px; text-align: right;">Subtotal =</td>
                            <td style="padding: 5px 8px; text-align: right;">₹${Number(quotation.subtotal).toLocaleString()}</td>
                        </tr>
                    ` : ''}
                    ${quotation.totalTax ? `
                        <tr>
                            <td colspan="5" style="padding: 5px 8px; text-align: right;">GST Tax =</td>
                            <td style="padding: 5px 8px; text-align: right;">₹${Number(quotation.totalTax).toLocaleString()}</td>
                        </tr>
                    ` : ''}
                    <tr style="font-size: 11px; background: #e0f2fe; color: #0369a1;">
                        <td colspan="5" style="padding: 7px 8px; text-align: right;">Grand Total Amount =</td>
                        <td style="padding: 7px 8px; text-align: right; font-weight: 900;">₹${Number(quotation.grandTotal || quotation.subtotal || 0).toLocaleString()}</td>
                    </tr>
                </tfoot>
            </table>

            <!-- Signatures -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 25px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Prepared By: <b>Purchase Department</b>
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                            Authorized Purchase Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `;

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Vendor_Quotation_${quotation.quotationNumber || 'Document'}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Vendor Quotation PDF: ${vendorName}</span>
                <button onclick="window.print()" style="background: #0891b2; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${htmlContent}
            </div>
            <script>
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

export const generateFrontendPoPDF = (data: { po: any; vendor?: any; companyInfo?: any; isApprovalDraft?: boolean }) => {
    let { po, vendor, companyInfo } = data;
    const isApprovalDraft = Boolean(data?.isApprovalDraft);

    if (!po) {
        alert("No Purchase Order data provided for PDF generation");
        return;
    }

    // Fallback company info from localStorage if missing or incomplete
    if (!companyInfo || !companyInfo.companyName || !companyInfo.gstNumber || !companyInfo.logo) {
        try {
            if (typeof window !== 'undefined') {
                const cached = localStorage.getItem("storeCompanyInfo") || localStorage.getItem("companyInfo");
                if (cached) {
                    const parsed = JSON.parse(cached);
                    companyInfo = { ...(parsed || {}), ...(companyInfo || {}) };
                }
                if (!companyInfo || !companyInfo.companyName) {
                    const userRaw = localStorage.getItem("userInfo");
                    if (userRaw) {
                        const parsedUser = JSON.parse(userRaw);
                        const userComp = parsedUser.company || parsedUser;
                        companyInfo = { ...(userComp || {}), ...(companyInfo || {}) };
                    }
                }
            }
        } catch (e) {
            console.error("Failed to parse cached company info for PDF:", e);
        }
    }

    // Resolve Vendor Details
    const vendorObj = vendor || (typeof po.vendor === 'object' ? po.vendor : null);
    const vendorName = vendorObj?.name || vendorObj?.companyName || po.vendorName || 'SUPPLIER / VENDOR';
    const vendorContactPerson = vendorObj?.contactPerson || vendorObj?.contactName || po.vendorContactPerson || po.contactPerson || '';
    const vendorAddress = vendorObj?.billingAddress || vendorObj?.address || po.vendorAddress || '';
    const vendorCityState = `${vendorObj?.city || vendorObj?.billingCity || ''} ${vendorObj?.state || vendorObj?.billingState || ''} ${vendorObj?.pincode || vendorObj?.billingPincode ? '-' + (vendorObj?.pincode || vendorObj?.billingPincode) : ''}`.trim();
    const vendorGst = vendorObj?.gst || vendorObj?.gstNumber || vendorObj?.gstin || po.vendorGst || 'N/A';
    const vendorPan = vendorObj?.pan || vendorObj?.panNumber || po.vendorPan || 'N/A';
    const vendorPhone = vendorObj?.phone || vendorObj?.contactNumber || vendorObj?.mobile || po.vendorPhone || '';
    const vendorEmail = vendorObj?.email || po.vendorEmail || '';

    // Resolve MRP Number (if generated for specific MRP)
    const rawMrpString = `${po.mrpNumber || ''} ${typeof po.mrpPlanId === 'object' ? po.mrpPlanId?.mrpNumber || po.mrpPlanId?.planNumber || '' : ''} ${typeof po.mrpPlan === 'object' ? po.mrpPlan?.mrpNumber || '' : ''} ${po.notes || ''} ${po.remarks || ''} ${po.description || ''} ${po.items?.[0]?.description || ''}`;
    const mrpMatch = rawMrpString.match(/\bMRP[-/A-Za-z0-9_]+\b/i);
    const resolvedMrp = po.mrpNumber || 
                        (typeof po.mrpPlanId === 'object' ? (po.mrpPlanId?.mrpNumber || po.mrpPlanId?.planNumber) : null) || 
                        (typeof po.mrpPlan === 'object' ? po.mrpPlan?.mrpNumber : null) || 
                        (mrpMatch ? mrpMatch[0] : null);

    // Resolve Company Details
    const compName = companyInfo?.companyName || companyInfo?.legalName || companyInfo?.tradeName || companyInfo?.name || 'COMPANY NAME';
    let compLogo = companyInfo?.logo || companyInfo?.logoUrl || companyInfo?.companyLogo || companyInfo?.image || '';
    if (compLogo && !compLogo.startsWith('http') && !compLogo.startsWith('data:')) {
        compLogo = `${API_BASE_URL}${compLogo.startsWith('/') ? '' : '/'}${compLogo}`;
    }
    const compContactPerson = companyInfo?.contactPerson || companyInfo?.authorizedPerson || companyInfo?.contactName || companyInfo?.fullName || '';
    const compAddress = companyInfo?.billingAddress || companyInfo?.address || companyInfo?.companyAddress || companyInfo?.street || '';
    const compCityState = `${companyInfo?.city || ''} ${companyInfo?.state || ''} ${companyInfo?.pincode ? '-' + companyInfo?.pincode : ''}`.trim();
    const compPhone = companyInfo?.contactNumber || companyInfo?.phone || companyInfo?.mobile || companyInfo?.phoneNumber || '';
    const compEmail = companyInfo?.email || companyInfo?.companyEmail || '';
    const compGst = companyInfo?.gstNumber || companyInfo?.gstin || companyInfo?.gst || companyInfo?.companyGst || companyInfo?.taxId || '';
    const compPan = companyInfo?.panNumber || companyInfo?.pan || companyInfo?.companyPan || '';
    const compCin = companyInfo?.cinNumber || companyInfo?.cin || '';

    const items = (po.items && po.items.length > 0) 
        ? po.items 
        : [{
            materialName: po.materialName || po.material?.name || 'Material Item',
            description: po.description || po.remarks || po.itemDescription || po.specifications || '',
            quantity: po.quantity || 1,
            unit: po.unit || 'PCS',
            rate: po.rate || po.amount || 0,
            taxRate: po.taxRate != null ? po.taxRate : 18,
            amount: po.amount || (po.quantity * po.rate) || 0
        }];
    const isJobWork = po.poType === 'jobwork' || Boolean(po.sacCode);
    let itemsSubtotal = 0;
    let itemsTableRowsHtml = '';

    // PO overall tax rate (default 18%)
    const overallTaxRate = po.taxRate != null ? Number(po.taxRate) : 18;
    const isInterState = po.gstType === 'inter_state';
    const cgstRate = isInterState ? 0 : (po.cgstRate != null ? Number(po.cgstRate) : (overallTaxRate / 2));
    const sgstRate = isInterState ? 0 : (po.sgstRate != null ? Number(po.sgstRate) : (overallTaxRate / 2));
    const igstRate = isInterState ? (po.igstRate != null ? Number(po.igstRate) : overallTaxRate) : 0;

    items.forEach((item: any, idx: number) => {
        const resolved = resolveLineItemDisplay(item);
        const activeUnit = resolved.displayUnit;
        const activeQty = resolved.displayQty;
        const rate = resolved.displayRate;
        const lineNet = resolved.lineAmount;

        const rawItemDesc = item.description || item.itemDescription || item.remarks || item.specifications || item.material?.description || (idx === 0 ? (po.description || po.remarks) : '') || '';
        let itemDesc = rawItemDesc;
        if (itemDesc && resolvedMrp) {
            itemDesc = itemDesc.replace(new RegExp(`(?:Generated from\\s+)?MRP\\s*(?:Requirement for|Consolidated:|Plan:?)?\\s*${resolvedMrp}`, 'gi'), '').trim();
            itemDesc = itemDesc.replace(/(?:Generated from\\s+)?MRP\s*(?:Requirement for|Consolidated:|Plan:?)\s*MRP[-A-Za-z0-9_/]*/gi, '').trim();
            itemDesc = itemDesc.replace(/^[|,\s-]+|[|,\s-]+$/g, '');
        }
        const itemHsn = item.hsnCode || item.hsn || item.sacCode || po.sacCode || (isJobWork ? '9988' : '-');
        const pieceCount = Number(item.pieceCount || item.count || 0);

        itemsSubtotal += lineNet;

        const qtyHtml = `${activeQty.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${activeUnit}`;

        itemsTableRowsHtml += `
            <tr>
                <td style="text-align: center; padding: 7px 4px; vertical-align: top;">${idx + 1}</td>
                <td style="text-align: left; padding: 7px 8px; vertical-align: top;">
                    <div style="font-weight: bold; color: #0f172a; font-size: 11px;">
                        ${item.materialName || item.material?.name || item.itemName || 'Material Item'}
                    </div>
                    ${item.processType ? `<div style="font-size: 9.5px; color: #4338ca; font-weight: bold; margin-top: 2px;">Process: ${item.processType}${item.processNote ? ` (${item.processNote})` : ''}</div>` : ''}
                    ${itemDesc ? `<div style="font-size: 9.5px; color: #475569; margin-top: 3px; font-style: italic;">${itemDesc}</div>` : ''}
                </td>
                <td style="text-align: center; font-family: monospace; padding: 7px 4px; vertical-align: top; color: #475569;">${itemHsn}</td>
                <td style="text-align: center; font-weight: bold; color: #7c2d12; padding: 7px 4px; vertical-align: top;">${pieceCount > 0 ? `${pieceCount} Pcs` : '-'}</td>
                <td style="text-align: center; font-weight: bold; padding: 7px 4px; vertical-align: top;">${qtyHtml}</td>
                <td style="text-align: right; padding: 7px 8px; font-weight: bold; vertical-align: top;">
                    ₹${rate.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / ${activeUnit}
                </td>
                <td style="text-align: right; padding: 7px 8px; font-weight: 800; color: #0f172a; vertical-align: top;">₹${lineNet.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
        `;
    });

    const transportCharge = Number(po.transportCharge || 0);
    const transportType = po.transportType || 'Road Freight';
    const packingCharge = Number(po.packingCharge || 0);
    const packingType = po.packingType || 'Standard Packaging';
    const logisticsCharges = transportCharge + packingCharge;
    const isTransTaxable = po.isTransportationTaxable !== undefined ? (po.isTransportationTaxable === true || po.isTransportationTaxable === 'true') : true;
    const isPackTaxable = po.isPackingTaxable !== undefined ? (po.isPackingTaxable === true || po.isPackingTaxable === 'true') : true;
    const taxableLogistics = (isTransTaxable ? transportCharge : 0) + (isPackTaxable ? packingCharge : 0);
    const nonTaxableLogistics = (isTransTaxable ? 0 : transportCharge) + (isPackTaxable ? 0 : packingCharge);
    
    // Taxable base amount (composite supply including logistics)
    const taxableAmount = itemsSubtotal + taxableLogistics;
    const computedTax = taxableAmount * (overallTaxRate / 100);
    const totalTaxAmount = (po.totalTax != null && Math.abs(Number(po.totalTax) - computedTax) <= 1)
        ? Number(po.totalTax)
        : parseFloat(computedTax.toFixed(2));
    
    const cgstVal = isInterState ? 0 : (po.cgstAmount != null && Math.abs(Number(po.cgstAmount) - (totalTaxAmount / 2)) <= 1 ? Number(po.cgstAmount) : parseFloat((totalTaxAmount / 2).toFixed(2)));
    const sgstVal = isInterState ? 0 : (po.sgstAmount != null && Math.abs(Number(po.sgstAmount) - (totalTaxAmount / 2)) <= 1 ? Number(po.sgstAmount) : parseFloat((totalTaxAmount / 2).toFixed(2)));
    const igstVal = isInterState ? (po.igstAmount != null && Math.abs(Number(po.igstAmount) - totalTaxAmount) <= 1 ? Number(po.igstAmount) : totalTaxAmount) : 0;

    const rawGrandTotal = parseFloat((taxableAmount + totalTaxAmount + nonTaxableLogistics).toFixed(2));
    const isRoundOffEnabled = po.isRoundOff !== undefined ? Boolean(po.isRoundOff) : true;
    const roundOff = po.roundOff !== undefined ? Number(po.roundOff) : (isRoundOffEnabled ? parseFloat((Math.round(rawGrandTotal) - rawGrandTotal).toFixed(2)) : 0);
    const grandTotal = isRoundOffEnabled ? (po.grandTotal != null ? Number(po.grandTotal) : Math.round(rawGrandTotal)) : (po.grandTotal != null ? Number(po.grandTotal) : rawGrandTotal);

    let cleanedRemarks = po.remarks || '';
    if (cleanedRemarks && resolvedMrp) {
        cleanedRemarks = cleanedRemarks.replace(new RegExp(`(?:Generated from\\s+)?MRP\\s*(?:Requirement for|Consolidated:|Plan:?)?\\s*${resolvedMrp}`, 'gi'), '').trim();
        cleanedRemarks = cleanedRemarks.replace(/(?:Generated from\\s+)?MRP\s*(?:Requirement for|Consolidated:|Plan:?)\s*MRP[-A-Za-z0-9_/]*/gi, '').trim();
        cleanedRemarks = cleanedRemarks.replace(/^[|,\s-]+|[|,\s-]+$/g, '');
    }

    const approvedByName = po.approvedByName || (typeof po.approvedBy === 'object' ? po.approvedBy?.name : '') || '';

    const htmlContent = `
        <div class="page" style="position: relative; padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #ddd; font-family: Arial, sans-serif; font-size: 11px; color: #111; overflow: hidden;">
            ${isApprovalDraft ? `
                <!-- Diagonal Print-Safe Watermark -->
                <div class="approval-watermark" style="position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-32deg); pointer-events: none; z-index: 999; text-align: center; opacity: 0.16; user-select: none; white-space: nowrap;">
                    <div style="font-size: 56px; font-weight: 900; color: #b91c1c; letter-spacing: 5px; border: 6px solid #b91c1c; padding: 10px 28px; border-radius: 12px; text-transform: uppercase;">
                        ONLY FOR APPROVAL
                    </div>
                    <div style="font-size: 16px; font-weight: 800; color: #991b1b; letter-spacing: 3px; margin-top: 8px; text-transform: uppercase;">
                        INTERNAL REVIEW COPY — NOT FOR VENDOR ISSUE
                    </div>
                </div>

                <!-- Top Approval-Only Alert Strip -->
                <div style="background: #fef2f2; border: 2px solid #dc2626; color: #991b1b; padding: 8px 12px; border-radius: 6px; text-align: center; font-weight: 900; font-size: 11px; letter-spacing: 0.6px; margin-bottom: 14px; text-transform: uppercase;">
                    ONLY FOR INTERNAL APPROVAL — NOT AN OFFICIAL PURCHASE ORDER (DO NOT ISSUE TO VENDOR)
                </div>
            ` : ''}

            <!-- Header (Company Details & Logo) -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #581c87; padding-bottom: 12px; margin-bottom: 14px;">
                <div style="flex: 1; max-width: ${compLogo ? '68%' : '100%'};">
                    <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #581c87; text-transform: uppercase; letter-spacing: 0.5px;">${compName}</h1>
                    ${compAddress ? `<div style="font-size: 10px; color: #334155; margin-top: 3px; line-height: 1.4;">${compAddress}${compCityState ? ', ' + compCityState : ''}</div>` : ''}
                    <div style="font-size: 10px; color: #475569; margin-top: 4px; line-height: 1.4;">
                        ${compContactPerson ? `<b>Contact Person:</b> ${compContactPerson} &nbsp;|&nbsp; ` : ''}
                        ${compPhone ? `<b>Ph:</b> ${compPhone} &nbsp;|&nbsp; ` : ''}
                        ${compEmail ? `<b>Email:</b> ${compEmail}` : ''}
                    </div>
                    <div style="font-size: 10px; color: #1e293b; margin-top: 5px; font-weight: bold; background: #f1f5f9; padding: 4px 8px; border-radius: 4px; display: inline-block;">
                        <span><b>GSTIN:</b> ${compGst || 'N/A'}</span> &nbsp;&nbsp;|&nbsp;&nbsp; <span><b>PAN:</b> ${compPan || 'N/A'}</span>
                        ${compCin ? ` &nbsp;&nbsp;|&nbsp;&nbsp; <span><b>CIN:</b> ${compCin}</span>` : ''}
                    </div>
                </div>
                ${compLogo ? `
                    <div style="text-align: right; margin-left: 15px; flex-shrink: 0;">
                        <img src="${compLogo}" alt="${compName}" style="max-height: 65px; max-width: 190px; object-fit: contain;" />
                    </div>
                ` : ''}
            </div>

            <!-- Title -->
            <div style="text-align: center; margin-bottom: 14px;">
                <span style="font-size: 14px; font-weight: 900; color: ${isApprovalDraft ? '#991b1b' : '#1e1b4b'}; letter-spacing: 1px; text-transform: uppercase; border-bottom: 2px solid ${isApprovalDraft ? '#dc2626' : '#6b21a8'}; padding-bottom: 2px;">
                    ${isJobWork ? 'JOB WORK PURCHASE ORDER' : 'PURCHASE ORDER'}${isApprovalDraft ? ' (ONLY FOR APPROVAL)' : ''}
                </span>
            </div>

            <!-- Vendor and PO Meta Grid -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 12px; background: #fafafa;">
                        <div style="font-weight: 900; color: #6b21a8; font-size: 12px; text-transform: uppercase; margin-bottom: 4px;">
                            ${vendorName}
                        </div>
                        ${vendorContactPerson ? `<div style="color: #334155; font-size: 10px; margin-bottom: 4px;"><b>Attn:</b> ${vendorContactPerson}</div>` : ''}
                        ${vendorAddress ? `<div style="color: #475569; font-size: 10px; line-height: 1.4; margin-bottom: 4px;">${vendorAddress}</div>` : ''}
                        ${vendorCityState ? `<div style="color: #475569; font-size: 10px; margin-bottom: 6px;">${vendorCityState}</div>` : ''}
                        
                        <div style="font-size: 10px; color: #475569; line-height: 1.5;">
                            ${vendorPhone ? '<b>Ph:</b> ' + vendorPhone + '<br>' : ''}
                            ${vendorEmail ? '<b>Email:</b> ' + vendorEmail + '<br>' : ''}
                        </div>
                        <div style="margin-top: 8px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 6px; color: #475569;">
                            <b>Vendor GSTIN:</b> ${vendorGst} | <b>PAN:</b> ${vendorPan}
                        </div>
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 12px; background: #ffffff;">
                        <table style="width: 100%; font-size: 11px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>PO Number:</b></td>
                                <td style="padding: 4px 0; font-weight: 900; font-size: 13px; color: #6b21a8;">${po.poNumber || '-'}</td>
                            </tr>
                            <tr>
                                <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>PO Date:</b></td>
                                <td style="padding: 4px 0; font-weight: bold;">${new Date(po.date || po.createdAt || Date.now()).toLocaleDateString('en-GB')}</td>
                            </tr>
                            ${(po.sacCode || isJobWork) ? `
                                <tr>
                                    <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>SAC Code:</b></td>
                                    <td style="padding: 4px 0; font-weight: 800; font-size: 11px; color: #4338ca; font-family: monospace;">${po.sacCode || '9988'}</td>
                                </tr>
                            ` : ''}
                            ${(po.processType && isJobWork) ? `
                                <tr>
                                    <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>Process / Scope:</b></td>
                                    <td style="padding: 4px 0; font-weight: bold; color: #0f172a;">${po.processType}</td>
                                </tr>
                            ` : ''}
                            ${resolvedMrp ? `
                                <tr>
                                    <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>MRP No:</b></td>
                                    <td style="padding: 4px 0; font-weight: 800; font-size: 12px; color: #6b21a8; font-family: monospace;">${resolvedMrp}</td>
                                </tr>
                            ` : ''}
                            ${po.quotationNumber ? `
                                <tr>
                                    <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>Ref Quotation:</b></td>
                                    <td style="padding: 4px 0; font-weight: bold; color: #0e7490;">${po.quotationNumber}</td>
                                </tr>
                            ` : ''}
                            ${po.rfqNumber ? `
                                <tr>
                                    <td style="padding: 4px 0; color: #64748b; white-space: nowrap;"><b>Ref RFQ:</b></td>
                                    <td style="padding: 4px 0; font-weight: bold; color: #0284c7;">${po.rfqNumber}</td>
                                </tr>
                            ` : ''}
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Materials Table: Distinct HSN & Count Columns, Amount Excl. Tax -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #faf5ff; text-transform: uppercase; font-weight: bold; color: #6b21a8;">
                    <tr>
                        <th style="width: 5%; padding: 7px 4px; text-align: center;">S.No</th>
                        <th style="width: 40%; padding: 7px 8px; text-align: left;">Item Name & Specifications</th>
                        <th style="width: 10%; padding: 7px 4px; text-align: center;">${isJobWork ? 'SAC Code' : 'HSN / SAC'}</th>
                        <th style="width: 10%; padding: 7px 4px; text-align: center;">Count</th>
                        <th style="width: 11%; padding: 7px 4px; text-align: center;">Quantity</th>
                        <th style="width: 12%; padding: 7px 8px; text-align: right;">Unit Rate</th>
                        <th style="width: 12%; padding: 7px 8px; text-align: right;">Amount (₹)</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
            </table>

            <!-- Logistics Charges & Financial Breakdown -->
            <div style="display: flex; justify-content: space-between; gap: 14px; margin-bottom: 14px;">
                <div style="flex: 1; border: 1px solid #cbd5e1; padding: 10px; background: #f8fafc; border-radius: 4px;">
                    <div style="font-weight: bold; color: #6b21a8; font-size: 10px; uppercase; margin-bottom: 6px;">LOGISTICS & FREIGHT DETAILS</div>
                    <table style="width: 100%; font-size: 10px; line-height: 1.6;">
                        <tr>
                            <td style="color: #64748b;"><b>Transport Type:</b></td>
                            <td style="font-weight: bold; text-align: right;">${transportType}</td>
                        </tr>
                        <tr>
                            <td style="color: #64748b;"><b>Freight Charge:</b></td>
                            <td style="font-weight: bold; text-align: right;">₹${transportCharge.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        <tr>
                            <td style="color: #64748b;"><b>Packing Type:</b></td>
                            <td style="font-weight: bold; text-align: right;">${packingType}</td>
                        </tr>
                        <tr>
                            <td style="color: #64748b;"><b>Packing Charge:</b></td>
                            <td style="font-weight: bold; text-align: right;">₹${packingCharge.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    </table>
                </div>

                <div style="width: 330px; border: 1px solid #6b21a8; padding: 10px; background: #faf5ff; border-radius: 4px;">
                    <div style="font-weight: bold; color: #6b21a8; font-size: 10px; uppercase; margin-bottom: 6px; border-bottom: 1px border #e9d5ff; padding-bottom: 4px;">TAX & FINANCIAL BREAKDOWN ${isJobWork ? `(SAC ${po.sacCode || '9988'})` : ''}</div>
                    <table style="width: 100%; font-size: 10px; line-height: 1.6;">
                        <tr>
                            <td style="color: #475569;">Items Subtotal:</td>
                            <td style="font-weight: bold; text-align: right;">₹${itemsSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        ${logisticsCharges > 0 ? `
                        <tr>
                            <td style="color: #475569;">Freight & Packaging:</td>
                            <td style="font-weight: bold; text-align: right;">+ ₹${logisticsCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        <tr style="border-top: 1px dashed #cbd5e1;">
                            <td style="color: #581c87; font-weight: bold;">Taxable Base Amount:</td>
                            <td style="font-weight: bold; text-align: right; color: #581c87;">₹${taxableAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        ` : ''}
                        ${!isInterState ? `
                        <tr>
                            <td style="color: #0891b2;">Central GST (CGST @ ${cgstRate}%):</td>
                            <td style="font-weight: bold; text-align: right; color: #0891b2;">₹${cgstVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        <tr>
                            <td style="color: #0891b2;">State GST (SGST @ ${sgstRate}%):</td>
                            <td style="font-weight: bold; text-align: right; color: #0891b2;">₹${sgstVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        ` : `
                        <tr>
                            <td style="color: #0891b2;">Integrated GST (IGST @ ${igstRate}%):</td>
                            <td style="font-weight: bold; text-align: right; color: #0891b2;">₹${igstVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        `}
                        <tr style="border-top: 1px solid #cbd5e1;">
                            <td style="color: #475569; font-weight: bold;">Total GST Tax (${overallTaxRate}%):</td>
                            <td style="font-weight: bold; text-align: right;">₹${totalTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        ${(isRoundOffEnabled && Math.abs(roundOff) > 0.001) ? `
                        <tr>
                            <td style="color: #475569; font-weight: bold;">Round Off:</td>
                            <td style="font-weight: bold; text-align: right; color: ${roundOff >= 0 ? '#16a34a' : '#d97706'};">${roundOff > 0 ? '+' : ''}₹${roundOff.toFixed(2)}</td>
                        </tr>
                        ` : ''}
                        <tr style="border-top: 2px solid #6b21a8; font-size: 12px;">
                            <td style="font-weight: 900; color: #581c87; padding-top: 6px;">Grand Total PO Value:</td>
                            <td style="font-weight: 900; text-align: right; color: #581c87; padding-top: 6px;">₹${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    </table>
                </div>
            </div>

            <!-- Special Instructions & Terms -->
            ${cleanedRemarks ? `
                <div style="border: 1px solid #cbd5e1; padding: 10px; background: #fafafa; margin-bottom: 14px; font-size: 9.5px; line-height: 1.4; border-radius: 4px;">
                    <b style="color: #6b21a8;">Terms & Special Instructions:</b><br>
                    ${cleanedRemarks}
                </div>
            ` : ''}

            <!-- Signatures -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 25px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Prepared By: <b>${po.createdByName || po.createdBy?.name || 'Purchase Department'}</b>
                        </div>
                        ${!isApprovalDraft && approvedByName ? `
                            <div style="font-size: 9px; color: #047857; margin-top: 4px;">
                                Approved By: <b>${approvedByName}</b>
                            </div>
                        ` : ''}
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 30px;">For ${compName}</div>
                        ${isApprovalDraft ? `
                            <div style="border-top: 1px dashed #dc2626; color: #b91c1c; font-weight: bold; width: 230px; display: inline-block; padding-top: 4px; text-align: center;">
                                Pending Final Approval (Draft Only)
                            </div>
                        ` : `
                            <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center;">
                                Authorized Purchase Signatory
                            </div>
                        `}
                    </td>
                </tr>
            </table>

        </div>
    `;

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>PO_${po.poNumber || 'Document'}${isApprovalDraft ? '_ONLY_FOR_APPROVAL' : ''}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                @media print {
                    body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: ${isApprovalDraft ? '#991b1b' : '#0f172a'}; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>${isApprovalDraft ? 'APPROVAL COPY' : 'ORIGINAL PO PDF'}: ${po.poNumber || ''}</span>
                <button onclick="window.print()" style="background: ${isApprovalDraft ? '#d97706' : '#6b21a8'}; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">${isApprovalDraft ? 'Print / Save Approval Copy PDF' : 'Print / Save Original PDF'}</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${htmlContent}
            </div>
            <script>
                setTimeout(() => {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);

    printWindow.document.close();
};

/**
 * Generate Delivery Challan PDF matching Outward Sales Quotation PDF color theme (#3730a3, #4f46e5, #eef2ff)
 * and native Indian Rupee symbol ₹ rendering.
 */
export const generateFrontendDcPDF = (data: { doc: any; companyInfo?: any; copyType?: "all" | "original" | "duplicate" | "triplicate" }) => {
    const { doc, companyInfo, copyType = "all" } = data;

    if (!doc) {
        alert("No Delivery Challan data provided for PDF generation");
        return;
    }

    const dcCurrSym = getCurrencySymbol(doc.currency);
    const dcCurrCode = doc.currency || 'INR';

    // 1. Resolve Company Master Details
    let masterCompany = companyInfo;
    if (!masterCompany || !masterCompany.companyName) {
        try {
            const storedCompany = localStorage.getItem("companyInfo");
            const storedUser = localStorage.getItem("userInfo");
            if (storedCompany) masterCompany = { ...JSON.parse(storedCompany), ...companyInfo };
            else if (storedUser) masterCompany = { ...JSON.parse(storedUser), ...companyInfo };
        } catch (e) {
            console.warn("Could not parse cached company info:", e);
        }
    }

    const compName = masterCompany?.companyName || masterCompany?.name || 'COMPANY MASTER';
    const compAddressRaw = masterCompany?.billingAddress || masterCompany?.address || masterCompany?.location || '';
    const compCityState = [masterCompany?.city, masterCompany?.state, masterCompany?.pincode ? `- ${masterCompany.pincode}` : ''].filter(Boolean).join(' ');
    const compAddress = [compAddressRaw, compCityState].filter(Boolean).join(', ');
    const compPhone = masterCompany?.contactNumber || masterCompany?.phone || masterCompany?.mobile || '';
    const compEmail = masterCompany?.email || '';
    const compGst = masterCompany?.gstin || masterCompany?.gstNumber || masterCompany?.gst || 'N/A';
    const compPan = masterCompany?.panNumber || masterCompany?.pan || 'N/A';
    const compLogo = masterCompany?.logo || '';

    const dcBank = doc.bankDetails || {};
    const masterBank = masterCompany?.bankDetails || {};
    const bankName = dcBank.bankName || masterBank.bankName || masterCompany?.bankName || '-';
    const accountName = dcBank.accountName || masterBank.accountName || compName;
    const accountNumber = dcBank.accountNumber || masterBank.accountNumber || masterCompany?.accountNumber || '-';
    const ifscCode = dcBank.ifscCode || masterBank.ifscCode || masterCompany?.ifscCode || '-';
    const branchName = dcBank.branch || dcBank.branchName || masterBank.branch || masterBank.branchName || masterCompany?.branchName || '';

    const DEFAULT_DC_TERMS =
`1. Material delivered against this Delivery Challan is subject to terms agreed in the purchase contract.
2. Goods must be verified and acknowledged upon receipt by an authorized receiver.
3. Any discrepancy or damage must be notified within 24 hours of delivery.
4. Subject to local jurisdiction only.`;
    const termsAndConditions = doc.termsAndConditions || masterCompany?.printSettings?.dc?.termsAndConditions || masterCompany?.commercialTerms || DEFAULT_DC_TERMS;

    // 2. Resolve Customer Details
    const custObj = typeof doc.customer === 'object' ? doc.customer : {};
    const custName = doc.customerName || custObj?.name || custObj?.companyName || 'Internal Customer / Cash Sales';
    const custAddressRaw = doc.customerAddress || custObj?.address || custObj?.billingAddress || custObj?.shippingAddress || '';
    const custCityState = [custObj?.city, custObj?.state, custObj?.pincode].filter(Boolean).join(' ');
    const custAddress = custAddressRaw && custCityState ? `${custAddressRaw}, ${custCityState}` : (custAddressRaw || '-');
    const custGst = doc.customerGST || custObj?.gstin || custObj?.gstNumber || custObj?.gst || 'N/A';
    const custPhone = doc.customerPhone || custObj?.phone || custObj?.contactNumber || '';
    const custEmail = doc.customerEmail || custObj?.email || '';
    const custPoRef = doc.customerPoReference || doc.poNumber || '-';
    const custPoDate = doc.poDate ? new Date(doc.poDate).toLocaleDateString("en-IN") : '-';

    // 3. Document Logistics Metadata
    const docNum = doc.dcNumber || 'DC-001';
    const creationDateTimeStr = doc.createdAt || doc.date ? new Date(doc.createdAt || doc.date).toLocaleString('en-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true
    }) : '-';
    const transportMode = doc.transportationType || doc.transportType || doc.transportMode || 'Road Transport';
    const vehicleNo = doc.vehicleNumber || doc.vehicleNo || '-';
    const packagingType = doc.packagingType || 'Standard Packaging';
    const eWayNo = doc.eWayBillNo || doc.eWayNo || '-';

    // 4. Resolve Copy Types
    let copyTypes = [
        'ORIGINAL FOR RECIPIENT',
        'DUPLICATE FOR TRANSPORTER',
        'TRIPLICATE FOR SUPPLIER'
    ];

    if (copyType === "original") copyTypes = ['ORIGINAL FOR RECIPIENT'];
    else if (copyType === "duplicate") copyTypes = ['DUPLICATE FOR TRANSPORTER'];
    else if (copyType === "triplicate") copyTypes = ['TRIPLICATE FOR SUPPLIER'];

    // 5. Line Items HTML (Item Name + Technical Description together in Column 2 — Rule 1)
    const items = doc.items || [];
    let itemsTableRowsHtml = '';

    items.forEach((item: any, idx: number) => {
        const qty = Number(item.quantity || item.qty || 0);
        const rate = Number(item.rate || item.unitPrice || item.price || 0);
        const amount = Number(item.amount || item.lineTotal || (qty * rate));
        const refObj = item.fgItem || item.rawMaterial || item.boughtOut || item.consumableItem || item.material;
        const itemName = item.materialName || item.productName || item.itemName || item.name || (typeof refObj === 'object' ? refObj?.name : '') || 'Item';
        const itemDesc = item.description || item.descriptions || (typeof refObj === 'object' ? (refObj?.description || refObj?.descriptions || '') : '');
        const hsn = item.hsnCode || item.hsn || '-';
        const unit = (item.unit || item.uom || 'PCS').toUpperCase();

        itemsTableRowsHtml += `
            <tr>
                <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                <td style="text-align: left; padding: 6px; color: #0f172a;">
                    <div style="font-weight: bold;">${itemName}</div>
                    ${itemDesc ? `<div style="font-size: 9.5px; color: #475569; font-style: italic; margin-top: 2px;">${itemDesc}</div>` : ''}
                </td>
                <td style="text-align: center; padding: 6px; font-family: monospace;">${hsn}</td>
                <td style="text-align: center; font-weight: bold; padding: 6px; color: #3730a3;">${qty} ${unit}</td>
                <td style="text-align: right; padding: 6px; font-family: monospace;">${dcCurrSym}${rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td style="text-align: right; padding: 6px; font-weight: 800; font-family: monospace; color: #0f172a;">${dcCurrSym}${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
        `;
    });

    const subtotal = doc.subtotal || items.reduce((acc: number, i: any) => acc + (Number(i.quantity || 0) * Number(i.rate || 0)), 0);
    const transportCharges = Number(doc.transportationCharges || doc.freightCharges || 0);
    const packagingCharges = Number(doc.packagingCharges || 0);
    const discount = Number(doc.discount || 0);
    const rawExactTotal = parseFloat((subtotal + transportCharges + packagingCharges - discount).toFixed(2));
    const isRoundOffEnabled = doc.isRoundOff !== undefined ? Boolean(doc.isRoundOff) : true;
    const roundOff = doc.roundOff !== undefined ? Number(doc.roundOff) : (isRoundOffEnabled ? parseFloat((Math.round(rawExactTotal) - rawExactTotal).toFixed(2)) : 0);
    const grandTotal = doc.totalAmount || (isRoundOffEnabled ? Math.round(rawExactTotal) : rawExactTotal);

    const pagesHtml = copyTypes.map((copyBadge) => `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; font-family: Arial, sans-serif; font-size: 11px; color: #111; margin-bottom: 20px; page-break-after: always; position: relative; box-sizing: border-box;">
            
            <!-- Company Header & Copy Badge (Matches Sales Tax Invoice Indigo Design) -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4f46e5; padding-bottom: 10px; margin-bottom: 10px; gap: 12px;">
                <div style="display: flex; align-items: flex-start; gap: 12px;">
                    ${compLogo ? `<img src="${compLogo}" alt="${compName}" style="max-height: 54px; max-width: 110px; object-fit: contain; flex-shrink: 0;" onerror="this.style.display='none'" />` : ''}
                    <div>
                        <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #3730a3; text-transform: uppercase; letter-spacing: -0.5px;">${compName}</h1>
                        <div style="font-size: 10px; color: #475569; margin-top: 4px; line-height: 1.4;">
                            ${compAddress}<br>
                            ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                        </div>
                        <div style="font-size: 9.5px; color: #1e293b; font-weight: bold; margin-top: 4px;">
                            GSTIN: <b>${compGst}</b> | PAN: <b>${compPan}</b>
                        </div>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink: 0;">
                    <span style="display: inline-block; background: #3730a3; color: #ffffff; font-size: 9px; font-weight: 900; padding: 4px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        ${copyBadge}
                    </span>
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #eef2ff; border: 1px solid #c7d2fe; font-weight: bold; font-size: 14px; padding: 7px; text-transform: uppercase; letter-spacing: 1px; color: #3730a3; margin-bottom: 12px;">
                DELIVERY CHALLAN
            </div>

            <!-- Buyer & Logistics Details Grid -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10.5px;">
                <tr>
                    <td style="width: 52%; vertical-align: top; border: 1px solid #94a3b8; padding: 10px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #4f46e5; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">CONSIGNEE / BUYER DETAILS</div>
                        <div style="font-size: 13px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${custName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${custAddress ? '<b>Address:</b> ' + custAddress + '<br>' : ''}
                            ${custPhone ? '<b>Contact:</b> ' + custPhone + '<br>' : ''}
                            ${custEmail ? '<b>Email:</b> ' + custEmail + '<br>' : ''}
                        </div>
                        ${custGst && custGst !== 'N/A' ? `<div style="margin-top: 6px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 4px;"><b>GSTIN:</b> ${custGst}</div>` : ''}
                        ${custPoRef && custPoRef !== '-' ? `<div style="margin-top: 4px; font-size: 10px; color: #3730a3;"><b>PO Ref:</b> ${custPoRef} ${custPoDate !== '-' ? `(Date: ${custPoDate})` : ''}</div>` : ''}
                    </td>
                    <td style="width: 48%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 10px; background: #ffffff;">
                        <table style="width: 100%; font-size: 10.5px; border-collapse: collapse;">
                            <tr><td style="padding: 2.5px 0; color: #64748b;"><b>Challan Number:</b></td><td style="padding: 2.5px 0; font-weight: 900; font-size: 12.5px; color: #3730a3; font-family: monospace;">${docNum}</td></tr>
                            <tr><td style="padding: 2.5px 0; color: #64748b;"><b>Creation Date & Time:</b></td><td style="padding: 2.5px 0; font-weight: bold;">${creationDateTimeStr}</td></tr>
                            <tr><td style="padding: 2.5px 0; color: #64748b;"><b>Transport Mode:</b></td><td style="padding: 2.5px 0; font-weight: bold;">${transportMode}</td></tr>
                            <tr><td style="padding: 2.5px 0; color: #64748b;"><b>Vehicle Number:</b></td><td style="padding: 2.5px 0; font-weight: bold; font-family: monospace;">${vehicleNo}</td></tr>
                            <tr><td style="padding: 2.5px 0; color: #64748b;"><b>Packaging Type:</b></td><td style="padding: 2.5px 0; font-weight: bold;">${packagingType}</td></tr>
                            ${eWayNo && eWayNo !== '-' ? `<tr><td style="padding: 2.5px 0; color: #64748b;"><b>E-Way Bill No:</b></td><td style="padding: 2.5px 0; font-weight: bold; font-family: monospace; color: #3730a3;">${eWayNo}</td></tr>` : ''}
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Itemized Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #eef2ff; text-transform: uppercase; font-weight: bold; color: #3730a3;">
                    <tr>
                        <th style="width: 6%; padding: 6px 4px; text-align: center;">S.No</th>
                        <th style="width: 44%; padding: 6px 8px; text-align: left;">Item Name &amp; Description</th>
                        <th style="width: 12%; padding: 6px 4px; text-align: center;">HSN</th>
                        <th style="width: 11%; padding: 6px 4px; text-align: center;">Qty</th>
                        <th style="width: 13%; padding: 6px 8px; text-align: right;">Unit Rate (${dcCurrCode})</th>
                        <th style="width: 14%; padding: 6px 8px; text-align: right;">Total Amount (${dcCurrCode})</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
            </table>

            <!-- Bottom Summary & Financial Calculations -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 10px; background: #fafafa;">
                        <div style="font-weight: bold; color: #3730a3; font-size: 9.5px; text-transform: uppercase; margin-bottom: 4px;">BANK DETAILS &amp; REMARKS</div>
                        <div style="font-size: 9.5px; color: #334155; line-height: 1.4;">
                            Bank: <b>${bankName}</b> | A/c: <b>${accountNumber}</b> | IFSC: <b>${ifscCode}</b> ${branchName ? `| Branch: ${branchName}` : ''}<br>
                            ${doc.remarks || doc.otherDetails ? `Remarks: ${doc.remarks || doc.otherDetails}<br>` : ''}
                            <div style="margin-top: 5px; font-size: 9px; color: #475569; white-space: pre-line;"><b>Terms &amp; Conditions:</b><br>${termsAndConditions}</div>
                        </div>
                        <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #cbd5e1; font-weight: bold; color: #0f172a; font-size: 10px; font-style: italic;">
                            Amount in Words: ${convertAmountToWords(grandTotal, doc.currency)}
                        </div>
                    </td>
                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 10px; background: #ffffff;">
                        <table style="width: 100%; font-size: 10.5px; border-collapse: collapse;">
                            <tr><td style="padding: 2.5px 0; color: #475569;">Subtotal:</td><td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">${dcCurrSym}${subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>
                            ${transportCharges > 0 ? `<tr><td style="padding: 2.5px 0; color: #475569;">Freight / Transport:</td><td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${dcCurrSym}${transportCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                            ${packagingCharges > 0 ? `<tr><td style="padding: 2.5px 0; color: #475569;">Packaging Charges:</td><td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${dcCurrSym}${packagingCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                            ${discount > 0 ? `<tr><td style="padding: 2.5px 0; color: #065f46;">Discount:</td><td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace; color: #065f46;">- ${dcCurrSym}${discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                            ${isRoundOffEnabled && Math.abs(roundOff) > 0.001 ? `<tr><td style="padding: 2.5px 0; color: #475569;">Round Off:</td><td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">${roundOff > 0 ? '+' : ''}${dcCurrSym}${roundOff.toFixed(2)}</td></tr>` : ''}
                            <tr style="background: #eef2ff; color: #3730a3; font-weight: 900; font-size: 11.5px;">
                                <td style="padding: 6px 6px; border: 1px solid #c7d2fe;">GRAND TOTAL (${dcCurrCode}):</td>
                                <td style="padding: 6px 6px; text-align: right; border: 1px solid #c7d2fe; font-family: monospace;">${dcCurrSym}${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Signatures Pinned at Bottom -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 20px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">Receiver's Signature / Seal</div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 25px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center; font-size: 9.5px;">Authorized Signatory</div>
                    </td>
                </tr>
            </table>
        </div>
    `).join('');

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Delivery_Challan_${docNum}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; margin-bottom: 0 !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Delivery Challan PDF: ${custName}</span>
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${pagesHtml}
            </div>
            <script>
                setTimeout(function() {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);
    printWindow.document.close();
};

/**
 * Generate Tax Invoice PDF matching Outward Sales Quotation PDF color theme (#3730a3, #4f46e5, #eef2ff)
 * and native Indian Rupee symbol ₹ rendering.
 */
export const generateFrontendInvoicePDF = (data: { doc: any; companyInfo?: any; copyType?: "all" | "original" | "duplicate" | "triplicate" }) => {
    const { doc, companyInfo, copyType = "all" } = data;

    if (!doc) {
        alert("No Tax Invoice data provided for PDF generation");
        return;
    }

    const invCurrSym = getCurrencySymbol(doc.currency);
    const invCurrCode = doc.currency || 'INR';

    // 1. Resolve Company Master Details
    let masterCompany = companyInfo;
    if (!masterCompany || !masterCompany.companyName) {
        try {
            const storedCompany = localStorage.getItem("companyInfo");
            const storedUser = localStorage.getItem("userInfo");
            if (storedCompany) masterCompany = { ...JSON.parse(storedCompany), ...companyInfo };
            else if (storedUser) masterCompany = { ...JSON.parse(storedUser), ...companyInfo };
        } catch (e) {
            console.warn("Could not parse cached company info:", e);
        }
    }

    const compName = masterCompany?.companyName || masterCompany?.name || 'COMPANY MASTER';
    const compAddressRaw = masterCompany?.billingAddress || masterCompany?.address || masterCompany?.location || '';
    const compCityState = [masterCompany?.city, masterCompany?.state, masterCompany?.pincode ? `- ${masterCompany.pincode}` : ''].filter(Boolean).join(' ');
    const compAddress = [compAddressRaw, compCityState].filter(Boolean).join(', ');
    const compPhone = masterCompany?.contactNumber || masterCompany?.phone || masterCompany?.mobile || '';
    const compEmail = masterCompany?.email || '';
    const compGst = masterCompany?.gstin || masterCompany?.gstNumber || masterCompany?.gst || 'N/A';
    const compPan = masterCompany?.panNumber || masterCompany?.pan || 'N/A';
    const compLogo = masterCompany?.logo || '';

    const docBank = doc.bankDetails || {};
    const bankName = docBank.bankName || masterCompany?.bankDetails?.bankName || masterCompany?.bankName || '-';
    const accountNumber = docBank.accountNumber || masterCompany?.bankDetails?.accountNumber || masterCompany?.accountNumber || '-';
    const ifscCode = docBank.ifscCode || masterCompany?.bankDetails?.ifscCode || masterCompany?.ifscCode || '-';
    const branchName = docBank.branch || docBank.branchName || masterCompany?.bankDetails?.branch || masterCompany?.bankDetails?.branchName || masterCompany?.branchName || '';

    // 2. Resolve Customer Details
    const custObj = typeof doc.customer === 'object' ? doc.customer : {};
    const custName = doc.customerName || custObj?.name || custObj?.companyName || 'Internal Customer / Cash Sales';
    const custAddressRaw = doc.customerAddress || custObj?.address || custObj?.billingAddress || custObj?.shippingAddress || '';
    const custCityState = [custObj?.city, custObj?.state, custObj?.pincode].filter(Boolean).join(' ');
    const custAddress = custAddressRaw && custCityState ? `${custAddressRaw}, ${custCityState}` : (custAddressRaw || '-');
    const custGst = doc.customerGST || custObj?.gstin || custObj?.gstNumber || custObj?.gst || 'N/A';
    const custPhone = doc.customerPhone || custObj?.phone || custObj?.contactNumber || '';
    const custEmail = doc.customerEmail || custObj?.email || '';
    const custPoRef = doc.customerPoReference || doc.poNumber || '-';
    const custPoDate = doc.poDate ? new Date(doc.poDate).toLocaleDateString("en-IN") : '-';

    // 3. Document Logistics Metadata
    const docNum = doc.invoiceNumber || 'INV-001';
    const creationDateTimeStr = doc.createdAt || doc.date ? new Date(doc.createdAt || doc.date).toLocaleString('en-IN', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true
    }) : '-';
    const transportMode = doc.transportationType || doc.transportType || doc.transportMode || 'Road Transport';
    const vehicleNo = doc.vehicleNumber || doc.vehicleNo || '-';
    const packagingType = doc.packagingType || 'Standard Packaging';
    const eWayNo = doc.eWayBillNo || doc.eWayNo || '-';

    // 4. Resolve Copy Types
    let copyTypes = [
        'ORIGINAL FOR RECIPIENT',
        'DUPLICATE FOR TRANSPORTER',
        'TRIPLICATE FOR SUPPLIER'
    ];

    if (copyType === "original") copyTypes = ['ORIGINAL FOR RECIPIENT'];
    else if (copyType === "duplicate") copyTypes = ['DUPLICATE FOR TRANSPORTER'];
    else if (copyType === "triplicate") copyTypes = ['TRIPLICATE FOR SUPPLIER'];

    // 5. Line Items HTML
    const items = doc.items || [];
    let itemsTableRowsHtml = '';

    items.forEach((item: any, idx: number) => {
        const qty = Number(item.quantity || item.qty || 0);
        const rate = Number(item.rate || item.unitPrice || item.price || 0);
        const amount = Number(item.amount || (qty * rate));
        const taxRate = Number(item.taxRate || 0);
        const totalAmt = amount + (amount * (taxRate / 100));
        const refObj = item.fgItem || item.rawMaterial || item.boughtOut || item.consumableItem || item.material;
        const itemName = item.materialName || item.productName || item.itemName || item.name || (typeof refObj === 'object' ? refObj?.name : '') || 'Item';
        const itemDesc = item.description || item.descriptions || (typeof refObj === 'object' ? (refObj?.description || refObj?.descriptions || '') : '');
        const hsn = item.hsnCode || item.hsn || '-';

        itemsTableRowsHtml += `
            <tr>
                <td style="text-align: center; padding: 6px;">${idx + 1}</td>
                <td style="text-align: left; padding: 6px; color: #0f172a;">
                    <div style="font-weight: bold;">${itemName}</div>
                    ${itemDesc ? `<div style="font-size: 9.5px; color: #475569; font-style: italic; margin-top: 2px;">${itemDesc}</div>` : ''}
                </td>
                <td style="text-align: center; padding: 6px; font-family: monospace;">${hsn}</td>
                <td style="text-align: center; font-weight: bold; padding: 6px; color: #3730a3;">${qty} ${item.unit || item.uom || 'PCS'}</td>
                <td style="text-align: right; padding: 6px; font-family: monospace;">${rate ? `${invCurrSym}${rate.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '0.00'}</td>
                <td style="text-align: center; padding: 6px;">${taxRate > 0 ? taxRate + '%' : '-'}</td>
                <td style="text-align: right; padding: 6px; font-weight: 800; font-family: monospace; color: #0f172a;">${totalAmt ? `${invCurrSym}${totalAmt.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '0.00'}</td>
            </tr>
        `;
    });

    // Pad blank rows if items < 5
    for (let i = items.length; i < 5; i++) {
        itemsTableRowsHtml += `
            <tr>
                <td style="height: 24px; padding: 6px;"></td>
                <td></td><td></td><td></td><td></td><td></td><td></td>
            </tr>
        `;
    }

    const subtotal = doc.subtotal || items.reduce((acc: number, i: any) => acc + (Number(i.quantity || 0) * Number(i.rate || 0)), 0);
    const transportCharges = Number(doc.transportationCharges || doc.freightCharges || 0);
    const packagingCharges = Number(doc.packagingCharges || 0);
    const isTransportTaxable = Boolean(doc.isTransportTaxable);
    const transportTaxRate = Number(doc.transportTaxRate ?? 18);
    const isPackagingTaxable = Boolean(doc.isPackagingTaxable);
    const packagingTaxRate = Number(doc.packagingTaxRate ?? 18);
    const discount = Number(doc.discount || 0);
    const taxAmount = doc.taxAmount !== undefined ? Number(doc.taxAmount) : items.reduce((acc: number, i: any) => acc + ((Number(i.quantity || 0) * Number(i.rate || 0)) * (Number(i.taxRate || 0) / 100)), 0);
    const gstSupplyType = doc.gstSupplyType === 'inter' ? 'inter' : 'intra';
    const cgstAmount = doc.cgstAmount !== undefined ? Number(doc.cgstAmount) : (gstSupplyType === 'intra' ? parseFloat((taxAmount / 2).toFixed(2)) : 0);
    const sgstAmount = doc.sgstAmount !== undefined ? Number(doc.sgstAmount) : (gstSupplyType === 'intra' ? parseFloat((taxAmount - cgstAmount).toFixed(2)) : 0);
    const igstAmount = doc.igstAmount !== undefined ? Number(doc.igstAmount) : (gstSupplyType === 'inter' ? parseFloat(taxAmount.toFixed(2)) : 0);
    const rawExactTotal = parseFloat((subtotal + taxAmount + transportCharges + packagingCharges - discount).toFixed(2));
    const isRoundOffEnabled = doc.isRoundOff !== undefined ? Boolean(doc.isRoundOff) : true;
    const roundOff = doc.roundOff !== undefined ? Number(doc.roundOff) : (isRoundOffEnabled ? parseFloat((Math.round(rawExactTotal) - rawExactTotal).toFixed(2)) : 0);
    const grandTotal = doc.totalAmount || (isRoundOffEnabled ? Math.round(rawExactTotal) : rawExactTotal);

    const pagesHtml = copyTypes.map((copyBadge) => `
        <div class="page" style="padding: 25px; max-width: 900px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; font-family: Arial, sans-serif; font-size: 11px; color: #111; margin-bottom: 20px; page-break-after: always; position: relative; box-sizing: border-box;">
            
            <!-- Company Header & Copy Badge -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4f46e5; padding-bottom: 10px; margin-bottom: 10px; gap: 12px;">
                <div style="display: flex; align-items: flex-start; gap: 12px;">
                    ${compLogo ? `<img src="${compLogo}" alt="${compName}" style="max-height: 54px; max-width: 110px; object-fit: contain; flex-shrink: 0;" onerror="this.style.display='none'" />` : ''}
                    <div>
                        <h1 style="margin: 0; font-size: 20px; font-weight: 900; color: #3730a3; text-transform: uppercase; letter-spacing: -0.5px;">${compName}</h1>
                        <div style="font-size: 10px; color: #475569; margin-top: 4px; line-height: 1.4;">
                            ${compAddress}<br>
                            ${compPhone ? `Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}
                        </div>
                        <div style="font-size: 9.5px; color: #1e293b; font-weight: bold; margin-top: 4px;">
                            GSTIN: <b>${compGst}</b> | PAN: <b>${compPan}</b>
                        </div>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink: 0;">
                    <span style="display: inline-block; background: #3730a3; color: #ffffff; font-size: 9px; font-weight: 900; padding: 4px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
                        ${copyBadge}
                    </span>
                </div>
            </div>

            <!-- Title Bar -->
            <div style="text-align: center; background: #eef2ff; border: 1px solid #c7d2fe; font-weight: bold; font-size: 14px; padding: 7px; text-transform: uppercase; letter-spacing: 1px; color: #3730a3; margin-bottom: 12px;">
                TAX INVOICE
            </div>

            <!-- Buyer & Logistics Details Grid -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10.5px;">
                <tr>
                    <td style="width: 52%; vertical-align: top; border: 1px solid #94a3b8; padding: 10px; background: #f8fafc;">
                        <div style="font-weight: bold; color: #4f46e5; font-size: 9px; text-transform: uppercase; margin-bottom: 4px;">BUYER / CONSIGNEE DETAILS</div>
                        <div style="font-size: 13px; font-weight: 800; color: #0f172a; margin-bottom: 4px;">${custName}</div>
                        <div style="line-height: 1.4; color: #334155;">
                            ${custAddress ? '<b>Address:</b> ' + custAddress + '<br>' : ''}
                            ${custPhone ? '<b>Contact:</b> ' + custPhone + '<br>' : ''}
                            ${custEmail ? '<b>Email:</b> ' + custEmail + '<br>' : ''}
                        </div>
                        ${custGst && custGst !== 'N/A' ? `<div style="margin-top: 6px; font-size: 10px; border-top: 1px dashed #cbd5e1; padding-top: 4px;"><b>GSTIN:</b> ${custGst}</div>` : ''}
                        ${custPoRef && custPoRef !== '-' ? `<div style="margin-top: 4px; font-size: 10px; color: #3730a3;"><b>PO Ref:</b> ${custPoRef} ${custPoDate !== '-' ? `(Date: ${custPoDate})` : ''}</div>` : ''}
                    </td>

                    <td style="width: 48%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 10px; background: #ffffff;">
                        <table style="width: 100%; font-size: 10.5px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>Invoice Number:</b></td>
                                <td style="padding: 2.5px 0; font-weight: 900; font-size: 12.5px; color: #3730a3; font-family: monospace;">${docNum}</td>
                            </tr>
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>Creation Date & Time:</b></td>
                                <td style="padding: 2.5px 0; font-weight: bold;">${creationDateTimeStr}</td>
                            </tr>
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>Transport Mode:</b></td>
                                <td style="padding: 2.5px 0; font-weight: bold;">${transportMode}</td>
                            </tr>
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>Vehicle Number:</b></td>
                                <td style="padding: 2.5px 0; font-weight: bold; font-family: monospace;">${vehicleNo}</td>
                            </tr>
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>Packaging Type:</b></td>
                                <td style="padding: 2.5px 0; font-weight: bold;">${packagingType}</td>
                            </tr>
                            ${eWayNo && eWayNo !== '-' ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #64748b;"><b>E-Way Bill No:</b></td>
                                <td style="padding: 2.5px 0; font-weight: bold; font-family: monospace; color: #3730a3;">${eWayNo}</td>
                            </tr>
                            ` : ''}
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Itemized Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px;" border="1" bordercolor="#94a3b8">
                <thead style="background: #eef2ff; text-transform: uppercase; font-weight: bold; color: #3730a3;">
                    <tr>
                        <th style="width: 5%; padding: 6px 4px; text-align: center;">S.No</th>
                        <th style="width: 36%; padding: 6px 8px; text-align: left;">Product / Item Description</th>
                        <th style="width: 12%; padding: 6px 4px; text-align: center;">HSN</th>
                        <th style="width: 10%; padding: 6px 4px; text-align: center;">Qty</th>
                        <th style="width: 14%; padding: 6px 8px; text-align: right;">Unit Rate (${invCurrCode})</th>
                        <th style="width: 9%; padding: 6px 4px; text-align: center;">GST %</th>
                        <th style="width: 14%; padding: 6px 8px; text-align: right;">Total Amount (${invCurrCode})</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
            </table>

            <!-- Bottom Docked Summary & Financial Calculations -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 10px;">
                <tr>
                    <td style="width: 55%; vertical-align: top; border: 1px solid #94a3b8; padding: 10px; background: #fafafa;">
                        <div style="font-weight: bold; color: #3730a3; font-size: 9.5px; text-transform: uppercase; margin-bottom: 4px;">BANK DETAILS & REMARKS</div>
                        <div style="font-size: 9.5px; color: #334155; line-height: 1.4;">
                            Bank: <b>${bankName}</b> | A/c: <b>${accountNumber}</b> | IFSC: <b>${ifscCode}</b> ${branchName ? `| Branch: ${branchName}` : ''}<br>
                            ${doc.remarks || doc.otherDetails ? `Remarks: ${doc.remarks || doc.otherDetails}<br>` : ''}
                            <div style="margin-top: 5px; font-size: 9px; color: #475569; white-space: pre-line;"><b>Terms & Conditions:</b><br>${doc.termsAndConditions || doc.terms || masterCompany?.printSettings?.invoice?.termsAndConditions || masterCompany?.commercialTerms || '1. Goods once sold will not be accepted back or exchanged.\n2. Payment due as per agreed billing terms.\n3. Subject to local jurisdiction only.'}</div>
                        </div>
                        <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid #cbd5e1; font-weight: bold; color: #0f172a; font-size: 10px; font-style: italic;">
                            Amount in Words: ${convertAmountToWords(grandTotal, doc.currency)}
                        </div>
                    </td>

                    <td style="width: 45%; vertical-align: top; border: 1px solid #94a3b8; border-left: none; padding: 10px; background: #ffffff;">
                        <table style="width: 100%; font-size: 10.5px; border-collapse: collapse;">
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">Subtotal:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">${invCurrSym}${subtotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ${transportCharges > 0 ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">Freight / Transport${isTransportTaxable ? ` (Taxable @ ${transportTaxRate}%)` : ''}:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${invCurrSym}${transportCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            ${packagingCharges > 0 ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">Packaging Charges${isPackagingTaxable ? ` (Taxable @ ${packagingTaxRate}%)` : ''}:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${invCurrSym}${packagingCharges.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            ${discount > 0 ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">Discount:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">- ${invCurrSym}${discount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            ${taxAmount > 0 && gstSupplyType === 'intra' ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">CGST:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${invCurrSym}${cgstAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">SGST:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${invCurrSym}${sgstAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            ${taxAmount > 0 && gstSupplyType === 'inter' ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">IGST (Inter-State):</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">+ ${invCurrSym}${igstAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                            ` : ''}
                            ${isRoundOffEnabled && Math.abs(roundOff) > 0.001 ? `
                            <tr>
                                <td style="padding: 2.5px 0; color: #475569;">Round Off:</td>
                                <td style="padding: 2.5px 0; text-align: right; font-weight: bold; font-family: monospace;">${roundOff > 0 ? '+' : ''}${invCurrSym}${roundOff.toFixed(2)}</td>
                            </tr>
                            ` : ''}
                            <tr style="background: #eef2ff; color: #3730a3; font-weight: 900; font-size: 11.5px;">
                                <td style="padding: 6px 6px; border: 1px solid #c7d2fe;">GRAND TOTAL (${invCurrCode}):</td>
                                <td style="padding: 6px 6px; text-align: right; border: 1px solid #c7d2fe; font-family: monospace;">${invCurrSym}${grandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                        </table>
                    </td>
                </tr>
            </table>

            <!-- Signatures Pinned at Bottom -->
            <table style="width: 100%; border: none; font-size: 10px; margin-top: 20px;">
                <tr>
                    <td style="width: 50%; vertical-align: bottom;">
                        <div style="font-size: 9px; color: #64748b;">
                            Receiver's Signature / Seal
                        </div>
                    </td>
                    <td style="width: 50%; text-align: right; vertical-align: bottom;">
                        <div style="font-weight: bold; margin-bottom: 25px;">For ${compName}</div>
                        <div style="border-top: 1px solid #333; width: 180px; display: inline-block; padding-top: 4px; text-align: center; font-size: 9.5px;">
                            Authorized Signatory
                        </div>
                    </td>
                </tr>
            </table>

        </div>
    `).join('');

    const printWindow = window.open('', '_blank', 'width=1000,height=900');
    if (!printWindow) {
        alert("Print popup blocked by browser. Please allow popups to view/print PDF.");
        return;
    }

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>Tax_Invoice_${docNum}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f8fafc; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; margin-bottom: 0 !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
                th, td { border-color: #cbd5e1; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>Tax Invoice PDF: ${custName}</span>
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${pagesHtml}
            </div>
            <script>
                setTimeout(function() {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);
    printWindow.document.close();
};

export interface PrintGrnData {
    grn: any;
    companyInfo?: any;
    vendors?: any[];
}

export const generateFrontendGrnPDF = async (data: PrintGrnData) => {
    const { grn, vendors = [] } = data;
    if (!grn) {
        alert("No GRN data provided for PDF generation");
        return;
    }

    // Immediately open window on user click so browser pop-up blocker does NOT block it
    const printWindow = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (printWindow) {
        printWindow.document.write(`
            <!DOCTYPE html>
            <html>
            <head><title>Loading GRN Document...</title></head>
            <body style="font-family: Arial, sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #f8fafc; color: #475569;">
                <div style="text-align: center;">
                    <div style="font-size: 18px; font-weight: bold; margin-bottom: 8px;">Preparing GRN Document...</div>
                    <div style="font-size: 13px; color: #94a3b8;">Loading company details and layout...</div>
                </div>
            </body>
            </html>
        `);
    }

    let companyInfo = resolveCompanyInfo(data.companyInfo);
    if (!companyInfo?.companyName && !companyInfo?.name && !companyInfo?.legalName) {
        const fetched = await fetchCompanyInfoFromApi();
        if (fetched) {
            companyInfo = resolveCompanyInfo(fetched);
        }
    }

    let vendorObj: any = grn.supplier || grn.vendor;
    if (typeof vendorObj === 'string') {
        vendorObj = vendors.find((v: any) => v._id === vendorObj) || { name: vendorObj };
    }
    const partyName = grn.supplierName || grn.customerName || vendorObj?.name || (typeof grn.supplier === 'object' ? grn.supplier?.name : '') || "In-House / Direct";
    const partyAddress = vendorObj?.address || vendorObj?.billingAddress || '';
    const partyGst = vendorObj?.gst || vendorObj?.gstNumber || 'N/A';
    const partyPhone = vendorObj?.phone || vendorObj?.contactNumber || '';

    const compName = companyInfo?.companyName || companyInfo?.name || companyInfo?.legalName || companyInfo?.tradeName || 'COMPANY NAME';
    const compAddressRaw = companyInfo?.billingAddress || companyInfo?.address || companyInfo?.companyAddress || '';
    const compCityState = [companyInfo?.city, companyInfo?.state, companyInfo?.pincode ? `- ${companyInfo.pincode}` : ''].filter(Boolean).join(' ');
    const compAddress = [compAddressRaw, compCityState].filter(Boolean).join(', ') || compAddressRaw;
    const compPhone = companyInfo?.contactNumber || companyInfo?.phone || companyInfo?.mobile || '';
    const compEmail = companyInfo?.email || '';
    const compGst = companyInfo?.gstNumber || companyInfo?.gstin || companyInfo?.gst || 'N/A';
    const compPan = companyInfo?.panNumber || companyInfo?.pan || 'N/A';

    let compLogo = companyInfo?.logo || companyInfo?.logoUrl || companyInfo?.companyLogo || '';
    if (compLogo && !compLogo.startsWith('http') && !compLogo.startsWith('data:')) {
        compLogo = `${API_BASE_URL}${compLogo.startsWith('/') ? '' : '/'}${compLogo}`;
    }

    const grnNo = grn.grnNumber || 'GRN-0001';
    const grnDate = grn.date ? new Date(grn.date).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

    const copyTypes = [
        'ORIGINAL FOR STORE COPY',
        'DUPLICATE FOR ACCOUNTS COPY'
    ];

    let totalRcvQty = 0;
    let totalAccQty = 0;
    let totalRejQty = 0;
    let totalVal = 0;
    let totalItemsTax = 0;

    let itemsTableRowsHtml = '';
    const items = grn.items || [];
    const grnTaxRate = Number(grn.taxRate) || 0;
    const hasItemTax = items.some((item: any) => (item.taxRate !== undefined && Number(item.taxRate) > 0) || (item.taxAmount !== undefined && Number(item.taxAmount) > 0));
    const hasAnyTax = grnTaxRate > 0 || hasItemTax || (Number(grn.taxAmount) > 0);

    items.forEach((item: any, idx: number) => {
        const disp = resolveGrnLineItemDisplay(item);
        const name = item.materialName || item.itemName || (typeof item.fgItem === 'object' ? item.fgItem?.name : item.fgItem) || 'Item';
        const desc = item.description || item.descriptions || item.material?.description || item.material?.descriptions || '';
        const hsn = item.hsnCode || item.material?.hsnCode || item.material?.hsn || item.fgItem?.hsnCode || item.component?.hsnCode || '-';

        const itemTaxRate = (item.taxRate !== undefined && item.taxRate !== null && !isNaN(Number(item.taxRate)))
            ? Number(item.taxRate)
            : grnTaxRate;
        const itemTaxAmount = (item.taxAmount !== undefined && item.taxAmount !== null && !isNaN(Number(item.taxAmount)))
            ? Number(item.taxAmount)
            : Number(((disp.lineAmount * itemTaxRate) / 100).toFixed(2));

        totalRcvQty += disp.baseQty;
        totalAccQty += disp.baseAcceptedQty;
        totalRejQty += disp.baseRejectedQty;
        totalVal += disp.lineAmount;
        totalItemsTax += itemTaxAmount;

        const rcvDisplay = disp.hasSecondaryUnit
            ? `<div>${disp.displayQty}</div><div style="font-size: 9px; color: #4f46e5; font-weight: bold;">(≈ ${disp.isSecondary ? `${disp.baseQty} ${disp.baseUnit}` : `${disp.secondaryQty} ${disp.secondaryUnit}`})</div>`
            : `${disp.displayQty}`;

        const accDisplay = disp.hasSecondaryUnit
            ? `<div>${disp.displayAcceptedQty}</div><div style="font-size: 9px; color: #16a34a; font-weight: bold;">(≈ ${disp.isSecondary ? `${disp.baseAcceptedQty} ${disp.baseUnit}` : `${disp.secondaryAcceptedQty} ${disp.secondaryUnit}`})</div>`
            : `${disp.displayAcceptedQty}`;

        const rejDisplay = disp.displayRejectedQty > 0
            ? (disp.hasSecondaryUnit
                ? `<div>${disp.displayRejectedQty}</div><div style="font-size: 9px; color: #dc2626; font-weight: bold;">(≈ ${disp.isSecondary ? `${disp.baseRejectedQty} ${disp.baseUnit}` : `${disp.secondaryRejectedQty} ${disp.secondaryUnit}`})</div>`
                : `${disp.displayRejectedQty}`)
            : '-';

        const unitDisplay = `
            <div>${disp.displayUnit}</div>
            ${disp.hasSecondaryUnit ? `<div style="font-size: 8.5px; color: #64748b; font-weight: normal;">(1 ${disp.baseUnit} = ${disp.conversionFactor} ${disp.secondaryUnit})</div>` : ''}
        `;

        itemsTableRowsHtml += `
            <tr style="border-bottom: 1px solid #e2e8f0; font-size: 11px;">
                <td style="padding: 6px 8px; text-align: center; font-weight: bold; color: #64748b;">${idx + 1}</td>
                <td style="padding: 6px 8px;">
                    <div style="font-weight: bold; color: #0f172a;">${name}</div>
                    ${desc ? `<div style="font-size: 10px; color: #64748b; margin-top: 2px; font-style: italic;">📝 ${desc}</div>` : ''}
                </td>
                <td style="padding: 6px 8px; text-align: center; font-family: monospace; font-size: 10px; color: #475569;">${hsn}</td>
                <td style="padding: 6px 8px; text-align: center; font-weight: bold;">${rcvDisplay}</td>
                <td style="padding: 6px 8px; text-align: center; color: #16a34a; font-weight: bold;">${accDisplay}</td>
                <td style="padding: 6px 8px; text-align: center; color: ${disp.displayRejectedQty > 0 ? '#dc2626' : '#94a3b8'}; font-weight: bold;">${rejDisplay}</td>
                <td style="padding: 6px 8px; text-align: center; font-weight: 600;">${unitDisplay}</td>
                <td style="padding: 6px 8px; text-align: right;">
                    ₹${disp.displayRate.toFixed(2)}
                    <div style="font-size: 8.5px; color: #64748b;">/${disp.displayUnit}</div>
                </td>
                ${hasAnyTax ? `
                <td style="padding: 6px 8px; text-align: center; font-weight: 600; color: #4f46e5;">
                    ${itemTaxRate > 0 ? `${itemTaxRate}%` : '0%'}
                    ${itemTaxAmount > 0 ? `<div style="font-size: 8px; color: #6366f1; font-weight: normal;">(+₹${itemTaxAmount.toFixed(2)})</div>` : ''}
                </td>
                ` : ''}
                <td style="padding: 6px 8px; text-align: right; font-weight: bold; color: #0f172a;">₹${disp.lineAmount.toFixed(2)}</td>
            </tr>
        `;
    });

    const grnSubtotal = Number(grn.subtotal) || totalVal;
    const grnTransportationCharges = Number(grn.transportationCharges) || 0;
    const isTransportationTaxable = grn.isTransportationTaxable !== undefined
        ? (grn.isTransportationTaxable === true || grn.isTransportationTaxable === 'true')
        : true;
    const transportationTaxRate = grn.transportationTaxRate !== undefined ? Number(grn.transportationTaxRate) : (isTransportationTaxable ? grnTaxRate : 0);
    const transportationTaxAmount = grn.transportationTaxAmount !== undefined ? Number(grn.transportationTaxAmount) : (isTransportationTaxable ? Number(((grnTransportationCharges * transportationTaxRate) / 100).toFixed(2)) : 0);

    const grnPackingCharges = Number(grn.packingCharges) || 0;
    const isPackingTaxable = grn.isPackingTaxable !== undefined
        ? (grn.isPackingTaxable === true || grn.isPackingTaxable === 'true')
        : true;
    const packingTaxRate = grn.packingTaxRate !== undefined ? Number(grn.packingTaxRate) : (isPackingTaxable ? grnTaxRate : 0);
    const packingTaxAmount = grn.packingTaxAmount !== undefined ? Number(grn.packingTaxAmount) : (isPackingTaxable ? Number(((grnPackingCharges * packingTaxRate) / 100).toFixed(2)) : 0);

    const grnTaxAmount = Number(grn.taxAmount) !== undefined && !isNaN(Number(grn.taxAmount)) && Number(grn.taxAmount) > 0
        ? Number(grn.taxAmount)
        : Number((totalItemsTax + transportationTaxAmount + packingTaxAmount).toFixed(2));

    const roundOff = grn.roundOff !== undefined ? Number(grn.roundOff) : 0;
    const isRoundOff = grn.isRoundOff !== undefined ? Boolean(grn.isRoundOff) : (roundOff !== 0);

    const grnGrandTotal = Number(grn.totalAmount) || (grnSubtotal + grnTaxAmount + grnTransportationCharges + grnPackingCharges + (isRoundOff ? roundOff : 0));
    const hasExtraCharges = hasAnyTax || grnTransportationCharges > 0 || grnPackingCharges > 0 || (isRoundOff && roundOff !== 0);

    const pagesHtml = copyTypes.map((copyTitle) => `
        <div class="page" style="page-break-after: always; width: 100%; max-width: 800px; margin: 0 auto 30px auto; background: #fff; padding: 25px; border-radius: 8px; box-shadow: 0 4px 15px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
            <!-- Top Copy Header -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #4f46e5; padding-bottom: 8px; margin-bottom: 15px;">
                <div style="display: flex; align-items: center; gap: 14px; flex: 1;">
                    ${compLogo ? `
                        <img src="${compLogo}" alt="${compName}" style="max-height: 52px; max-width: 140px; object-fit: contain;" />
                    ` : ''}
                    <div>
                        <h2 style="margin: 0; font-size: 20px; font-weight: 900; color: #1e1b4b; letter-spacing: -0.5px;">${compName}</h2>
                        ${compAddress ? `<div style="font-size: 10px; color: #64748b; margin-top: 2px;">${compAddress}</div>` : ''}
                        <div style="font-size: 10px; color: #64748b;">GSTIN: <strong style="color: #0f172a;">${compGst}</strong> | PAN: <strong>${compPan}</strong> ${compPhone ? `| Ph: ${compPhone}` : ''} ${compEmail ? `| Email: ${compEmail}` : ''}</div>
                    </div>
                </div>
                <div style="text-align: right; flex-shrink: 0; margin-left: 10px;">
                    <div style="display: inline-block; background: #4f46e5; color: #fff; padding: 4px 12px; border-radius: 6px; font-size: 11px; font-weight: 800; text-transform: uppercase;">
                        GOODS RECEIPT NOTE (GRN)
                    </div>
                    <div style="font-size: 10px; font-weight: bold; color: #6366f1; margin-top: 4px;">${copyTitle}</div>
                </div>
            </div>

            <!-- Details Box -->
            <div style="display: grid; grid-template-columns: 1.2fr 1fr; gap: 15px; background: #f8fafc; padding: 12px; border-radius: 8px; border: 1px solid #e2e8f0; margin-bottom: 15px; font-size: 11px;">
                <div>
                    <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">Received From (Party / Supplier)</div>
                    <div style="font-size: 13px; font-weight: bold; color: #0f172a; margin-top: 2px;">${partyName}</div>
                    ${partyAddress ? `<div style="color: #475569; font-size: 10px; margin-top: 2px;">${partyAddress}</div>` : ''}
                    ${partyGst !== 'N/A' ? `<div style="color: #475569; font-size: 10px;">GSTIN: <strong>${partyGst}</strong></div>` : ''}
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">GRN Number</div>
                        <div style="font-size: 12px; font-weight: 900; color: #4f46e5;">${grnNo}</div>
                    </div>
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">Date</div>
                        <div style="font-size: 11px; font-weight: bold; color: #0f172a;">${grnDate}</div>
                    </div>
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">PO Number</div>
                        <div style="font-size: 11px; font-weight: bold; color: #0f172a;">${grn.poNumber || grn.purchaseOrder?.poNumber || (grn.poReference && !grn.invoiceNumber ? grn.poReference : 'Direct / None')}</div>
                    </div>
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">Invoice Number</div>
                        <div style="font-size: 11px; font-weight: bold; color: #0f172a;">${grn.invoiceNumber || grn.invoiceNo || (grn.poReference && grn.poReference !== grn.poNumber ? grn.poReference : '-') || '-'}</div>
                    </div>
                    ${grn.mrpNumber ? `
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">MRP Plan</div>
                        <div style="font-size: 11px; font-weight: bold; color: #7c3aed;">MRP #${grn.mrpNumber}</div>
                    </div>
                    ` : ''}
                    <div>
                        <div style="font-size: 9px; font-weight: bold; color: #94a3b8; text-transform: uppercase;">QC Status</div>
                        <div style="font-size: 11px; font-weight: bold; color: ${grn.qcStatus === 'Passed' || grn.qcStatus === 'Completed' ? '#16a34a' : '#4f46e5'};">${grn.qcStatus || (grn.qcRequired ? 'Pending QC' : 'Direct Accepted')}</div>
                    </div>
                </div>
            </div>

            <!-- Items Table -->
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 15px; border: 1px solid #cbd5e1;">
                <thead>
                    <tr style="background: #1e1b4b; color: #fff; font-size: 10px; text-transform: uppercase; font-weight: 800;">
                        <th style="padding: 7px 8px; width: 28px; text-align: center;">#</th>
                        <th style="padding: 7px 8px; text-align: left;">Item Description</th>
                        <th style="padding: 7px 8px; width: 65px; text-align: center;">HSN/SAC</th>
                        <th style="padding: 7px 8px; width: 55px; text-align: center;">Rcv Qty</th>
                        <th style="padding: 7px 8px; width: 55px; text-align: center;">Acc Qty</th>
                        <th style="padding: 7px 8px; width: 55px; text-align: center;">Rej Qty</th>
                        <th style="padding: 7px 8px; width: 45px; text-align: center;">Unit</th>
                        <th style="padding: 7px 8px; width: 65px; text-align: right;">Rate (₹)</th>
                        ${hasAnyTax ? `<th style="padding: 7px 8px; width: 55px; text-align: center;">GST %</th>` : ''}
                        <th style="padding: 7px 8px; width: 80px; text-align: right;">Total (₹)</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemsTableRowsHtml}
                </tbody>
                <tfoot>
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px; border-top: 2px solid #cbd5e1;">
                        <td colspan="3" style="padding: 7px 8px; text-align: right; text-transform: uppercase;">${hasExtraCharges ? 'Total Qty / Subtotal:' : 'Total:'}</td>
                        <td style="padding: 7px 8px; text-align: center;">${totalRcvQty}</td>
                        <td style="padding: 7px 8px; text-align: center; color: #16a34a;">${totalAccQty}</td>
                        <td style="padding: 7px 8px; text-align: center; color: ${totalRejQty > 0 ? '#dc2626' : '#64748b'};">${totalRejQty}</td>
                        <td></td>
                        <td></td>
                        ${hasAnyTax ? '<td></td>' : ''}
                        <td style="padding: 7px 8px; text-align: right; font-size: 11px; color: ${hasExtraCharges ? '#1e293b' : '#4f46e5'}; font-weight: 800;">₹${grnSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ${totalItemsTax > 0 ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #4f46e5; font-size: 10px; text-transform: uppercase;">Items GST:</td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #4f46e5; font-weight: 700;">+ ₹${totalItemsTax.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : ''}
                    ${grnTransportationCharges > 0 ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #2563eb; font-size: 10px; text-transform: uppercase;">
                            Transportation Charges:
                            ${isTransportationTaxable ? `<span style="font-size: 9px; color: #1d4ed8; text-transform: none; margin-left: 4px;">(+${transportationTaxRate}% GST: ₹${transportationTaxAmount.toFixed(2)})</span>` : '<span style="font-size: 9px; color: #64748b; text-transform: none; margin-left: 4px;">(Exempt / No Tax)</span>'}
                        </td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #2563eb; font-weight: 700;">+ ₹${grnTransportationCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : ''}
                    ${grnPackingCharges > 0 ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #d97706; font-size: 10px; text-transform: uppercase;">
                            Packing Charges:
                            ${isPackingTaxable ? `<span style="font-size: 9px; color: #b45309; text-transform: none; margin-left: 4px;">(+${packingTaxRate}% GST: ₹${packingTaxAmount.toFixed(2)})</span>` : '<span style="font-size: 9px; color: #64748b; text-transform: none; margin-left: 4px;">(Exempt / No Tax)</span>'}
                        </td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #d97706; font-weight: 700;">+ ₹${grnPackingCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : ''}
                    ${(isTransportationTaxable || isPackingTaxable) && grnTaxAmount > 0 ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #4338ca; font-size: 10px; text-transform: uppercase;">Total GST (Items + Charges):</td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #4338ca; font-weight: 800;">+ ₹${grnTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : (!isTransportationTaxable && !isPackingTaxable && grnTaxAmount > 0 && totalItemsTax === 0 ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #4f46e5; font-size: 10px; text-transform: uppercase;">GST (${grnTaxRate}%):</td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #4f46e5; font-weight: 700;">+ ₹${grnTaxAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : '')}
                    ${(isRoundOff && roundOff !== 0) ? `
                    <tr style="background: #f8fafc; font-weight: bold; font-size: 11px;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 5px 8px; text-align: right; color: #059669; font-size: 10px; text-transform: uppercase;">Round Off:</td>
                        <td style="padding: 5px 8px; text-align: right; font-size: 11px; color: #059669; font-weight: 700;">${roundOff >= 0 ? '+' : ''}₹${roundOff.toFixed(2)}</td>
                    </tr>
                    ` : ''}
                    ${hasExtraCharges ? `
                    <tr style="background: #eef2ff; font-weight: 900; font-size: 12px; border-top: 1px solid #c7d2fe;">
                        <td colspan="${hasAnyTax ? 9 : 8}" style="padding: 8px; text-align: right; text-transform: uppercase; color: #1e1b4b;">Whole GRN Price (with GST & Charges):</td>
                        <td style="padding: 8px; text-align: right; font-size: 12px; color: #059669; font-weight: 900;">₹${grnGrandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                    ` : ''}
                </tfoot>
            </table>

            <!-- Signatures Section -->
            <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 20px; margin-top: 35px; padding-top: 20px; border-top: 1px dashed #cbd5e1; font-size: 11px; text-align: center;">
                <div>
                    <div style="height: 35px;"></div>
                    <div style="border-top: 1px solid #64748b; padding-top: 4px; font-weight: bold; color: #334155;">Received By (Store)</div>
                </div>
                <div>
                    <div style="height: 35px;"></div>
                    <div style="border-top: 1px solid #64748b; padding-top: 4px; font-weight: bold; color: #334155;">QC Inspector</div>
                </div>
                <div>
                    <div style="height: 35px;"></div>
                    <div style="border-top: 1px solid #64748b; padding-top: 4px; font-weight: bold; color: #334155;">Authorized Signatory</div>
                </div>
            </div>
        </div>
    `).join('');

    if (!printWindow) {
        alert("Pop-up blocked! Please allow pop-ups to print/download the GRN PDF.");
        return;
    }

    printWindow.document.open();
    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>GRN_${grnNo}</title>
            <style>
                @page { size: A4 portrait; margin: 10mm; }
                body { margin: 0; padding: 0; background: #f1f5f9; font-family: Arial, sans-serif; }
                @media print {
                    body { background: #fff; }
                    .page { border: none !important; margin: 0 !important; box-shadow: none !important; margin-bottom: 0 !important; }
                    .no-print { display: none !important; }
                }
                table { border-collapse: collapse; }
            </style>
        </head>
        <body>
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 9999; background: #0f172a; color: #fff; padding: 10px 18px; border-radius: 8px; box-shadow: 0 10px 25px rgba(0,0,0,0.3); font-size: 13px; font-weight: bold; display: flex; gap: 10px; align-items: center;">
                <span>GRN: ${grnNo}</span>
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 14px; border-radius: 6px; cursor: pointer; font-weight: bold;">Print / Save as PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 6px; cursor: pointer;">Close</button>
            </div>
            <div style="padding-top: 45px;">
                ${pagesHtml}
            </div>
            <script>
                setTimeout(function() {
                    window.print();
                }, 400);
            </script>
        </body>
        </html>
    `);
    printWindow.document.close();
};

/**
 * Generate Quality MRB Corrective Action Sheet PDF
 */
export const generateMRBCorrectiveActionPDF = (ticket: any, companyInfo?: any) => {
    const compName = companyInfo?.companyName || 'BINSERP MANUFACTURING ENTERPRISE';
    const compAddress = companyInfo?.billingAddress || companyInfo?.address || 'Industrial Area, Phase 2';
    const compGst = companyInfo?.gstNumber || companyInfo?.gstin || 'N/A';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert("Pop-up blocked! Please allow pop-ups to print the MRB Report.");
        return;
    }

    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>MRB_${ticket.ticketNumber || 'Report'}</title>
            <style>
                @page { size: A4 portrait; margin: 12mm; }
                body { margin: 0; font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; background: #fff; }
                .border-box { border: 1.5px solid #1e293b; }
                table { width: 100%; border-collapse: collapse; }
                th, td { border: 1px solid #cbd5e1; padding: 6px 8px; font-size: 11px; }
                th { background: #f1f5f9; text-transform: uppercase; font-size: 10px; font-weight: bold; }
                .badge { display: inline-block; padding: 2px 8px; font-weight: bold; border-radius: 4px; font-size: 10px; text-transform: uppercase; }
                .badge-danger { background: #ffe4e6; color: #9f1239; border: 1px solid #f43f5e; }
                .badge-success { background: #dcfce7; color: #166534; border: 1px solid #22c55e; }
                .badge-primary { background: #e0e7ff; color: #3730a3; border: 1px solid #6366f1; }
                @media print { .no-print { display: none !important; } }
            </style>
        </head>
        <body style="padding: 10px;">
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 999; background: #0f172a; color: #fff; padding: 8px 14px; border-radius: 6px; display: flex; gap: 8px; font-weight: bold;">
                <button onclick="window.print()" style="background: #4f46e5; color: #fff; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer;">Print / Save PDF</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 4px; cursor: pointer;">Close</button>
            </div>

            <div class="border-box" style="padding: 15px;">
                <!-- Header -->
                <div style="display: flex; justify-content: space-between; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 12px;">
                    <div>
                        <h2 style="margin: 0; font-size: 18px; font-weight: 900; color: #0f172a;">${compName}</h2>
                        <div style="font-size: 10px; color: #475569; margin-top: 3px;">${compAddress} | GSTIN: ${compGst}</div>
                    </div>
                    <div style="text-align: right;">
                        <div style="font-size: 14px; font-weight: 900; color: #4338ca;">MRB CORRECTIVE ACTION REPORT</div>
                        <div style="font-size: 11px; font-weight: bold; font-family: monospace;">TICKET #: ${ticket.ticketNumber}</div>
                        <div style="font-size: 10px; color: #64748b;">Date: ${new Date(ticket.createdAt || Date.now()).toLocaleDateString('en-GB')}</div>
                    </div>
                </div>

                <!-- Info Grid -->
                <table>
                    <tr>
                        <td style="width: 25%; font-weight: bold; background: #f8fafc;">Inspection Phase:</td>
                        <td style="width: 25%; font-weight: bold; color: #1e1b4b;">${ticket.sourceType || 'Quality Inspection'}</td>
                        <td style="width: 25%; font-weight: bold; background: #f8fafc;">Source Document:</td>
                        <td style="width: 25%; font-family: monospace; font-weight: bold;">${ticket.sourceDocNumber || 'Direct QC'}</td>
                    </tr>
                    <tr>
                        <td style="font-weight: bold; background: #f8fafc;">Material Name:</td>
                        <td style="font-weight: bold;">${ticket.materialName}</td>
                        <td style="font-weight: bold; background: #f8fafc;">Material Code / Type:</td>
                        <td>${ticket.materialCode || 'N/A'} (${ticket.itemType || 'RM'})</td>
                    </tr>
                    <tr>
                        <td style="font-weight: bold; background: #f8fafc;">Defective Quantity:</td>
                        <td style="font-weight: 900; color: #be123c; font-size: 12px;">${ticket.rejectedQuantity} ${ticket.unit || 'KG'}</td>
                        <td style="font-weight: bold; background: #f8fafc;">Origin / Supplier:</td>
                        <td>${ticket.vendorName || ticket.workstation || 'Shop Floor'}</td>
                    </tr>
                </table>

                <!-- Defect Diagnosis -->
                <div style="margin-top: 15px;">
                    <div style="font-weight: 900; font-size: 11px; text-transform: uppercase; background: #f1f5f9; padding: 6px; border: 1px solid #cbd5e1; border-bottom: none;">
                        1. Defect Diagnosis & Root Cause Classification
                    </div>
                    <table>
                        <tr>
                            <td style="width: 30%; font-weight: bold;">Defect Category:</td>
                            <td style="font-weight: bold; color: #be123c;">${ticket.defectCategory || 'Dimensional Deviation'}</td>
                        </tr>
                        <tr>
                            <td style="font-weight: bold;">Inspector Remarks / Failure Mode:</td>
                            <td>${ticket.rejectionReason || 'Failure observed during inspection against quality drawing standards.'}</td>
                        </tr>
                    </table>
                </div>

                <!-- Corrective Action Disposition -->
                <div style="margin-top: 15px;">
                    <div style="font-weight: 900; font-size: 11px; text-transform: uppercase; background: #e0e7ff; color: #3730a3; padding: 6px; border: 1px solid #c7d2fe; border-bottom: none;">
                        2. MRB Corrective Action Disposition
                    </div>
                    <table>
                        <tr>
                            <td style="width: 30%; font-weight: bold;">Action Pathway:</td>
                            <td style="font-weight: 900; font-size: 12px; color: #4338ca;">${ticket.dispositionAction}</td>
                        </tr>
                        <tr>
                            <td style="font-weight: bold;">Linked Official Document:</td>
                            <td style="font-family: monospace; font-weight: bold;">${ticket.documentType || 'None'}: ${ticket.documentNumber || ticket.rtvDetails?.challanNumber || ticket.reworkDetails?.reworkJobNumber || 'N/A'}</td>
                        </tr>
                        <tr>
                            <td style="font-weight: bold;">Disposition Date & Auditor:</td>
                            <td>${ticket.dispositionDate ? new Date(ticket.dispositionDate).toLocaleString('en-GB') : 'Pending'} by <b>${ticket.dispositionByName || ticket.createdByName || 'Quality Authority'}</b></td>
                        </tr>
                    </table>
                </div>

                <!-- Financial Loss & Valuation -->
                <div style="margin-top: 15px;">
                    <div style="font-weight: 900; font-size: 11px; text-transform: uppercase; background: #f1f5f9; padding: 6px; border: 1px solid #cbd5e1; border-bottom: none;">
                        3. Valuation & Financial Impact
                    </div>
                    <table>
                        <tr>
                            <td style="width: 30%; font-weight: bold;">Unit Purchase Rate:</td>
                            <td>₹${Number(ticket.unitRate || 0).toFixed(2)} / ${ticket.unit || 'KG'}</td>
                        </tr>
                        <tr>
                            <td style="font-weight: bold;">Total Estimated Material Valuation:</td>
                            <td style="font-weight: 900; color: #0f172a;">₹${((ticket.rejectedQuantity || 0) * (ticket.unitRate || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</td>
                        </tr>
                    </table>
                </div>

                <!-- Signatures -->
                <div style="margin-top: 40px; display: flex; justify-content: space-between; text-align: center;">
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        QC Inspector<br><span style="font-weight: normal; color: #64748b;">(${ticket.createdByName || 'Prepared By'})</span>
                    </div>
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Quality Head / MRB Lead<br><span style="font-weight: normal; color: #64748b;">(Authorized Signatory)</span>
                    </div>
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Store In-Charge / Plant Head<br><span style="font-weight: normal; color: #64748b;">(Acknowledge & Close)</span>
                    </div>
                </div>
            </div>
            <script>setTimeout(function() { window.print(); }, 400);</script>
        </body>
        </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
};

/**
 * Generate Return Invoice / Tax Return Bill & Debit Note PDF
 */
export const generateReturnInvoicePDF = (ticket: any, companyInfo?: any) => {
    const compName = companyInfo?.companyName || 'BINSERP MANUFACTURING ENTERPRISE';
    const compAddress = companyInfo?.billingAddress || companyInfo?.address || 'Industrial Area, Phase 2';
    const compGst = companyInfo?.gstNumber || companyInfo?.gstin || '27AAAAA0000A1Z5';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert("Pop-up blocked! Please allow pop-ups to print the Return Bill.");
        return;
    }

    const qty = Number(ticket.rejectedQuantity || 1);
    const rate = Number(ticket.unitRate || 0);
    const taxableBase = ticket.taxDetails?.taxableAmount || (qty * rate);
    const cgst = ticket.taxDetails?.cgst || (taxableBase * 0.09);
    const sgst = ticket.taxDetails?.sgst || (taxableBase * 0.09);
    const igst = ticket.taxDetails?.igst || 0;
    const grandTotal = ticket.taxDetails?.totalAmount || (taxableBase + cgst + sgst + igst);

    const docNo = ticket.documentNumber || ticket.rtvDetails?.challanNumber || `RET-INV-${Date.now().toString().slice(-5)}`;

    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>${docNo}</title>
            <style>
                @page { size: A4 portrait; margin: 12mm; }
                body { margin: 0; font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; background: #fff; }
                table { width: 100%; border-collapse: collapse; }
                th, td { border: 1px solid #cbd5e1; padding: 7px 9px; font-size: 11px; }
                th { background: #f8fafc; font-weight: bold; text-transform: uppercase; font-size: 10px; }
                @media print { .no-print { display: none !important; } }
            </style>
        </head>
        <body style="padding: 10px;">
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 999; background: #0f172a; color: #fff; padding: 8px 14px; border-radius: 6px; display: flex; gap: 8px; font-weight: bold;">
                <button onclick="window.print()" style="background: #e11d48; color: #fff; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer;">Print Return Bill</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 4px; cursor: pointer;">Close</button>
            </div>

            <div style="border: 2px solid #0f172a; padding: 15px;">
                <!-- Header Title -->
                <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;">
                    <div style="font-size: 16px; font-weight: 900; color: #be123c; text-transform: uppercase;">TAX RETURN INVOICE & DEBIT NOTE</div>
                    <div style="font-size: 10px; color: #64748b; margin-top: 2px;">(Issued under GST Law for Return of Rejected / Substandard Materials)</div>
                </div>

                <!-- Company & Document Meta -->
                <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
                    <div style="width: 50%;">
                        <div style="font-size: 14px; font-weight: 900; color: #0f172a;">${compName}</div>
                        <div style="font-size: 10px; color: #475569; margin-top: 2px;">${compAddress}</div>
                        <div style="font-size: 10px; font-weight: bold; margin-top: 2px;">GSTIN: ${compGst}</div>
                    </div>
                    <div style="width: 45%; text-align: right;">
                        <table>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Return Bill #:</td><td style="font-family: monospace; font-weight: 900; color: #be123c;">${docNo}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Debit Note #:</td><td style="font-family: monospace;">${ticket.rtvDetails?.debitNoteNumber || 'DN-AUTO'}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Date:</td><td>${new Date(ticket.documentDate || Date.now()).toLocaleDateString('en-GB')}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Ref GRN #:</td><td>${ticket.sourceDocNumber || 'N/A'}</td></tr>
                        </table>
                    </div>
                </div>

                <!-- Vendor Bill-To -->
                <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 8px; margin-bottom: 12px;">
                    <div style="font-size: 10px; font-weight: bold; color: #64748b; text-transform: uppercase;">Returned To (Supplier / Vendor):</div>
                    <div style="font-size: 13px; font-weight: 900; color: #0f172a; margin-top: 2px;">${ticket.vendorName || 'SUPPLIER'}</div>
                    <div style="font-size: 10px; color: #475569; margin-top: 1px;">Vehicle #: ${ticket.rtvDetails?.vehicleNumber || 'Hand Delivery / Carrier'} | Dispatch By: ${ticket.rtvDetails?.dispatchedBy || 'Store In-Charge'}</div>
                </div>

                <!-- Items Table -->
                <table style="margin-bottom: 12px;">
                    <thead>
                        <tr>
                            <th style="width: 5%; text-align: center;">#</th>
                            <th style="width: 45%;">Description of Returned Material</th>
                            <th style="width: 15%; text-align: center;">HSN Code</th>
                            <th style="width: 15%; text-align: center;">Returned Qty</th>
                            <th style="width: 10%; text-align: right;">Unit Rate</th>
                            <th style="width: 10%; text-align: right;">Taxable Amount</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td style="text-align: center; font-weight: bold;">1</td>
                            <td>
                                <div style="font-weight: bold; font-size: 12px;">${ticket.materialName}</div>
                                <div style="font-size: 10px; color: #64748b;">Code: ${ticket.materialCode || 'N/A'} | Reason: ${ticket.rejectionReason || 'Quality Rejection'}</div>
                            </td>
                            <td style="text-align: center; font-family: monospace;">7208 / RM</td>
                            <td style="text-align: center; font-weight: 900; color: #be123c; font-size: 12px;">${qty} ${ticket.unit || 'KG'}</td>
                            <td style="text-align: right; font-family: monospace;">₹${rate.toFixed(2)}</td>
                            <td style="text-align: right; font-weight: bold; font-family: monospace;">₹${taxableBase.toFixed(2)}</td>
                        </tr>
                    </tbody>
                </table>

                <!-- Tax & Grand Total -->
                <div style="display: flex; justify-content: space-between;">
                    <div style="width: 50%; font-size: 10px; color: #475569; border: 1px solid #cbd5e1; padding: 8px;">
                        <b>Terms of Return:</b>
                        <ol style="margin: 4px 0 0 14px; padding: 0;">
                            <li>The debit note has been debited to your supplier ledger account.</li>
                            <li>Material returned due to QC inspection failure at receiving bay.</li>
                            <li>Please issue matching credit note within 15 days under GST rules.</li>
                        </ol>
                    </div>
                    <div style="width: 45%;">
                        <table>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Taxable Base:</td><td style="text-align: right; font-family: monospace;">₹${taxableBase.toFixed(2)}</td></tr>
                            <tr><td style="background: #f8fafc;">CGST (9%):</td><td style="text-align: right; font-family: monospace;">₹${cgst.toFixed(2)}</td></tr>
                            <tr><td style="background: #f8fafc;">SGST (9%):</td><td style="text-align: right; font-family: monospace;">₹${sgst.toFixed(2)}</td></tr>
                            ${igst > 0 ? `<tr><td style="background: #f8fafc;">IGST (18%):</td><td style="text-align: right; font-family: monospace;">₹${igst.toFixed(2)}</td></tr>` : ''}
                            <tr style="background: #ffe4e6;"><td style="font-weight: 900; font-size: 12px; color: #9f1239;">GRAND TOTAL (DEBIT):</td><td style="text-align: right; font-weight: 900; font-size: 13px; font-family: monospace; color: #9f1239;">₹${grandTotal.toFixed(2)}</td></tr>
                        </table>
                    </div>
                </div>

                <!-- Signatures -->
                <div style="margin-top: 35px; display: flex; justify-content: space-between; text-align: center;">
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Store Dispatcher
                    </div>
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Carrier / Driver Signature
                    </div>
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        For ${compName}<br><span style="font-weight: normal; color: #64748b;">(Authorized Signatory)</span>
                    </div>
                </div>
            </div>
            <script>setTimeout(function() { window.print(); }, 400);</script>
        </body>
        </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
};

/**
 * Generate Replacement Delivery Challan PDF
 */
export const generateReplacementDcPDF = (ticket: any, companyInfo?: any) => {
    const compName = companyInfo?.companyName || 'BINSERP MANUFACTURING ENTERPRISE';
    const compAddress = companyInfo?.billingAddress || companyInfo?.address || 'Industrial Area, Phase 2';
    const compGst = companyInfo?.gstNumber || companyInfo?.gstin || '27AAAAA0000A1Z5';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert("Pop-up blocked! Please allow pop-ups to print the Replacement DC.");
        return;
    }

    const docNo = ticket.documentNumber || `RPL-DC-${Date.now().toString().slice(-5)}`;
    const qty = Number(ticket.rejectedQuantity || 1);

    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>${docNo}</title>
            <style>
                @page { size: A4 portrait; margin: 12mm; }
                body { margin: 0; font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; background: #fff; }
                table { width: 100%; border-collapse: collapse; }
                th, td { border: 1px solid #cbd5e1; padding: 7px 9px; font-size: 11px; }
                th { background: #f8fafc; font-weight: bold; text-transform: uppercase; font-size: 10px; }
                @media print { .no-print { display: none !important; } }
            </style>
        </head>
        <body style="padding: 10px;">
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 999; background: #0f172a; color: #fff; padding: 8px 14px; border-radius: 6px; display: flex; gap: 8px; font-weight: bold;">
                <button onclick="window.print()" style="background: #2563eb; color: #fff; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer;">Print Delivery Challan</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 4px; cursor: pointer;">Close</button>
            </div>

            <div style="border: 2px solid #0f172a; padding: 15px;">
                <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;">
                    <div style="font-size: 16px; font-weight: 900; color: #1e40af; text-transform: uppercase;">DELIVERY CHALLAN (WARRANTY REPLACEMENT)</div>
                    <div style="font-size: 10px; font-weight: bold; color: #be123c; margin-top: 2px;">(MATERIAL SENT FOR FREE OF COST REPLACEMENT UNDER WARRANTY - NOT FOR SALE)</div>
                </div>

                <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
                    <div style="width: 50%;">
                        <div style="font-size: 14px; font-weight: 900;">${compName}</div>
                        <div style="font-size: 10px; color: #475569; margin-top: 2px;">${compAddress}</div>
                        <div style="font-size: 10px; font-weight: bold;">GSTIN: ${compGst}</div>
                    </div>
                    <div style="width: 45%; text-align: right;">
                        <table>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Challan #:</td><td style="font-family: monospace; font-weight: 900; color: #1e40af;">${docNo}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Date:</td><td>${new Date(ticket.documentDate || Date.now()).toLocaleDateString('en-GB')}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Ref Ticket #:</td><td>${ticket.ticketNumber}</td></tr>
                        </table>
                    </div>
                </div>

                <div style="background: #f8fafc; border: 1px solid #cbd5e1; padding: 8px; margin-bottom: 12px;">
                    <div style="font-size: 10px; font-weight: bold; color: #64748b;">DISPATCHED TO SUPPLIER:</div>
                    <div style="font-size: 13px; font-weight: 900; color: #0f172a;">${ticket.vendorName || 'SUPPLIER'}</div>
                </div>

                <table style="margin-bottom: 15px;">
                    <thead>
                        <tr>
                            <th style="width: 8%; text-align: center;">#</th>
                            <th style="width: 60%;">Item Description</th>
                            <th style="width: 15%; text-align: center;">Dispatched Qty</th>
                            <th style="width: 17%; text-align: center;">Defect Category</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td style="text-align: center; font-weight: bold;">1</td>
                            <td>
                                <div style="font-weight: bold; font-size: 12px;">${ticket.materialName}</div>
                                <div style="font-size: 10px; color: #64748b;">Code: ${ticket.materialCode || 'N/A'} | Expected Replacement by: ${ticket.replacementDetails?.expectedDate ? new Date(ticket.replacementDetails.expectedDate).toLocaleDateString('en-GB') : '7 Days'}</div>
                            </td>
                            <td style="text-align: center; font-weight: 900; font-size: 13px; color: #1e40af;">${qty} ${ticket.unit || 'KG'}</td>
                            <td style="text-align: center; font-weight: bold; color: #be123c;">${ticket.defectCategory || 'Defect'}</td>
                        </tr>
                    </tbody>
                </table>

                <div style="border: 1px solid #cbd5e1; padding: 8px; font-size: 10px; color: #475569; margin-bottom: 30px;">
                    <b>Special Instructions & Warranty Declaration:</b>
                    <div>1. This delivery challan is issued under Section 55 of the CGST Rules for dispatch of defective goods for replacement.</div>
                    <div>2. No commercial sale is involved in this outward shipment.</div>
                    <div>3. The replacement material must be delivered accompanied by a zero-value inward delivery challan referencing this document number.</div>
                </div>

                <div style="display: flex; justify-content: space-between; text-align: center;">
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">Store Dispatcher</div>
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">Carrier Signature</div>
                    <div style="width: 30%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">For ${compName}</div>
                </div>
            </div>
            <script>setTimeout(function() { window.print(); }, 400);</script>
        </body>
        </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
};

/**
 * Generate Scrap Write-Off Certificate PDF
 */
export const generateScrapCertificatePDF = (ticket: any, companyInfo?: any) => {
    const compName = companyInfo?.companyName || 'BINSERP MANUFACTURING ENTERPRISE';
    const compAddress = companyInfo?.billingAddress || companyInfo?.address || 'Industrial Area, Phase 2';

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
        alert("Pop-up blocked! Please allow pop-ups to print the Scrap Certificate.");
        return;
    }

    const docNo = ticket.documentNumber || `SCRAP-CERT-${Date.now().toString().slice(-5)}`;
    const qty = Number(ticket.rejectedQuantity || ticket.reworkDetails?.reworkScrappedQuantity || 1);
    const rate = Number(ticket.unitRate || 0);
    const totalLoss = qty * rate;

    const htmlContent = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>${docNo}</title>
            <style>
                @page { size: A4 portrait; margin: 12mm; }
                body { margin: 0; font-family: Arial, sans-serif; font-size: 11px; color: #0f172a; background: #fff; }
                table { width: 100%; border-collapse: collapse; }
                th, td { border: 1px solid #cbd5e1; padding: 7px 9px; font-size: 11px; }
                th { background: #f8fafc; font-weight: bold; text-transform: uppercase; font-size: 10px; }
                @media print { .no-print { display: none !important; } }
            </style>
        </head>
        <body style="padding: 10px;">
            <div class="no-print" style="position: fixed; top: 10px; right: 10px; z-index: 999; background: #0f172a; color: #fff; padding: 8px 14px; border-radius: 6px; display: flex; gap: 8px; font-weight: bold;">
                <button onclick="window.print()" style="background: #334155; color: #fff; border: none; padding: 6px 12px; border-radius: 4px; cursor: pointer;">Print Scrap Certificate</button>
                <button onclick="window.close()" style="background: #475569; color: #fff; border: none; padding: 6px 10px; border-radius: 4px; cursor: pointer;">Close</button>
            </div>

            <div style="border: 2px solid #0f172a; padding: 15px;">
                <div style="text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 12px;">
                    <div style="font-size: 16px; font-weight: 900; color: #0f172a; text-transform: uppercase;">CERTIFICATE OF SCRAP & MATERIAL WRITE-OFF</div>
                    <div style="font-size: 10px; color: #64748b;">(Official Plant Authorization for Disposal of Non-Salvageable Material)</div>
                </div>

                <div style="display: flex; justify-content: space-between; margin-bottom: 12px;">
                    <div style="width: 50%;">
                        <div style="font-size: 14px; font-weight: 900;">${compName}</div>
                        <div style="font-size: 10px; color: #475569;">${compAddress}</div>
                    </div>
                    <div style="width: 45%; text-align: right;">
                        <table>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Certificate #:</td><td style="font-family: monospace; font-weight: 900;">${docNo}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">Disposal Date:</td><td>${new Date(ticket.scrapDetails?.scrapDisposalDate || Date.now()).toLocaleDateString('en-GB')}</td></tr>
                            <tr><td style="font-weight: bold; background: #f8fafc;">MRB Ticket #:</td><td>${ticket.ticketNumber}</td></tr>
                        </table>
                    </div>
                </div>

                <table>
                    <tr>
                        <td style="width: 25%; font-weight: bold; background: #f8fafc;">Material Scrapped:</td>
                        <td style="width: 35%; font-weight: bold;">${ticket.materialName} (${ticket.materialCode || 'N/A'})</td>
                        <td style="width: 20%; font-weight: bold; background: #f8fafc;">Origin QC Phase:</td>
                        <td style="width: 20%; font-weight: bold;">${ticket.sourceType || 'QC Inspection'}</td>
                    </tr>
                    <tr>
                        <td style="font-weight: bold; background: #f8fafc;">Scrap Quantity:</td>
                        <td style="font-weight: 900; color: #be123c; font-size: 12px;">${qty} ${ticket.unit || 'KG'}</td>
                        <td style="font-weight: bold; background: #f8fafc;">Scrap Yard Location:</td>
                        <td>${ticket.scrapDetails?.scrapLocation || 'Scrap Bay A'}</td>
                    </tr>
                    <tr>
                        <td style="font-weight: bold; background: #f8fafc;">Defect Root Cause:</td>
                        <td colspan="3">${ticket.defectCategory} - ${ticket.rejectionReason || 'Unrecoverable dimensional / machining damage.'}</td>
                    </tr>
                    <tr>
                        <td style="font-weight: bold; background: #f8fafc;">Financial Loss Valuation:</td>
                        <td colspan="3" style="font-weight: 900; font-size: 12px; color: #0f172a;">
                            ₹${totalLoss.toLocaleString('en-IN', { minimumFractionDigits: 2 })} (Unit Cost: ₹${rate.toFixed(2)})
                            ${ticket.scrapDetails?.salvageRealizedAmount ? ` | <span style="color: #166534;">Est. Salvage Recovery: ₹${ticket.scrapDetails.salvageRealizedAmount.toFixed(2)}</span>` : ''}
                        </td>
                    </tr>
                </table>

                <div style="margin-top: 40px; display: flex; justify-content: space-between; text-align: center;">
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Quality In-Charge<br><span style="font-weight: normal; color: #64748b;">(${ticket.createdByName || 'QC Lead'})</span>
                    </div>
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Scrap Yard Officer<br><span style="font-weight: normal; color: #64748b;">(${ticket.scrapDetails?.scrapAuthorizedBy || 'Authorized'})</span>
                    </div>
                    <div style="width: 28%; border-top: 1px solid #0f172a; padding-top: 6px; font-size: 10px; font-weight: bold;">
                        Plant Manager / Finance<br><span style="font-weight: normal; color: #64748b;">(Write-Off Sign-Off)</span>
                    </div>
                </div>
            </div>
            <script>setTimeout(function() { window.print(); }, 400);</script>
        </body>
        </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
};


