import { ORDER_STATE } from '@/modules/orders/storefront';
import type { orderView } from '@/modules/orders/storefront';
import { makeTrFrom, type Tr } from '@/lib/i18n/tr-core';

// One order as the customer sees it: status, what to do next (pay, collect), items, delivery and returns.
// Used by the signed-in order page and the guest order link.

type View = NonNullable<Awaited<ReturnType<typeof orderView>>>;
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
const when = (d: Date) => d.toLocaleString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium', timeStyle: 'short' });
const JOB = { awaiting_artwork: 'Waiting for your artwork', proof_sent: 'Proof sent: check your email', approved: 'Approved', scheduled: 'Scheduled', in_production: 'Being made', quality_check: 'Being checked', done: 'Done', cancelled: 'Cancelled' } as const;
const RET = { requested: 'Requested', open: 'Accepted: bring the items in', closed: 'Done', declined: 'Declined', cancelled: 'Cancelled' } as const;

/** `tr` gives the customer's language (29 Nov round 2, R2-L7); without it the page is in English. */
// Every logo of the job is in: uploaded (a staff path) or already on file; none still to be sent by the customer
const logoReceived = (artwork: string | null | undefined) =>
  !!artwork?.includes('/admin/') && artwork.split('\n').every((l) => l.includes('/admin/') || /on file/i.test(l));

