import type { Metadata } from 'next';
import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { periodLocks } from '@/modules/finance/schema';
import { cashSessions, tills } from '@/modules/sales/schema';
import { olderMonthsWithPostings } from '@/modules/finance/periods';
import { closePeriodAction, reopenPeriodAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Closing months') };
}
const TET_MONTHS = ['Janeiru', 'Fevereiru', 'Marsu', 'Abríl', 'Maiu', 'Juñu', 'Jullu', 'Agostu', 'Setembru', 'Outubru', 'Novembru', 'Dezembru'];

export default async function PeriodsPage({ searchParams }: { searchParams: Promise<Awaited<FlashParams> & { confirm?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'period.close')) return <NotAllowed />;
  const now = new Date(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date()));
  // 13 months covers every date an entry may take (a year back), and older months that still hold postings are
  // listed too, so any month with money in it can be closed (QA loop 2026-12-03, L1 F-1)
  const recent = Array.from({ length: 13 }, (_, i) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  const [rows, older] = await withOrg(async (tx) => [await tx.select().from(periodLocks).orderBy(desc(periodLocks.period)), await olderMonthsWithPostings(tx, recent[recent.length - 1])] as const, s.actor.organisationId);
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const oldLocked = rows.filter((r) => r.period < recent[recent.length - 1]).map((r) => r.period);
  const months = [...recent, ...[...new Set([...older, ...oldLocked])].sort().reverse()];
  const owner = s.actor.roles.some((r) => r.role === 'owner');
  const tr = await staffTr();
  const label = (p: string) => tr.lang === 'tet' ? `${TET_MONTHS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}` : new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-AU', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  // Closing a month is one click that only the Owner can undo, so it asks first and lists the till sessions opened
  // in or before that month that are still open (QA loop 2026-12-03, B5-9)
  const sp = await searchParams;
  const confirm = sp.confirm && months.includes(sp.confirm) && byPeriod.get(sp.confirm)?.status !== 'closed' ? sp.confirm : null;
  const openSessions = confirm ? await withOrg(async (tx) => {
    const [y, m] = confirm.split('-').map(Number);
    const end = new Date(`${new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7)}-01T00:00:00+09:00`); // the next month's start in Dili
    return tx.select({ number: cashSessions.number, till: tills.name, openedAt: cashSessions.openedAt }).from(cashSessions).innerJoin(tills, eq(tills.id, cashSessions.tillId))
      .where(and(eq(cashSessions.status, 'open'), eq(cashSessions.training, false), lt(cashSessions.openedAt, end))).orderBy(asc(cashSessions.openedAt));
  }, s.actor.organisationId) : [];

  return (
    <>
      <h1>{tr('Closing months')}</h1>
      <p className="adm-muted">{tr('Once a month is closed, nothing dated in it can be added or changed: sales, payments, cash and stock. A sale a till made offline in a closed month posts today instead, flagged. Corrections go in the current month.')}</p>
      <Flash ok={sp.ok} error={sp.error} />
      {confirm && (
        <div className="adm-card">
          <h2>{tr('Close {month}?', { month: label(confirm) })}</h2>
          <p>{tr('Only the Owner can reopen a closed month.')}</p>
          {openSessions.length ? (
            <>
              <p className="adm-sub">{tr('These till sessions opened in or before this month are still open. Close them at the till first, or close the month anyway.')}</p>
              <ul>{openSessions.map((o) => <li key={o.number}>{o.number} · {o.till} · {fmtDate(o.openedAt, tr.lang)}</li>)}</ul>
            </>
          ) : <p className="adm-sub">{tr('No till sessions from this month are still open.')}</p>}
          <div className="adm-row">
            <form action={closePeriodAction}><input type="hidden" name="period" value={confirm} /><button className="adm-btn">{tr('Close {month}', { month: label(confirm) })}</button></form>
            <a className="adm-btn ghost" href="/staff/finance/periods">{tr('Cancel')}</a>
          </div>
        </div>
      )}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Month')}</th><th>{tr('Status')}</th><th /></tr></thead>
          <tbody>
            {months.map((p) => {
              const r = byPeriod.get(p);
              const closed = r?.status === 'closed';
              return (
                <tr key={p} className="adm-mid">
                  <td>{label(p)}</td>
                  <td>{closed ? <><span className="adm-pill ok">{tr('Closed')}</span> <span className="adm-sub">{fmtDate(r!.closedAt, tr.lang)}</span></> : r?.status === 'reopened' ? <><span className="adm-pill warn">{tr('Reopened')}</span> <span className="adm-sub">{r.reopenReason}</span></> : <span className="adm-pill">{tr('Open')}</span>}</td>
                  <td style={{ textAlign: 'right' }}>
                    {!closed && <a className="adm-btn" href={`/staff/finance/periods?confirm=${p}`} aria-label={tr('Close {month}', { month: label(p) })}>{tr('Close month')}</a>}
                    {closed && owner && (
                      <form action={reopenPeriodAction} className="adm-row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                        <input type="hidden" name="period" value={p} />
                        <input name="reason" placeholder={tr('Reason to reopen')} required style={{ width: 200 }} aria-label={tr('Reason to reopen')} />
                        <button className="adm-btn ghost">{tr('Reopen')}</button>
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
