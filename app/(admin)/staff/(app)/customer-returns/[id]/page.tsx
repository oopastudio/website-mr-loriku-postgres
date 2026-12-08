import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { alias } from 'drizzle-orm/mysql-core';
import { and, asc, eq, gt } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { staff } from '@/modules/identity/schema';
import { lots } from '@/modules/inventory/schema';
import { returnLines, returns } from '@/modules/orders/schema';
import { canCompleteReturn, DISPOSITIONS, RETURN_REASONS } from '@/modules/orders/returns';
import { cashSessions, orderLines, orders, payments } from '@/modules/sales/schema';
import { acceptReturnAction, completeReturnAction, declineReturnAction, reviewReturnAction } from '../actions';
import { REFUND_TO, RETURN_PILL, SOURCES } from '../labels';
import { findVariants, label, money } from '../../quotes/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate } from '../../data';
import { FindMore } from '../../FindMore';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Customer return') }; }
const TENDER: Record<string, string> = { cash: 'cash', bank_transfer: 'bank transfer', wallet: 'mobile wallet', store_credit: 'store credit', terms: 'account' };

export default async function CustomerReturnPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'return.create') && !can(s.actor, 'order.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const requester = alias(staff, 'requester');
  const decider = alias(staff, 'decider');
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ r: returns, o: orders, by: requester.name, decidedBy: decider.name }).from(returns).innerJoin(orders, eq(orders.id, returns.orderId))
      .leftJoin(requester, eq(requester.id, returns.requestedBy)).leftJoin(decider, eq(decider.id, returns.decidedBy)).where(eq(returns.id, id));
    if (!row) return null;
    const [approval] = row.r.approvalId ? await tx.select().from(approvalRequests).where(eq(approvalRequests.id, row.r.approvalId)) : [];
    const [exchange] = row.r.exchangeOrderId ? await tx.select({ id: orders.id, number: orders.number, totalCents: orders.totalCents }).from(orders).where(eq(orders.id, row.r.exchangeOrderId)) : [];
    const [firstPay] = await tx.select({ method: payments.method }).from(payments).where(and(eq(payments.orderId, row.o.id), eq(payments.status, 'captured'), gt(payments.amountCents, 0))).orderBy(asc(payments.id)).limit(1);
    const opener = alias(staff, 'opener');
    const drawers = await tx.select({ id: cashSessions.id, number: cashSessions.number, openedBy: cashSessions.openedBy, opener: opener.name }).from(cashSessions).leftJoin(opener, eq(opener.id, cashSessions.openedBy))
      .where(and(eq(cashSessions.locationId, row.r.locationId), eq(cashSessions.status, 'open'), eq(cashSessions.training, false)));
    return {
      ...row, approval, exchange, firstPay, drawers,
      lines: await tx.select({ rl: returnLines, title: orderLines.title, sku: orderLines.sku, lot: lots.code }).from(returnLines).innerJoin(orderLines, eq(orderLines.id, returnLines.orderLineId))
        .leftJoin(lots, eq(lots.id, returnLines.lotId)).where(eq(returnLines.returnId, id)).orderBy(asc(returnLines.id)),
    };
  }, orgId);
  if (!data) notFound();
  const { r, o, lines } = data;
  const manage = can(s.actor, 'order.manage');
  const complete = canCompleteReturn(s.actor);
  const isExchange = r.refundTo === 'exchange';
  const found = r.status === 'open' && complete && isExchange ? await findVariants(orgId, sp.find) : [];
  // Nothing paid (and not an exchange or account): no money moves, so no drawer and no "refund" button (QA loop 2026-12-03, L1 O-9)
  const onTerms = o.paymentMethod === 'terms' && !!o.companyId;
  const nothingPaid = !isExchange && !onTerms && r.refundTo !== 'store_credit' && o.paidCents <= 0;
  const cashMayMove = isExchange || (!onTerms && r.refundTo !== 'store_credit' && o.paidCents > 0 && (data.firstPay?.method ?? 'cash') === 'cash');
  // Where the money goes when the return is completed (the same order of checks as the service)
  const destination = r.refundTo === 'store_credit' ? tr('Store credit on the customer’s account')
    : r.refundTo === 'exchange' ? tr('Exchange: the refund pays for the replacement items; anything left goes back to the original payment')
    : o.paymentMethod === 'terms' && o.companyId ? tr('Credit note against the company’s account')
    : `${tr('Back to the original payment')}${data.firstPay ? ` (${TENDER[data.firstPay.method] ? tr.msg(TENDER[data.firstPay.method]) : data.firstPay.method})` : ''}`;

  return (
    <>
      <p><a className="adm-back" href="/staff/customer-returns">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{r.number}</h1>
          <div className="adm-sub">{fmtDate(r.createdAt, tr.lang)} · {SOURCES[r.source] ? tr.msg(SOURCES[r.source]) : r.source}{data.by && ` · ${data.by}`}{r.closedAt && ` · ${tr('closed {when}', { when: fmtDate(r.closedAt, tr.lang) })}`}{data.decidedBy && ` ${tr('by {name}', { name: data.decidedBy })}`}</div>
        </div>
        <span className={`adm-pill ${RETURN_PILL[r.status] ?? ''}`}>{tr.msg(label(r.status))}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {r.status === 'requested' && <p className="adm-msg info">{tr('The customer asked for this return in the portal. Accept it to tell them to bring the items in, or decline it.')}</p>}
      {data.approval && (
        <p className={`adm-msg ${data.approval.status === 'completed' ? 'ok' : 'info'}`}>
          {tr('Manager approval')} <a href={`/staff/approvals/${data.approval.id}`}>{data.approval.number}</a>: {data.approval.status === 'completed' ? tr('approved and used for this return') : tr.msg(label(data.approval.status))}.
        </p>
      )}
      {r.note && <p className="adm-msg info" style={{ whiteSpace: 'pre-line' }}>{r.note}</p>}

      <div className="adm-two">
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th>{tr('Reason')}</th><th>{tr('What happened')}</th><th className="adm-num">{tr('Refund')}</th></tr></thead>
            <tbody>
              {lines.map(({ rl, title, sku, lot }) => (
                <tr key={rl.id}>
                  <td>{title}<div className="adm-sub">{sku}{lot && ` · ${tr('lot {lots}', { lots: lot })}`}</div></td>
                  <td className="adm-num">{rl.quantity}</td>
                  <td className="adm-wrap">{RETURN_REASONS[rl.reason as keyof typeof RETURN_REASONS] ? tr.msg(RETURN_REASONS[rl.reason as keyof typeof RETURN_REASONS]) : rl.reason}</td>
                  <td>{rl.disposition ? (DISPOSITIONS[rl.disposition as keyof typeof DISPOSITIONS] ? tr.msg(DISPOSITIONS[rl.disposition as keyof typeof DISPOSITIONS]) : rl.disposition) : <span className="adm-muted">{tr('Not checked in yet')}</span>}</td>
                  <td className="adm-num">{money(rl.refundCents)}</td>
                </tr>
              ))}
              <tr><td colSpan={4}><b>{tr('Total')}</b></td><td className="adm-num"><b>{money(r.refundCents)}</b></td></tr>
            </tbody>
          </table>
        </div>
        <aside className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Sale')}</h2>
          <p><a href={`/staff/orders/${o.id}`}>{o.number}</a><br />{o.customerName ?? tr('Walk-in')}{o.customerPhone && <><br />{phone(o.customerPhone)}</>}</p>
          <h2>{tr('Refund')}</h2>
          <p>{REFUND_TO[r.refundTo] ? tr.msg(REFUND_TO[r.refundTo]) : r.refundTo}<br /><span className="adm-sub">{destination}</span></p>
          {data.exchange && <><h2>{tr('Exchange order')}</h2><p><a href={`/staff/orders/${data.exchange.id}`}>{data.exchange.number}</a> <span className="adm-sub">· {money(data.exchange.totalCents)}</span></p></>}
        </aside>
      </div>

      {r.status === 'requested' && manage && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Review the request')}</h2>
          <form action={reviewReturnAction} className="adm-filters" style={{ marginBottom: 0 }}><button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />{/* Enter in the note does nothing (29 Nov round 2) */}
            <input type="hidden" name="returnId" value={r.id} />
            <label className="grow">{tr('Note to the customer')} <input name="note" placeholder={tr('Optional; sent with the email')} /></label>
            <button className="adm-btn" name="decision" value="accept" formAction={acceptReturnAction}>{tr('Accept the return')}</button>
            <button className="adm-btn ghost" name="decision" value="decline" formAction={declineReturnAction}>{tr('Decline')}</button>
          </form>
        </section>
      )}

      {r.status === 'open' && complete && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Complete the return')}</h2>
          <p className="adm-sub">{tr('Check each item in. Back to stock puts it on sale again; damaged keeps it out of stock on its lot for a supplier claim; missing means it never came back.')}</p>
          {isExchange && (
            <form className="adm-filters" action={`/staff/customer-returns/${r.id}`}>
              <input className="grow" name="find" placeholder={tr('Find the replacement: scan a barcode, or type a SKU or name')} defaultValue={sp.find} aria-label={tr('Find a replacement item')} autoFocus={!!sp.find} />
              <button className="adm-btn ghost">{tr('Find')}</button>
            </form>
          )}
          <form action={completeReturnAction}>
            <input type="hidden" name="returnId" value={r.id} />
            {/* The search comes back with an error, so the replacement needn't be found again (QA loop 2026-12-03, L1 T-21) */}
            {sp.find && <input type="hidden" name="find" value={sp.find} />}
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th><th>{tr('What happens to it')}</th></tr></thead>
                <tbody>
                  {lines.map(({ rl, title }) => (
                    <tr key={rl.id}>
                      <td>{title}<input type="hidden" name="returnLineId" value={rl.id} /></td>
                      <td className="adm-num">{rl.quantity}</td>
                      <td>
                        <select name={`disp_${rl.id}`} defaultValue={rl.reason === 'faulty' || rl.reason === 'warranty' ? 'damaged' : 'restocked'} aria-label={tr('What happens to it')}>
                          {Object.entries(DISPOSITIONS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {isExchange && (
              <>
                <h3>{tr('Replacement items')}</h3>
                {found.length > 0 ? (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Retail price')}</th><th>{tr('Quantity')}</th></tr></thead>
                      <tbody>
                        {found.map((v) => (
                          <tr key={v.id}>
                            <td>{v.product}<div className="adm-sub">{v.variant !== 'Default Title' && `${v.variant} · `}{v.sku}</div><input type="hidden" name="exVariant" value={v.id} /></td>
                            <td className="adm-num">{money(v.priceCents)}</td>
                            <td><input name={`exQty_${v.id}`} type="number" min={0} defaultValue={0} aria-label={tr('Quantity')} style={{ width: 80 }} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="adm-muted">{sp.find ? tr('Nothing matches “{find}”.', { find: sp.find }) : tr('Find the replacement items above first.')}</p>}
                <FindMore count={found.length} find={sp.find} />
                <p className="adm-sub">{tr('The refund of {amount} pays for them. If they cost more, take the difference now and enter it below.', { amount: money(r.refundCents) })}</p>
                <div className="adm-filters">
                  <label>{tr('Customer pays the difference by')}
                    <select name="payMethod" defaultValue=""><option value="">{tr('Nothing more to pay')}</option><option value="cash">{tr('Cash')}</option><option value="bank_transfer">{tr('Bank transfer')}</option><option value="wallet">{tr('Mobile wallet')}</option></select>
                  </label>
                  <label>{tr('Amount ($)')} <input name="payAmount" inputMode="decimal" placeholder="0.00" /></label>
                </div>
              </>
            )}
            {nothingPaid && <p className="adm-msg info">{tr('Nothing has been paid on this order, so nothing is refunded. Completing the return takes these items off what the customer owes.')}</p>}
            {data.drawers.length > 1 && cashMayMove && (
              <div className="adm-filters">
                <label>{tr('Cash comes from or goes into')}
                  {/* No silent default: the wrong drawer comes up short at close (29 Nov test, H4). Preselect only the one this person opened. */}
                  <select name="cashSessionId" required defaultValue={data.drawers.filter((d) => d.openedBy === s.staff.id).length === 1 ? String(data.drawers.find((d) => d.openedBy === s.staff.id)!.id) : ''}>
                    <option value="" disabled>{tr('Choose the drawer')}</option>
                    {data.drawers.map((d) => <option key={d.id} value={d.id}>{d.number}{d.opener ? ` · ${d.opener}` : ''}{d.openedBy === s.staff.id ? ` (${tr('yours')})` : ''}</option>)}
                  </select>
                </label>
              </div>
            )}
            {/* With one drawer open, say which one pays, as the choice does when there are more (QA loop 2026-12-03, O2-21) */}
            {data.drawers.length === 1 && cashMayMove && <p className="adm-sub">{tr('Any cash comes from or goes into the drawer of cash session {number}.', { number: `${data.drawers[0].number}${data.drawers[0].opener ? ` (${data.drawers[0].opener})` : ''}` })}</p>}
            <p><button className="adm-btn">{isExchange ? tr('Complete the exchange') : nothingPaid ? tr('Complete the return') : tr('Complete and refund')}</button></p>
          </form>
        </section>
      )}
    </>
  );
}
