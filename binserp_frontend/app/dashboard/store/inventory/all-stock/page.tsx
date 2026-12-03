"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  useGetStoreDataQuery,
  useCreateStoreRecordMutation,
  useUpdateStoreRecordMutation,
  useDeleteStoreRecordMutation,
} from '@/src/store/services/storeService';
import InventoryTab from '@/src/features/store/components/tabs/InventoryTab';
import LoadingSpinner from '@/src/components/LoadingSpinner';

export default function AllInventoryStockPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [grnModalOpened, setGrnModalOpened] = useState(false);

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

  // Targeted RTK Query hooks (avoids 23 simultaneous calls from useStoreData)
  const { data: inventoryList = [], isLoading: loadingInv, refetch: refetchInv } = useGetStoreDataQuery("inventory", { skip: !token });
  const { data: rawMaterials = [], isLoading: loadingRm, refetch: refetchRm } = useGetStoreDataQuery("raw-material", { skip: !token });
  const { data: boughtOuts = [], isLoading: loadingBo, refetch: refetchBo } = useGetStoreDataQuery("bought-out", { skip: !token });
  const { data: consumables = [], isLoading: loadingCons, refetch: refetchCons } = useGetStoreDataQuery("consumable-item", { skip: !token });
  const { data: fgItems = [], isLoading: loadingFg, refetch: refetchFg } = useGetStoreDataQuery("fg-item", { skip: !token });
  const { data: categories = [] } = useGetStoreDataQuery("category", { skip: !token });
  const { data: locations = [] } = useGetStoreDataQuery("location", { skip: !token });
  const { data: vendorPriceLists = [] } = useGetStoreDataQuery("vendor-price-list", { skip: !token });
  const { data: priceLists = [] } = useGetStoreDataQuery("price-list", { skip: !token });

  // Lazy modal masters: only fetched once the user clicks Create GRN
  const { data: vendors = [] } = useGetStoreDataQuery("vendor", { skip: !token || !grnModalOpened });
  const { data: customers = [] } = useGetStoreDataQuery("customer", { skip: !token || !grnModalOpened });

  const [createRecord] = useCreateStoreRecordMutation();
  const [updateRecord] = useUpdateStoreRecordMutation();
  const [deleteRecord] = useDeleteStoreRecordMutation();

  const refetchAll = useCallback(() => {
    refetchInv();
    refetchRm();
    refetchBo();
    refetchCons();
    refetchFg();
  }, [refetchInv, refetchRm, refetchBo, refetchCons, refetchFg]);

  const handleGRNSubmit = useCallback(async (grnData: any) => {
    const type = grnData instanceof FormData ? grnData.get('type') : grnData?.type;
    const tab = type === 'inhouse' || type === 'fg' ? 'fg-grn' : 'grn';
    await createRecord({ tab: tab as any, body: grnData }).unwrap();
    refetchAll();
  }, [createRecord, refetchAll]);

  const handleGRNUpdate = useCallback(async (id: string, grnData: any) => {
    const type = grnData instanceof FormData ? grnData.get('type') : grnData?.type;
    const tab = type === 'inhouse' || type === 'fg' ? 'fg-grn' : 'grn';
    await updateRecord({ tab: tab as any, id, body: grnData }).unwrap();
    refetchAll();
  }, [updateRecord, refetchAll]);

  const handleDelete = useCallback(async (id: string) => {
    await deleteRecord({ tab: 'inventory' as any, id }).unwrap();
    refetchAll();
  }, [deleteRecord, refetchAll]);

  const isInitialLoading = loadingInv && loadingRm && loadingBo && loadingCons && loadingFg;

  const storeData = useMemo(() => ({
    data: Array.isArray(inventoryList) ? inventoryList : [],
    inventoryList: Array.isArray(inventoryList) ? inventoryList : [],
    rawMaterials: Array.isArray(rawMaterials) ? rawMaterials : [],
    boughtOuts: Array.isArray(boughtOuts) ? boughtOuts : [],
    consumables: Array.isArray(consumables) ? consumables : [],
    materials: [],
    inHouseComponents: Array.isArray(fgItems) ? fgItems : [],
    pendingProducts: [],
    categories: Array.isArray(categories) ? categories : [],
    locations: Array.isArray(locations) ? locations : [],
    vendors: Array.isArray(vendors) ? vendors : [],
    customers: Array.isArray(customers) ? customers : [],
    vendorPriceLists: Array.isArray(vendorPriceLists) ? vendorPriceLists : [],
    priceLists: Array.isArray(priceLists) ? priceLists : [],
    loading: isInitialLoading,
    handleGRNSubmit,
    handleGRNUpdate,
    handleDelete,
    handleEdit: () => {},
    refetch: refetchAll,
    fetchData: refetchAll,
  }), [
    inventoryList, rawMaterials, boughtOuts, consumables, fgItems,
    categories, locations, vendors, customers, vendorPriceLists, priceLists,
    isInitialLoading, handleGRNSubmit, handleGRNUpdate, handleDelete, refetchAll
  ]);

  if (!token) return <LoadingSpinner />;

  if (isInitialLoading) {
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
        activeSubTab="all"
        onOpenGrnModal={() => setGrnModalOpened(true)}
      />
    </div>
  );
}
