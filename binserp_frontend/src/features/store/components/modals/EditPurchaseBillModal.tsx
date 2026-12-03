"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo, useEffect } from "react";
import { X, Pencil, Plus, Trash2, Save, IndianRupee, AlertCircle } from "lucide-react";
import { PurchaseBill } from "@/src/features/purchase/types/purchaseBill.types";
import { API_BASE_URL } from "@/src/utils/config";

interface EditPurchaseBillModalProps {
  bill: PurchaseBill;
  onClose: () => void;
  onSuccess: () => void;
}

interface EditableBillItem {
  id: string;
  materialName: string;
  serviceName: string;
  description: string;
  quantity: number;
  unit: string;
  rate: number;
  taxRate: number;
  amount: number;
  taxAmount: number;
}

export default function EditPurchaseBillModal({
  bill,
  onClose,
  onSuccess,
}: EditPurchaseBillModalProps) {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";

  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState<string>(
    bill.supplierInvoiceNumber || ""
  );
  const [billDate, setBillDate] = useState<string>(
    bill.date ? new Date(bill.date).toISOString().split("T")[0] : ""
  );
  const [paymentTerms, setPaymentTerms] = useState<string>(
    bill.paymentTerms || "30 Days Net"
  );
  const [creditDays, setCreditDays] = useState<number>(
    Number(bill.creditDays ?? 30)
  );
  const [dueDate, setDueDate] = useState<string>(
    bill.dueDate ? new Date(bill.dueDate).toISOString().split("T")[0] : ""
  );
  const [transportationCharges, setTransportationCharges] = useState<number>(
    Number(bill.transportationCharges || 0)
  );
  const [packingCharges, setPackingCharges] = useState<number>(
    Number(bill.packingCharges || 0)
  );
  const [remarks, setRemarks] = useState<string>(bill.remarks || "");

  const [items, setItems] = useState<EditableBillItem[]>(() => {
    const src = Array.isArray(bill.items) && bill.items.length > 0 ? bill.items : [];
    if (src.length === 0) {
      return [
        {
          id: "item-1",
          materialName: "",
          serviceName: "",
          description: "",
          quantity: 1,
          unit: "PCS",
          rate: 0,
          taxRate: Number(bill.taxRate || 18),
          amount: 0,
          taxAmount: 0,
        },
      ];
    }
    return src.map((it: any, idx: number) => {
      const qty = Number(it.quantity || 0);
      const rate = Number(it.rate || 0);
      const amt = it.amount !== undefined ? Number(it.amount) : Number((qty * rate).toFixed(2));
      const tRate = Number(it.taxRate ?? bill.taxRate ?? 18);
      const tAmt =
        it.taxAmount !== undefined
          ? Number(it.taxAmount)
          : Number(((amt * tRate) / 100).toFixed(2));
      return {
        id: it._id || `item-${idx}`,
        materialName: it.materialName || it.itemName || it.serviceName || "",
        serviceName: it.serviceName || it.materialName || it.itemName || "",
        description: it.description || it.descriptions || "",
        quantity: qty,
        unit: it.unit || "PCS",
        rate,
        taxRate: tRate,
        amount: amt,
        taxAmount: tAmt,
      };
    });
  });

  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>("");

  // Auto-update due date when billDate or creditDays changes
  useEffect(() => {
    if (!billDate) return;
    const d = new Date(billDate);
    if (!isNaN(d.getTime())) {
      const nextDue = new Date(d.getTime() + (Number(creditDays) || 0) * 24 * 60 * 60 * 1000);
      setDueDate(nextDue.toISOString().split("T")[0]);
    }
  }, [billDate, creditDays]);

  const handlePaymentTermsChange = (val: string) => {
    setPaymentTerms(val);
    if (val === "Immediate") setCreditDays(0);
    else if (val === "15 Days Net") setCreditDays(15);
    else if (val === "30 Days Net") setCreditDays(30);
    else if (val === "45 Days Net") setCreditDays(45);
    else if (val === "60 Days Net") setCreditDays(60);
  };

  const handleUpdateItem = (idx: number, field: keyof EditableBillItem, value: any) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next = { ...it, [field]: value };
        if (field === "materialName") next.serviceName = value;
        const qty = Number(next.quantity) || 0;
        const rate = Number(next.rate) || 0;
        const tRate = Number(next.taxRate) || 0;
        next.amount = Number((qty * rate).toFixed(2));
        next.taxAmount = Number(((next.amount * tRate) / 100).toFixed(2));
        return next;
      })
    );
  };

  const handleAddItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: `item-${Date.now()}`,
        materialName: "",
        serviceName: "",
        description: "",
        quantity: 1,
        unit: "PCS",
        rate: 0,
        taxRate: Number(bill.taxRate || 18),
        amount: 0,
        taxAmount: 0,
      },
    ]);
  };

  const handleRemoveItem = (idx: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const subtotal = useMemo(
    () => Number(items.reduce((s, it) => s + (Number(it.amount) || 0), 0).toFixed(2)),
    [items]
  );
  const totalTax = useMemo(
    () => Number(items.reduce((s, it) => s + (Number(it.taxAmount) || 0), 0).toFixed(2)),
    [items]
  );
  const grandTotal = useMemo(
    () =>
      Number(
        (subtotal + totalTax + (Number(transportationCharges) || 0) + (Number(packingCharges) || 0)).toFixed(2)
      ),
    [subtotal, totalTax, transportationCharges, packingCharges]
  );
  const paidAmount = Number(bill.paidAmount || 0);
  const tdsAmount = bill.tdsApplicable ? Number(bill.tdsAmount || 0) : 0;
  const netPayable = Math.max(0, Number((grandTotal - tdsAmount).toFixed(2)));
  const balanceDue = Math.max(0, Number((netPayable - paidAmount).toFixed(2)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const validItems = items.filter((it) => it.materialName.trim() && it.quantity > 0);
    if (validItems.length === 0) {
      setErrorMsg("Please keep at least one valid line item with a name and quantity > 0.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/api/purchase/bill/${bill._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          supplierInvoiceNumber: supplierInvoiceNumber.trim(),
          date: billDate || bill.date,
          paymentTerms,
          creditDays: Number(creditDays) || 0,
          dueDate: dueDate || bill.dueDate,
          transportationCharges: Number(transportationCharges) || 0,
          packingCharges: Number(packingCharges) || 0,
          remarks: remarks.trim(),
          items: validItems.map((it) => ({
            materialName: it.materialName.trim(),
            serviceName: it.serviceName.trim() || it.materialName.trim(),
            description: it.description.trim(),
            quantity: Number(it.quantity) || 0,
            unit: it.unit.trim() || "PCS",
            rate: Number(it.rate) || 0,
            taxRate: Number(it.taxRate) || 0,
            amount: Number(it.amount) || 0,
            taxAmount: Number(it.taxAmount) || 0,
          })),
          subtotal,
          taxAmount: totalTax,
          totalTax,
          grandTotal,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.message || "Failed to update Purchase Bill");
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to update Purchase Bill");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 lg:p-6 bg-slate-900/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="relative w-full max-w-5xl max-h-[94vh] flex flex-col bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-blue-50/70 dark:from-slate-800/80 dark:to-slate-800/40 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-indigo-600 text-white shadow-md shadow-indigo-500/25 shrink-0">
              <Pencil size={18} />
            </div>
            <div>
              <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
                <span>Edit Purchase Bill</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {bill.billNumber}
                </span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {bill.vendorName || (typeof bill.vendor === "object" ? (bill.vendor as any)?.name : "") || "Vendor"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-white dark:hover:bg-slate-800 transition-colors cursor-pointer active:scale-95"
          >
            <X size={18} />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section 1: Bill Metadata */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-700/70 shadow-2xs space-y-3.5">
            <div className="flex items-center gap-2">
              <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
              <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                Bill Details & Terms
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Supplier Invoice #
                </label>
                <input
                  type="text"
                  value={supplierInvoiceNumber}
                  onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                  placeholder="Supplier invoice number"
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Bill Date <span className="text-rose-500">*</span>
                </label>
                <input
                  type="date"
                  value={billDate}
                  onChange={(e) => setBillDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Payment Terms
                </label>
                <select
                  value={paymentTerms}
                  onChange={(e) => handlePaymentTermsChange(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="Immediate">Immediate</option>
                  <option value="15 Days Net">15 Days Net</option>
                  <option value="30 Days Net">30 Days Net</option>
                  <option value="45 Days Net">45 Days Net</option>
                  <option value="60 Days Net">60 Days Net</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  Due Date
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs sm:text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Line Items */}
          <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 sm:p-5 border border-slate-200/70 dark:border-slate-700/70 shadow-2xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-1.5 h-4 bg-indigo-600 rounded-full shrink-0" />
                <span className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                  Bill Line Items ({items.length})
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddItem}
                className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold rounded-xl border border-indigo-200 dark:border-indigo-800 flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} /> Add Row
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-100 dark:bg-slate-800 text-[10.5px] font-bold uppercase text-slate-600 dark:text-slate-300">
                  <tr>
                    <th className="p-2.5 min-w-[260px]">Item Name & Description</th>
                    <th className="p-2.5 w-24">Qty</th>
                    <th className="p-2.5 w-20">Unit</th>
                    <th className="p-2.5 w-28">Rate (₹)</th>
                    <th className="p-2.5 w-20">GST %</th>
                    <th className="p-2.5 w-28 text-right">Amount (₹)</th>
                    <th className="p-2.5 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {items.map((it, idx) => (
                    <tr key={it.id}>
                      <td className="p-2 space-y-1">
                        <input
                          type="text"
                          value={it.materialName}
                          onChange={(e) => handleUpdateItem(idx, "materialName", e.target.value)}
                          placeholder="Item / Service Name"
                          required
                          className="w-full px-2.5 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                        <input
                          type="text"
                          value={it.description}
                          onChange={(e) => handleUpdateItem(idx, "description", e.target.value)}
                          placeholder="Technical description (optional)"
                          className="w-full px-2.5 py-1 text-[11px] italic rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={it.quantity}
                          onChange={(e) => handleUpdateItem(idx, "quantity", parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.unit}
                          onChange={(e) => handleUpdateItem(idx, "unit", e.target.value)}
                          className="w-full px-2 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={it.rate}
                          onChange={(e) => handleUpdateItem(idx, "rate", parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          step="any"
                          min="0"
                          max="100"
                          value={it.taxRate}
                          onChange={(e) => handleUpdateItem(idx, "taxRate", parseFloat(e.target.value) || 0)}
                          className="w-full px-2 py-1.5 text-xs font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2 text-right font-mono font-bold text-slate-900 dark:text-white">
                        ₹{it.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="p-2 text-center">
                        <button
                          type="button"
                          disabled={items.length <= 1}
                          onClick={() => handleRemoveItem(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                          title="Remove row"
                        >
                          <Trash2 size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Section 3: Charges, Remarks & Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-50/60 dark:bg-slate-800/40 rounded-2xl p-4 border border-slate-200/70 dark:border-slate-700/70 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Transportation (₹)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={transportationCharges}
                    onChange={(e) => setTransportationCharges(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    Packing Charges (₹)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={packingCharges}
                    onChange={(e) => setPackingCharges(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Remarks
                </label>
                <textarea
                  rows={2}
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  placeholder="Optional remarks..."
                  className="w-full px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white resize-none"
                />
              </div>
            </div>

            <div className="bg-slate-50/80 dark:bg-slate-800/60 rounded-2xl p-4 border border-slate-200 dark:border-slate-700 space-y-2 flex flex-col justify-between">
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Taxable Subtotal:</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    ₹{subtotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600 dark:text-slate-400">
                  <span>Total GST:</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white">
                    ₹{totalTax.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {(transportationCharges > 0 || packingCharges > 0) && (
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>Transport & Packing:</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      ₹{(transportationCharges + packingCharges).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
                <div className="flex justify-between font-bold text-slate-800 dark:text-slate-200 pt-1.5 border-t border-slate-200 dark:border-slate-700">
                  <span>Grand Total:</span>
                  <span className="font-mono">
                    ₹{grandTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </span>
                </div>
                {paidAmount > 0 && (
                  <div className="flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold">
                    <span>Already Paid:</span>
                    <span className="font-mono">
                      ₹{paidAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                )}
              </div>
              <div className="pt-2 border-t-2 border-slate-200 dark:border-slate-700 flex justify-between items-center">
                <span className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1">
                  <IndianRupee size={13} className="text-indigo-600" /> Balance Payable:
                </span>
                <span className="text-base font-black font-mono text-indigo-600 dark:text-indigo-400">
                  ₹{balanceDue.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4.5 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-all cursor-pointer active:scale-95"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 rounded-xl shadow-md shadow-indigo-500/25 transition-all cursor-pointer flex items-center gap-2 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <Save size={15} />
              <span>{submitting ? "Saving..." : "Save Changes"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
