import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { cashMovements, cashSessions, orders, payments, tills } from '@/modules/sales/schema';
import { expectedCash } from '@/modules/sales/service';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';

export const metadata: Metadata = { title: 'Cash session' };
const money = (c: number | null | undefined) => (c == null ? '—' : `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`);

export default async function CashSessionPage({ params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'cash.session.view_history')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ c: cashSessions, till: tills.code }).from(cashSessions).leftJoin(tills, eq(tills.id, cashSessions.tillId)).where(eq(cashSessions.id, id));
    if (!row) return null;
    return {
      ...row,
      byTender: await tx.select({ method: payments.method, n: sql<number>`sum(${payments.amountCents})::int` }).from(payments).where(eq(payments.cashSessionId, id)).groupBy(payments.method),
      sales: (await tx.select({ n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.cashSessionId, id)))[0].n,
      moves: await tx.select({ m: cashMovements, by: staff.name }).from(cashMovements).leftJoin(staff, eq(staff.id, cashMovements.staffId)).where(eq(cashMovements.cashSessionId, id)).orderBy(asc(cashMovements.createdAt)),
      expectedNow: row.c.status === 'open' ? await expectedCash(tx, id) : null,
    };
  }, s.actor.organisationId);
  if (!data) notFound();
  const c = data.c;
  return (
    <>
      <p><a href="/admin/cash-sessions">← Cash sessions</a></p>
      <h1>{c.number} <span className="adm-muted" style={{ fontWeight: 400 }}>{data.till}</span></h1>
      <div className="adm-stats" style={{ marginBottom: 20 }}>
        {[['Float', c.openingFloatCents], ['Expected', c.expectedCents ?? data.expectedNow], ['Counted', c.countedCents], ['Difference', c.discrepancyCents]].map(([label, v]) => (
          <div key={label as string} className="adm-stat-card" style={{ minHeight: 0 }}><span>{label}</span><b className={label === 'Difference' && (v as number) < 0 ? 'adm-neg' : undefined}>{money(v as number | null)}</b></div>
        ))}
      </div>
      {c.note && <p className="adm-msg info">Note at close: {c.note}</p>}
      <div className="adm-two">
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>Takings by tender</h2>
          {data.byTender.map((t) => <div key={t.method} className="adm-between"><span>{t.method.replace('_', ' ')}</span><b>{money(t.n)}</b></div>)}
          <p className="adm-sub">{data.sales} sales · opened {fmtDate(c.openedAt)} · {c.status === 'open' ? 'still open' : `closed ${fmtDate(c.closedAt)}`}</p>
        </div>
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>Cash in and out</h2>
          {data.moves.map(({ m, by }) => <div key={m.id} className="adm-between" style={{ marginBottom: 4 }}><span>{m.kind === 'in' ? 'In' : 'Out'}: {m.note}<span className="adm-sub"> · {by} · {fmtDate(m.createdAt)}</span></span><b>{money(m.kind === 'in' ? m.amountCents : -m.amountCents)}</b></div>)}
          {!data.moves.length && <p className="adm-muted">None.</p>}
        </div>
      </div>
    </>
  );
}
