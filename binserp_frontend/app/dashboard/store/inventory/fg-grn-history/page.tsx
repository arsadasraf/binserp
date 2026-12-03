"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useStoreData } from '@/src/features/store/components/hooks/useStoreData';
import InventoryTab from '@/src/features/store/components/tabs/InventoryTab';
import LoadingSpinner from '@/src/components/LoadingSpinner';

export default function FgGrnHistoryPage() {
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

  // Fetch fg-grn-history directly
  const storeData = useStoreData("home", "fg-grn-history", token);

  if (!token) return <LoadingSpinner />;
  
  if (storeData.loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="h-full flex-1 min-h-0 flex flex-col overflow-hidden">
      <InventoryTab
        storeData={storeData}
        token={token}
        activeSubTab="fg-history"
      />
    </div>
  );
}
