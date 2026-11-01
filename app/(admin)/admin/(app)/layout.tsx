import { headers } from 'next/headers';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { ROLE_NAMES } from '@/lib/permissions/matrix';
import { isLang, translator, type Key } from '@/lib/i18n';
import type { Permission } from '@/lib/permissions/matrix';
import { signOutAction } from '../auth-actions';
import { switchLanguageAction } from './actions';

// Every page under here needs a fully signed-in staff member. The menu only shows what the role can use;
// each page and action still checks the permission itself on the server.
const NAV: { href: string; key: Key; permission?: Permission }[] = [
  { href: '/admin', key: 'nav.dashboard' },
  { href: '/admin/staff', key: 'nav.staff', permission: 'staff.manage' },
  { href: '/admin/roles', key: 'nav.roles' },
  { href: '/admin/devices', key: 'nav.devices', permission: 'device.manage' },
  { href: '/admin/settings', key: 'nav.settings', permission: 'settings.manage' },
  { href: '/admin/audit', key: 'nav.audit', permission: 'audit.view' },
];

export default async function AdminAppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  const lang = isLang(s.staff.language) ? s.staff.language : 'tet';
  const t = translator(lang);
  const path = (await headers()).get('x-pathname') ?? '/admin';
  const current = (href: string) => (href === '/admin' ? path === '/admin' : path.startsWith(href));
  const roleNames = [...new Set(s.actor.roles.map((r) => ROLE_NAMES[r.role]?.[lang === 'tet' ? 'tet' : 'en'] ?? r.role))];

  return (
    <div className="adm-shell">
      <nav className="adm-side" aria-label="Back office">
        <div className="adm-brand">Mr. Loriku <span>back office</span></div>
        {NAV.filter((n) => !n.permission || can(s.actor, n.permission)).map((n) => (
          <a key={n.href} href={n.href} aria-current={current(n.href) ? 'page' : undefined}>
            {t(n.key)}
          </a>
        ))}
        <a href="/" target="_blank" rel="noopener">{t('nav.website')} ↗</a>
        <div className="adm-foot">
          <div style={{ color: '#fff', fontWeight: 600 }}>{s.staff.name}</div>
          <div>{s.staff.code} · {roleNames.join(', ') || 'No role'}</div>
          <form action={switchLanguageAction}>
            <input type="hidden" name="lang" value={lang === 'tet' ? 'en' : 'tet'} />
            <input type="hidden" name="back" value={path} />
            <button>{t('lang.switch')}</button>
          </form>
          <form action={signOutAction}>
            <button>{t('auth.sign_out')} →</button>
          </form>
        </div>
      </nav>
      <main className="adm-main">{children}</main>
    </div>
  );
}
