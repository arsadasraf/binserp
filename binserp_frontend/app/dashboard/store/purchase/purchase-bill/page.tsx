"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useCallback } from 'react';
import PurchaseBillTable from "@/src/features/store/components/tables/PurchaseBillTable";
import { PurchaseBill, PurchaseBillMetrics } from "@/src/features/purchase/types/purchaseBill.types";
import { API_BASE_URL } from "@/src/utils/config";

const formatLocalYMD = (d: Date) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getCurrentMonthRange = () => {
  const now = new Date();
  return {
    start: formatLocalYMD(new Date(now.getFullYear(), now.getMonth(), 1)),
    end: formatLocalYMD(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
  };
};

export default function PurchaseBillPage() {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";

  const [bills, setBills] = useState<PurchaseBill[]>([]);
  const [metrics, setMetrics] = useState<PurchaseBillMetrics | undefined>(undefined);
  const [loading, setLoading] = useState<boolean>(true);
  const [vendors, setVendors] = useState<any[]>([]);

  // Filter States (Default: This Month)
  const [selectedBillType, setSelectedBillType] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>(() => getCurrentMonthRange().start);
  const [endDate, setEndDate] = useState<string>(() => getCurrentMonthRange().end);
  const [selectedVendorId, setSelectedVendorId] = useState<string>("all");
  const [selectedStatus, setSelectedStatus] = useState<string>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Fetch Vendors
  useEffect(() => {
    if (!token) return;
    fetch(`${API_BASE_URL}/api/store/vendor`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(data => {
        const vList = data?.vendors || data?.data || (Array.isArray(data) ? data : []);
        setVendors(vList);
      })
      .catch(() => {});
  }, [token]);

  // Fetch Purchase Bills
  const fetchBills = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (selectedBillType && selectedBillType !== "all") params.set("billType", selectedBillType);
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
      if (selectedVendorId && selectedVendorId !== "all") params.set("vendorId", selectedVendorId);
      if (selectedStatus && selectedStatus !== "all") params.set("paymentStatus", selectedStatus);
      if (selectedCategory && selectedCategory !== "all") params.set("grnCategory", selectedCategory);
      if (searchTerm && searchTerm.trim()) params.set("search", searchTerm.trim());
      // Skip backend KPI aggregation during normal list load for faster page speed (KPIs calculate on-demand when opened)
      params.set("skipMetrics", "true");

      const res = await fetch(`${API_BASE_URL}/api/purchase/bill?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await res.json();

      if (res.ok) {
        const responseData = json?.data;
        if (responseData && Array.isArray(responseData.bills)) {
          setBills(responseData.bills);
          setMetrics(responseData.metrics);
        } else if (Array.isArray(responseData)) {
          setBills(responseData);
        } else if (Array.isArray(json)) {
          setBills(json);
        } else {
          setBills([]);
        }
      } else {
        setBills([]);
      }
    } catch (err) {
      console.error("Failed to fetch purchase bills:", err);
      setBills([]);
    } finally {
      setLoading(false);
    }
  }, [token, selectedBillType, startDate, endDate, selectedVendorId, selectedStatus, selectedCategory, searchTerm]);

  // Fetch when filters change (with debounce on search)
  useEffect(() => {
    const timer = setTimeout(() => {
      fetchBills();
    }, 250);
    return () => clearTimeout(timer);
  }, [fetchBills]);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden animate-in fade-in duration-200">
      <PurchaseBillTable
        bills={bills}
        metrics={metrics}
        loading={loading}
        onRefresh={fetchBills}
        vendors={vendors}
        selectedBillType={selectedBillType}
        onBillTypeChange={setSelectedBillType}
        startDate={startDate}
        endDate={endDate}
        onDateChange={(start, end) => {
          setStartDate(start);
          setEndDate(end);
        }}
        selectedVendorId={selectedVendorId}
        onVendorChange={setSelectedVendorId}
        selectedStatus={selectedStatus}
        onStatusChange={setSelectedStatus}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        searchTerm={searchTerm}
        onSearchChange={setSearchTerm}
      />
    </div>
  );
}
