import type { Metadata } from 'next';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { auditEvents } from '@/lib/audit/schema';
import { outbox } from '@/lib/outbox/schema';
import { devices, staff, staffSessions } from '@/modules/identity/schema';
import { products } from '@/modules/catalogue/schema';

export const metadata: Metadata = { title: 'Dashboard' };

// M1 dashboard: platform health and what's set up. Each role's own work (approvals, sales, stock to
// receive...) joins this page as those modules arrive (spec: role dashboards, M3 onwards).
export default async function Dashboard() {
  const s = await requireStaff();
  const showAudit = can(s.actor, 'audit.view');
  const data = await withOrg(async (tx) => {
    const count = async (q: Promise<{ n: number }[]>) => (await q)[0].n;
    const n = sql<number>`count(*)::int`;
    return {
      staff: await count(tx.select({ n }).from(staff).where(eq(staff.status, 'active'))),
      sessions: await count(tx.select({ n }).from(staffSessions).where(and(isNull(staffSessions.revokedAt), eq(staffSessions.twoFactorPassed, true), gt(staffSessions.lastSeenAt, sql`now() - interval '12 hours'`)))),
      devices: await count(tx.select({ n }).from(devices).where(eq(devices.status, 'active'))),
      products: await count(tx.select({ n }).from(products)),
      outboxPending: await count(tx.select({ n }).from(outbox).where(sql`${outbox.status} in ('pending','processing')`)),
      outboxDead: await count(tx.select({ n }).from(outbox).where(eq(outbox.status, 'dead'))),
      recent: showAudit ? await tx.select().from(auditEvents).orderBy(desc(auditEvents.id)).limit(8) : [],
    };
  }, s.actor.organisationId);

  const stats: [string, number][] = [
    ['Active staff', data.staff],
    ['Signed in now', data.sessions],
    ['Registered devices', data.devices],
    ['Products', data.products],
    ['Messages waiting to send', data.outboxPending],
    ['Messages that failed', data.outboxDead],
  ];

  return (
    <>
      <h1>Hello, {s.staff.name.split(' ')[0]}</h1>
      <div className="adm-grid">
        {stats.map(([label, value]) => (
          <div key={label} className="adm-card adm-stat">
            <b>{value.toLocaleString()}</b>
            <span>{label}</span>
          </div>
        ))}
      </div>
      {showAudit && (
        <>
          <h2>Recent activity</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>When</th><th>Action</th><th>Actor</th><th>Entity</th></tr></thead>
              <tbody>
                {data.recent.map((e) => (
                  <tr key={e.id}>
                    <td>{e.createdAt.toLocaleString('en-AU', { timeZone: 'Asia/Dili' })}</td>
                    <td><code>{e.action}</code></td>
                    <td>{e.actorStaffId ?? '—'}</td>
                    <td>{e.entityType} {e.entityId}</td>
                  </tr>
                ))}
                {!data.recent.length && <tr><td colSpan={4} className="adm-muted">Nothing yet.</td></tr>}
              </tbody>
            </table>
          </div>
          <p><a href="/admin/audit">Full audit log →</a></p>
        </>
      )}
    </>
  );
}
