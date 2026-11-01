import { cookies, headers } from 'next/headers';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { ROLE_NAMES } from '@/lib/permissions/matrix';
import { isLang, translator, type Key } from '@/lib/i18n';
import type { Permission } from '@/lib/permissions/matrix';
import { signOutAction } from '../auth-actions';
import { switchLanguageAction } from './actions';
import { reportAccess } from './reports/access';
import { Shell, type IconName, type NavGroup, type NavItem } from './Shell';
import { withOrg } from '@/lib/db/client';
import { approvalRequests } from '@/modules/approvals/schema';
import { unreadCount } from '@/modules/approvals/service';
import { eq, sql } from 'drizzle-orm';

// Every page under here needs a fully signed-in staff member. The menu only shows what the role can use;
// each page and action still checks the permission itself on the server.
type Entry = { href: string; key: Key; icon: IconName; permission?: Permission; badge?: 'approvals' | 'notifications' };
const GROUPS: { key: Key | null; items: Entry[] }[] = [
  {
    key: null,
    items: [
      { href: '/admin', key: 'nav.dashboard', icon: 'dashboard' },
      { href: '/admin/approvals', key: 'nav.approvals', icon: 'approvals', badge: 'approvals' },
    ],
  },
  {
    key: 'nav.group.sales',
    items: [
      { href: '/admin/orders', key: 'nav.orders', icon: 'orders', permission: 'sale.create' },
      { href: '/admin/quotes', key: 'nav.quotes', icon: 'quotes', permission: 'quote.create' },
      { href: '/admin/dockets', key: 'nav.dockets', icon: 'dockets', permission: 'order.pick_pack_dispatch' },
      { href: '/admin/customer-returns', key: 'nav.customer_returns', icon: 'customerReturns', permission: 'return.create' },
      { href: '/admin/customisation', key: 'nav.customisation', icon: 'customisation', permission: 'customisation.view' },
      { href: '/admin/inbox', key: 'nav.inbox', icon: 'inbox', permission: 'inbox.reply' },
      { href: '/admin/promotions', key: 'nav.promotions', icon: 'promotions', permission: 'promotion.manage' },
      { href: '/admin/cash-sessions', key: 'nav.cash', icon: 'cash', permission: 'cash.session.view_history' },
    ],
  },
  {
    key: 'nav.group.projects',
    items: [
      { href: '/admin/tenders', key: 'nav.tenders', icon: 'tenders', permission: 'tender.manage' },
      { href: '/admin/shipments', key: 'nav.shipments', icon: 'shipments', permission: 'shipment.manage' },
    ],
  },
  {
    key: 'nav.group.finance',
    items: [
      { href: '/admin/reports', key: 'nav.reports', icon: 'reports', permission: 'report.view' },
      { href: '/admin/insights', key: 'nav.insights', icon: 'insights', permission: 'report.view' },
      { href: '/admin/accounts', key: 'nav.accounts', icon: 'accounts', permission: 'invoice.create' },
      { href: '/admin/schools', key: 'nav.schools', icon: 'schools', permission: 'school_storefront.manage' },
      { href: '/admin/finance/bank', key: 'nav.bank', icon: 'bank', permission: 'bank.match' },
      { href: '/admin/finance/rates', key: 'nav.rates', icon: 'rates', permission: 'cost.edit' },
      { href: '/admin/finance/periods', key: 'nav.periods', icon: 'periods', permission: 'period.close' },
      { href: '/admin/finance/export', key: 'nav.export', icon: 'export', permission: 'data.export' },
      { href: '/admin/settings/accounting', key: 'nav.accounting', icon: 'accounting', permission: 'accounting.sync' },
    ],
  },
  {
    key: 'nav.group.catalogue',
    items: [
      { href: '/admin/products', key: 'nav.products', icon: 'products', permission: 'product.view' },
      { href: '/admin/categories', key: 'nav.categories', icon: 'categories', permission: 'product.view' },
    ],
  },
  {
    key: 'nav.group.purchasing',
    items: [
      { href: '/admin/purchasing/orders', key: 'nav.purchase_orders', icon: 'purchaseOrders', permission: 'po.draft' },
      { href: '/admin/purchasing/suppliers', key: 'nav.suppliers', icon: 'suppliers', permission: 'supplier.manage' },
      { href: '/admin/purchasing/bills', key: 'nav.bills', icon: 'bills', permission: 'supplier.bill_pay' },
      { href: '/admin/purchasing/returns', key: 'nav.returns', icon: 'returns', permission: 'transfer.create' },
    ],
  },
  {
    key: 'nav.group.inventory',
    items: [
      { href: '/admin/inventory', key: 'nav.stock', icon: 'stock', permission: 'stock.view' },
      { href: '/admin/inventory/counts', key: 'nav.counts', icon: 'counts', permission: 'stock.view' },
      { href: '/admin/inventory/transfers', key: 'nav.transfers', icon: 'transfers', permission: 'stock.view' },
      { href: '/admin/inventory/replenishment', key: 'nav.replenishment', icon: 'replenishment', permission: 'stock.view' },
      { href: '/admin/inventory/reorder', key: 'nav.reorder', icon: 'reorder', permission: 'stock.view' },
      { href: '/admin/inventory/ledger', key: 'nav.ledger', icon: 'ledger', permission: 'stock.view' },
    ],
  },
  {
    key: 'nav.group.people',
    items: [
      { href: '/admin/staff', key: 'nav.staff', icon: 'staff', permission: 'staff.manage' },
      { href: '/admin/roles', key: 'nav.roles', icon: 'roles' },
    ],
  },
  {
    key: 'nav.group.system',
    items: [
      { href: '/admin/devices', key: 'nav.devices', icon: 'devices', permission: 'device.manage' },
      { href: '/admin/audit', key: 'nav.audit', icon: 'audit', permission: 'audit.view' },
    ],
  },
];
const BOTTOM: Entry[] = [
  { href: '/admin/settings/fulfilment', key: 'nav.fulfilment', icon: 'fulfilment', permission: 'settings.manage' },
  { href: '/admin/settings', key: 'nav.settings', icon: 'settings', permission: 'settings.manage' },
];

