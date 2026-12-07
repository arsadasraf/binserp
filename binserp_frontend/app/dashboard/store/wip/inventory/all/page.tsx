"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import WipInventoryTab from '@/src/features/store/components/tabs/WipInventoryTab';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import { useGetStoreDataQuery } from '@/src/store/services/storeService';

export default function AllWipInventoryPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const storedToken = getSessionAuthFlag();
      if (!storedToken) {
        router.push("/login");
      } else {
        setToken(storedToken);
      }
    }
  }, [router]);

  const { data: companyInfoRaw } = useGetStoreDataQuery("company-info", { skip: !token });
  const { data: vendorPriceLists = [] } = useGetStoreDataQuery("vendor-price-list", { skip: !token });
  const { data: priceLists = [] } = useGetStoreDataQuery("price-list", { skip: !token });
  const companyInfo = Array.isArray(companyInfoRaw) ? companyInfoRaw[0] : companyInfoRaw;

  if (!token) return <LoadingSpinner />;

  const handleSuccess = (msg: string) => {
    setToast({ type: 'success', message: msg });
    setTimeout(() => setToast(null), 3000);
  };

  const handleError = (msg: string) => {
    setToast({ type: 'error', message: msg });
    setTimeout(() => setToast(null), 4000);
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 animate-in fade-in duration-300">
      {toast && (
        <div className={`mb-4 p-3 rounded-lg text-sm font-medium transition-all ${toast.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
          {toast.message}
        </div>
      )}
      <WipInventoryTab
        token={token}
        companyInfo={companyInfo}
        activeSubTab="all"
        title="All WIP Inventory (RM, BO, Consumables & FG)"
        description="Unified shopfloor & job-work WIP stock across Raw Materials, Bought Outs, Consumables & Finished Goods"
        vendorPriceLists={vendorPriceLists}
        priceLists={priceLists}
        onError={handleError}
        onSuccess={handleSuccess}
      />
    </div>
  );
}
