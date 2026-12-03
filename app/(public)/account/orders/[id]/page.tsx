import { notFound } from 'next/navigation';
import { OrderDetail } from '@/components/portal/OrderDetail';
import { LangSwitch } from '@/components/portal/LangSwitch';
import { requireCustomer } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { withOrg } from '@/lib/db/client';
import { RETURN_REASONS } from '@/modules/orders/returns';
import { canSeeOrder, orderView } from '@/modules/orders/storefront';
import { cancelOrderAction, requestReturnAction } from '../../actions';

export const metadata = { title: 'Your order', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function AccountOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const id = Number((await params).id);
  const s = await requireCustomer(`/account/orders/${id}`);
  if (!Number.isSafeInteger(id)) notFound();
  const v = await withOrg((tx) => orderView(tx, id));
  if (!v || !canSeeOrder(s, v.order)) notFound();
  const sp = await searchParams;
  const tr = portalTr(await portalLang(sessionLang(s))); // the customer's language (29 Nov round 2, R2-L7)
  const o = v.order;
  const canCancel = o.status === 'open' && o.accountId === s.account.id && !['ready', 'partially_fulfilled', 'fulfilled'].includes(o.fulfilmentStatus);
  const returnable = v.lines.filter((l) => l.fulfilled - l.returned > 0);
  const pendingReturn = v.returns.some((r) => ['requested', 'open'].includes(r.status));
  return (
    <>
      <div className="ml-portal" style={{ paddingBottom: 0 }} lang={tr.lang}>
        <div className="ml-portal__actions" style={{ justifyContent: 'space-between' }}><a href="/account">← {tr('Your account')}</a><LangSwitch lang={tr.lang} back={`/account/orders/${id}`} /></div>
        {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
        {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}
      </div>
      <OrderDetail v={v} tr={tr}>
        {returnable.length > 0 && !pendingReturn && o.accountId === s.account.id && (
          <section className="ml-portal__card">
            <details>
              <summary className="ml-portal__btn">{tr('Return items')}</summary>
              <form action={requestReturnAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                <input type="hidden" name="orderId" value={o.id} />
                {returnable.map((l) => (
                  <div key={l.id} className="ml-co__row">
                    <label className="ml-co__field">{l.title}<select name={`qty_${l.id}`} defaultValue="0">{Array.from({ length: l.fulfilled - l.returned + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? tr('Keep') : tr('Return {n}', { n })}</option>)}</select></label>
                    <label className="ml-co__field">{tr('Reason')}<select name={`reason_${l.id}`} defaultValue=""><option value="" disabled>{tr('Choose a reason')}</option>{Object.entries(RETURN_REASONS).map(([k, t]) => <option key={k} value={k}>{tr(t)}</option>)}</select>{/* no reason chosen for the customer (QA loop 2026-12-03, W5-10) */}</label>
                  </div>
                ))}
                <label className="ml-co__field">{tr('Refund to')}<select name="refundTo" defaultValue="original"><option value="original">{tr('How I paid')}</option><option value="store_credit">{tr('Store credit')}</option></select></label>
                <label className="ml-co__field">{tr('Anything to add')} <span className="ml-acct__opt">{tr('(optional)')}</span><textarea name="note" rows={2} /></label>
                <p className="ml-co__muted">{tr('Personalised items can be returned only if they are faulty.')}</p>
                <button className="ml-portal__btn ml-portal__btn--dark">{tr('Request return')}</button>
              </form>
            </details>
          </section>
        )}
        {canCancel && (
          <section className="ml-portal__card">
            {/* Asks first: cancelling can't be undone (QA loop 2026-12-03, L1 S-4) */}
            <details>
              <summary className="ml-portal__btn ml-portal__btn--danger">{tr('Cancel this order')}</summary>
              <form action={cancelOrderAction} className="ml-portal__form" style={{ padding: '16px 0 0' }}>
                <input type="hidden" name="orderId" value={o.id} />
                <p>{tr('Cancel {number}? This can’t be undone. If you’ve paid, we refund you the way you paid.', { number: o.number })}</p>
                <button className="ml-portal__btn ml-portal__btn--danger">{tr('Yes, cancel the order')}</button>
              </form>
            </details>
          </section>
        )}
      </OrderDetail>
    </>
  );
}
