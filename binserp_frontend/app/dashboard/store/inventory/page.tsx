import { redirect } from 'next/navigation';

export default function InventoryPage() {
  redirect('/dashboard/store/inventory/all-stock');
}
