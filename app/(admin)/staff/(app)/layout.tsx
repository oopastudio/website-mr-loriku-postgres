import { cookies, headers } from 'next/headers';
import { requireStaff } from '@/lib/auth/staff';
import { can, type Actor } from '@/lib/permissions';
import { ROLE_NAMES } from '@/lib/permissions/matrix';
import { translator, type Key } from '@/lib/i18n';
import { trFor } from '@/lib/i18n/tr';
import type { Permission } from '@/lib/permissions/matrix';
import { signOutAction } from '../auth-actions';
import { canAccounts, canBills, canCounts, canDockets, canInsights, canReorder, canReplenishment, canRoles, canTransfers } from './access';
import { canPurchasing } from './purchasing/data';
import { Shell, type IconName, type NavItem, type NavSection } from './Shell';
import { rowsOf, withOrg } from '@/lib/db/client';
import { decidable, poApprovalLimit, unreadCount } from '@/modules/approvals/service';
import { sql } from 'drizzle-orm';

// Every page under here needs a fully signed-in staff member. The menu only shows what the role can use;
// each page and action still checks the permission itself on the server.
// `open` is for pages whose access is more than one permission (./access.ts); the page checks the same function.
type Entry = { href: string; key: Key; icon: IconName; permission?: Permission; open?: (a: Actor) => boolean; badge?: 'approvals' | 'notifications' };
// Sections like Shopify's sidebar: one top-level link per section (its first page this role may open), and the
// section's other pages listed under it while you are in that section. A section without a key is a single page.
const SECTIONS: { key: Key | null; icon: IconName; items: Entry[] }[] = [
  { key: null, icon: 'dashboard', items: [{ href: '/staff', key: 'nav.dashboard', icon: 'dashboard' }] },
  { key: null, icon: 'approvals', items: [{ href: '/staff/approvals', key: 'nav.approvals', icon: 'approvals', badge: 'approvals' }] },
  {
    key: 'nav.sec.orders',
    icon: 'orders',
    items: [
      { href: '/staff/orders', key: 'nav.orders', icon: 'orders', permission: 'sale.create' },
      { href: '/staff/quotes', key: 'nav.quotes', icon: 'quotes', permission: 'quote.create' },
      { href: '/staff/dockets', key: 'nav.dockets', icon: 'dockets', open: canDockets },
      { href: '/staff/customer-returns', key: 'nav.customer_returns', icon: 'customerReturns', permission: 'return.create' },
      { href: '/staff/customisation', key: 'nav.customisation', icon: 'customisation', permission: 'customisation.view' },
      { href: '/staff/cash-sessions', key: 'nav.cash', icon: 'cash', permission: 'cash.session.view_history' },
    ],
  },
  {
    key: 'nav.sec.products',
    icon: 'products',
    items: [
      { href: '/staff/products', key: 'nav.products', icon: 'products', permission: 'product.view' },
      { href: '/staff/categories', key: 'nav.categories', icon: 'categories', permission: 'product.view' },
      { href: '/staff/inventory', key: 'nav.stock', icon: 'stock', permission: 'stock.view' },
      { href: '/staff/inventory/counts', key: 'nav.counts', icon: 'counts', open: canCounts },
      { href: '/staff/inventory/transfers', key: 'nav.transfers', icon: 'transfers', open: canTransfers },
      { href: '/staff/inventory/replenishment', key: 'nav.replenishment', icon: 'replenishment', open: canReplenishment },
      { href: '/staff/inventory/reorder', key: 'nav.reorder', icon: 'reorder', open: canReorder },
      { href: '/staff/inventory/ledger', key: 'nav.ledger', icon: 'ledger', permission: 'stock.view' },
      { href: '/staff/purchasing/orders', key: 'nav.purchase_orders', icon: 'purchaseOrders', permission: 'po.draft' },
      { href: '/staff/purchasing/suppliers', key: 'nav.suppliers', icon: 'suppliers', permission: 'supplier.manage' },
      { href: '/staff/purchasing/bills', key: 'nav.bills', icon: 'bills', open: canBills },
      { href: '/staff/purchasing/returns', key: 'nav.returns', icon: 'returns', open: canPurchasing },
      { href: '/staff/shipments', key: 'nav.shipments', icon: 'shipments', permission: 'shipment.manage' },
    ],
  },
  {
    key: 'nav.sec.customers',
    icon: 'customers',
    items: [
      { href: '/staff/accounts', key: 'nav.accounts', icon: 'accounts', open: canAccounts },
      { href: '/staff/tenders', key: 'nav.tenders', icon: 'tenders', permission: 'tender.manage' },
    ],
  },
  { key: 'nav.sec.discounts', icon: 'promotions', items: [{ href: '/staff/promotions', key: 'nav.promotions', icon: 'promotions', permission: 'promotion.manage' }, { href: '/staff/special-prices', key: 'nav.special_prices', icon: 'rates', permission: 'price.special.propose' }] },
  {
    key: 'nav.sec.analytics',
    icon: 'reports',
    items: [
      { href: '/staff/reports', key: 'nav.reports', icon: 'reports', permission: 'report.view' },
      { href: '/staff/insights', key: 'nav.insights', icon: 'insights', open: canInsights },
    ],
  },
  {
    key: 'nav.sec.finance',
    icon: 'bank',
    items: [
      { href: '/staff/finance/bank', key: 'nav.bank', icon: 'bank', permission: 'bank.match' },
      { href: '/staff/finance/rates', key: 'nav.rates', icon: 'rates', permission: 'cost.edit' },
      { href: '/staff/finance/periods', key: 'nav.periods', icon: 'periods', permission: 'period.close' },
      { href: '/staff/finance/export', key: 'nav.export', icon: 'export', permission: 'data.export' },
      { href: '/staff/finance/accounting', key: 'nav.accounting', icon: 'accounting', permission: 'accounting.sync' },
    ],
  },
  {
    key: 'nav.sec.staff',
    icon: 'staff',
    items: [
      { href: '/staff/staff', key: 'nav.staff', icon: 'staff', permission: 'staff.manage' },
      { href: '/staff/roles', key: 'nav.roles', icon: 'roles', open: canRoles },
      { href: '/staff/devices', key: 'nav.devices', icon: 'devices', permission: 'device.manage' },
      { href: '/staff/audit', key: 'nav.audit', icon: 'audit', permission: 'audit.view' },
    ],
  },
];
const BOTTOM: Entry[] = [
  { href: '/staff/settings/fulfilment', key: 'nav.fulfilment', icon: 'fulfilment', permission: 'settings.manage' },
  { href: '/staff/outbox', key: 'nav.outbox', icon: 'mail', permission: 'settings.manage' }, // (29 Nov test, M3)
  { href: '/staff/settings', key: 'nav.settings', icon: 'settings', permission: 'settings.manage' },
];

