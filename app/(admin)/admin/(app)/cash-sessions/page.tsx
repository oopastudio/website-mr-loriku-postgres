import type { Metadata } from 'next';
import { desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { cashSessions, tills } from '@/modules/sales/schema';
import { NotAllowed } from '../NotAllowed';
import { fmtDate } from '../data';

export const metadata: Metadata = { title: 'Cash sessions' };
const money = (c: number | null) => (c == null ? '—' : `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`);

export default async function CashSessionsPage() {
  const s = await requireStaff();
  if (!can(s.actor, 'cash.session.view_history')) return <NotAllowed />;
  const rows = await withOrg((tx) => tx.select({ c: cashSessions, by: staff.name, till: tills.code }).from(cashSessions).leftJoin(staff, eq(staff.id, cashSessions.openedBy)).leftJoin(tills, eq(tills.id, cashSessions.tillId))
    .where(eq(cashSessions.training, false)).orderBy(desc(cashSessions.openedAt)).limit(100), s.actor.organisationId);
  return (
    <>
      <h1>Cash sessions</h1>
      <p className="adm-muted">Each session opens with a counted float and closes with a blind count. Differences above the threshold need a note and alert the Owner, Managers and Accountant.</p>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Session</th><th>Till</th><th>Opened</th><th>Closed</th><th className="adm-num">Float</th><th className="adm-num">Expected</th><th className="adm-num">Counted</th><th className="adm-num">Difference</th></tr></thead>
          <tbody>
            {rows.map(({ c, by, till }) => (
              <tr key={c.id}>
                <td><a href={`/admin/cash-sessions/${c.id}`}>{c.number}</a></td><td>{till}</td>
                <td>{fmtDate(c.openedAt)}<div className="adm-sub">{by}</div></td>
                <td>{c.status === 'open' ? <span className="adm-pill warn">open</span> : fmtDate(c.closedAt)}</td>
                <td className="adm-num">{money(c.openingFloatCents)}</td><td className="adm-num">{money(c.expectedCents)}</td><td className="adm-num">{money(c.countedCents)}</td>
                <td className={`adm-num ${(c.discrepancyCents ?? 0) < 0 ? 'adm-neg' : (c.discrepancyCents ?? 0) > 0 ? 'adm-pos' : ''}`}>{money(c.discrepancyCents)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="adm-muted">No sessions yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
