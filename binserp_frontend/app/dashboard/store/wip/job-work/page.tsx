"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useGetStoreDataQuery } from '@/src/store/services/storeService';
import JobWorkStore from '@/src/features/store/components/tabs/JobWorkStore';
import LoadingSpinner from '@/src/components/LoadingSpinner';

export default function WipJobWorkPage() {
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

  // Targeted RTK Query hooks only (eliminates 14+ unrelated module fetches from useStoreData & removes render-blocking spinner)
  const { data: vendors = [] } = useGetStoreDataQuery("vendor", { skip: !token });
  const { data: jobWorkSuppliers = [] } = useGetStoreDataQuery("job-work-supplier", { skip: !token });
  const { data: rawMaterials = [] } = useGetStoreDataQuery("raw-material", { skip: !token });
  const { data: boughtOuts = [] } = useGetStoreDataQuery("bought-out", { skip: !token });
  const { data: materials = [] } = useGetStoreDataQuery("rm-bo-item", { skip: !token });
  const { data: consumables = [] } = useGetStoreDataQuery("consumable-item", { skip: !token });
  const { data: inventoryList = [] } = useGetStoreDataQuery("inventory", { skip: !token });
  const { data: fgItems = [] } = useGetStoreDataQuery("fg-item", { skip: !token });
  const { data: mrpPlans = [] } = useGetStoreDataQuery("mrp", { skip: !token });
  const { data: companyInfoRaw } = useGetStoreDataQuery("company-info", { skip: !token });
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
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 flex flex-col flex-1 min-h-0">
      {toast && (
        <div
          className={`mb-4 p-3 rounded-lg text-sm font-medium transition-all ${
            toast.type === 'success'
              ? 'bg-green-50 text-green-700 border border-green-200'
              : 'bg-red-50 text-red-700 border border-red-200'
          }`}
        >
          {toast.message}
        </div>
      )}
      <JobWorkStore
        vendors={vendors}
        jobWorkSuppliers={jobWorkSuppliers}
        rawMaterials={rawMaterials}
        boughtOuts={boughtOuts}
        materials={materials}
        consumables={consumables}
        inventoryList={Array.isArray(inventoryList) ? inventoryList : []}
        inHouseItems={fgItems}
        mrpPlans={mrpPlans}
        activeTab="wip"
        token={token}
        companyInfo={companyInfo}
        onError={handleError}
        onSuccess={handleSuccess}
      />
    </div>
  );
}
