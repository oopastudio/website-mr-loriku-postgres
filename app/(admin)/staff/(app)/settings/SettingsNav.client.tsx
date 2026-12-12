'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { Building2, Coins, FileText, Landmark, MapPin, Package, Receipt, ShieldCheck, ShoppingBag, Store, Truck, Warehouse } from 'lucide-react';
import type { SettingsIcon } from './sections';

const ICONS: Record<SettingsIcon, typeof Store> = {
  store: Store, till: Receipt, approvals: ShieldCheck, orders: ShoppingBag, purchasing: Package, finance: Landmark,
  documents: FileText, locations: MapPin, currencies: Coins, delivery: Truck, warehouse: Warehouse,
};

/** The settings list on the left, Shopify-style: one row per settings page, the open one marked. */
export function SettingsNav({ items, label }: { items: { href: string; title: string; icon: SettingsIcon }[]; label: string }) {
  const path = usePathname();
  const list = useRef<HTMLUListElement>(null);
  // On a phone the list is one sideways row: bring the open page into view
  useEffect(() => {
    const ul = list.current;
    const on = ul?.querySelector<HTMLElement>('[aria-current]');
    if (ul && on && ul.scrollWidth > ul.clientWidth) ul.scrollLeft = on.offsetLeft - (ul.clientWidth - on.offsetWidth) / 2;
  }, [path]);
  return (
    <nav className="adm-set-nav" aria-label={label}>
      <p className="adm-set-nav-title"><Building2 size={20} strokeWidth={2} aria-hidden />{label}</p>
      <ul ref={list}>
        {items.map((n) => {
          const Icon = ICONS[n.icon];
          const on = path === n.href || path.startsWith(`${n.href}/`);
          return (
            <li key={n.href}>
              <a href={n.href} aria-current={on ? 'page' : undefined}><Icon size={20} strokeWidth={2} aria-hidden /><span>{n.title}</span></a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
