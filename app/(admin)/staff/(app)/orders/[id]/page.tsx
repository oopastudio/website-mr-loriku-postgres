import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { asc, eq, or, and, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, contactFields, decide } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { REASONS } from '@/modules/approvals/service';
import { companies } from '@/modules/customers/schema';
import { staff } from '@/modules/identity/schema';
import { PAYMENT_METHODS } from '@/modules/orders/checkout';
import { deliveryDockets, docketLines } from '@/modules/orders/schema';
import { orderView } from '@/modules/orders/storefront';
import { lots } from '@/modules/inventory/schema';
import { poLines, purchaseOrders } from '@/modules/purchasing/schema';
import { cashSessions, orderLines, orders, paymentPhotos, payments, tills } from '@/modules/sales/schema';
import { Flash } from '../../Flash';
import { canAccounts, canDockets, canReturns } from '../../access';
import { fmtDate, fmtDay } from '../../data';
import { DOCKET_PILL, DOCKET_STATUS } from '../../dockets/data';
import { cancelOrderAction, changeDepositAction, createDocketAction, handOverAction, markReadyAction, requestDepositApprovalAction, specialOrderAction, staffApproveOrderAction, staffDecisionAction, staffDeclineOrderAction } from '../actions';
import { phone } from '@/lib/format';
import { staffTr } from '@/lib/i18n/server';
import { statusLabel } from '../../labels';
import { canReleaseUnpaid, onTerms, owedOn, releasedCents } from '@/modules/orders/unpaid';
import { UnpaidNotice } from '../UnpaidNotice';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Sale') }; }
const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
const dollars = (c: number) => (c / 100).toFixed(2);
const TENDER: Record<string, string> = { cash: 'Cash', bank_transfer: 'Bank transfer', wallet: 'Mobile wallet', store_credit: 'Store credit' };
const CHANNEL: Record<string, string> = { portal: 'Portal order', staff: 'Staff order', exchange: 'Exchange' };
const METHOD: Record<string, string> = { ...PAYMENT_METHODS, wallet: 'Mobile wallet' };
const FULFIL: Record<string, string> = { unfulfilled: 'Not sent yet', ready: 'Ready to collect', partially_fulfilled: 'Partly sent', fulfilled: 'Sent' };
const JOB_PILL: Record<string, string> = { done: 'ok', cancelled: '', proof_sent: 'warn', awaiting_artwork: 'warn' };
const RETURN_PILL: Record<string, string> = { requested: 'warn', open: 'warn', closed: 'ok', declined: 'bad', cancelled: '' };
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const s = await requireStaff();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const tr = await staffTr();
  const sp = await searchParams;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ o: orders, by: staff.name, till: tills.code, session: cashSessions.number }).from(orders).leftJoin(staff, eq(staff.id, orders.staffId))
      .leftJoin(tills, eq(tills.id, orders.tillId)).leftJoin(cashSessions, eq(cashSessions.id, orders.cashSessionId)).where(eq(orders.id, id));
    if (!row) return null;
    const base = {
      ...row,
      lines: await tx.select().from(orderLines).where(eq(orderLines.orderId, id)).orderBy(asc(orderLines.position)),
      pays: await tx.select().from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.id)),
      // Which payments have a slip photo from the till (Han, 9 Dec 2026)
      photoIds: (await tx.select({ id: paymentPhotos.paymentId }).from(paymentPhotos).innerJoin(payments, eq(payments.id, paymentPhotos.paymentId)).where(eq(payments.orderId, id))).map((r) => r.id),
      approvals: await tx.select().from(approvalRequests).where(or(
        and(eq(approvalRequests.refType, 'cart'), eq(approvalRequests.refId, row.o.clientId)),
        and(eq(approvalRequests.refType, 'order'), eq(approvalRequests.refId, row.o.clientId)),
        and(eq(approvalRequests.refType, 'order'), eq(approvalRequests.refId, String(id))),
      )),
    };
    // Lot codes for the lines, not ids (29 Nov test)
    const lotIds = [...new Set(base.lines.flatMap((l) => (l.lots ?? []).map((u) => u.lotId)))];
    const lotCodes = new Map((lotIds.length ? await tx.select({ id: lots.id, code: lots.code }).from(lots).where(inArray(lots.id, lotIds)) : []).map((r) => [r.id, r.code]));
    if (row.o.channel === 'till') return { ...base, lotCodes, extra: null };
    const view = (await orderView(tx, id))!;
    const draftQty = await tx.select({ lineId: docketLines.orderLineId, q: docketLines.quantity }).from(docketLines).innerJoin(deliveryDockets, eq(deliveryDockets.id, docketLines.docketId))
      .where(and(eq(deliveryDockets.orderId, id), eq(deliveryDockets.status, 'draft')));
    const poIds = base.lines.map((l) => l.poLineId).filter((x): x is number => !!x);
    const pos = poIds.length ? await tx.select({ lineId: poLines.id, poId: purchaseOrders.id, number: purchaseOrders.number, status: purchaseOrders.status }).from(poLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, poLines.poId)).where(inArray(poLines.id, poIds)) : [];
    const [company] = row.o.companyId ? await tx.select({ id: companies.id, name: companies.name }).from(companies).where(eq(companies.id, row.o.companyId)) : [];
    const sessions = await tx.select({ id: cashSessions.id, number: cashSessions.number }).from(cashSessions).where(and(eq(cashSessions.locationId, row.o.locationId), eq(cashSessions.status, 'open'), eq(cashSessions.training, false))).orderBy(asc(cashSessions.openedAt));
    return { ...base, lotCodes, extra: { view, draftQty, pos, company: company ?? null, sessions, released: await releasedCents(tx, row.o) } };
  }, s.actor.organisationId);
  if (!data) notFound();
  const o = data.o;
  if (s.actor.roles.every((r) => r.role === 'cashier') && o.staffId !== s.staff.id) notFound();
  const x = data.extra;
  const open = o.status === 'open';
  const approved = o.approval === 'none';
  // Goods that came back (a return completed) aren't owed (QA loop 2026-12-03, L1 O-9)
  const returnedValue = data.lines.reduce((n, l) => n + (l.returned ? Math.round(((l.totalCents + l.taxCents) * l.returned) / l.quantity) : 0), 0);
  const owed = o.paymentMethod === 'terms' ? 0 : Math.max(0, o.totalCents - returnedValue - o.paidCents);
  // (Han, 3 Dec 2026: unpaid orders don't leave) the same sum the docket, dispatch, signing and handover checks use
  const owedToLeave = owedOn(o, data.lines);
  const stillToGo = data.lines.some((l) => l.fulfilled + l.returned < l.quantity);
  const depositDecision = decide(s.actor, 'deposit.change').outcome;
  // Logistics pick, pack and deliver: no prices or payments, and only the delivery address and phone
  const seesMoney = ['sale.create', 'order.manage', 'credit.manage', 'invoice.create'].some((p) => can(s.actor, p as Parameters<typeof can>[1]));
  const contact = contactFields(s.actor);
  const myDepositApprovals = data.approvals.filter((a) => a.type === 'deposit_change' && a.refId === String(o.id) && a.requestedBy === s.actor.staffId);
  const usable = myDepositApprovals.filter((a) => a.status === 'approved' || a.status === 'approved_with_changes');
  const pending = myDepositApprovals.filter((a) => a.status === 'pending');
  const anyFulfilled = data.lines.some((l) => l.fulfilled > 0);
  const readyToSend = data.lines.map((l) => ({ l, ready: (l.stockItemId ? l.committed : l.quantity - l.fulfilled) - (x?.draftQty.filter((d) => d.lineId === l.id).reduce((n, d) => n + d.q, 0) ?? 0) })).filter((r) => r.ready > 0);
  const backordered = data.lines.filter((l) => l.backordered > 0);
  // Pickup can't be marked ready while customisation is unfinished (QA loop 2026-12-03, L1 O-19)
  const openJobs = x?.view.jobs.filter((j) => !['done', 'cancelled'].includes(j.status)) ?? [];
  // A return still open on this order: its items still count as owed until it is completed (QA loop 2026-12-03, L1 O-9)
  const openReturns = x?.view.returns.filter((r) => r.status === 'open' || r.status === 'requested') ?? [];
  // Every docket delivered: say Delivered, not Sent (QA loop 2026-12-03, L1 O-20)
  const delivered = o.fulfilment === 'delivery' && o.fulfilmentStatus === 'fulfilled' && !!x?.view.dockets.length && x.view.dockets.every((d) => d.status === 'cancelled' || d.status.startsWith('delivered')) && x.view.dockets.some((d) => d.status.startsWith('delivered'));

  // The Discount column only when a line has one, so the item name has room beside the payments card
  const lineDisc = seesMoney && data.lines.some((l) => !!l.discountCents);
  return (
    <>
      <p><a className="adm-back" href="/staff/orders">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{o.number}</h1>
          <div className="adm-sub">
            {fmtDate(o.createdAt)}
            {o.channel === 'till' ? <> · {data.till} · {tr('session {n}', { n: data.session ?? '' })} · {data.by}</> : <> · {CHANNEL[o.channel] ? tr.msg(CHANNEL[o.channel]) : o.channel}{o.quoteId && ` ${tr('from a quote')}`}{data.by && ` · ${tr('taken by {name}', { name: data.by })}`} · {o.fulfilment === 'delivery' ? tr('delivery') : tr('pickup')}</>}
            {o.offline && ` · ${tr('made offline')}`}{o.training && ` · ${tr('training')}`}
          </div>
        </div>
        <div className="adm-row">
          {o.flags.map((f) => <span key={f} className="adm-pill bad">{statusLabel(tr, f)}</span>)}
          {x && open && <span className="adm-pill lim">{delivered ? tr('Delivered') : tr.msg(FULFIL[o.fulfilmentStatus] ?? label(o.fulfilmentStatus))}</span>}
          <span className={`adm-pill ${o.status === 'cancelled' ? 'bad' : 'ok'}`}>{o.status === 'cancelled' ? (o.channel === 'till' ? tr('voided') : tr('cancelled')) : tr.msg(o.status)}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      {o.note && <p className="adm-msg info" style={{ whiteSpace: 'pre-line' }}>{o.note}</p>}
      {x && open && approved && stillToGo && !onTerms(o) && <UnpaidNotice tr={tr} orderId={o.id} owed={owedToLeave} released={x.released} step={o.fulfilment === 'pickup' ? 'handover' : 'docket'} canRelease={canReleaseUnpaid(s.actor, o.locationId)} back={`/staff/orders/${o.id}`} />}

      {x && open && o.approval === 'buyer' && <p className="adm-msg info">{tr('Waiting for the company’s buyer admin to approve this order. No stock is set aside until they do.')}</p>}
      {x && open && o.approval === 'staff' && (
        <section className="adm-card" style={{ marginBottom: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Waiting for approval')}</h2>
          <p className="adm-muted">{tr('The account is on credit hold, or this order takes it over its credit limit, so the Owner or Accountant decides whether this order goes ahead. No stock is set aside until it is approved.')}{/* (QA loop 2026-12-03, W5-2) */}</p>
          {can(s.actor, 'credit.release') ? (
            <form action={staffDecisionAction} className="adm-filters" style={{ marginBottom: 0 }}><button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />{/* Enter in the note does nothing (29 Nov round 2) */}
              <input type="hidden" name="orderId" value={o.id} />
              <label className="grow">{tr('Note for the customer (optional)')} <input name="note" maxLength={300} placeholder={tr('For example: approved until the March invoice is paid')} /></label>
              <button className="adm-btn" name="decision" value="approve" formAction={staffApproveOrderAction}>{tr('Approve order')}</button>
              <button className="adm-btn danger" name="decision" value="reject" formAction={staffDeclineOrderAction}>{tr('Decline and cancel')}</button>
            </form>
          ) : <p className="adm-muted" style={{ marginBottom: 0 }}>{tr('Your role can’t release credit holds.')}</p>}
        </section>
      )}

      <div className="adm-two">
        {/* Lines wrap to fit beside the payments card and stack as cards on a phone; the totals sit under the
            table, outside any sideways scroll, so they are always in view (pre-production test 13 Dec, #13). */}
        <div className="adm-order-main">
        <div className="adm-table-wrap">
          <table className={`adm-table adm-lines${lineDisc ? ' has-disc' : ''}`} aria-label={tr('Items')}>
            <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Qty')}</th>{seesMoney && <><th className="adm-num">{tr('Price')}</th>{lineDisc && <th className="adm-num">{tr('Discount')}</th>}<th className="adm-num">{tr('Total')}</th></>}</tr></thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.title}<div className="adm-sub">{l.sku}{l.custom && ` · ${tr('custom item')}`}{seesMoney && l.listPriceCents != null && l.listPriceCents !== l.unitPriceCents && ` · ${tr('list {price}', { price: money(l.listPriceCents) })}`}{l.lots?.length ? ` · ${tr('lot {lots}', { lots: l.lots.map((u) => data.lotCodes.get(u.lotId) ?? u.lotId).join(', ') })}` : ''}</div>
                    {x && <div className="adm-sub">{[l.committed && tr('{n} set aside', { n: l.committed }), l.fulfilled && tr('{n} sent', { n: l.fulfilled }), l.backordered && tr('{n} on back order', { n: l.backordered }), l.returned && tr('{n} returned', { n: l.returned }), l.special && tr('special order')].filter(Boolean).join(' · ')}</div>}
                    {l.names?.length ? <div className="adm-sub">{tr('Names: {names}', { names: l.names.join(', ') })}</div> : null}
                  </td>
                  <td className="adm-num" data-label={tr('Qty')}>{l.quantity}</td>{seesMoney && <><td className="adm-num" data-label={tr('Price')}>{money(l.unitPriceCents)}</td>{lineDisc && <td className={`adm-num${l.discountCents ? '' : ' adm-lines-empty'}`} data-label={tr('Discount')}>{l.discountCents ? money(-l.discountCents) : ''}</td>}<td className="adm-num" data-label={tr('Total')}>{money(l.totalCents)}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {seesMoney && (
          <dl className="adm-totals">
            <div><dt>{tr('Subtotal')}</dt><dd>{money(o.subtotalCents)}</dd></div>
            {o.discountCents > 0 && <div><dt>{tr('Discount')}</dt><dd>{money(-o.discountCents)}</dd></div>}
            {o.deliveryFeeCents > 0 && <div><dt>{tr('Delivery')}</dt><dd>{money(o.deliveryFeeCents)}</dd></div>}
            {o.taxCents > 0 && <div><dt>{tr('Tax')}</dt><dd>{money(o.taxCents)}</dd></div>}
            <div className="adm-totals-grand"><dt>{tr('Total')}</dt><dd>{money(o.totalCents)}</dd></div>
          </dl>
        )}
        </div>
        <aside className="adm-card">
          {seesMoney && <>
          <h2 style={{ marginTop: 0 }}>{tr('Payments')}</h2>
          {x && (
            <>
              <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Method')}</span><b>{o.paymentMethod ? tr.msg(METHOD[o.paymentMethod] ?? label(o.paymentMethod)) : '—'}</b></div>
              <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Deposit due')}</span><b>{o.depositDueCents ? money(o.depositDueCents) : tr('None')}</b></div>
              <div className="adm-between" style={{ marginBottom: 8 }}><span>{tr('Paid')}</span><b>{money(o.paidCents)}</b></div>
              <div className="adm-between" style={{ marginBottom: 12 }}><span>{tr('Still owed')}</span><b>{o.status === 'cancelled' && !o.paidCents ? tr('Nothing, order cancelled') : o.paymentMethod === 'terms' ? tr('Invoiced') : money(owed)}</b></div>
              {returnedValue > 0 && o.paymentMethod !== 'terms' && <p className="adm-sub" style={{ marginTop: -8 }}>{tr('{amount} of goods came back, so it isn’t owed.', { amount: money(returnedValue) })}</p>}
              {openReturns.length > 0 && o.paymentMethod !== 'terms' && o.status === 'open' && <p className="adm-msg info">{tr('Return {number} is still open. Complete it to take its items off what is owed, or to refund what was paid for them.', { number: openReturns.map((r) => r.number).join(', ') })}</p>}
            </>
          )}
          {data.pays.map((p) => <div key={p.id} className="adm-between" style={{ marginBottom: 8 }}><span>{TENDER[p.method] ? tr.msg(TENDER[p.method]) : p.method}{p.kind === 'deposit' && <span className="adm-sub"> · {tr('deposit')}</span>}{p.reference && <span className="adm-sub"> · {p.reference}</span>}{p.status !== 'captured' && <span className="adm-sub"> · {tr.msg(p.status)}</span>}{data.photoIds.includes(p.id) && <> · <a href={`/staff/payments/${p.id}/photo`} target="_blank" rel="noopener">{tr('Slip photo')}</a></>}</span><b>{money(p.amountCents)}</b></div>)}
          {!data.pays.length && o.status !== 'cancelled' && <p className="adm-muted">{tr('Not paid yet.')}</p>}
          <p><span className={`adm-pill ${o.paymentStatus === 'paid' ? 'ok' : 'warn'}`}>{statusLabel(tr, o.paymentStatus)}</span></p>

          {x && open && depositDecision !== 'deny' && (
            <details>
              <summary className="adm-sub" style={{ cursor: 'pointer', minHeight: 32 }}>{tr('Change the deposit')}</summary>
              {depositDecision === 'approval' && (
                <>
                  <p className="adm-muted">{tr('Your role needs a Manager’s approval to change a deposit.')}</p>
                  {pending.map((a) => <p key={a.id} className="adm-sub">{tr('Request')} <a href={`/staff/approvals/${a.id}`}>{a.number}</a> {tr('for {amount} is waiting.', { amount: money(a.amountCents ?? 0) })}</p>)}
                  <form action={requestDepositApprovalAction} className="adm-form" style={{ marginBottom: 12 }}>
                    <input type="hidden" name="orderId" value={o.id} />
                    <label>{tr('New deposit ($)')} <input name="deposit" inputMode="decimal" required placeholder={tr('0.00 to waive')} /></label>
                    <label>{tr('Reason')} <select name="reason">{REASONS.deposit_change.map((r) => <option key={r} value={r}>{tr.msg(r)}</option>)}</select></label>
                    <label>{tr('Note')} <input name="note" maxLength={300} /></label>
                    <div><button className="adm-btn ghost small">{tr('Ask a Manager')}</button></div>
                  </form>
                </>
              )}
              {(depositDecision !== 'approval' || usable.length > 0) && (
                <form action={changeDepositAction} className="adm-form">
                  <input type="hidden" name="orderId" value={o.id} />
                  <label>{tr('New deposit ($)')} <input name="deposit" inputMode="decimal" required defaultValue={dollars(usable[0]?.approvedAmountCents ?? usable[0]?.amountCents ?? o.depositDueCents)} /></label>
                  {depositDecision === 'approval' && <label>{tr('Approval')} <select name="approvalId">{usable.map((a) => <option key={a.id} value={a.id}>{a.number} · {money(a.approvedAmountCents ?? a.amountCents ?? 0)}</option>)}</select></label>}
                  <div><button className="adm-btn small">{tr('Save deposit')}</button></div>
                </form>
              )}
            </details>
          )}

          </>}
          {(o.customerName || o.customerPhone || x?.company) && (
            <>
              <h2 style={seesMoney ? undefined : { marginTop: 0 }}>{tr('Customer')}</h2>
              <p>
                {o.customerName}{o.customerName && <br />}{contact.phone && phone(o.customerPhone)}{contact.email && o.customerEmail && <><br />{o.customerEmail}</>}
                {x?.company && <><br />{canAccounts(s.actor) ? <a href={`/staff/accounts/${x.company.id}`}>{x.company.name}</a> : x.company.name}</>}
                {o.clientPo && <><br /><span className="adm-sub">{tr('Their PO {po}', { po: o.clientPo })}</span></>}
              </p>
              {contact.address && o.deliveryAddress && <p className="adm-sub" style={{ whiteSpace: 'pre-line' }}>{tr('Deliver to: {address}', { address: o.deliveryAddress })}</p>}
            </>
          )}
          {data.approvals.length > 0 && <><h2>{tr('Approvals')}</h2>{data.approvals.map((a) => <p key={a.id} style={{ margin: '0 0 4px' }}><a href={`/staff/approvals/${a.id}`}>{a.number}</a> <span className="adm-sub">{statusLabel(tr, a.type)} · {statusLabel(tr, a.status)}{a.decidedOnTill && ` · ${tr('on till')}`}</span></p>)}</>}
        </aside>
      </div>

      {x && (
        <div className="adm-two" style={{ marginTop: 24 }}>
          <div>
            {backordered.length > 0 && (
              <section className="adm-card" style={{ marginBottom: 24 }}>
                <h2 style={{ marginTop: 0 }}>{tr('Back orders')}</h2>
                <p className="adm-muted">{tr('These units are filled oldest order first as stock arrives. Order from the supplier to add them to a draft purchase order.')}</p>
                <div className="adm-table-wrap">
                  <table className="adm-table">
                    <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Waiting')}</th></tr></thead>
                    <tbody>
                      {backordered.map((l) => {
                        const po = x.pos.find((p) => p.lineId === l.poLineId);
                        return (
                          <tr key={l.id}>
                            <td>
                              {l.title}<div className="adm-sub">{l.sku}</div>
                              {/* The action sits under the item, so it is on screen at phone width (QA loop 2026-12-03, L1 O-33) */}
                              {l.special ? <div>{tr('Special order')}{po && <> {tr('on')} <a href={`/staff/purchasing/orders/${po.poId}`}>{po.number}</a> <span className="adm-sub">{statusLabel(tr, po.status)}</span></>}</div>
                                : open && l.stockItemId && can(s.actor, 'po.draft') ? (
                                  <form action={specialOrderAction} style={{ marginTop: 8 }}><input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="orderLineId" value={l.id} /><button className="adm-btn ghost small" style={{ whiteSpace: 'normal', minHeight: 44, maxWidth: '100%' }}>{tr('Order from supplier')}</button>{/* wraps at phone width (29 Nov round 2, R2-L9) */}</form>
                                ) : null}
                            </td>
                            <td className="adm-num">{l.backordered}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {(o.fulfilment === 'delivery' || x.view.dockets.length > 0) && (
              <section className="adm-card" style={{ marginBottom: 24 }}>
                <h2 style={{ marginTop: 0 }}>{tr('Delivery dockets')}</h2>
                {x.view.dockets.length > 0 ? (
                  <div className="adm-table-wrap">
                    <table className="adm-table">
                      <thead><tr><th>{tr('Docket')}</th><th className="adm-num">{tr('Packages')}</th><th>{tr('Dispatched')}</th><th>{tr('Status')}</th></tr></thead>
                      <tbody>
                        {x.view.dockets.map((d) => (
                          <tr key={d.id}>
                            <td>{canDockets(s.actor) ? <a href={`/staff/dockets/${d.id}`}>{d.number}</a> : d.number}{d.vehicle && <div className="adm-sub">{d.vehicle}</div>}</td>
                            <td className="adm-num">{d.packages}</td>
                            <td>{d.dispatchedAt ? fmtDate(d.dispatchedAt) : <span className="adm-muted">{tr('Not yet')}</span>}</td>
                            <td><span className={`adm-pill ${DOCKET_PILL[d.status] ?? ''}`}>{tr.msg(DOCKET_STATUS[d.status] ?? label(d.status))}</span>{d.receivedByName && <div className="adm-sub">{tr('Signed by {name}', { name: d.receivedByName })}</div>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="adm-muted">{tr('No dockets yet.')}</p>}

                {open && approved && o.fulfilment === 'delivery' && can(s.actor, 'order.pick_pack_dispatch') && (
                  readyToSend.length > 0 ? (
                    <form action={createDocketAction} style={{ marginTop: 16 }}>
                      <h3 style={{ marginTop: 0 }}>{tr('New delivery docket')}</h3>
                      <input type="hidden" name="orderId" value={o.id} /><input type="hidden" name="key" value={randomUUID()} />{/* a double-click makes one docket (QA loop 2026-12-03, L1 O-11) */}
                      <div className="adm-table-wrap">
                        <table className="adm-table">
                          <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Ready to send')}</th><th>{tr('On this docket')}</th></tr></thead>
                          <tbody>
                            {readyToSend.map(({ l, ready }) => (
                              <tr key={l.id}>
                                <td>{l.title}<div className="adm-sub">{l.sku}</div><input type="hidden" name="lineId" value={l.id} /></td>
                                <td className="adm-num">{ready}</td>
                                <td><input name={`qty_${l.id}`} type="number" min={0} max={ready} defaultValue={ready} aria-label={tr('Quantity of {item}', { item: l.title })} style={{ width: 90 }} /></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="adm-filters" style={{ marginTop: 12, marginBottom: 0 }}>
                        <label>{tr('Packages')} <input name="packages" type="number" min={1} defaultValue={1} style={{ minWidth: 0, width: 90 }} /></label>
                        <label className="grow">{tr('Address')} <textarea name="address" rows={2} defaultValue={o.deliveryAddress ?? ''} placeholder={tr('Where it goes')} /></label>
                        <button className="adm-btn">{tr('Create docket')}</button>
                      </div>
                    </form>
                  ) : <p className="adm-muted">{data.lines.every((l) => l.fulfilled >= l.quantity) ? tr('Everything on this order has been sent.') /* not "Nothing is ready to send" (QA loop 2026-12-03, O2-23) */ : tr('Nothing is ready to send. Stock that is set aside and not on a draft docket can go out.')}</p>
                )}
              </section>
            )}

            {x.view.jobs.length > 0 && (
              <section className="adm-card" style={{ marginBottom: 24 }}>
                <div className="adm-between"><h2 style={{ margin: 0 }}>{tr('Customisation')}</h2>{can(s.actor, 'customisation.view') && <a href="/staff/customisation">{tr('All jobs')}</a>}</div>
                {x.view.jobs.map((j) => (
                  <div key={j.id} className="adm-between" style={{ marginTop: 8 }}>
                    <span>{j.number} <span className="adm-sub">{statusLabel(tr, j.service)}{j.dueOn && ` · ${tr('due {date}', { date: fmtDay(j.dueOn) })}`}</span></span>
                    <span className={`adm-pill ${JOB_PILL[j.status] ?? 'lim'}`}>{statusLabel(tr, j.status)}</span>
                  </div>
                ))}
              </section>
            )}

            {x.view.returns.length > 0 && (
              <section className="adm-card" style={{ marginBottom: 24 }}>
                <h2 style={{ marginTop: 0 }}>{tr('Returns')}</h2>
                {x.view.returns.map((r) => (
                  <div key={r.id} className="adm-between" style={{ marginTop: 8 }}>
                    <span>{canReturns(s.actor) ? <a href={`/staff/customer-returns/${r.id}`}>{r.number}</a> : r.number} <span className="adm-sub">{fmtDate(r.createdAt)}{r.source === 'docket' && ` · ${tr('at delivery')}`}{seesMoney && r.refundCents ? ` · ${tr('refund {amount}', { amount: money(r.refundCents) })}` : ''}</span></span>
                    <span className={`adm-pill ${RETURN_PILL[r.status] ?? ''}`}>{statusLabel(tr, r.status)}</span>
                  </div>
                ))}
              </section>
            )}
          </div>

          <div>
            {o.fulfilment === 'pickup' && open && approved && (
              <section className="adm-card" style={{ marginBottom: 24 }}>
                <h2 style={{ marginTop: 0 }}>{tr('Pickup')}</h2>
                {x.view.slot && <p>{tr('Booked for {when}', { when: fmtDate(x.view.slot.startsAt) })}</p>}
                {o.fulfilmentStatus !== 'ready' ? (
                  // Not offered while something still has to happen first (QA loop 2026-12-03, L1 O-19 and O-33)
                  backordered.length > 0 ? <p className="adm-muted">{tr('Waiting for back-ordered stock. It can be packed when everything is in.')}</p>
                  : openJobs.length > 0 ? <p className="adm-muted">{tr('Waiting for customisation {jobs} to finish. Then it can be packed.', { jobs: openJobs.map((j) => j.number).join(', ') })}</p>
                  : can(s.actor, 'order.pick_pack_dispatch') ? (
                    <form action={markReadyAction}>
                      <input type="hidden" name="orderId" value={o.id} />
                      <p className="adm-muted">{tr('When everything is packed, mark it ready. The customer gets a pickup code by email.')}</p>
                      <button className="adm-btn">{tr('Mark ready to collect')}</button>
                    </form>
                  ) : <p className="adm-muted">{tr('Being packed.')}</p>
                ) : can(s.actor, 'sale.create') ? (
                  <form action={handOverAction} className="adm-form">
                    <input type="hidden" name="orderId" value={o.id} />
                    <p className="adm-muted" style={{ margin: 0 }}>{tr('Ask for the 6-digit pickup code from the customer’s email.')}</p>
                    <label>{tr('Pickup code')} <input name="code" inputMode="numeric" autoComplete="off" required maxLength={16} /></label>
                    {owed > 0 && (
                      <>
                        <label>{tr('Payment taken now ($)')} <input name="amount" inputMode="decimal" defaultValue={dollars(owed)} /></label>
                        <label>{tr('Paid by')} <select name="method"><option value="cash">{tr('Cash')}</option><option value="bank_transfer">{tr('Bank transfer')}</option><option value="wallet">{tr('Mobile wallet')}</option></select></label>
                        <label>{tr('Reference')} <input name="reference" maxLength={120} placeholder={tr('Transfer or wallet reference')} /></label>
                        {x.sessions.length > 0 && <label>{tr('Cash drawer')} <select name="cashSessionId"><option value="">{tr('Not in a drawer')}</option>{x.sessions.map((c) => <option key={c.id} value={c.id}>{c.number}</option>)}</select></label>}
                      </>
                    )}
                    <div><button className="adm-btn">{tr('Hand over')}</button></div>
                    {o.pickupCode && (
                      <details>
                        <summary className="adm-sub" style={{ cursor: 'pointer', minHeight: 32 }}>{tr('Customer lost the code?')}</summary>
                        <p className="adm-sub">{tr('Check their ID against the order name first. The code is')} <code>{o.pickupCode}</code>.</p>
                      </details>
                    )}
                  </form>
                ) : <p>{tr('Ready to collect.')}</p>}
              </section>
            )}

            {open && !anyFulfilled && can(s.actor, 'order.manage') && (
              <section className="adm-card">
                <h2 style={{ marginTop: 0 }}>{tr('Cancel order')}</h2>
                <p className="adm-muted">{tr('Stock set aside for it becomes available again and the customer is told.')}{o.paidCents > 0 && ` ${tr('{amount} has been paid: the Owner and Accountant are told a refund is due.', { amount: money(o.paidCents) })}`}</p>
                <form action={cancelOrderAction} className="adm-form">
                  <input type="hidden" name="orderId" value={o.id} />
                  <label>{tr('Reason')} <input name="reason" required maxLength={300} placeholder={tr('For example: customer asked by phone')} /></label>
                  <div><button className="adm-btn danger">{tr('Cancel order')}</button></div>
                </form>
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}
