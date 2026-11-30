import { LangSwitch } from '@/components/portal/LangSwitch';
import { requireCustomer } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { companyPeople, customerOrders, ORDER_STATE, waitingForBuyer } from '@/modules/orders/storefront';
import { buyerApproveAction, buyerDecisionAction, buyerRejectAction, deleteAccountAction, setCompanyUserAction, signOutAction } from './actions';

export const metadata = { title: 'Your account', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const day = (d: Date) => d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', year: 'numeric' });
const ROLE = { buyer_admin: 'Buyer admin', buyer: 'Buyer', viewer: 'Can view orders' } as const;

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireCustomer();
  const sp = await searchParams;
  const a = s.account;
  const admin = s.companyUser?.role === 'buyer_admin';
  // In the company's or account's language (29 Nov round 2, R2-L7)
  const tr = portalTr(await portalLang(sessionLang(s)));
  const [list, people, waiting] = await Promise.all([
    customerOrders(s),
    admin && s.company ? companyPeople(s.company.id) : Promise.resolve(null),
    admin && s.company ? waitingForBuyer(s.company.id) : Promise.resolve([]),
  ]);

  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{a.name === a.phone ? tr('Your account') : a.name}</h1>
          <p className="ml-portal__sub">{s.company && s.companyUser ? `${s.company.name} · ${tr(ROLE[s.companyUser.role as keyof typeof ROLE])}` : a.phone ?? a.email} · {a.code}</p>
        </div>
        <div className="ml-portal__actions"><LangSwitch lang={tr.lang} back="/account" /><form action={signOutAction}><button className="ml-portal__btn">{tr('Sign out')}</button></form></div>
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}

      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          {waiting.length > 0 && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="wait-h">
              <h2 id="wait-h">{tr('Orders waiting for your approval')}</h2>
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>{tr('Order')}</th><th>{tr('Placed by')}</th><th className="num">{tr('Total')}</th><th><span className="visually-hidden">{tr('Decision')}</span></th></tr></thead>
                  <tbody>
                    {waiting.map((o) => (
                      <tr key={o.id}>
                        <td><a href={`/account/orders/${o.id}`}>{o.number}</a><br /><small>{day(o.createdAt)}</small></td>
                        <td>{o.customerName}</td>
                        <td className="num">{money(o.totalCents)}</td>
                        <td>
                          <form action={buyerDecisionAction} className="ml-portal__actions"><button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />{/* Enter in the note does nothing (29 Nov round 2) */}
                            <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value="/account" />
                            <button className="ml-portal__btn ml-portal__btn--dark" name="decision" value="approve" formAction={buyerApproveAction}>{tr('Approve')}</button>
                            <button className="ml-portal__btn" name="decision" value="reject" formAction={buyerRejectAction}>{tr('Reject')}</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="ml-portal__card" aria-labelledby="orders-h">
            <h2 id="orders-h">{s.companyUser ? tr('Company orders') : tr('Your orders')}</h2>
            {list.length ? (
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>{tr('Order')}</th><th>{tr('Date')}</th><th>{tr('Status')}</th><th className="num">{tr('Total')}</th></tr></thead>
                  <tbody>
                    {list.map((o) => {
                      const state = ORDER_STATE(o);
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

          {admin && people && (
            <section className="ml-portal__card" aria-labelledby="team-h">
              <h2 id="team-h">{tr('Your team')}</h2>
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>{tr('Name')}</th><th>{tr('Role')}</th><th className="num">{tr('Approval limit')}</th></tr></thead>
                  <tbody>
                    {people.users.map(({ cu, name, email }) => (
                      <tr key={cu.id}><td>{name}<br /><small>{email}</small>{!cu.active && <small> · {tr('inactive')}</small>}</td><td>{tr(ROLE[cu.role as keyof typeof ROLE])}</td><td className="num">{cu.role === 'buyer' && cu.approvalLimitCents != null ? money(cu.approvalLimitCents) : '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details style={{ marginTop: 16 }}>
                <summary className="ml-portal__btn">{tr('Add or change a user')}</summary>
                <form action={setCompanyUserAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                  <div className="ml-co__row">
                    <label className="ml-co__field">{tr('Name')}<input name="name" required /></label>
                    <label className="ml-co__field">{tr('Email')}<input name="email" type="email" required /></label>
                  </div>
                  <div className="ml-co__row">
                    <label className="ml-co__field">{tr('Role')}
                      <select name="role" defaultValue="buyer"><option value="buyer">{tr('Buyer')}</option><option value="viewer">{tr('Can view orders')}</option><option value="buyer_admin">{tr('Buyer admin')}</option></select>
                    </label>
                    <label className="ml-co__field">{tr('Approval limit in $')} <span className="ml-acct__opt">{tr('(buyers; empty = none)')}</span><input name="limit" inputMode="decimal" /></label>
                  </div>
                  <label className="ml-co__field">{tr('First password')} <span className="ml-acct__opt">{tr('(new users; at least 10 characters)')}</span><input name="password" type="password" autoComplete="new-password" /></label>
                  <button className="ml-portal__btn ml-portal__btn--dark">{tr('Save user')}</button>
                </form>
              </details>
            </section>
          )}
        </div>

        <div className="ml-portal__col">
          {a.storeCreditCents > 0 && (
            <section className="ml-portal__card" aria-labelledby="credit-h">
              <h2 id="credit-h">{tr('Store credit')}</h2>
              <p className="ml-portal__code">{money(a.storeCreditCents)}</p>
              <p>{tr('Use it at the shop counter.')}</p>
            </section>
          )}
          {admin && people && people.addresses.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="addr-h">
              <h2 id="addr-h">{tr('Delivery addresses')}</h2>
              {people.addresses.map((ad) => <p key={ad.id}><b>{ad.label}</b><br />{ad.address}</p>)}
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
