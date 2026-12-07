"use client";

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutGrid, Layers, ShoppingCart, Boxes, Package, History } from 'lucide-react';

export default function WipInventoryLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  const subTabs = [
    { name: 'All WIP Inventory', href: '/dashboard/store/wip/inventory/all', icon: LayoutGrid },
    { name: 'Raw Materials (RM)', href: '/dashboard/store/wip/inventory/rm', icon: Layers },
    { name: 'Bought Out (BO)', href: '/dashboard/store/wip/inventory/bo', icon: ShoppingCart },
    { name: 'FG / Components', href: '/dashboard/store/wip/inventory/fg', icon: Boxes },
    { name: 'MRP WIP Inventory', href: '/dashboard/store/wip/inventory/mrp', icon: Package },
    { name: 'WIP Movement Ledger', href: '/dashboard/store/wip/inventory/ledger', icon: History },
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0 gap-3">
      {/* Sub-tab Navigation Bar */}
      <div className="shrink-0 sticky top-0 z-20 bg-slate-50/95 dark:bg-slate-950/95 backdrop-blur-md">
        <div className="flex overflow-x-auto max-w-full no-scrollbar bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-xs gap-1.5 scroll-smooth shrink-0 w-fit touch-pan-x">
          {subTabs.map((tab) => {
            const isActive = pathname === tab.href;
            const Icon = tab.icon;

            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={`flex items-center justify-center gap-2 px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 whitespace-nowrap shrink-0 active:scale-95 ${
                  isActive
                    ? 'bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm shadow-indigo-500/25'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon size={15} className={isActive ? "text-white" : "text-slate-500 dark:text-slate-400"} />
                <span>{tab.name}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {/* Main Page View */}
      <div className="flex-1 min-h-0 flex flex-col">
        {children}
      </div>
    </div>
  );
}
