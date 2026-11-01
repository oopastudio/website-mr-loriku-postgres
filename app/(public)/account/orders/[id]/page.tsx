import { notFound } from 'next/navigation';
import { OrderDetail } from '@/components/portal/OrderDetail';
import { requireCustomer } from '@/lib/auth/customer';
import { withOrg } from '@/lib/db/client';
import { RETURN_REASONS } from '@/modules/orders/returns';
import { canSeeOrder, orderView } from '@/modules/orders/storefront';
import { buyerDecisionAction, cancelOrderAction, requestReturnAction } from '../../actions';

export const metadata = { title: 'Your order', robots: { index: false } };
export const dynamic = 'force-dynamic';

export default async function AccountOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const id = Number((await params).id);
  const s = await requireCustomer(`/account/orders/${id}`);
  if (!Number.isSafeInteger(id)) notFound();
  const v = await withOrg((tx) => orderView(tx, id));
  if (!v || !canSeeOrder(s, v.order)) notFound();
  const sp = await searchParams;
  const o = v.order;
  const canCancel = o.status === 'open' && o.accountId === s.account.id && !['ready', 'partially_fulfilled', 'fulfilled'].includes(o.fulfilmentStatus);
  const returnable = v.lines.filter((l) => l.fulfilled - l.returned > 0);
  const pendingReturn = v.returns.some((r) => ['requested', 'open'].includes(r.status));
  return (
    <>
      <div className="ml-portal" style={{ paddingBottom: 0 }}>
        <p><a href="/account">← Your account</a></p>
        {sp.ok && <p className="ml-portal__msg" role="status">{sp.ok}</p>}
        {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{sp.error}</p>}
      </div>
      <OrderDetail v={v}>
        {o.approval === 'buyer' && s.companyUser?.role === 'buyer_admin' && (
          <section className="ml-portal__card ml-portal__card--tint">
            <h2>Approve this order?</h2>
            <p>It’s over the buyer’s approval limit. Nothing is set aside until you approve.</p>
            <form action={buyerDecisionAction} className="ml-portal__actions">
              <input type="hidden" name="orderId" value={o.id} />
              <button className="ml-portal__btn ml-portal__btn--dark" name="decision" value="approve">Approve</button>
              <button className="ml-portal__btn" name="decision" value="reject">Reject</button>
            </form>
          </section>
        )}
        {returnable.length > 0 && !pendingReturn && o.accountId === s.account.id && (
          <section className="ml-portal__card">
            <details>
              <summary className="ml-portal__btn">Return items</summary>
              <form action={requestReturnAction} className="ml-portal__form ml-co" style={{ padding: '16px 0 0' }}>
                <input type="hidden" name="orderId" value={o.id} />
                {returnable.map((l) => (
                  <div key={l.id} className="ml-co__row">
                    <label className="ml-co__field">{l.title}<select name={`qty_${l.id}`} defaultValue="0">{Array.from({ length: l.fulfilled - l.returned + 1 }, (_, n) => <option key={n} value={n}>{n === 0 ? 'Keep' : `Return ${n}`}</option>)}</select></label>
                    <label className="ml-co__field">Reason<select name={`reason_${l.id}`} defaultValue="wrong_size">{Object.entries(RETURN_REASONS).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
                  </div>
                ))}
                <label className="ml-co__field">Refund to<select name="refundTo" defaultValue="original"><option value="original">How I paid</option><option value="store_credit">Store credit</option></select></label>
                <label className="ml-co__field">Anything to add <span className="ml-acct__opt">(optional)</span><textarea name="note" rows={2} /></label>
                <p className="ml-co__muted">Personalised items can be returned only if they are faulty.</p>
                <button className="ml-portal__btn ml-portal__btn--dark">Request return</button>
              </form>
            </details>
          </section>
        )}
        {canCancel && (
          <section className="ml-portal__card">
            <form action={cancelOrderAction} className="ml-portal__actions">
              <input type="hidden" name="orderId" value={o.id} />
              <button className="ml-portal__btn ml-portal__btn--danger">Cancel this order</button>
            </form>
          </section>
        )}
      </OrderDetail>
    </>
  );
}
