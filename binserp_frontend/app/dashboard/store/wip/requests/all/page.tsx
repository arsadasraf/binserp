"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useStoreData } from '@/src/features/store/components/hooks/useStoreData';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import MaterialIssueTab from '@/src/features/store/components/tabs/MaterialIssueTab';

export default function AllRequestsPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);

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

  const storeData = useStoreData("wip", "vendor", token);

  if (!token || storeData.loading) return <LoadingSpinner />;

  return (
    <div className="animate-in fade-in duration-300">
      <MaterialIssueTab
        storeData={storeData}
        token={token}
        activeSubTab="requests"
        requestTypeFilter="all"
        title="All Material Requests"
        description="All pending store requests across RM, BO, Consumables, and FG"
      />
    </div>
  );
}
