"use client";

import { getSessionAuthFlag } from "@/src/lib/session";
import React, { useState, useMemo } from 'react';
import BillingTable from "../../components/tables/BillingTable";
import BillingModal from "../../components/modals/BillingModal";
import {
  useGetStoreDataQuery,
  useCreateStoreRecordMutation,
  useUpdateStoreRecordMutation,
  useDeleteStoreRecordMutation,
} from "@/src/store/services/storeService";
import { showSuccessToast } from "@/src/features/store/utils/storeDialogHelper";
import LoadingSpinner from "@/src/components/LoadingSpinner";
import Swal from "sweetalert2";

export default function SalesBillingPage() {
  const token = typeof window !== "undefined" ? getSessionAuthFlag() || "" : "";
  const [showModal, setShowModal] = useState(false);
  const [editingBilling, setEditingBilling] = useState<any>(null);

  // Targeted lightweight queries: only 2 API calls on initial page load instead of 23 via useStoreData
  const { data: billsRaw, isLoading: billsLoading, refetch: refetchBills } = useGetStoreDataQuery("billing", { skip: !token });
  const { data: companyInfo } = useGetStoreDataQuery("company-info", { skip: !token });

  // Lazy master queries: only fetched when the Create / Edit Invoice modal is opened
  const { data: customersRaw } = useGetStoreDataQuery("customer", { skip: !token || !showModal });
  const { data: fgItemsRaw } = useGetStoreDataQuery("fg-item", { skip: !token || !showModal });

  const [createRecord] = useCreateStoreRecordMutation();
  const [updateRecord] = useUpdateStoreRecordMutation();
  const [deleteRecord] = useDeleteStoreRecordMutation();

  const bills = useMemo(() => (Array.isArray(billsRaw) ? billsRaw : []), [billsRaw]);
  const customers = useMemo(() => (Array.isArray(customersRaw) ? customersRaw : []), [customersRaw]);
  const fgItems = useMemo(() => (Array.isArray(fgItemsRaw) ? fgItemsRaw : []), [fgItemsRaw]);

  const handleDeleteInvoice = async (id: string) => {
    try {
      await deleteRecord({ tab: "billing" as any, id }).unwrap();
      showSuccessToast("Tax Invoice deleted successfully");
      refetchBills();
    } catch (err: any) {
      const errorMsg = err?.data?.message || err?.message || "Failed to delete Tax Invoice";
      Swal.fire({
        icon: "error",
        title: "Cannot Delete Tax Invoice",
        text: errorMsg,
        confirmButtonColor: "#4f46e5"
      });
    }
  };

  if (billsLoading) return <LoadingSpinner />;

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-hidden">
      <BillingTable
        data={bills}
        companyInfo={companyInfo}
        onAddBill={() => { setEditingBilling(null); setShowModal(true); }}
        addLabel="Create Invoice"
        onEdit={(b) => { setEditingBilling(b); setShowModal(true); }}
        onDelete={handleDeleteInvoice}
      />

      {showModal && (
        <BillingModal
          isOpen={showModal}
          loading={billsLoading}
          customers={customers}
          fgItems={fgItems}
          inHouseItems={fgItems}
          companyInfo={companyInfo}
          onClose={() => { setShowModal(false); setEditingBilling(null); }}
          onSubmit={async (formData) => {
            try {
              if (editingBilling) {
                await updateRecord({ tab: "billing" as any, id: editingBilling._id, body: formData }).unwrap();
                showSuccessToast("Tax Invoice updated successfully");
              } else {
                await createRecord({ tab: "billing" as any, body: formData }).unwrap();
                showSuccessToast("Tax Invoice created successfully");
              }
              setShowModal(false);
              setEditingBilling(null);
              refetchBills();
              return { ok: true };
            } catch (error: any) {
              const rawMsg = error?.data?.message || error?.response?.data?.message || error?.error || error?.message || (typeof error === 'string' ? error : "Failed to save Tax Invoice.");
              const errorMsg = typeof rawMsg === 'string' ? rawMsg : JSON.stringify(rawMsg);
              console.warn("Tax Invoice validation/save error:", errorMsg);
              Swal.fire({
                icon: "error",
                title: "Cannot Save Tax Invoice",
                text: errorMsg,
                confirmButtonColor: "#4f46e5"
              });
              return { error: errorMsg };
            }
          }}
          initialData={editingBilling}
          isEditing={Boolean(editingBilling)}
        />
      )}
    </div>
  );
}
