"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useGetStoreDataQuery } from '@/src/store/services/storeService';
import JobWorkPOTable from '@/src/features/store/components/tables/JobWorkPOTable';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import { apiGet } from '@/src/lib/api';

function JobWorkOutwardPOContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialPoNumber = searchParams.get("poNumber") || "";
  const autoOpenEdit = searchParams.get("edit") === "true";
  const [token, setToken] = useState<string | null>(null);
  const [jobWorkPOs, setJobWorkPOs] = useState<any[]>([]);
  const [loadingPOs, setLoadingPOs] = useState<boolean>(true);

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

  // Targeted RTK Query hooks only (eliminates 14+ unrelated module fetches from useStoreData)
  const { data: vendors = [] } = useGetStoreDataQuery("vendor", { skip: !token });
  const { data: materials = [] } = useGetStoreDataQuery("rm-bo-item", { skip: !token });
  const { data: fgItems = [] } = useGetStoreDataQuery("fg-item", { skip: !token });
  const { data: rawMaterials = [] } = useGetStoreDataQuery("raw-material", { skip: !token });
  const { data: boughtOuts = [] } = useGetStoreDataQuery("bought-out", { skip: !token });
  const { data: inventoryList = [] } = useGetStoreDataQuery("inventory", { skip: !token });
  const { data: mrpPlans = [] } = useGetStoreDataQuery("mrp", { skip: !token });
  const { data: companyInfoRaw } = useGetStoreDataQuery("company-info", { skip: !token });
  const companyInfo = Array.isArray(companyInfoRaw) ? companyInfoRaw[0] : companyInfoRaw;

  const fetchJobWorkPOs = useCallback(async () => {
    if (!token) return;
    setLoadingPOs(true);
    try {
      const res = await apiGet('/api/purchase/po?poType=jobwork', token);
      const list = res?.pos || res?.data || (Array.isArray(res) ? res : []);
      setJobWorkPOs(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error("Failed to fetch Job Work POs:", err);
      setJobWorkPOs([]);
    } finally {
      setLoadingPOs(false);
    }
  }, [token]);

  useEffect(() => {
    fetchJobWorkPOs();
  }, [fetchJobWorkPOs]);

  if (!token) return <LoadingSpinner />;

  return (
    <div className="animate-in fade-in slide-in-from-bottom-2 duration-300">
      <JobWorkPOTable
        data={jobWorkPOs}
        vendors={vendors}
        materials={materials}
        inHouseItems={fgItems}
        rawMaterials={rawMaterials}
        boughtOuts={boughtOuts}
        inventoryList={Array.isArray(inventoryList) ? inventoryList : []}
        mrpPlans={mrpPlans}
        companyInfo={companyInfo}
        loading={loadingPOs}
        onRefresh={fetchJobWorkPOs}
        initialPoNumber={initialPoNumber}
        autoOpenEdit={autoOpenEdit}
        onClearQueryParams={() => router.replace("/dashboard/store/wip/job-work/outward-po")}
      />
    </div>
  );
}

export default function JobWorkOutwardPOPage() {
  return (
    <Suspense fallback={<LoadingSpinner />}>
      <JobWorkOutwardPOContent />
    </Suspense>
  );
}
