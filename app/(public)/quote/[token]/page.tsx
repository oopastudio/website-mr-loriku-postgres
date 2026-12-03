import { notFound } from 'next/navigation';
import { LangSwitch } from '@/components/portal/LangSwitch';
import { portalLang, portalTr } from '@/lib/i18n/portal';
import { customerNote, quoteByToken } from '@/modules/orders/quotes';
import { acceptQuoteAction, declineQuoteAction } from './actions';

export const metadata = { title: 'Your quote', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
// In Tetun the month is Tetun too, not "Válidu to’o 17 December 2026" (QA loop 2026-12-03, SO3-23)
const TET_MONTHS = ['Janeiru', 'Fevereiru', 'Marsu', 'Abríl', 'Maiu', 'Juñu', 'Jullu', 'Agostu', 'Setembru', 'Outubru', 'Novembru', 'Dezembru'];
const dayOf = (d: string, lang?: string) => {
  if (lang !== 'tet') return new Date(`${d}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${Number(day)} ${TET_MONTHS[Number(m) - 1]} ${y}`;
};
// A website request's line note can hold the staff-only path of the customer's photo: the customer can't open it
// and its length widened the page at 390 px, so it is left out; long links wrap (QA loop 2026-12-03, W4-5, W4-14)
const lineNote = (n: string | null) => n?.split(' · ').filter((p) => !/^Photo: \/admin\//.test(p)).join(' · ') || null;
const STATUS = { converted: 'You accepted this quote. Your order is on its way through.', declined: 'This quote was declined.', expired: 'This quote has expired. Ask us for a new one.', draft: 'This quote isn’t ready yet.', accepted: 'Accepted.' } as const;

/** The quote a customer opens from the link in our email: read it, then accept (it becomes an order) or decline. */
export default async function QuotePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const token = (await params).token;
  const q = await quoteByToken(token);
  if (!q) notFound();
  const sp = await searchParams;
  const { quote, lines } = q;
  const tr = portalTr(await portalLang(q.language)); // the customer's language (29 Nov round 2, R2-L7)
  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{tr('Quote {number}', { number: quote.number })}{quote.version > 1 ? ` ${tr('(version {n})', { n: quote.version })}` : ''}</h1>
          <p className="ml-portal__sub">{(q.companyName ?? quote.customerName) ? `${tr('For {name}', { name: (q.companyName ?? quote.customerName)! })} · ` : ''}{tr('Valid until {date}', { date: dayOf(quote.validUntil, tr.lang) })}</p>
        </div>
        <LangSwitch lang={tr.lang} back={`/quote/${encodeURIComponent(token)}`} />
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}
      {q.superseded && <p className="ml-portal__msg ml-portal__msg--bad">{tr('There is a newer version of this quote. Open the latest link we sent you.')}</p>}
      {!q.superseded && !q.acceptable && <p className="ml-portal__msg ml-portal__msg--bad">{tr(q.expired && quote.status === 'sent' ? STATUS.expired : STATUS[quote.status as keyof typeof STATUS] ?? '')}</p>}
      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          <section className="ml-portal__card" aria-labelledby="ql-h">
            <h2 id="ql-h">{tr('What’s included')}</h2>
            <div className="ml-portal__wrap">
              <table className="ml-portal__table">
                <thead><tr><th>{tr('Item')}</th><th className="num">{tr('Qty')}</th><th className="num">{tr('Each')}</th><th className="num">{tr('Total')}</th></tr></thead>
                <tbody>
                  {lines.map((l) => { const note = lineNote(l.note); return <tr key={l.id}><td style={{ overflowWrap: 'anywhere' }}>{l.title}{note && <><br /><small>{note}</small></>}</td><td className="num">{l.quantity}</td><td className="num">{money(l.unitPriceCents)}</td><td className="num">{money(l.quantity * l.unitPriceCents)}</td></tr>; })}
                  {quote.discountCents > 0 && <tr><td colSpan={3}>{tr('Discount')}</td><td className="num">{money(-quote.discountCents)}</td></tr>}
                  <tr><td colSpan={3}><b>{tr('Total')}</b></td><td className="num"><b>{money(quote.totalCents)}</b></td></tr>
                  {quote.depositDueCents > 0 && <tr><td colSpan={3}>{tr('Deposit to start')}</td><td className="num">{money(quote.depositDueCents)}</td></tr>}
                </tbody>
              </table>
            </div>
            {/* Staff notes (a website request and its instruction) stay off the customer's page (QA loop 2026-12-03, S2-5) */}
            {customerNote(quote.note) && <p style={{ marginTop: 16, whiteSpace: 'pre-line' }}>{customerNote(quote.note)}</p>}
            <p className="ml-co__muted">{quote.termsDays ? tr('Invoiced on {n}-day terms.', { n: quote.termsDays }) : tr('Paid by bank transfer when you accept; we send the details.')}</p>
          </section>
        </div>
        {q.acceptable && (
          <div className="ml-portal__col">
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="qa-h">
              <h2 id="qa-h">{tr('Accept this quote')}</h2>
              <form action={acceptQuoteAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: 0 }}>
                <label className="ml-co__field">{tr('Your name')}<input name="name" autoComplete="name" defaultValue={quote.customerName ?? ''} required /></label>
                <label className="ml-co__field">{tr('Email')} <span className="ml-acct__opt">{tr('(for order updates)')}</span><input name="email" type="email" autoComplete="email" defaultValue={quote.customerEmail ?? ''} /></label>
                <label className="ml-co__field">{tr('Phone')} <span className="ml-acct__opt">{tr('(optional)')}</span><input name="phone" type="tel" autoComplete="tel" defaultValue={quote.customerPhone ?? ''} /></label>
                <fieldset className="ml-co__options">
                  <legend className="visually-hidden">{tr('Pickup or delivery')}</legend>
                  <label className="ml-co__option"><input type="radio" name="fulfilment" value="pickup" defaultChecked /><span><b>{tr('Collect from the shop')}</b></span></label>
                  <label className="ml-co__option"><input type="radio" name="fulfilment" value="delivery" /><span><b>{tr('Deliver to us')}</b></span></label>
                </fieldset>
                <label className="ml-co__field">{tr('Delivery address')} <span className="ml-acct__opt">{tr('(for delivery)')}</span><textarea name="deliveryAddress" rows={2} /></label>
                {quote.termsDays ? <label className="ml-co__field">{tr('Your purchase order number')} <span className="ml-acct__opt">{tr('(optional)')}</span><input name="clientPo" /></label> : null}
                <button className="ml-portal__btn ml-portal__btn--dark">{tr('Accept and place the order')}</button>
              </form>
            </section>
            <section className="ml-portal__card">
              <details>
                <summary className="ml-portal__btn">{tr('Decline')}</summary>
                <form action={declineQuoteAction.bind(null, token)} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                  <label className="ml-co__field">{tr('What would change your mind?')} <span className="ml-acct__opt">{tr('(optional)')}</span><textarea name="note" rows={2} /></label>
                  <button className="ml-portal__btn ml-portal__btn--danger">{tr('Decline the quote')}</button>
                </form>
              </details>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
