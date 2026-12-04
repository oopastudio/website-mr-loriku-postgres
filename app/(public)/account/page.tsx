import { requireCustomer } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { randomUUID } from 'node:crypto';
import { buyerOf } from '@/modules/orders/checkout';
import { customerQuotes } from '@/modules/orders/quotes';
import { companyAddressList, customerOrders, ORDER_STATE, ordersWaitingStock } from '@/modules/orders/storefront';
import { CHANGE_FIELDS } from '@/modules/portal/change-requests';
import { ownerOf, savedLogos } from '@/modules/portal/logos';
import { LogoUpload } from '@/components/portal/LogoUpload.client';
import { withOrg } from '@/lib/db/client';
import { addLogoAction, changeRequestAction, deleteAccountAction, openQuoteAction, removeLogoAction, signOutAction } from './actions';

export const metadata = { title: 'Your account', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
// (Han, 3 Dec 2026)
const QUOTE_STATE = { sent: 'Waiting for your answer', converted: 'Accepted', declined: 'Declined', expired: 'Expired', accepted: 'Accepted' } as const;
const day = (d: Date) => d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', year: 'numeric' });

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireCustomer();
  const sp = await searchParams;
  const a = s.account;
  // In the company's or account's language (29 Nov round 2, R2-L7)
  const tr = portalTr(await portalLang(sessionLang(s)));
  const [list, addresses, quotes, logos] = await Promise.all([customerOrders(s), s.company ? companyAddressList(s.company.id) : Promise.resolve([]),
    customerQuotes({ accountId: a.id, email: a.email, companyId: s.companyUser && s.company ? s.company.id : null }),
    withOrg((tx) => savedLogos(tx, ownerOf(s)))]); // (Han, 3 Dec 2026)
  const buyer = buyerOf(s);
  const business = buyer.accountType === 'business' || buyer.accountType === 'reseller';
  const backordered = await ordersWaitingStock(list.filter((o) => o.status === 'open').map((o) => o.id)); // (QA loop 2026-12-03, W5-11)

  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{a.name === a.phone || a.name === a.email ? tr('Your account') : a.name}</h1>
          <p className="ml-portal__sub">{s.company ? s.company.name : a.phone ?? a.email} · {a.code}</p>
        </div>
        <div className="ml-portal__actions"><form action={signOutAction}><button className="ml-portal__btn">{tr('Sign out')}</button></form></div>
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}

      <div className="ml-portal__grid">
        <div className="ml-portal__col">

          <section className="ml-portal__card" aria-labelledby="orders-h">
            <h2 id="orders-h">{tr('Your orders')}</h2>
            {list.length ? (
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>{tr('Order')}</th><th>{tr('Date')}</th><th>{tr('Status')}</th><th className="num">{tr('Total')}</th></tr></thead>
                  <tbody>
                    {list.map((o) => {
                      const state = ORDER_STATE(o, backordered.has(o.id));
                      return (
                        <tr key={o.id}>
                          <td><a href={`/account/orders/${o.id}`}>{o.number}</a>{o.clientPo && <><br /><small>{tr('PO {po}', { po: o.clientPo })}</small></>}</td>
                          <td>{day(o.createdAt)}</td>
                          <td><span className={`ml-portal__state${state === 'Ready to collect' || state === 'Completed' ? ' ml-portal__state--go' : state.startsWith('Waiting') ? ' ml-portal__state--wait' : ''}`}>{tr(state)}</span></td>
                          <td className="num">{money(o.totalCents)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>{tr('No orders yet.')} <a href="/collections/all">{tr('Browse the shop')}</a>.</p>
            )}
          </section>

          {/* (Han, 3 Dec 2026: a customer's quotes, each opened with a fresh link) */}
          <section className="ml-portal__card" aria-labelledby="quotes-h">
            <h2 id="quotes-h">{tr('Your quotes')}</h2>
            {quotes.length ? (
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>{tr('Quote')}</th><th>{tr('Status')}</th><th className="num">{tr('Total')}</th><th><span className="visually-hidden">{tr('Open')}</span></th></tr></thead>
                  <tbody>
                    {quotes.map((q) => (
                      <tr key={q.id}>
                        <td>{q.number}{q.version > 1 && <><br /><small>{tr('(version {n})', { n: q.version })}</small></>}<br /><small>{tr('Valid until {date}', { date: q.validUntil })}</small></td>
                        <td><span className={`ml-portal__state${q.status === 'sent' ? ' ml-portal__state--wait' : q.status === 'converted' ? ' ml-portal__state--go' : ''}`}>{tr(QUOTE_STATE[q.status as keyof typeof QUOTE_STATE] ?? q.status)}</span></td>
                        <td className="num">{money(q.totalCents)}</td>
                        <td className="num"><form action={openQuoteAction}><input type="hidden" name="quoteId" value={q.id} /><button className="ml-portal__btn" style={{ minHeight: 36, padding: '0 14px' }}>{tr('Open')}</button></form></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>{tr('No quotes yet.')} <a href="/pages/request-for-quote">{tr('Ask us for a quote')}</a>.</p>
            )}
            <p className="ml-co__muted">{tr('Opening a quote here makes a new link; the link in the quote email stops working.')}</p>
          </section>

          {/* (Han, 4 Dec 2026) Logos saved on the account: uploaded here, saved from an order, or added by staff.
              A logo staff have set up (digitised) pays no setup fee when it is used again. */}
          <section className="ml-portal__card" aria-labelledby="logos-h">
            <h2 id="logos-h">{tr('Your logos')}</h2>
            <p className="ml-co__muted">{tr('Save your logos here and pick one when you order embroidery. Once we have set a logo up, it has no setup fee.')}</p>
            {logos.length > 0 && (
              <ul className="ml-portal__logos">
                {logos.map((l) => (
                  <li key={l.id}>
                    <a href={`/account/logo/${l.file}`} target="_blank" rel="noopener" className="ml-portal__logo-pic" aria-label={tr('Open {name}', { name: l.name })}>
                      <img src={`/account/logo/${l.file}`} alt="" loading="lazy" />
                    </a>
                    <span className="ml-portal__logo-meta">
                      <b>{l.name}</b><br />
                      <span className={`ml-portal__logo-state${l.setUp ? ' is-ready' : ''}`}>{l.setUp ? tr('Set up, no setup fee') : tr('Setup fee on its next order')}</span>
                    </span>
                    <form action={removeLogoAction}><input type="hidden" name="id" value={l.id} /><button className="ml-portal__logo-remove">{tr('Remove')}</button></form>
                  </li>
                ))}
              </ul>
            )}
            <details key={sp.ok ?? ''} className="ml-portal__logo-add" open={!logos.length}>
              <summary className="ml-portal__btn">{tr('Add a logo')}</summary>
              <LogoUpload action={addLogoAction} submit={tr('Save the logo')} />
            </details>
            {logos.length > 0 && <p><a href="/embroidery">{tr('Order embroidery')}</a></p>}
          </section>
        </div>

        <div className="ml-portal__col">
          {!s.company && (
            <section className="ml-portal__card" aria-labelledby="biz-h">
              <h2 id="biz-h">{tr('Buying for a business?')}</h2>
              <p>{tr('Companies, schools, government offices and resellers can apply for an account with business prices. Use a work email that is not already used for this account.')}</p>
              <p><a href="/account/register/business">{tr('Apply for a business account')}</a></p>
            </section>
          )}
          {business && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="prices-h">
              <h2 id="prices-h">{tr('My special prices')}</h2>
              <p>{tr('Every product you pay less for, with the shop price beside it.')}</p>
              <p><a href="/account/prices">{tr('See my special prices')}</a></p>
            </section>
          )}
          {a.storeCreditCents > 0 && (
            <section className="ml-portal__card" aria-labelledby="credit-h">
              <h2 id="credit-h">{tr('Store credit')}</h2>
              <p className="ml-portal__code">{money(a.storeCreditCents)}</p>
              <p>{tr('Use it at the shop counter.')}</p>
            </section>
          )}
          {addresses.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="addr-h">
              <h2 id="addr-h">{tr('Delivery addresses')}</h2>
              {addresses.map((ad) => <p key={ad.id}><b>{ad.label}</b><br />{ad.address}</p>)}
            </section>
          )}
          {/* (Han, 3 Dec 2026: customers don't edit their details; they ask, with a reason, and staff change them) */}
          <section className="ml-portal__card" aria-labelledby="change-h">
            <h2 id="change-h">{tr('Ask to change my details')}</h2>
            <p className="ml-co__muted">{tr('We check each change, then make it and email you.')}</p>
            <form action={changeRequestAction} className="ml-portal__form ml-co" style={{ paddingTop: 12 }}>
              <input type="hidden" name="key" value={randomUUID()} />
              <label className="ml-co__field">{tr('What to change')}
                <select name="field" required defaultValue="">
                  <option value="" disabled>{tr('Choose one')}</option>
                  {Object.entries(CHANGE_FIELDS).filter(([k]) => k !== 'company' || s.company).map(([k, label]) => <option key={k} value={k}>{tr(label)}</option>)}
                </select>
              </label>
              <label className="ml-co__field">{tr('The new details')}<textarea name="value" rows={3} required maxLength={1000} placeholder={tr('For an address, say which one and the new address with its area.')} /></label>
              <label className="ml-co__field">{tr('Why do you want the change?')}<textarea name="reason" rows={2} required maxLength={1000} /></label>
              <button className="ml-portal__btn ml-portal__btn--dark">{tr('Send the request')}</button>
            </form>
          </section>
          <section className="ml-portal__card" aria-labelledby="privacy-h">
            <h2 id="privacy-h">{tr('Your data')}</h2>
            <p><a href="/account/data">{tr('Download everything we hold about you')}</a></p>
            <details>
              <summary className="ml-portal__btn ml-portal__btn--danger">{tr('Delete my account')}</summary>
              <form action={deleteAccountAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                <p className="ml-co__muted">{tr('We remove your name, phone, email and addresses. Orders and invoices stay for tax records, without your details.')}</p>
                <label className="ml-co__field">{tr('Type DELETE to confirm')}<input name="confirm" autoComplete="off" /></label>
                <button className="ml-portal__btn ml-portal__btn--danger">{tr('Delete my account')}</button>
              </form>
            </details>
          </section>
        </div>
      </div>
    </div>
  );
}
