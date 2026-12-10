"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState } from 'react';
import VendorPriceListTable from "../../components/tables/VendorPriceListTable";
import VendorPriceListModal from "../../components/modals/VendorPriceListModal";
import LoadingSpinner from "@/src/components/LoadingSpinner";
import {
  useGetStoreDataQuery,
  useCreateStoreRecordMutation,
  useUpdateStoreRecordMutation,
  useDeleteStoreRecordMutation,
} from "@/src/store/services/storeService";
import { showDestructiveConfirm, showSuccessToast, showErrorDialog } from "@/src/features/store/utils/storeDialogHelper";

export default function PurchaseVendorPriceListPage() {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";

  const [showModal, setShowModal] = useState(false);
  const [editingItem, setEditingItem] = useState<any>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Targeted RTK Query hooks (5 essential endpoints instead of 23 in useStoreData; vendors load lazily on modal open)
  const {
    data: vendorPriceLists = [],
    isLoading: loadingPriceLists,
    refetch: refetchPriceLists,
  } = useGetStoreDataQuery("vendor-price-list", { skip: !token });
  const { data: rawMaterials = [], isLoading: loadingRm } = useGetStoreDataQuery("raw-material", { skip: !token });
  const { data: boughtOuts = [], isLoading: loadingBo } = useGetStoreDataQuery("bought-out", { skip: !token });
  const { data: consumables = [], isLoading: loadingCons } = useGetStoreDataQuery("consumable-item", { skip: !token });
  const { data: categories = [] } = useGetStoreDataQuery("category", { skip: !token });
  const { data: vendors = [] } = useGetStoreDataQuery("vendor", { skip: !token || !showModal });

  const [createStoreRecord] = useCreateStoreRecordMutation();
  const [updateStoreRecord] = useUpdateStoreRecordMutation();
  const [deleteStoreRecord] = useDeleteStoreRecordMutation();

  const loading = loadingPriceLists && loadingRm && loadingBo && loadingCons;

  const showFeedback = (type: 'success' | 'error', message: string) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4000);
  };

  if (loading) return <LoadingSpinner />;

  return (
    <div className="w-full flex-1 flex flex-col min-h-0 gap-3 overflow-hidden">
      {/* Visual Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-xs border animate-in fade-in duration-150 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
              : 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline hover:opacity-80 cursor-pointer ml-3"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Segmented Table with 3-Way Category Filtering */}
      <VendorPriceListTable
        vendorPriceLists={vendorPriceLists || []}
        rawMaterials={rawMaterials || []}
        boughtOuts={boughtOuts || []}
        consumables={consumables || []}
        categories={categories || []}
        onAddPriceSheet={() => { setEditingItem(null); setShowModal(true); }}
        onEdit={(item) => { setEditingItem(item); setShowModal(true); }}
        onDelete={async (id) => {
          const confirmed = await showDestructiveConfirm({
            title: "Delete Price Configuration",
            text: "Are you sure you want to delete this vendor price list configuration? This action cannot be undone.",
            confirmButtonText: "Yes, Delete"
          });
          if (confirmed) {
            try {
              await deleteStoreRecord({ tab: "vendor-price-list", id }).unwrap();
              showSuccessToast('Price configuration deleted successfully.');
              showFeedback('success', 'Price configuration deleted successfully.');
              refetchPriceLists();
            } catch (err: any) {
              const errorMsg = err?.data?.message || err?.message || 'Failed to delete price configuration.';
              showFeedback('error', errorMsg);
              await showErrorDialog('Delete Failed', errorMsg);
            }
          }
        }}
      />

      {/* Price List Modal */}
      {showModal && (
        <VendorPriceListModal
          isOpen={showModal}
          vendorPriceLists={vendorPriceLists}
          rawMaterials={rawMaterials}
          boughtOuts={boughtOuts}
          consumables={consumables}
          vendors={vendors}
          onClose={() => { setShowModal(false); setEditingItem(null); }}
          onSubmit={async (formData) => {
            try {
              if (editingItem && editingItem._id) {
                await updateStoreRecord({ tab: "vendor-price-list", id: editingItem._id, body: formData }).unwrap();
              } else {
                await createStoreRecord({ tab: "vendor-price-list", body: formData }).unwrap();
              }
              setShowModal(false);
              setEditingItem(null);
              showFeedback('success', 'Price list configuration saved successfully!');
              refetchPriceLists();
            } catch (err) {
              // Re-throw so the modal catches it, displays the error message, and does NOT close silently
              throw err;
            }
          }}
          initialData={editingItem}
        />
      )}
    </div>
  );
}
