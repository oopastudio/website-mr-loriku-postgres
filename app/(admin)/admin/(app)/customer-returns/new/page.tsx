import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { normaliseNumber } from '@/lib/numbering';
import { decide } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { REASONS } from '@/modules/approvals/service';
import { returnLines, returns } from '@/modules/orders/schema';
import { reasonFromApproval, RETURN_REASONS } from '@/modules/orders/returns';
import { orderLines, orders } from '@/modules/sales/schema';
import { createReturnAction, requestReturnApprovalAction } from '../actions';
import { label, money } from '../../quotes/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Start a return') }; }

export default async function NewReturnPage({ searchParams }: { searchParams: Promise<{ order?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  const d = decide(s.actor, 'return.create');
  if (d.outcome === 'deny') return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const ref = (sp.order ?? '').trim();
  const data = ref ? await withOrg(async (tx) => {
    // The link from a sale passes its id; the search box passes its number
    let [o] = /^\d+$/.test(ref) ? await tx.select().from(orders).where(eq(orders.id, Number(ref))) : [];
    if (!o) [o] = await tx.select().from(orders).where(sql`regexp_replace(upper(${orders.number}), '[^A-Z0-9]', '') = ${normaliseNumber(ref)}`).limit(1);
    if (!o) return null;
    const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, o.id)).orderBy(asc(orderLines.position));
    const pending = await tx.select({ id: returnLines.orderLineId, q: sql<number>`sum(${returnLines.quantity})`.mapWith(Number) }).from(returnLines).innerJoin(returns, eq(returns.id, returnLines.returnId))
      .where(and(eq(returns.orderId, o.id), inArray(returns.status, ['requested', 'open']))).groupBy(returnLines.orderLineId);
    const open = await tx.select({ id: returns.id, number: returns.number, status: returns.status }).from(returns).where(and(eq(returns.orderId, o.id), inArray(returns.status, ['requested', 'open'])));
    const approvals = d.outcome === 'approval'
      ? await tx.select().from(approvalRequests).where(and(eq(approvalRequests.type, 'return'), eq(approvalRequests.refType, 'order'), eq(approvalRequests.refId, String(o.id)), eq(approvalRequests.requestedBy, s.actor.staffId))).orderBy(desc(approvalRequests.id))
      : [];
    return { o, lines: lines.map((l) => ({ l, left: o.status === 'cancelled' ? 0 : Math.max(0, l.fulfilled - l.returned - (pending.find((p) => p.id === l.id)?.q ?? 0)) })), open, approvals };
  }, s.actor.organisationId) : null;

  const head = (
    <>
      <p><a className="adm-back" href="/admin/customer-returns">{tr('Back')}</a></p>
      <h1>{tr('Start a return')}</h1>
      <Flash ok={sp.ok} error={sp.error} />
    </>
  );
  if (!data) {
    return (
      <>
        {head}
        {ref && <p className="adm-msg bad">{tr('No sale matches “{ref}”.', { ref })}</p>}
        <form className="adm-filters">
          <input className="grow" name="order" placeholder={tr('Sale number, e.g. S-T1-26-000123 or ORD-26-00045')} defaultValue={ref} aria-label={tr('Sale number')} autoFocus />
          <button className="adm-btn ghost">{tr('Find the sale')}</button>
        </form>
      </>
    );
  }

  const { o, lines, open, approvals } = data;
  const now = Date.now();
  const usable = approvals.filter((a) => ['approved', 'approved_with_changes'].includes(a.status) && (!a.expiresAt || a.expiresAt.getTime() > now));
  const waiting = approvals.find((a) => a.status === 'pending');
  const needsApproval = d.outcome === 'approval';
  const anything = lines.some((x) => x.left > 0);
  // An approval for less than can come back: staff may ask again for more, and see what each covers (QA loop 2026-12-03, O2-3)
  const returnableValue = lines.reduce((n, x) => n + (x.left > 0 ? Math.round((x.l.totalCents * x.left) / x.l.quantity) : 0), 0);
  const bestApproved = usable.reduce((m, a) => Math.max(m, a.approvedAmountCents ?? a.amountCents ?? 0), 0);
  const askAgain = usable.length > 0 && bestApproved < returnableValue;

  return (
    <>
      {head}
      <div className="adm-card" style={{ marginBottom: 16 }}>
        <div className="adm-between">
          <div>
            <b><a href={`/admin/orders/${o.id}`}>{o.number}</a></b> <span className="adm-sub">· {fmtDate(o.completedAt ?? o.createdAt, tr.lang)} · {tr.msg(label(o.status))}</span>
            <div className="adm-sub">{o.customerName ?? tr('Walk-in')}{o.customerPhone && ` · ${phone(o.customerPhone)}`}{o.accountId ? ` · ${tr('has a customer account')}` : ''}</div>
          </div>
          <b>{money(o.totalCents)}</b>
        </div>
      </div>
      {open.length > 0 && <p className="adm-msg info">{tr('Already open on this sale:')} {open.map((r, i) => <span key={r.id}>{i > 0 && ', '}<a href={`/admin/customer-returns/${r.id}`}>{r.number}</a> ({tr.msg(label(r.status))})</span>)}. {tr('Their items are not counted below.')}</p>}

      {needsApproval && (!usable.length || askAgain) && anything && (
        <section className="adm-card" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Manager approval needed')}</h2>
          {askAgain && <p className="adm-sub">{tr('Approved so far: up to {amount}. If the return comes to more, ask again for the full amount.', { amount: money(bestApproved) })}</p>}
          {waiting ? (
            <p>{tr('Request')} <a href={`/admin/approvals/${waiting.id}`}>{waiting.number}</a> {tr('is waiting for a Manager. Reload this page once it is approved.')}</p>
          ) : (
            <>
              <p className="adm-sub">{tr('Your role needs a Manager’s approval to take a return. Ask for it here; Managers are notified.')}</p>
              <form action={requestReturnApprovalAction} className="adm-filters" style={{ marginBottom: 0 }}>
                <input type="hidden" name="orderId" value={o.id} />
                <input type="hidden" name="orderNumber" value={o.number} />
                <input type="hidden" name="key" value={randomUUID()} />{/* a double-click asks once (QA loop 2026-12-03, SO3-2) */}
                <input type="hidden" name="locationId" value={o.locationId} />
                <label>{tr('Reason')} <select name="reason">{REASONS.return.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
                <label>{tr('Refund up to ($)')} <input name="amount" inputMode="decimal" required placeholder={(lines.reduce((n, x) => n + (x.left > 0 ? Math.round((x.l.totalCents * x.left) / x.l.quantity) : 0), 0) / 100).toFixed(2)} style={{ width: 110 }} /></label>
                <label className="grow">{tr('Note')} <input name="note" placeholder={tr('What is coming back and why')} /></label>
                <button className="adm-btn">{tr('Ask for approval')}</button>
              </form>
            </>
          )}
          {approvals.filter((a) => !['pending', 'approved', 'approved_with_changes'].includes(a.status)).slice(0, 3).map((a) => (
            <p key={a.id} className="adm-sub" style={{ margin: '4px 0 0' }}>{tr('Earlier request')} <a href={`/admin/approvals/${a.id}`}>{a.number}</a>: {tr.msg(label(a.status))}</p>
          ))}
        </section>
      )}

      {!anything ? <p className="adm-msg info">{o.status === 'cancelled' ? tr('This sale was voided: its payment and stock have already gone back, so there is nothing to return.') : tr('Nothing on this sale can be returned: items not handed over yet, already returned, or on an open return.')}</p> : (
        <form action={createReturnAction}>
          <input type="hidden" name="orderId" value={o.id} />
          {/* At 390 px each line becomes a small card: item on top, quantity and reason side by side (29 Nov test, M7 / R2-L9) */}
          <style>{`@media (max-width: 640px) {
            .adm-ret-lines thead, .adm-ret-lines .adm-fit-wide { display: none; }
            .adm-ret-lines tr { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px 12px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
            .adm-ret-lines tr:last-child { border-bottom: 0; }
            .adm-ret-lines td { display: block; padding: 0; border: 0; }
            .adm-ret-lines td:first-child { grid-column: 1 / -1; white-space: normal; }
            .adm-ret-lines select { width: 100%; min-width: 0; }
          } @media (min-width: 641px) { .adm-ret-lines .adm-fit-narrow { display: none; } }`}</style>
          <div className="adm-table-wrap adm-ret-lines">
            <table className="adm-table">
              <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Bought')}</th><th className="adm-num">{tr('Can return')}</th><th>{tr('Return')}</th><th>{tr('Reason')}</th></tr></thead>
              <tbody>
                {lines.map(({ l, left }) => (
                  <tr key={l.id}>
                    <td>{l.title}<div className="adm-sub">{l.sku}{(l.names?.length || l.jobId) ? ` · ${tr('personalised: faulty only')}` : ''} · {money(l.totalCents)}</div><div className="adm-sub adm-fit-narrow">{tr('Bought {n}, can return {left}', { n: l.quantity, left })}</div></td>
                    <td className="adm-num adm-fit-wide">{l.quantity}</td>
                    <td className="adm-num adm-fit-wide">{left}</td>
                    <td>{left > 0 ? <><input type="hidden" name="lineId" value={l.id} /><input name={`qty_${l.id}`} type="number" min={0} max={left} defaultValue={0} aria-label={tr('Quantity to return')} style={{ width: 80, minWidth: 0 }} /></> : <span className="adm-muted">—</span>}</td>
                    <td>{left > 0 && <select name={`reason_${l.id}`} aria-label={tr('Reason')} defaultValue={reasonFromApproval(usable[0]?.reason)}>{Object.entries(RETURN_REASONS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="adm-filters" style={{ marginTop: 12 }}>
            <label>{tr('Refund to')}
              <select name="refundTo" defaultValue="original">
                <option value="original">{tr('Original payment')}</option>
                {o.accountId && <option value="store_credit">{tr('Store credit')}</option>}
                <option value="exchange">{tr('Exchange for other items')}</option>
              </select>
            </label>
            {needsApproval && usable.length > 0 && (
              <label>{tr('Approval')} <select name="approvalId">{usable.map((a) => <option key={a.id} value={a.id}>{tr('{number} · up to {amount}', { number: a.number, amount: money(a.approvedAmountCents ?? a.amountCents ?? 0) })}</option>)}</select></label>
            )}
            <label className="grow">{tr('Note')} <input name="note" placeholder={tr('Condition of the items, what the customer said')} /></label>
            <button className="adm-btn" disabled={needsApproval && !usable.length}>{tr('Open the return')}</button>
          </div>
          <p className="adm-sub">{tr('You choose what happens to each item (back to stock, damaged or missing) and the exchange items when you complete the return.')}</p>
        </form>
      )}
    </>
  );
}
