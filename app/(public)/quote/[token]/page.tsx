import { notFound } from 'next/navigation';
import { quoteByToken } from '@/modules/orders/quotes';
import { acceptQuoteAction, declineQuoteAction } from './actions';

export const metadata = { title: 'Your quote', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
const dayOf = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
const STATUS = { converted: 'You accepted this quote. Your order is on its way through.', declined: 'This quote was declined.', expired: 'This quote has expired. Ask us for a new one.', draft: 'This quote isn’t ready yet.', accepted: 'Accepted.' } as const;

/** The quote a customer opens from the link in our email: read it, then accept (it becomes an order) or decline. */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const token = (await params).token;
  const q = await quoteByToken(token);
  if (!q) notFound();
  const sp = await searchParams;
  const { quote, lines } = q;
  return (
    <div className="ml-portal">
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">Quote {quote.number}{quote.version > 1 ? ` (version ${quote.version})` : ''}</h1>
          <p className="ml-portal__sub">{quote.customerName ? `For ${quote.customerName} · ` : ''}Valid until {dayOf(quote.validUntil)}</p>
        </div>
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{sp.ok}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{sp.error}</p>}
      {q.superseded && <p className="ml-portal__msg ml-portal__msg--bad">There is a newer version of this quote. Open the latest link we sent you.</p>}
      {!q.superseded && !q.acceptable && <p className="ml-portal__msg ml-portal__msg--bad">{q.expired && quote.status === 'sent' ? STATUS.expired : STATUS[quote.status as keyof typeof STATUS] ?? ''}</p>}
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="ql-h">
            <h2 id="ql-h">What’s included</h2>
            <div className="ml-portal__wrap">
              <table className="ml-portal__table">
                <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Each</th><th className="num">Total</th></tr></thead>
                <tbody>
                  {lines.map((l) => <tr key={l.id}><td>{l.title}{l.note && <><br /><small>{l.note}</small></>}</td><td className="num">{l.quantity}</td><td className="num">{money(l.unitPriceCents)}</td><td className="num">{money(l.quantity * l.unitPriceCents)}</td></tr>)}
                  {quote.discountCents > 0 && <tr><td colSpan={3}>Discount</td><td className="num">{money(-quote.discountCents)}</td></tr>}
                  <tr><td colSpan={3}><b>Total</b></td><td className="num"><b>{money(quote.totalCents)}</b></td></tr>
                  {quote.depositDueCents > 0 && <tr><td colSpan={3}>Deposit to start</td><td className="num">{money(quote.depositDueCents)}</td></tr>}
                </tbody>
              </table>
            </div>
            {quote.note && <p style={{ marginTop: 16 }}>{quote.note}</p>}
            <p className="ml-co__muted">{quote.termsDays ? `Invoiced on ${quote.termsDays}-day terms.` : 'Paid by bank transfer when you accept; we send the details.'}</p>
          </section>
        </div>
        {q.acceptable && (
          <div className="ml-portal__col">
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="qa-h">
              <h2 id="qa-h">Accept this quote</h2>
              <form action={acceptQuoteAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: 0 }}>
                <label className="ml-co__field">Your name<input name="name" autoComplete="name" defaultValue={quote.customerName ?? ''} required /></label>
                <label className="ml-co__field">Email <span className="ml-acct__opt">(for order updates)</span><input name="email" type="email" autoComplete="email" defaultValue={quote.customerEmail ?? ''} /></label>
                <label className="ml-co__field">Phone <span className="ml-acct__opt">(optional)</span><input name="phone" type="tel" autoComplete="tel" defaultValue={quote.customerPhone ?? ''} /></label>
                <fieldset className="ml-co__options">
                  <legend className="visually-hidden">Pickup or delivery</legend>
                  <label className="ml-co__option"><input type="radio" name="fulfilment" value="pickup" defaultChecked /><span><b>Collect from the shop</b></span></label>
                  <label className="ml-co__option"><input type="radio" name="fulfilment" value="delivery" /><span><b>Deliver to us</b></span></label>
                </fieldset>
                <label className="ml-co__field">Delivery address <span className="ml-acct__opt">(for delivery)</span><textarea name="deliveryAddress" rows={2} /></label>
                {quote.termsDays ? <label className="ml-co__field">Your purchase order number <span className="ml-acct__opt">(optional)</span><input name="clientPo" /></label> : null}
                <button className="ml-portal__btn ml-portal__btn--dark">Accept and place the order</button>
              </form>
            </section>
            <section className="ml-portal__card">
              <details>
                <summary className="ml-portal__btn">Decline</summary>
                <form action={declineQuoteAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                  <label className="ml-co__field">What would change your mind? <span className="ml-acct__opt">(optional)</span><textarea name="note" rows={2} /></label>
                  <button className="ml-portal__btn ml-portal__btn--danger">Decline the quote</button>
                </form>
              </details>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
