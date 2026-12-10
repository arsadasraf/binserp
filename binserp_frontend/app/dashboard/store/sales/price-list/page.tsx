"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo } from 'react';
import PriceListTable from "../../components/tables/PriceListTable";
import PriceListModal from "../../components/modals/PriceListModal";
import LoadingSpinner from "@/src/components/LoadingSpinner";
import {
  useGetStoreDataQuery,
  useCreateStoreRecordMutation,
  useDeleteStoreRecordMutation,
} from "@/src/store/services/storeService";
import { showDestructiveConfirm, showSuccessToast, showErrorDialog } from "@/src/features/store/utils/storeDialogHelper";

export default function SalesPriceListPage() {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";
  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);

  // Targeted lightweight queries: 3 API calls on initial load instead of 23+ via useStoreData
  const { data: priceListsRaw, isLoading: priceLoading, refetch: refetchPriceLists } = useGetStoreDataQuery("price-list", { skip: !token });
  const { data: fgItemsRaw, isLoading: fgLoading } = useGetStoreDataQuery("fg-item", { skip: !token });
  const { data: categoriesRaw } = useGetStoreDataQuery("category", { skip: !token });

  const [createStoreRecord] = useCreateStoreRecordMutation();
  const [deleteStoreRecord] = useDeleteStoreRecordMutation();

  const priceLists = useMemo(() => (Array.isArray(priceListsRaw) ? priceListsRaw : []), [priceListsRaw]);
  const categories = useMemo(() => (Array.isArray(categoriesRaw) ? categoriesRaw : []), [categoriesRaw]);
  const fgItems = useMemo(() => (Array.isArray(fgItemsRaw) ? fgItemsRaw : []), [fgItemsRaw]);

  const loading = priceLoading || fgLoading;
  const refetch = refetchPriceLists;

  if (loading) return <LoadingSpinner />;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      <PriceListTable
        priceLists={priceLists || []}
        fgItems={fgItems || []}
        categories={categories || []}
        onAddPriceList={() => { setEditingItem(null); setShowModal(true); }}
        onEdit={(item) => { setEditingItem(item); setShowModal(true); }}
        onDelete={async (id) => {
          const confirmed = await showDestructiveConfirm({
            title: "Delete Price List Entry",
            text: "Are you sure you want to delete this price list entry? This action cannot be undone.",
            confirmButtonText: "Yes, Delete"
          });
          if (confirmed) {
            try {
              await deleteStoreRecord({ tab: "price-list", id }).unwrap();
              showSuccessToast("Price list entry deleted successfully");
              refetch();
            } catch (err: any) {
              await showErrorDialog("Delete Failed", err?.data?.message || err?.message || "Failed to delete price list entry");
            }
          }
        }}
      />

      {showModal && (
        <PriceListModal
          isOpen={showModal}
          onClose={() => { setShowModal(false); setEditingItem(null); }}
          fgItems={fgItems || []}
          priceLists={priceLists || []}
          onSubmit={async (formData) => {
            try {
              await createStoreRecord({ tab: "price-list", body: formData }).unwrap();
              showSuccessToast("Price List saved successfully");
              setShowModal(false);
              setEditingItem(null);
              refetch();
            } catch (err: any) {
              console.error("Failed to save Price List", err);
              await showErrorDialog("Save Error", err?.data?.message || err?.message || "Failed to save Price List");
            }
          }}
          initialData={editingItem}
        />
      )}
    </div>
  );
}
