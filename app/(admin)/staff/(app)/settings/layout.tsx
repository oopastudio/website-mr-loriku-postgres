import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { staffTr } from '@/lib/i18n/server';
import { SETTINGS_PAGES, SETTINGS_SECTIONS } from './sections';
import { SettingsNav } from './SettingsNav.client';

// Every settings page sits beside the settings list, as in Shopify (Han, 9 Dec 2026)
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const s = await requireStaff();
  if (!can(s.actor, 'settings.manage')) return children;
  const tr = await staffTr();
  const items = [
    ...SETTINGS_SECTIONS.map((g) => ({ href: `/staff/settings/${g.id}`, title: tr.msg(g.title), icon: g.icon })),
    ...SETTINGS_PAGES.map((p) => ({ href: p.href, title: tr.msg(p.title), icon: p.icon })),
  ];
  return (
    <div className="adm-set">
      <SettingsNav items={items} label={tr('Settings')} />
      <div className="adm-set-main">{children}</div>
    </div>
  );
}
