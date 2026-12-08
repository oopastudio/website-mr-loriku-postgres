import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay, rateOn, toUsd } from '@/modules/platform/fx';
import { RATE_TOLERANCE } from '@/modules/purchasing/payables';
import type { Variance } from '@/modules/purchasing/payables';
import { poLines, purchaseOrders, supplierAllocations, supplierBillLines, supplierBills, supplierPayments, suppliers } from '@/modules/purchasing/schema';
import { acceptVarianceAction, applyCreditAction, payBillAction, voidBillAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { itemNames, money, plain } from '../../data';
import { BILL_PILL, MATCH_PILL } from '../pills';
import { canBills } from '../../../access';
import { fmtDay } from '../../../data';
import { statusLabel } from '../../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Supplier bill') };
}

export default async function BillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canBills(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [b] = await tx.select().from(supplierBills).where(eq(supplierBills.id, id));
    if (!b) return null;
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, b.supplierId));
    const [po] = b.poId ? await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, b.poId)) : [];
    const lines = await tx.select({ l: supplierBillLines, item: poLines.stockItemId }).from(supplierBillLines).leftJoin(poLines, eq(poLines.id, supplierBillLines.poLineId)).where(eq(supplierBillLines.billId, id)).orderBy(asc(supplierBillLines.id));
    const allocs = await tx.select({ a: supplierAllocations, pay: supplierPayments.number, paidOn: supplierPayments.paidOn, credit: supplierBills.number })
      .from(supplierAllocations).leftJoin(supplierPayments, eq(supplierPayments.id, supplierAllocations.paymentId)).leftJoin(supplierBills, eq(supplierBills.id, b.kind === 'credit' ? supplierAllocations.billId : supplierAllocations.creditId))
      .where(b.kind === 'credit' ? eq(supplierAllocations.creditId, id) : eq(supplierAllocations.billId, id)).orderBy(asc(supplierAllocations.id));
    const credits = b.kind === 'bill'
      ? await tx.select().from(supplierBills).where(and(eq(supplierBills.supplierId, b.supplierId), eq(supplierBills.kind, 'credit'), eq(supplierBills.currency, b.currency), inArray(supplierBills.status, ['open', 'part_paid']), sql`${supplierBills.total} > ${supplierBills.paid}`))
      : [];
    const items = await itemNames(tx, lines.map((x) => x.item).filter((x): x is number => x != null));
    // Today's rate, to check the USD paid against (29 Nov test, R2-M8)
    const todayRate = b.currency === 'USD' ? null : Number(await rateOn(tx, b.currency, diliDay()).catch(() => '0')) || null;
    return { b, sup, po, lines, allocs, credits, items, todayRate };
  }, orgId);
  if (!data) notFound();
  const { b, sup, po, lines, allocs, credits, items, todayRate } = data;
  const pay = can(s.actor, 'supplier.bill_pay');
  const left = b.total - b.paid;
  const variances = (b.variances ?? []) as Variance[];
  const payable = b.kind === 'bill' && pay && left > 0 && b.status !== 'void' && b.match !== 'variance';

  return (
    <>
      <p><a className="adm-back" href="/staff/purchasing/bills">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{b.number}{b.kind === 'credit' && ` ${tr('(credit note)')}`}</h1>
          <div className="adm-sub">
            <a href={`/staff/purchasing/suppliers/${sup.id}`}>{sup.name}</a> · {tr('their ref {ref}', { ref: b.supplierRef })} · {tr('dated {date}', { date: fmtDay(b.billDate, tr.lang) })}{b.kind === 'bill' && ` · ${tr('due {date}', { date: fmtDay(b.dueDate, tr.lang) })}`}
            {po && <> · <a href={`/staff/purchasing/orders/${po.id}`}>{po.number}</a></>}
          </div>
        </div>
        <div className="adm-row">
          {b.kind === 'bill' && b.poId && <span className={`adm-pill ${MATCH_PILL[b.match]}`}>{tr.msg(b.match)}</span>}
          <span className={`adm-pill ${BILL_PILL[b.status] ?? ''}`}>{statusLabel(tr, b.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {variances.length > 0 && (
        <div className={`adm-msg ${b.match === 'variance' ? 'bad' : 'info'}`}>
          <b>{b.match === 'variance' ? tr('This bill doesn’t match the order:') : b.varianceNote ? tr('Differences accepted: {note}.', { note: b.varianceNote }) : tr('Differences accepted.')}</b>
          <ul style={{ margin: '8px 0 0', paddingLeft: 24 }}>{variances.map((v, i) => <li key={i}>{tr.msg(v.message)}</li>)}</ul>
        </div>
      )}
      {b.match === 'variance' && pay && (
        <form action={acceptVarianceAction} className="adm-row" style={{ marginBottom: 16 }}>
          <input type="hidden" name="billId" value={id} />
          <input name="note" required placeholder={tr('Why the difference is fine')} aria-label={tr('Why the difference is accepted')} style={{ width: 320 }} />
          <button className="adm-btn">{tr('Accept the difference')}</button>
        </form>
      )}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Line')}</th><th className="adm-num">{tr('Quantity')}</th><th className="adm-num">{tr('Unit price')}</th><th className="adm-num">{tr('Amount')}</th></tr></thead>
          <tbody>
            {lines.map(({ l, item }) => { const n = item ? items.get(item) : undefined; return (
              <tr key={l.id}>
                <td>{n ? <>{n.product}<div className="adm-sub">{n.variant}</div></> : l.description}</td>
                <td className="adm-num">{l.quantity}</td>
                <td className="adm-num">{money(l.unitCost, b.currency)}</td>
                <td className="adm-num">{money(l.unitCost * l.quantity, b.currency)}</td>
              </tr>
            ); })}
          </tbody>
          <tfoot>
            <tr><td colSpan={3}><b>{tr('Total')}</b></td><td className="adm-num"><b>{money(b.total, b.currency)}</b></td></tr>
            {b.currency !== 'USD' && <tr><td colSpan={3} className="adm-muted">{tr('Costed at 1 {currency} = {rate} USD', { currency: b.currency, rate: Number(b.costRate) })}</td><td className="adm-num">{money(b.costedUsdCents)}</td></tr>}
            <tr><td colSpan={3}>{b.kind === 'credit' ? tr('Used') : tr('Paid or credited')}</td><td className="adm-num">{money(b.paid, b.currency)}</td></tr>
            <tr><td colSpan={3}><b>{b.kind === 'credit' ? tr('Left to use') : tr('Left to pay')}</b></td><td className="adm-num"><b>{money(left, b.currency)}</b></td></tr>
          </tfoot>
        </table>
      </div>

      {allocs.length > 0 && (
        <>
          <h2>{b.kind === 'credit' ? tr('Applied to') : tr('Payments and credits')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Reference')}</th><th>{tr('Date')}</th><th className="adm-num">{tr('Amount')}</th><th className="adm-num">USD</th><th className="adm-num">{tr('Exchange gain / loss')}</th></tr></thead>
              <tbody>
                {allocs.map(({ a, pay: p, paidOn, credit }) => (
                  <tr key={a.id}>
                    <td>{p ?? credit}</td>
                    <td>{fmtDay(paidOn ?? a.createdAt.toISOString().slice(0, 10), tr.lang)}</td>{/* dates as on other pages (QA loop 2026-12-03, L1 F-20) */}
                    <td className="adm-num">{money(a.amount, b.currency)}</td>
                    <td className="adm-num">{money(a.usdCents)}</td>
                    <td className={`adm-num ${a.fxGainCents < 0 ? 'adm-neg' : a.fxGainCents > 0 ? 'adm-pos' : ''}`}>{a.fxGainCents ? money(a.fxGainCents) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {payable && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Record a payment')}</h2>
          <form action={payBillAction} className="adm-filters">
            <input type="hidden" name="billId" value={id} /><input type="hidden" name="supplierId" value={b.supplierId} /><input type="hidden" name="currency" value={b.currency} />
            <label>{tr('Paid on')} <input name="paidOn" type="date" required max={diliDay()} defaultValue={diliDay()} /></label>
            <label>{tr('Amount ({currency})', { currency: b.currency })} <input name="amount" inputMode="decimal" required defaultValue={plain(left)} style={{ width: 130 }} /></label>
            {b.currency !== 'USD' && <label>{tr('USD that left the bank')} <input name="usd" inputMode="decimal" required style={{ width: 130 }} /></label>}
            <label>{tr('Method')} <select name="method"><option value="bank_transfer">{tr('Bank transfer')}</option><option value="cash">{tr('Cash')}</option><option value="card">{tr('Card')}</option></select></label>
            <label className="grow">{tr('Reference')} <input name="reference" placeholder={tr('Bank reference')} /></label>
            {b.currency !== 'USD' && <label className="grow">{tr('Why the rate differs (only if over {n}% from the day’s rate)', { n: RATE_TOLERANCE * 100 })} <input name="rateNote" /></label>}
            <button className="adm-btn">{tr('Record payment')}</button>
          </form>
          {b.currency !== 'USD' && <p className="adm-sub" style={{ marginBottom: 0 }}>{todayRate ? tr('Today’s rate: 1 {currency} = {rate} USD, so {amount} is about {usd}.', { currency: b.currency, rate: todayRate.toFixed(4), amount: money(left, b.currency), usd: money(toUsd(left, todayRate), 'USD') }) : tr('No {currency} rate is entered for today yet.', { currency: b.currency })}</p>}
        </section>
      )}
      {b.kind === 'bill' && pay && left > 0 && b.match !== 'variance' && credits.length > 0 && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tr('Use a credit note')}</h3>
          <form action={applyCreditAction} className="adm-filters">
            <input type="hidden" name="billId" value={id} />
            <label className="grow">{tr('Credit note')}
              <select name="creditId">{credits.map((c) => <option key={c.id} value={c.id}>{c.number} · {c.supplierRef} · {tr('{amount} left', { amount: money(c.total - c.paid, c.currency) })}</option>)}</select>
            </label>
            <label>{tr('Amount')} <input name="amount" inputMode="decimal" required defaultValue={plain(Math.min(left, credits[0].total - credits[0].paid))} style={{ width: 130 }} /></label>
            <button className="adm-btn">{tr('Apply credit')}</button>
          </form>
        </section>
      )}
      {pay && b.paid === 0 && b.status !== 'void' && (
        <form action={voidBillAction} className="adm-row" style={{ marginTop: 24 }}>
          <input type="hidden" name="billId" value={id} />
          <input name="reason" required placeholder={tr('Why it’s void')} aria-label={tr('Why the bill is void')} style={{ width: 240 }} />
          <button className="adm-btn danger ghost">{b.kind === 'credit' ? tr('Void credit note') : tr('Void bill')}</button>
        </form>
      )}
    </>
  );
}
