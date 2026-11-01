import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { diliDay } from '@/modules/platform/fx';
import type { Variance } from '@/modules/purchasing/payables';
import { poLines, purchaseOrders, supplierAllocations, supplierBillLines, supplierBills, supplierPayments, suppliers } from '@/modules/purchasing/schema';
import { acceptVarianceAction, applyCreditAction, payBillAction, voidBillAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { itemNames, label, money, plain } from '../../data';
import { BILL_PILL, MATCH_PILL } from '../page';
import { canBills } from '../../../access';
import { fmtDay } from '../../../data';

export const metadata: Metadata = { title: 'Supplier bill' };

export default async function BillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canBills(s.actor)) return <NotAllowed />;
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
    return { b, sup, po, lines, allocs, credits, items };
  }, orgId);
  if (!data) notFound();
  const { b, sup, po, lines, allocs, credits, items } = data;
  const pay = can(s.actor, 'supplier.bill_pay');
  const left = b.total - b.paid;
  const variances = (b.variances ?? []) as Variance[];
  const payable = b.kind === 'bill' && pay && left > 0 && b.status !== 'void' && b.match !== 'variance';

  return (
    <>
      <p><a href="/admin/purchasing/bills">← Supplier bills</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{b.number}{b.kind === 'credit' && ' (credit note)'}</h1>
          <div className="adm-sub">
            <a href={`/admin/purchasing/suppliers/${sup.id}`}>{sup.name}</a> · their ref {b.supplierRef} · dated {fmtDay(b.billDate)}{b.kind === 'bill' && ` · due ${fmtDay(b.dueDate)}`}
            {po && <> · <a href={`/admin/purchasing/orders/${po.id}`}>{po.number}</a></>}
          </div>
        </div>
        <div className="adm-row">
          {b.kind === 'bill' && b.poId && <span className={`adm-pill ${MATCH_PILL[b.match]}`}>{b.match}</span>}
          <span className={`adm-pill ${BILL_PILL[b.status] ?? ''}`}>{label(b.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {variances.length > 0 && (
        <div className={`adm-msg ${b.match === 'variance' ? 'bad' : 'info'}`}>
          <b>{b.match === 'variance' ? 'This bill doesn’t match the order:' : `Differences accepted${b.varianceNote ? `: ${b.varianceNote}` : ''}.`}</b>
          <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>{variances.map((v, i) => <li key={i}>{v.message}</li>)}</ul>
        </div>
      )}
      {b.match === 'variance' && pay && (
        <form action={acceptVarianceAction} className="adm-row" style={{ marginBottom: 16 }}>
          <input type="hidden" name="billId" value={id} />
          <input name="note" required placeholder="Why the difference is fine" aria-label="Why the difference is accepted" style={{ width: 320 }} />
          <button className="adm-btn">Accept the difference</button>
        </form>
      )}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Line</th><th className="adm-num">Quantity</th><th className="adm-num">Unit price</th><th className="adm-num">Amount</th></tr></thead>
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
            <tr><td colSpan={3}><b>Total</b></td><td className="adm-num"><b>{money(b.total, b.currency)}</b></td></tr>
            {b.currency !== 'USD' && <tr><td colSpan={3} className="adm-muted">Costed at 1 {b.currency} = {Number(b.costRate)} USD</td><td className="adm-num">{money(b.costedUsdCents)}</td></tr>}
            <tr><td colSpan={3}>{b.kind === 'credit' ? 'Used' : 'Paid or credited'}</td><td className="adm-num">{money(b.paid, b.currency)}</td></tr>
            <tr><td colSpan={3}><b>{b.kind === 'credit' ? 'Left to use' : 'Left to pay'}</b></td><td className="adm-num"><b>{money(left, b.currency)}</b></td></tr>
          </tfoot>
        </table>
      </div>

      {allocs.length > 0 && (
        <>
          <h2>{b.kind === 'credit' ? 'Applied to' : 'Payments and credits'}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Reference</th><th>Date</th><th className="adm-num">Amount</th><th className="adm-num">USD</th><th className="adm-num">Exchange gain / loss</th></tr></thead>
              <tbody>
                {allocs.map(({ a, pay: p, paidOn, credit }) => (
                  <tr key={a.id}>
                    <td>{p ?? credit}</td>
                    <td>{paidOn ?? a.createdAt.toISOString().slice(0, 10)}</td>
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
          <h2 style={{ marginTop: 0 }}>Record a payment</h2>
          <form action={payBillAction} className="adm-filters">
            <input type="hidden" name="billId" value={id} /><input type="hidden" name="supplierId" value={b.supplierId} /><input type="hidden" name="currency" value={b.currency} />
            <label>Paid on <input name="paidOn" type="date" required max={diliDay()} defaultValue={diliDay()} /></label>
            <label>Amount ({b.currency}) <input name="amount" inputMode="decimal" required defaultValue={plain(left)} style={{ width: 130 }} /></label>
            {b.currency !== 'USD' && <label>USD that left the bank <input name="usd" inputMode="decimal" required style={{ width: 130 }} /></label>}
            <label>Method <select name="method"><option value="bank_transfer">Bank transfer</option><option value="cash">Cash</option><option value="card">Card</option></select></label>
            <label className="grow">Reference <input name="reference" placeholder="Bank reference" /></label>
            <button className="adm-btn">Record payment</button>
          </form>
        </section>
      )}
      {b.kind === 'bill' && pay && left > 0 && b.match !== 'variance' && credits.length > 0 && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Use a credit note</h3>
          <form action={applyCreditAction} className="adm-filters">
            <input type="hidden" name="billId" value={id} />
            <label className="grow">Credit note
              <select name="creditId">{credits.map((c) => <option key={c.id} value={c.id}>{c.number} · {c.supplierRef} · {money(c.total - c.paid, c.currency)} left</option>)}</select>
            </label>
            <label>Amount <input name="amount" inputMode="decimal" required defaultValue={plain(Math.min(left, credits[0].total - credits[0].paid))} style={{ width: 130 }} /></label>
            <button className="adm-btn">Apply credit</button>
          </form>
        </section>
      )}
      {pay && b.paid === 0 && b.status !== 'void' && (
        <form action={voidBillAction} className="adm-row" style={{ marginTop: 24 }}>
          <input type="hidden" name="billId" value={id} />
          <input name="reason" required placeholder="Why it’s void" aria-label="Why the bill is void" style={{ width: 240 }} />
          <button className="adm-btn danger ghost">Void {b.kind === 'credit' ? 'credit note' : 'bill'}</button>
        </form>
      )}
    </>
  );
}