export default async function AdminAppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  const lang = 'en' as const; // English only (Han, 4 Dec 2026)
  const t = translator(lang);
  const tr = trFor(lang);
  const path = (await headers()).get('x-pathname') ?? '/staff';
  // Read on the server so a page loads with the sidebar already in the size the user left it
  const collapsed = (await cookies()).get('adm-collapsed')?.value === '1';
  // Pages open to more roles than their menu permission: purchase orders also for approvers and receivers
  const also: Record<string, Permission[]> = { '/staff/orders': ['report.view', 'order.pick_pack_dispatch'], '/staff/purchasing/orders': ['po.approve', 'po.receive', 'supplier.bill_pay'], '/staff/customisation': ['customisation.update_status'] };
  const allowed = (e: Entry) => (e.open ? e.open(s.actor) : !e.permission || can(s.actor, e.permission) || (also[e.href] ?? []).some((p) => can(s.actor, p)));
  const approver = s.actor.roles.some((r) => r.role === 'owner' || r.role === 'manager');
  const [unread, [{ pending }]] = await Promise.all([
    unreadCount(s.staff.id, s.actor.organisationId),
    // The badge counts what the Approvals page lists: requests, plus stock counts and purchase orders waiting
    approver ? withOrg(async (tx) => {
      const limit = await poApprovalLimit(tx, s.actor);
      return rowsOf<{ pending: number }>(await tx.execute(sql`select (select count(*) from approval_requests where status = 'pending' and ${decidable(s.actor)})
        + ${can(s.actor, 'stock.count.approve') ? sql`(select count(*) from stock_counts where status = 'submitted' and submitted_by <> ${s.staff.id})` : sql`0`}
        + ${limit != null ? sql`(select count(*) from purchase_orders where status = 'submitted' and created_by <> ${s.staff.id} and coalesce(est_usd_cents, 0) <= ${limit})` : sql`0`} as pending`));
    }, s.actor.organisationId) : Promise.resolve([{ pending: 0 }]),
  ]);
  const badges = { approvals: Number(pending), notifications: unread };
  const toItem = (e: Entry): NavItem => ({ href: e.href, label: t(e.key), icon: e.icon, badge: e.badge ? badges[e.badge] : undefined });
  const sections: NavSection[] = SECTIONS.flatMap((sec) => {
    const [head, ...rest] = sec.items.filter(allowed).map(toItem);
    // Without Accounts (Sales Staff) the Customers entry would open Tenders: it is called Tenders then (29 Nov test, low)
    const own = !(sec.key === 'nav.sec.customers' && head?.href !== '/staff/accounts');
    return head ? [{ ...head, label: sec.key && own ? t(sec.key) : head.label, icon: own ? sec.icon : head.icon, items: rest }] : [];
  });
  const roleNames = [...new Set(s.actor.roles.map((r) => ROLE_NAMES[r.role]?.[lang] ?? r.role))];
  const initials = s.staff.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <Shell
      sections={sections}
      bottom={BOTTOM.filter(allowed).map(toItem)}
      path={path}
      initialCollapsed={collapsed}
      user={{ name: s.staff.name, initials, role: roleNames.join(', ') || s.staff.code, unread }}
      labels={{ notifications: t('nav.notifications'), website: t('nav.website'), signOut: t('auth.sign_out'), language: t('lang.switch_long'), menu: t('nav.menu'), collapse: t('nav.collapse'), close: tr('Close'), nav: tr('Back office'), home: tr('Mr. Loriku back office'), newCount: tr('{n} new'), unreadCount: tr('{n} unread'), skip: tr('Skip to content'), signOutTitle: tr('Sign out?'), signOutBody: tr('You will need your password and code to sign back in.'), cancel: tr('Cancel') }}
      signOut={signOutAction}
    >
      {children}
    </Shell>
  );
}
