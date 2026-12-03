import { LangSwitch } from '@/components/portal/LangSwitch';
import { requireCustomer } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { companyAddressList, customerOrders, ORDER_STATE, ordersWaitingStock } from '@/modules/orders/storefront';
import { deleteAccountAction, signOutAction } from './actions';

export const metadata = { title: 'Your account', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const day = (d: Date) => d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', year: 'numeric' });

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireCustomer();
  const sp = await searchParams;
  const a = s.account;
  // In the company's or account's language (29 Nov round 2, R2-L7)
  const tr = portalTr(await portalLang(sessionLang(s)));
  const [list, addresses] = await Promise.all([customerOrders(s), s.company ? companyAddressList(s.company.id) : Promise.resolve([])]);
  const backordered = await ordersWaitingStock(list.filter((o) => o.status === 'open').map((o) => o.id)); // (QA loop 2026-12-03, W5-11)

  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{a.name === a.phone || a.name === a.email ? tr('Your account') : a.name}</h1>
          <p className="ml-portal__sub">{s.company ? s.company.name : a.phone ?? a.email} · {a.code}</p>
        </div>
        <div className="ml-portal__actions"><LangSwitch lang={tr.lang} back="/account" /><form action={signOutAction}><button className="ml-portal__btn">{tr('Sign out')}</button></form></div>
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

        </div>

        <div className="ml-portal__col">
          {!s.company && (
            <section className="ml-portal__card" aria-labelledby="biz-h">
              <h2 id="biz-h">{tr('Buying for a business?')}</h2>
              <p>{tr('Companies, schools, government offices and resellers can apply for an account with business prices. Use a work email that is not already used for this account.')}</p>
              <p><a href="/account/register/business">{tr('Apply for a business account')}</a></p>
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
