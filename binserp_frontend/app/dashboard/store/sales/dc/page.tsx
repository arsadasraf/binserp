"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo } from 'react';
import DCTable from "../../components/tables/DCTable";
import DCModal from "../../components/modals/DCModal";
import {
  useGetStoreDataQuery,
  useCreateStoreRecordMutation,
  useUpdateStoreRecordMutation,
  useDeleteStoreRecordMutation,
} from "@/src/store/services/storeService";
import { showSuccessToast } from "@/src/features/store/utils/storeDialogHelper";
import LoadingSpinner from "@/src/components/LoadingSpinner";
import Swal from "sweetalert2";

export default function SalesDCPage() {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";
  const [showModal, setShowModal] = useState(false);
  const [editingDC, setEditingDC] = useState<any>(null);

  // Targeted lightweight queries: only 2 API calls on initial page load instead of 23 via useStoreData
  const { data: dcRaw, isLoading: dcLoading, refetch: refetchDCs } = useGetStoreDataQuery("dc", { skip: !token });
  const { data: companyInfo } = useGetStoreDataQuery("company-info", { skip: !token });

  // Lazy master queries: only fetched when the Create / Edit DC modal is opened
  const { data: customersRaw } = useGetStoreDataQuery("customer", { skip: !token || !showModal });
  const { data: fgItemsRaw } = useGetStoreDataQuery("fg-item", { skip: !token || !showModal });

  const [createRecord] = useCreateStoreRecordMutation();
  const [updateRecord] = useUpdateStoreRecordMutation();
  const [deleteRecord] = useDeleteStoreRecordMutation();

  const dcList = useMemo(() => (Array.isArray(dcRaw) ? dcRaw : []), [dcRaw]);
  const customers = useMemo(() => (Array.isArray(customersRaw) ? customersRaw : []), [customersRaw]);
  const fgItems = useMemo(() => (Array.isArray(fgItemsRaw) ? fgItemsRaw : []), [fgItemsRaw]);

  const handleDeleteDC = async (id: string) => {
    try {
      await deleteRecord({ tab: "dc" as any, id }).unwrap();
      showSuccessToast("Delivery Challan deleted successfully");
      refetchDCs();
    } catch (err: any) {
      const errorMsg = err?.data?.message || err?.message || "Failed to delete Delivery Challan";
      Swal.fire({
        icon: "error",
        title: "Cannot Delete Delivery Challan",
        text: errorMsg,
        confirmButtonColor: "#4f46e5"
      });
    }
  };

  if (dcLoading) return <LoadingSpinner />;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      <DCTable
        data={dcList}
        companyInfo={companyInfo}
        onCreateDC={() => { setEditingDC(null); setShowModal(true); }}
        onEdit={(dc) => { setEditingDC(dc); setShowModal(true); }}
        onDelete={handleDeleteDC}
      />

      {showModal && (
        <DCModal
          isOpen={showModal}
          isEditing={!!editingDC}
          loading={dcLoading}
          customers={customers}
          inHouseItems={fgItems}
          fgItems={fgItems}
          companyInfo={companyInfo}
          onClose={() => { setShowModal(false); setEditingDC(null); }}
          onSubmit={async (formData) => {
            try {
              if (editingDC) {
                await updateRecord({ tab: "dc" as any, id: editingDC._id, body: formData }).unwrap();
                showSuccessToast("Delivery Challan updated successfully");
              } else {
                await createRecord({ tab: "dc" as any, body: formData }).unwrap();
                showSuccessToast("Delivery Challan created successfully");
              }
              setShowModal(false);
              setEditingDC(null);
              refetchDCs();
              return { ok: true };
            } catch (error: any) {
              const rawMsg = error?.data?.message || error?.response?.data?.message || error?.error || error?.message || "Failed to save Delivery Challan. Please verify server connection.";
              const errorMsg = typeof rawMsg === 'string' ? rawMsg : JSON.stringify(rawMsg);
              console.warn("Delivery Challan validation/save error:", errorMsg);
              Swal.fire({
                icon: "error",
                title: "Cannot Save Delivery Challan",
                text: errorMsg,
                confirmButtonColor: "#4f46e5"
              });
              return { error: errorMsg };
            }
          }}
          initialData={editingDC}
        />
      )}
    </div>
  );
}
