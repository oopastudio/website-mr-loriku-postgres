import { headers } from 'next/headers';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { ROLE_NAMES } from '@/lib/permissions/matrix';
import { isLang, translator, type Key } from '@/lib/i18n';
import type { Permission } from '@/lib/permissions/matrix';
import { signOutAction } from '../auth-actions';
import { switchLanguageAction } from './actions';
import { Shell, type IconName, type NavGroup, type NavItem } from './Shell';

// Every page under here needs a fully signed-in staff member. The menu only shows what the role can use;
// each page and action still checks the permission itself on the server.
type Entry = { href: string; key: Key; icon: IconName; permission?: Permission };
const GROUPS: { key: Key | null; items: Entry[] }[] = [
  { key: null, items: [{ href: '/admin', key: 'nav.dashboard', icon: 'dashboard' }] },
  {
    key: 'nav.group.catalogue',
    items: [
      { href: '/admin/products', key: 'nav.products', icon: 'products', permission: 'product.view' },
      { href: '/admin/categories', key: 'nav.categories', icon: 'categories', permission: 'product.view' },
    ],
  },
  {
    key: 'nav.group.inventory',
    items: [
      { href: '/admin/inventory', key: 'nav.stock', icon: 'stock', permission: 'stock.view' },
      { href: '/admin/inventory/counts', key: 'nav.counts', icon: 'counts', permission: 'stock.view' },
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
const BOTTOM: Entry[] = [{ href: '/admin/settings', key: 'nav.settings', icon: 'settings', permission: 'settings.manage' }];

export default async function AdminAppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  const lang = isLang(s.staff.language) ? s.staff.language : 'tet';
  const t = translator(lang);
  const path = (await headers()).get('x-pathname') ?? '/admin';
  const allowed = (e: Entry) => !e.permission || can(s.actor, e.permission);
  const toItem = (e: Entry): NavItem => ({ href: e.href, label: t(e.key), icon: e.icon });
  const groups: NavGroup[] = GROUPS.map((g) => ({ label: g.key ? t(g.key) : null, items: g.items.filter(allowed).map(toItem) })).filter((g) => g.items.length);
  const roleNames = [...new Set(s.actor.roles.map((r) => ROLE_NAMES[r.role]?.[lang] ?? r.role))];
  const initials = s.staff.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  return (
    <Shell
      groups={groups}
      bottom={BOTTOM.filter(allowed).map(toItem)}
      path={path}
      user={{ name: s.staff.name, initials, role: roleNames.join(', ') || s.staff.code }}
      labels={{ website: t('nav.website'), signOut: t('auth.sign_out'), language: t('lang.switch_long'), menu: t('nav.menu'), collapse: t('nav.collapse') }}
      nextLang={lang === 'tet' ? 'en' : 'tet'}
      signOut={signOutAction}
      switchLanguage={switchLanguageAction}
    >
      {children}
    </Shell>
  );
}
