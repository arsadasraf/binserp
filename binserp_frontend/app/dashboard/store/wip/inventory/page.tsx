import { redirect } from 'next/navigation';

export default function WipInventoryIndexPage() {
  redirect('/dashboard/store/wip/inventory/all');
}
