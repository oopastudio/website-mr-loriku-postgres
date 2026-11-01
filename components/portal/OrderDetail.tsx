import { ORDER_STATE } from '@/modules/orders/storefront';
import type { orderView } from '@/modules/orders/storefront';

// One order as the customer sees it: status, what to do next (pay, collect), items, delivery and returns.
// Used by the signed-in order page and the guest order link.

type View = NonNullable<Awaited<ReturnType<typeof orderView>>>;
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
const when = (d: Date) => d.toLocaleString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium', timeStyle: 'short' });
const JOB = { awaiting_artwork: 'Waiting for your artwork', proof_sent: 'Proof sent: check WhatsApp', approved: 'Approved', scheduled: 'Scheduled', in_production: 'Being made', quality_check: 'Being checked', done: 'Done', cancelled: 'Cancelled' } as const;
const RET = { requested: 'Requested', open: 'Accepted: bring the items in', closed: 'Done', declined: 'Declined', cancelled: 'Cancelled' } as const;

export function OrderDetail({ v, children }: { v: View; children?: React.ReactNode }) {
  const o = v.order;
  const state = ORDER_STATE(o);
  const owed = o.totalCents - o.paidCents;
  const waitingTransfer = o.status === 'open' && o.paymentMethod === 'bank_transfer' && o.paidCents < (o.depositDueCents || o.totalCents);
  return (
    <div className="ml-portal">
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">Order {o.number}</h1>
          <p className="ml-portal__sub">Placed {when(o.createdAt)}{o.clientPo && ` · your PO ${o.clientPo}`}</p>
        </div>
        <span className={`ml-portal__state${state === 'Ready to collect' || state === 'Completed' ? ' ml-portal__state--go' : state.startsWith('Waiting') ? ' ml-portal__state--wait' : ''}`}>{state}</span>
      </div>
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          {waitingTransfer && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pay-h">
              <h2 id="pay-h">Pay by bank transfer</h2>
              <p>Transfer <b>{money(o.depositDueCents ? o.depositDueCents - o.paidCents : owed)}</b>{o.depositDueCents ? ' (deposit)' : ''} and put <b>{o.number}</b> in the reference.</p>
              <p>{v.bankDetails}</p>
              <p className="ml-co__muted">We match transfers from the bank statement every working day and message you on WhatsApp.</p>
            </section>
          )}
          {o.status === 'open' && o.fulfilmentStatus === 'ready' && o.pickupCode && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="pick-h">
              <h2 id="pick-h">Ready to collect</h2>
              <p>Show this code at the counter:</p>
              <p className="ml-portal__code">{o.pickupCode}</p>
              {o.paymentMethod !== 'terms' && owed > 0 && <p>To pay when you collect: <b>{money(owed)}</b></p>}
            </section>
          )}
          <section className="ml-portal__card" aria-labelledby="items-h">
            <h2 id="items-h">Items</h2>
            <div className="ml-portal__wrap">
              <table className="ml-portal__table">
                <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {v.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.title}{l.names?.length ? <><br /><small>Names: {l.names.join(', ')}</small></> : null}{l.backordered > 0 && <><br /><small>{l.backordered} on back order: we message you when they arrive</small></>}{l.returned > 0 && <><br /><small>{l.returned} returned</small></>}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{money(l.totalCents)}</td>
                    </tr>
                  ))}
                  {o.discountCents > 0 && <tr><td colSpan={2}>Discount{o.promotionCodes.length ? ` (${o.promotionCodes.join(', ')})` : ''}</td><td className="num">{money(-o.discountCents)}</td></tr>}
                  {o.deliveryFeeCents > 0 && <tr><td colSpan={2}>Delivery</td><td className="num">{money(o.deliveryFeeCents)}</td></tr>}
                  {o.taxCents > 0 && <tr><td colSpan={2}>Tax</td><td className="num">{money(o.taxCents)}</td></tr>}
                  <tr><td colSpan={2}><b>Total</b></td><td className="num"><b>{money(o.totalCents)}</b></td></tr>
                  {o.paidCents !== 0 && <tr><td colSpan={2}>Paid</td><td className="num">{money(o.paidCents)}</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
          {children}
        </div>
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="how-h">
            <h2 id="how-h">{o.fulfilment === 'delivery' ? 'Delivery' : 'Pickup'}</h2>
            {o.fulfilment === 'delivery' ? <p>{o.deliveryAddress}</p> : <p>{v.slot ? `Your time: ${when(v.slot.startsAt)}` : 'We message you when it’s ready.'}</p>}
            {v.dockets.filter((d) => d.status !== 'cancelled').map((d) => (
              <p key={d.id}>{d.number}: {d.status === 'draft' ? 'being packed' : d.status === 'dispatched' ? 'on its way' : `delivered ${d.deliveredAt ? when(d.deliveredAt) : ''}${d.receivedByName ? `, signed by ${d.receivedByName}` : ''}`}</p>
            ))}
          </section>
          {v.jobs.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="job-h">
              <h2 id="job-h">Customisation</h2>
              {v.jobs.map((j) => <p key={j.id}>{j.number}: {JOB[j.status as keyof typeof JOB] ?? j.status}</p>)}
            </section>
          )}
          {v.returns.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="ret-h">
              <h2 id="ret-h">Returns</h2>
              {v.returns.map((r) => <p key={r.id}>{r.number}: {RET[r.status as keyof typeof RET] ?? r.status}{r.status === 'closed' && r.refundCents ? ` · ${money(r.refundCents)}` : ''}</p>)}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