export function OrderDetail({ v, children, tr = makeTrFrom('en', {}) }: { v: View; children?: React.ReactNode; tr?: Tr }) {
  const o = v.order;
  // Everything still on back order: say so instead of "Being prepared" (QA loop 2026-12-03, L1 S-3)
  const waitingStock = v.lines.length > 0 && v.lines.every((l) => l.backordered >= l.quantity);
  const state = ORDER_STATE(o, waitingStock); // the account list says the same (QA loop 2026-12-03, W5-11)
  const owed = o.totalCents - o.paidCents;
  // What went back: refund payments (paid is already net of them, so "Paid" shows what came in) and store credit
  // (QA loop 2026-12-03, W5-9). A bank transfer refund still has to be sent (W5-5).
  const refundPay = (number: string) => v.payments.find((p) => p.kind === 'refund' && p.status === 'captured' && p.reference === number);
  const refundedCents = v.payments.filter((p) => p.kind === 'refund' && p.status === 'captured').reduce((n, p) => n - p.amountCents, 0);
  const creditCents = v.returns.filter((r) => r.status === 'closed' && r.refundTo === 'store_credit').reduce((n, r) => n + r.refundCents, 0);
  const waitingTransfer = o.status === 'open' && o.paymentMethod === 'bank_transfer' && o.paidCents < (o.depositDueCents || o.totalCents);
  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{tr('Order {number}', { number: o.number })}</h1>
          <p className="ml-portal__sub">{tr('Placed {when}', { when: when(o.createdAt) })}{o.clientPo && ` · ${tr('your PO {po}', { po: o.clientPo })}`}</p>
        </div>
        <span className={`ml-portal__state${state === 'Ready to collect' || state === 'Completed' ? ' ml-portal__state--go' : state.startsWith('Waiting') ? ' ml-portal__state--wait' : ''}`}>{tr(state)}</span>
      </div>
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          {o.status === 'open' && o.approval === 'staff' && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="approve-h">
              {/* An order on account over the credit limit, or on a held account, waits for us (QA loop 2026-12-03, W5-2) */}
              <h2 id="approve-h">{tr('Waiting for our approval')}</h2>
              <p>{tr('This order takes your account over its credit limit, or your account has overdue invoices, so we check it before we prepare it. We email you when it is approved. To speed it up, pay your open invoices or WhatsApp us.')}</p>
            </section>
          )}
          {waitingTransfer && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pay-h">
              <h2 id="pay-h">{tr('Pay by bank transfer')}</h2>
              <p>{tr(o.depositDueCents ? 'Transfer {amount} (deposit) and put {number} in the reference.' : 'Transfer {amount} and put {number} in the reference.', { amount: money(o.depositDueCents ? o.depositDueCents - o.paidCents : owed), number: o.number })}</p>
              <p>{tr.msg(v.bankDetails)}</p>
              <p className="ml-co__muted">{tr('We match transfers from the bank statement every working day and email you.')}</p>
            </section>
          )}
          {o.status === 'open' && o.fulfilmentStatus === 'ready' && o.pickupCode && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pick-h">
              <h2 id="pick-h">{tr('Ready to collect')}</h2>
              <p>{tr('Show this code at the counter:')}</p>
              <p className="ml-portal__code">{o.pickupCode}</p>
              {o.paymentMethod !== 'terms' && owed > 0 && <p>{tr('To pay when you collect:')} <b>{money(owed)}</b></p>}
            </section>
          )}
          <section className="ml-portal__card" aria-labelledby="items-h">
            <h2 id="items-h">{tr('Items')}</h2>
            <div className="ml-portal__wrap">
              <table className="ml-portal__table">
                <thead><tr><th>{tr('Item')}</th><th className="num">{tr('Qty')}</th><th className="num">{tr('Total')}</th></tr></thead>
                <tbody>
                  {v.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.title}{l.names?.length ? <><br /><small>{tr('Names: {names}', { names: l.names.join(', ') })}</small></> : null}{l.backordered > 0 && <><br /><small>{tr('{n} on back order: we message you when they arrive', { n: l.backordered })}</small></>}{l.returned > 0 && <><br /><small>{tr('{n} returned', { n: l.returned })}</small></>}</td>
                      <td className="num">{l.quantity}</td>
                      {/* Before the promotion: the Discount row below takes it off once (QA loop 2026-12-03, L1 S-5) */}
                      <td className="num">{money(l.totalCents + (l.discountCents ?? 0))}</td>
                    </tr>
                  ))}
                  {o.discountCents > 0 && <tr><td colSpan={2}>{tr('Discount')}{o.promotionCodes.length ? ` (${o.promotionCodes.join(', ')})` : ''}</td><td className="num">{money(-o.discountCents)}</td></tr>}
                  {o.deliveryFeeCents > 0 && <tr><td colSpan={2}>{tr('Delivery')}</td><td className="num">{money(o.deliveryFeeCents)}</td></tr>}
                  {o.taxCents > 0 && <tr><td colSpan={2}>{tr('Tax')}</td><td className="num">{money(o.taxCents)}</td></tr>}
                  <tr><td colSpan={2}><b>{tr('Total')}</b></td><td className="num"><b>{money(o.totalCents)}</b></td></tr>
                  {o.paidCents + refundedCents !== 0 && <tr><td colSpan={2}>{tr('Paid')}</td><td className="num">{money(o.paidCents + refundedCents)}</td></tr>}
                  {refundedCents > 0 && <tr><td colSpan={2}>{tr('Refunded')}</td><td className="num">{money(-refundedCents)}</td></tr>}
                  {creditCents > 0 && <tr><td colSpan={2}>{tr('Refunded as store credit')}</td><td className="num">{money(-creditCents)}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          {children}
        </div>
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="how-h">
            <h2 id="how-h">{o.fulfilment === 'delivery' ? tr('Delivery') : tr('Pickup')}</h2>
            {o.fulfilment === 'delivery' ? <p style={{ whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{o.deliveryAddress /* with its "Area: …" line (Han, 3 Dec 2026) */}</p> : <p>{v.slot ? tr('Your time: {when}', { when: when(v.slot.startsAt) }) : o.status === 'cancelled' ? tr('This order was cancelled.') : o.fulfilmentStatus === 'fulfilled' || o.status === 'completed' ? tr('You collected this order.') /* (QA loop 2026-12-03, S2-8) */ : o.fulfilmentStatus === 'ready' ? tr('Ready to collect at the shop.') : tr('We message you when it’s ready.')}</p>}
            {v.dockets.filter((d) => d.status !== 'cancelled').map((d) => (
              <p key={d.id}>{d.number}: {d.status === 'draft' ? tr('being packed') : d.status === 'dispatched' ? tr('on its way') : `${tr('delivered {when}', { when: d.deliveredAt ? when(d.deliveredAt) : '' })}${d.receivedByName ? `, ${tr('signed by {name}', { name: d.receivedByName })}` : ''}`}</p>
            ))}
          </section>
          {v.jobs.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="job-h">
              <h2 id="job-h">{tr('Customisation')}</h2>
              {v.jobs.map((j) => <p key={j.id}>{j.number}: {tr(j.status === 'awaiting_artwork' && logoReceived(j.artwork) ? 'Logo received: we’re preparing your proof' : j.status === 'approved' && !j.artwork && !j.proofDecision ? 'Text only: we stitch it exactly as you typed it, with no proof' /* (QA loop 2026-12-03, W4-3) */ : JOB[j.status as keyof typeof JOB] ?? j.status)}</p>)}
            </section>
          )}
          {v.returns.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="ret-h">
              <h2 id="ret-h">{tr('Returns')}</h2>
              {v.returns.map((r) => <p key={r.id}>{r.number}: {tr(RET[r.status as keyof typeof RET] ?? r.status)}{r.status === 'closed' && r.refundCents ? ` · ${money(r.refundCents)}` : ''}{r.status === 'closed' && refundPay(r.number)?.method === 'bank_transfer' && <><br /><small>{tr('We send the refund to your bank account by transfer, with {number} in the reference. If we don’t have your account details, we contact you.', { number: r.number })}</small></>}</p>)}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