export default async function AdminAppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  const lang = isLang(s.staff.language) ? s.staff.language : 'tet';
  const t = translator(lang);
  const path = (await headers()).get('x-pathname') ?? '/admin';
  // Read on the server so a page loads with the sidebar already in the size the user left it
  const collapsed = (await cookies()).get('adm-collapsed')?.value === '1';
  // Pages open to more roles than their menu permission: purchase orders also for approvers and receivers
  const also: Record<string, Permission[]> = { '/admin/orders': ['report.view', 'order.pick_pack_dispatch'], '/admin/purchasing/orders': ['po.approve', 'po.receive', 'supplier.bill_pay'], '/admin/accounts': ['credit.manage', 'credit.release', 'account.approve'], '/admin/dockets': ['delivery.record'], '/admin/customisation': ['customisation.update_status'] };
  // Insights mixes sales, stock and profit: only for those who see both the product and the profit reports
  const full = reportAccess(s.actor).keys;
  const insightsOk = full.includes('profit') && full.includes('products');
  const allowed = (e: Entry) => (e.href !== '/admin/insights' || insightsOk) && (!e.permission || can(s.actor, e.permission) || (also[e.href] ?? []).some((p) => can(s.actor, p)));
  const approver = s.actor.roles.some((r) => r.role === 'owner' || r.role === 'manager');
  const [unread, [{ pending }]] = await Promise.all([
    unreadCount(s.staff.id, s.actor.organisationId),
    approver ? withOrg((tx) => tx.select({ pending: sql<number>`count(*)::int` }).from(approvalRequests).where(eq(approvalRequests.status, 'pending')), s.actor.organisationId) : Promise.resolve([{ pending: 0 }]),
  ]);
  const badges = { approvals: pending, notifications: unread };
  const toItem = (e: Entry): NavItem => ({ href: e.href, label: t(e.key), icon: e.icon, badge: e.badge ? badges[e.badge] : undefined });
  const groups: NavGroup[] = GROUPS.map((g) => ({ label: g.key ? t(g.key) : null, items: g.items.filter(allowed).map(toItem) })).filter((g) => g.items.length);
  const roleNames = [...new Set(s.actor.roles.map((r) => ROLE_NAMES[r.role]?.[lang] ?? r.role))];
  const initials = s.staff.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <Shell
      groups={groups}
      bottom={BOTTOM.filter(allowed).map(toItem)}
      path={path}
      initialCollapsed={collapsed}
      user={{ name: s.staff.name, initials, role: roleNames.join(', ') || s.staff.code, unread }}
      labels={{ notifications: t('nav.notifications'), website: t('nav.website'), signOut: t('auth.sign_out'), language: t('lang.switch_long'), menu: t('nav.menu'), collapse: t('nav.collapse') }}
      nextLang={lang === 'tet' ? 'en' : 'tet'}
      signOut={signOutAction}
      switchLanguage={switchLanguageAction}
    >
      {children}
    </Shell>
  );
}
