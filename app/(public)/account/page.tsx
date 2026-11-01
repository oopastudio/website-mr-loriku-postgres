import { requireCustomer } from '@/lib/auth/customer';
import { companyPeople, customerOrders, ORDER_STATE, waitingForBuyer } from '@/modules/orders/storefront';
import { buyerDecisionAction, deleteAccountAction, joinSchoolAction, setCompanyUserAction, signOutAction } from './actions';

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
  const [list, people, waiting] = await Promise.all([
    customerOrders(s),
    admin && s.company ? companyPeople(s.company.id) : Promise.resolve(null),
    admin && s.company ? waitingForBuyer(s.company.id) : Promise.resolve([]),
  ]);
  const isParent = !s.companyUser;

  return (
    <div className="ml-portal">
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{a.name === a.phone ? 'Your account' : a.name}</h1>
          <p className="ml-portal__sub">{s.company && s.companyUser ? `${s.company.name} · ${ROLE[s.companyUser.role as keyof typeof ROLE]}` : a.phone ?? a.email} · {a.code}</p>
        </div>
        <form action={signOutAction}><button className="ml-portal__btn">Sign out</button></form>
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{sp.ok}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{sp.error}</p>}

      <div className="ml-portal__grid">
        <div className="ml-portal__col">
          {waiting.length > 0 && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="wait-h">
              <h2 id="wait-h">Orders waiting for your approval</h2>
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>Order</th><th>Placed by</th><th className="num">Total</th><th><span className="visually-hidden">Decision</span></th></tr></thead>
                  <tbody>
                    {waiting.map((o) => (
                      <tr key={o.id}>
                        <td><a href={`/account/orders/${o.id}`}>{o.number}</a><br /><small>{day(o.createdAt)}</small></td>
                        <td>{o.customerName}</td>
                        <td className="num">{money(o.totalCents)}</td>
                        <td>
                          <form action={buyerDecisionAction} className="ml-portal__actions">
                            <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="back" value="/account" />
                            <button className="ml-portal__btn ml-portal__btn--dark" name="decision" value="approve">Approve</button>
                            <button className="ml-portal__btn" name="decision" value="reject">Reject</button>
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
            <h2 id="orders-h">{s.companyUser ? 'Company orders' : 'Your orders'}</h2>
            {list.length ? (
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>Order</th><th>Date</th><th>Status</th><th className="num">Total</th></tr></thead>
                  <tbody>
                    {list.map((o) => {
                      const state = ORDER_STATE(o);
                      return (
                        <tr key={o.id}>
                          <td><a href={`/account/orders/${o.id}`}>{o.number}</a>{o.clientPo && <><br /><small>PO {o.clientPo}</small></>}</td>
                          <td>{day(o.createdAt)}</td>
                          <td><span className={`ml-portal__state${state === 'Ready to collect' || state === 'Completed' ? ' ml-portal__state--go' : state.startsWith('Waiting') ? ' ml-portal__state--wait' : ''}`}>{state}</span></td>
                          <td className="num">{money(o.totalCents)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>No orders yet. <a href="/collections/all">Browse the shop</a>.</p>
            )}
          </section>

          {admin && people && (
            <section className="ml-portal__card" aria-labelledby="team-h">
              <h2 id="team-h">Your team</h2>
              <div className="ml-portal__wrap">
                <table className="ml-portal__table">
                  <thead><tr><th>Name</th><th>Role</th><th className="num">Approval limit</th></tr></thead>
                  <tbody>
                    {people.users.map(({ cu, name, email }) => (
                      <tr key={cu.id}><td>{name}<br /><small>{email}</small>{!cu.active && <small> · inactive</small>}</td><td>{ROLE[cu.role as keyof typeof ROLE]}</td><td className="num">{cu.role === 'buyer' && cu.approvalLimitCents != null ? money(cu.approvalLimitCents) : '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <details style={{ marginTop: 16 }}>
                <summary className="ml-portal__btn">Add or change a user</summary>
                <form action={setCompanyUserAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                  <div className="ml-co__row">
                    <label className="ml-co__field">Name<input name="name" required /></label>
                    <label className="ml-co__field">Email<input name="email" type="email" required /></label>
                  </div>
                  <div className="ml-co__row">
                    <label className="ml-co__field">Role
                      <select name="role" defaultValue="buyer"><option value="buyer">Buyer</option><option value="viewer">Can view orders</option><option value="buyer_admin">Buyer admin</option></select>
                    </label>
                    <label className="ml-co__field">Approval limit in $ <span className="ml-acct__opt">(buyers; empty = none)</span><input name="limit" inputMode="decimal" /></label>
                  </div>
                  <label className="ml-co__field">First password <span className="ml-acct__opt">(new users; at least 10 characters)</span><input name="password" type="password" autoComplete="new-password" /></label>
                  <button className="ml-portal__btn ml-portal__btn--dark">Save user</button>
                </form>
              </details>
            </section>
          )}
        </div>

        <div className="ml-portal__col">
          {isParent && (
            <section className="ml-portal__card ml-portal__card--tint" aria-labelledby="school-h">
              <h2 id="school-h">School uniforms</h2>
              {a.schoolId ? (
                <p><a className="ml-portal__btn ml-portal__btn--dark" href="/account/school">Open your school’s shop</a></p>
              ) : (
                <form action={joinSchoolAction} className="ml-portal__form ml-co" style={{ padding: 0 }}>
                  <label className="ml-co__field">School code<input name="code" autoCapitalize="characters" required /></label>
                  <button className="ml-portal__btn ml-portal__btn--dark">Join</button>
                  <p className="ml-co__muted">The school gives you this code. Its shop shows only its uniform, at its prices, with names added.</p>
                </form>
              )}
            </section>
          )}
          {a.storeCreditCents > 0 && (
            <section className="ml-portal__card" aria-labelledby="credit-h">
              <h2 id="credit-h">Store credit</h2>
              <p className="ml-portal__code">{money(a.storeCreditCents)}</p>
              <p>Use it at the shop counter.</p>
            </section>
          )}
          {admin && people && people.addresses.length > 0 && (
            <section className="ml-portal__card" aria-labelledby="addr-h">
              <h2 id="addr-h">Delivery addresses</h2>
              {people.addresses.map((ad) => <p key={ad.id}><b>{ad.label}</b><br />{ad.address}</p>)}
            </section>
          )}
          <section className="ml-portal__card" aria-labelledby="privacy-h">
            <h2 id="privacy-h">Your data</h2>
            <p><a href="/account/data">Download everything we hold about you</a></p>
            <details>
              <summary className="ml-portal__btn ml-portal__btn--danger">Delete my account</summary>
              <form action={deleteAccountAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                <p className="ml-co__muted">We remove your name, phone, email and addresses. Orders and invoices stay for tax records, without your details.</p>
                <label className="ml-co__field">Type DELETE to confirm<input name="confirm" autoComplete="off" /></label>
                <button className="ml-portal__btn ml-portal__btn--danger">Delete my account</button>
              </form>
            </details>
          </section>
        </div>
      </div>
    </div>
  );
}
