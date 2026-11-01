import type { Metadata } from 'next';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { isLang, translator } from '@/lib/i18n';
import { auditEvents } from '@/lib/audit/schema';
import { outbox } from '@/lib/outbox/schema';
import { devices, loginAttempts, staff, staffSessions } from '@/modules/identity/schema';
import { collections, products } from '@/modules/catalogue/schema';
import { fmtDate } from './data';

export const metadata: Metadata = { title: 'Dashboard' };

// M1 dashboard: platform health and what's set up. Each role's own work (approvals, sales, stock to
// receive...) joins this page as those modules arrive (spec: role dashboards, M3 onwards).
type Stat = { label: string; value: number; note?: string; href?: string; bad?: boolean };

export default async function Dashboard() {
  const s = await requireStaff();
  const t = translator(isLang(s.staff.language) ? s.staff.language : 'tet');
  const showAudit = can(s.actor, 'audit.view');
  const d = await withOrg(async (tx) => {
    const n = sql<number>`count(*)::int`;
    const one = async (q: Promise<{ n: number }[]>) => (await q)[0].n;
    return {
      staff: await one(tx.select({ n }).from(staff).where(eq(staff.status, 'active'))),
      no2fa: await one(tx.select({ n }).from(staff).where(and(eq(staff.status, 'active'), isNull(staff.totpEnabledAt)))),
      sessions: await one(tx.select({ n }).from(staffSessions).where(and(isNull(staffSessions.revokedAt), eq(staffSessions.twoFactorPassed, true), gt(staffSessions.lastSeenAt, sql`now() - interval '12 hours'`)))),
      failed: await one(tx.select({ n }).from(loginAttempts).where(and(eq(loginAttempts.success, false), gt(loginAttempts.createdAt, sql`now() - interval '24 hours'`)))),
      devices: await one(tx.select({ n }).from(devices).where(eq(devices.status, 'active'))),
      revoked: await one(tx.select({ n }).from(devices).where(eq(devices.status, 'revoked'))),
      products: await one(tx.select({ n }).from(products)),
      collections: await one(tx.select({ n }).from(collections)),
      waiting: await one(tx.select({ n }).from(outbox).where(sql`${outbox.status} in ('pending','processing')`)),
      dead: await one(tx.select({ n }).from(outbox).where(eq(outbox.status, 'dead'))),
      recent: showAudit ? await tx.select({ e: auditEvents, actor: staff.name }).from(auditEvents).leftJoin(staff, eq(staff.id, auditEvents.actorStaffId)).orderBy(desc(auditEvents.id)).limit(8) : [],
    };
  }, s.actor.organisationId);

  const ifCan = (p: Parameters<typeof can>[1], href: string) => (can(s.actor, p) ? href : undefined);
  const sections: { label: string; stats: Stat[] }[] = [
    {
      label: t('dash.people'),
      stats: [
        { label: 'Active staff', value: d.staff, note: d.no2fa ? `${d.no2fa} yet to set up two-factor` : 'All have two-factor on', href: ifCan('staff.manage', '/admin/staff') },
        { label: 'Signed in now', value: d.sessions, note: 'Active in the last 12 hours' },
        { label: 'Failed sign-ins', value: d.failed, note: 'Last 24 hours', href: ifCan('audit.view', '/admin/audit?action=auth.'), bad: d.failed >= 10 },
      ],
    },
    {
      label: t('dash.system'),
      stats: [
        { label: 'Registered devices', value: d.devices, note: d.revoked ? `${d.revoked} revoked` : 'Tills, tablets and computers', href: ifCan('device.manage', '/admin/devices') },
        { label: 'Products', value: d.products, note: `${d.collections.toLocaleString()} collections` },
        { label: 'Messages waiting to send', value: d.waiting, note: 'Email, WhatsApp and push' },
        { label: 'Messages that failed', value: d.dead, note: 'After every retry', bad: d.dead > 0 },
      ],
    },
  ];

  return (
    <>
      <div className="adm-welcome">
        <h1>{t('dash.welcome')}, {s.staff.name.split(' ')[0]}</h1>
        <p>{t('dash.subtitle')}</p>
      </div>

      {sections.map((sec) => (
        <section key={sec.label} className="adm-section">
          <h2 className="adm-section-label">{sec.label}</h2>
          <div className="adm-stats">
            {sec.stats.map((st) => {
              const body = (
                <>
                  <span>{st.label}</span>
                  <b>{st.value.toLocaleString()}</b>
                  {st.note && <small>{st.note}</small>}
                </>
              );
              const cls = `adm-stat-card${st.bad ? ' bad' : ''}`;
              return st.href ? <a key={st.label} href={st.href} className={cls}>{body}</a> : <div key={st.label} className={cls}>{body}</div>;
            })}
          </div>
        </section>
      ))}

      {showAudit && (
        <section className="adm-section">
          <div className="adm-between" style={{ marginBottom: 14 }}>
            <h2 className="adm-section-label" style={{ margin: 0 }}>{t('dash.activity')}</h2>
            <a href="/admin/audit" className="adm-muted">Full audit log →</a>
          </div>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>When</th><th>Action</th><th>By</th><th>Entity</th></tr></thead>
              <tbody>
                {d.recent.map(({ e, actor }) => (
                  <tr key={e.id}>
                    <td>{fmtDate(e.createdAt)}</td>
                    <td><code>{e.action}</code></td>
                    <td>{actor ?? '—'}</td>
                    <td>{e.entityType} {e.entityId}</td>
                  </tr>
                ))}
                {!d.recent.length && <tr><td colSpan={4} className="adm-muted">Nothing yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
