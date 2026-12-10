"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import IncomingQuotationTab from '@/src/features/store/components/tabs/IncomingQuotationTab';
import LoadingSpinner from '@/src/components/LoadingSpinner';

export default function PurchaseVendorQuotationPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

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

  if (!token) return <LoadingSpinner />;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      {errorMsg && (
        <div className="p-4 bg-red-50 text-red-700 border border-red-200 rounded-xl text-xs font-bold flex justify-between items-center">
          <span>{errorMsg}</span>
          <button onClick={() => setErrorMsg(null)} className="text-red-500 hover:text-red-700">✕</button>
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold flex justify-between items-center">
          <span>{successMsg}</span>
          <button onClick={() => setSuccessMsg(null)} className="text-emerald-500 hover:text-emerald-700">✕</button>
        </div>
      )}

      <IncomingQuotationTab
        token={token}
        onError={(msg) => setErrorMsg(msg)}
        onSuccess={(msg) => setSuccessMsg(msg)}
      />
    </div>
  );
}
