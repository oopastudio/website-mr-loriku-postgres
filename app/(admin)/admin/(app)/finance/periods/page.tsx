import type { Metadata } from 'next';
import { desc } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { periodLocks } from '@/modules/finance/schema';
import { closePeriodAction, reopenPeriodAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';

export const metadata: Metadata = { title: 'Closing months' };

export default async function PeriodsPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'period.close')) return <NotAllowed />;
  const rows = await withOrg((tx) => tx.select().from(periodLocks).orderBy(desc(periodLocks.period)), s.actor.organisationId);
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const now = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date()));
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  const owner = s.actor.roles.some((r) => r.role === 'owner');
  const label = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });

  return (
    <>
      <h1>Closing months</h1>
      <p className="adm-muted">Once a month is closed, nothing dated in it can be added or changed: sales, payments, cash and stock. A sale a till made offline in a closed month posts today instead, flagged. Corrections go in the current month.</p>
      <Flash {...await searchParams} />
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Month</th><th>Status</th><th /></tr></thead>
          <tbody>
            {months.map((p) => {
              const r = byPeriod.get(p);
              const closed = r?.status === 'closed';
              return (
                <tr key={p}>
                  <td>{label(p)}</td>
                  <td>{closed ? <><span className="adm-pill ok">Closed</span> <span className="adm-sub">{fmtDate(r!.closedAt)}</span></> : r?.status === 'reopened' ? <><span className="adm-pill warn">Reopened</span> <span className="adm-sub">{r.reopenReason}</span></> : <span className="adm-pill">Open</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {!closed && <form action={closePeriodAction} className="adm-inline"><input type="hidden" name="period" value={p} /><button className="adm-btn small">Close {label(p)}</button></form>}
                    {closed && owner && (
                      <form action={reopenPeriodAction} className="adm-row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <input type="hidden" name="period" value={p} />
                        <input name="reason" placeholder="Reason to reopen" required style={{ width: 200 }} aria-label="Reason to reopen" />
                        <button className="adm-btn ghost small">Reopen</button>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
