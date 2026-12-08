import type { Metadata } from 'next';
import { money as fmtMoney } from '@/lib/format';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { decide } from '@/lib/permissions';
import type { Permission } from '@/lib/permissions/matrix';
import { approvalRequests } from '@/modules/approvals/schema';
import { recentRequestsBy, TYPES } from '@/modules/approvals/service';
import { staff } from '@/modules/identity/schema';
import { orderLines, orders, payments, tills } from '@/modules/sales/schema';
import { approveRequestAction, decideAction, rejectRequestAction } from '../actions';
import { Flash, type FlashParams } from '../../Flash';
import { fmtDate } from '../../data';
import { label } from '../../purchasing/data';
import { facts, headline, kindLabel, shownStatus } from '../describe';
import { staffTr } from '@/lib/i18n/server';
import { statusLabel } from '../../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Approval') };
}
const money = (c: number | null | undefined) => (c == null ? '—' : fmtMoney(c / 100));
const PILL: Record<string, string> = { pending: 'warn', approved: 'ok', approved_with_changes: 'ok', completed: 'ok', rejected: 'bad' };

export default async function ApprovalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [row] = await tx.select({ r: approvalRequests, by: staff.name, till: tills.code }).from(approvalRequests).leftJoin(staff, eq(staff.id, approvalRequests.requestedBy)).leftJoin(tills, eq(tills.id, approvalRequests.tillId)).where(eq(approvalRequests.id, id));
    if (!row) return null;
    const [decider] = row.r.decidedBy ? await tx.select({ name: staff.name }).from(staff).where(eq(staff.id, row.r.decidedBy)) : [];
    return { ...row, decider: decider?.name, recent: await recentRequestsBy(tx, row.r.requestedBy, id), facts: await facts(tx, row.r), voided: await voidFacts(tx, row.r) };
  }, orgId);
  if (!data) notFound();
  const r = data.r;
  const approver = r.requestedBy !== s.staff.id && decide(s.actor, r.permission as Permission, { locationId: r.locationId }).outcome === 'allow';
  if (!approver && r.requestedBy !== s.staff.id) notFound();
  const details = r.details as Record<string, unknown>;
  const tr = await staffTr();
  const status = shownStatus(r);
  const head = headline(r);
  const isDeposit = r.type === 'deposit_change';
  const n = (k: string) => (details[k] == null ? null : Number(details[k]));

  return (
    <>
      <p><a className="adm-back" href="/staff/approvals">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{head.kind === 'free_text' ? tr('Quote free-text items') : tr.msg(TYPES[r.type as keyof typeof TYPES]?.label ?? r.type)} · {r.number}</h1>
          <div className="adm-sub">{tr('Asked by {name}', { name: data.by ?? '' })} {data.till && tr('on {till}', { till: data.till })} · {fmtDate(r.createdAt, tr.lang)}</div>
        </div>
        <span className={`adm-pill ${PILL[status] ?? ''}`}>{statusLabel(tr, status)}</span>
      </div>
      <Flash {...await searchParams} />
      <div className="adm-two">
        <div className="adm-card">
          <h2 style={{ marginTop: 0 }}>{tr('Request')}</h2>
          <p style={{ fontSize: 28, fontWeight: 800, margin: '4px 0' }}>{head.kind === 'rows' ? (head.cents == null ? '—' : tr('{n} rows', { n: head.cents.toLocaleString('en-AU') })) : money(head.cents)}</p>
          {r.type === 'void' && <p className="adm-sub" style={{ marginTop: 0 }}>{tr('To give back to the customer')}</p>}{/* (QA loop 2026-12-03, TF3-6) */}
          {head.kind === 'free_text' && <p className="adm-sub" style={{ marginTop: 0 }}>{tr('Value of free-text items. Nothing is taken off the list price.')}</p>}
          {data.voided !== undefined ? <VoidWhat sale={data.voided} number={String(details.number ?? r.refId)} tr={tr} /> : <What r={r} details={details} facts={data.facts} tr={tr} n={n} />}
          <p><b>{tr('Reason:')}</b> {tr.msg(r.reason)}{r.note && <><br /><b>{tr('Note:')}</b> {r.note}</>}</p>
          {r.decidedAt && <p><b>{r.status === 'rejected' ? tr('Rejected') : tr('Approved')}</b> {tr('by {name}', { name: data.decider ?? '' })} {r.decidedOnTill && tr('on the till with their PIN')} · {fmtDate(r.decidedAt, tr.lang)}{r.approvedAmountCents != null && r.approvedAmountCents !== r.amountCents && <> · {tr('for {amount}', { amount: money(r.approvedAmountCents) })}</>}{r.decisionNote && <><br />{r.decisionNote}</>}</p>}
          {r.expiresAt && ['approved', 'approved_with_changes'].includes(r.status) && <p className="adm-sub">{status === 'expired' ? tr('This approval expired unused on {date}.', { date: fmtDate(r.expiresAt, tr.lang) }) : tr('Unused approvals expire {date}.', { date: fmtDate(r.expiresAt, tr.lang) })}</p>}
        </div>
        <aside className="adm-card">
          {r.status === 'pending' && approver ? (
            <>
              <h2 style={{ marginTop: 0 }}>{tr('Decide')}</h2>
              <form className="adm-form" action={decideAction}><button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />{/* Enter in the note does nothing (29 Nov round 2) */}
                <input type="hidden" name="id" value={r.id} />
                {r.amountCents != null && r.amountCents > 0 && !isDeposit && r.type !== 'void' /* a void is all or nothing (QA loop 2026-12-03, L1 T-22) */ && <label>{tr('Approve a lower amount')} <small>{tr('Optional. Leave blank to approve as asked.')}</small><input name="approvedAmount" inputMode="decimal" placeholder={(r.amountCents / 100).toFixed(2)} /></label>}
                <label>{tr('Note')} <small>{tr('Needed when rejecting.')}</small><input name="note" /></label>
                <div className="adm-row">
                  <button className="adm-btn" name="decision" value="approve" formAction={approveRequestAction}>{tr('Approve')}</button>
                  <button className="adm-btn danger" name="decision" value="reject" formAction={rejectRequestAction}>{tr('Reject')}</button>
                </div>
              </form>
            </>
          ) : <p className="adm-muted">{r.status === 'pending' ? tr('Waiting for a Manager or the Owner.') : tr('Decided.')}</p>}
          <h2>{tr('{name}’s recent requests', { name: data.by ?? '' })}</h2>
          {data.recent.map((x) => <div key={x.id} className="adm-between" style={{ marginBottom: 4 }}><a href={`/staff/approvals/${x.id}`}>{x.number}</a><span className="adm-sub">{(() => { const h = headline(x); return <>{h.kind === 'free_text' ? tr('Quote free-text items') : tr.msg(TYPES[x.type as keyof typeof TYPES]?.label ?? x.type)}{h.kind === 'rows' ? '' : ` · ${money(h.cents)}`}</>; })()} · {statusLabel(tr, shownStatus(x))}</span>{/* not $0.00 for free-text items (QA loop 2026-12-03, L1 O-12) */}</div>)}
          {!data.recent.length && <p className="adm-muted">{tr('None before this.')}</p>}
        </aside>
      </div>
    </>
  );
}

/**
 * What a till void is for: the sale's items, its total, what was received and what is still awaited, so the approver
 * sees why the amount can be $0.00; and a sale the server never recorded says so (QA loop 2026-12-03, TF3-6, TF3-3).
 * Undefined when the request isn't a void of a sale; null when the sale isn't on the server.
 */
async function voidFacts(tx: Parameters<Parameters<typeof withOrg>[0]>[0], r: { type: string; refType: string; refId: string; organisationId: number }) {
  if (r.type !== 'void' || r.refType !== 'order') return undefined;
  const [o] = await tx.select({ id: orders.id, number: orders.number, totalCents: orders.totalCents, status: orders.status }).from(orders).where(and(eq(orders.organisationId, r.organisationId), eq(orders.clientId, r.refId))).limit(1);
  if (!o) return null;
  const lines = await tx.select({ title: orderLines.title, sku: orderLines.sku, quantity: orderLines.quantity, totalCents: orderLines.totalCents }).from(orderLines).where(eq(orderLines.orderId, o.id)).orderBy(orderLines.position);
  const pays = await tx.select({ amountCents: payments.amountCents, status: payments.status }).from(payments).where(eq(payments.orderId, o.id));
  const received = pays.filter((p) => p.status === 'captured' && p.amountCents > 0).reduce((n, p) => n + p.amountCents, 0);
  // Still awaited, or already cancelled by the void (a transfer that never came in is kept as a positive "refunded" row)
  const awaiting = pays.filter((p) => p.status === 'awaiting' || (p.status === 'refunded' && p.amountCents > 0)).reduce((n, p) => n + p.amountCents, 0);
  return { ...o, lines, received, awaiting };
}

function VoidWhat({ sale, number, tr }: { sale: Awaited<ReturnType<typeof voidFacts>>; number: string; tr: Awaited<ReturnType<typeof staffTr>> }) {
  if (!sale) return <p className="adm-msg error">{tr('Sale {number} isn’t on the server: the till’s sale was refused, so there is nothing to void. Reject this request and deal with the refused sale from its notice.', { number })}</p>;
  const row = (label: string, value: React.ReactNode) => <tr><th scope="row" style={{ textAlign: 'left', whiteSpace: 'normal' }}>{label}</th><td className="adm-num">{value}</td></tr>;
  return (
    <div className="adm-table-wrap" style={{ margin: '8px 0 12px' }}>
      <table className="adm-table">
        <thead><tr><th style={{ textAlign: 'left' }}><a href={`/staff/orders/${sale.id}`}>{sale.number}</a></th><th className="adm-num">{tr('Amount')}</th></tr></thead>
        <tbody>
          {sale.lines.map((l, i) => <tr key={i}><td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{l.quantity} × {l.title}{l.sku && <span className="adm-sub"> · {l.sku}</span>}</td><td className="adm-num">{money(l.totalCents)}</td></tr>)}
          {row(tr('Sale total'), money(sale.totalCents))}
          {row(tr('Received, given back on the void'), money(sale.received))}
          {sale.awaiting > 0 && row(tr('Bank transfer not arrived, cancelled on the void'), money(sale.awaiting))}
        </tbody>
      </table>
    </div>
  );
}

/** The request's own facts, per type (29 Nov test, M4; round 2 R2-L1 and R2-L2). Till requests read as before. */
function What({ r, details, facts: f, tr, n }: { r: { type: string; refType: string; refId: string; amountCents: number | null }; details: Record<string, unknown>; facts: Awaited<ReturnType<typeof facts>>; tr: Awaited<ReturnType<typeof staffTr>>; n: (k: string) => number | null }) {
  if (r.type === 'stock_adjust' && f.stock) {
    const s = f.stock;
    const q = n('quantity');
    return (
      <table className="adm-table" style={{ margin: '8px 0 12px' }}><tbody>
        <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Item')}</th><td><a href={`/staff/inventory/${r.refId}`}>{s.item}</a>{s.sku && <span className="adm-sub"> · {s.sku}</span>}</td></tr>
        <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Change')}</th><td>{tr.msg(kindLabel(details.kind))}</td></tr>
        <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Quantity')}</th><td>{q == null ? '—' : `${details.kind === 'correction' && q > 0 ? '+' : ''}${q}`}</td></tr>
        {s.location && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Location')}</th><td>{s.location}</td></tr></>}
        {s.lot && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Lot')}</th><td>{s.lot}</td></tr></>}
        {s.onHand && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('There now')}</th><td>{tr('{available} available, {damaged} damaged, {hold} on hold', { available: s.onHand.available, damaged: s.onHand.damaged, hold: s.onHand.onHold })}</td></tr></>}
        {typeof details.note === 'string' && details.note && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Note')}</th><td>{details.note}</td></tr></>}
      </tbody></table>
    );
  }
  if (r.type === 'export') return (
    <table className="adm-table" style={{ margin: '8px 0 12px' }}><tbody>
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Report')}</th><td>{details.kind === 'journal' ? tr('Accounting journal') : details.kind === 'ledger' ? tr('Stock history') : String(details.number ?? details.kind ?? '')}</td></tr>
      {details.from != null && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Dates')}</th><td>{String(details.from)} – {String(details.to ?? '')}</td></tr></>}
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Rows')}</th><td>{n('rows') == null ? tr('Not counted') : n('rows')!.toLocaleString('en-AU')}</td></tr>
    </tbody></table>
  );
  if (r.type === 'discount' && r.refType === 'quote') return (
    <>
    <table className="adm-table" style={{ margin: '8px 0 12px' }}><tbody>
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Quote')}</th><td><a href={`/staff/quotes/${r.refId}`}>{String(details.number ?? r.refId)}</a></td></tr>
      {n('subtotalCents') != null && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Subtotal')}</th><td>{money(n('subtotalCents'))}</td></tr></>}
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Discount')}</th><td>{money(n('discountCents') ?? 0)}</td></tr>
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Prices under list')}</th><td>{money(n('belowListCents') ?? 0)}</td></tr>
      {(n('freeTextLines') ?? 0) > 0 && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Free-text items')}</th><td>{tr('{n} lines worth {amount}', { n: n('freeTextLines')!, amount: money(n('freeTextCents') ?? 0) })}</td></tr></>}
    </tbody></table>
    {/* The lines themselves, so the approver can judge the free-text items and prices (QA loop 2026-12-03, L1 O-12) */}
    {!!f.quoteLines?.length && (
      <div className="adm-table-wrap" style={{ marginBottom: 12 }}>
        <table className="adm-table">
          <thead><tr><th>{tr('Lines on the quote now')}</th><th className="adm-num">{tr('Qty')}</th><th className="adm-num">{tr('Price')}</th><th className="adm-num">{tr('List price')}</th></tr></thead>
          <tbody>{f.quoteLines.map((l, i) => <tr key={i}><td className="adm-wrap">{l.title}<div className="adm-sub">{l.freeText ? tr('free-text item') : l.sku}</div></td><td className="adm-num">{l.quantity}</td><td className="adm-num">{money(l.unitPriceCents)}</td><td className="adm-num">{l.listCents == null ? '—' : money(l.listCents)}</td></tr>)}</tbody>
        </table>
      </div>
    )}
    </>
  );
  if (r.type === 'deposit_change') return (
    <table className="adm-table" style={{ margin: '8px 0 12px' }}><tbody>
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Order')}</th><td><a href={`/staff/orders/${r.refId}`}>{f.deposit?.number ?? String(details.number ?? r.refId)}</a></td></tr>
      {f.deposit && <><tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Order total')}</th><td>{money(f.deposit.totalCents)}</td></tr></>}
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('Deposit now')}</th><td>{money(f.deposit?.depositCents ?? n('oldDepositCents'))}</td></tr>
      <tr><th scope="row" style={{ textAlign: 'left', width: '40%' }}>{tr('New deposit asked for')}</th><td>{money(r.amountCents)}</td></tr>
    </tbody></table>
  );
  // A till sale: the items with their prices (was/now), the totals and the customer, not the cart's id (QA loop 2026-12-03, L1 T-9)
  if (r.refType === 'cart' && Array.isArray(details.items)) {
    const items = details.items as { title?: string; sku?: string | null; quantity?: number; unitPriceCents?: number; listPriceCents?: number | null; discountCents?: number }[];
    // At phone width the item names wrap and the old price goes under the new one, so the table fits (QA loop 2026-12-03, TF2-7)
    return (
      <div className="adm-table-wrap" style={{ margin: '8px 0 12px' }}>
      <table className="adm-table">
        <thead><tr><th style={{ textAlign: 'left' }}>{tr('Item')}</th><th className="adm-num">{tr('Quantity')}</th><th className="adm-num">{tr('Price')}</th></tr></thead>
        <tbody>
          {items.map((l, i) => (
            <tr key={i}>
              <td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{l.title ?? ''}{l.listPriceCents == null ? <span className="adm-sub"> · {tr('custom item')}</span> : l.sku ? <span className="adm-sub"> · {l.sku}</span> : null}</td>
              <td className="adm-num">{l.quantity ?? ''}</td>
              <td className="adm-num" style={{ whiteSpace: 'nowrap' }}>{money(l.unitPriceCents)}{l.listPriceCents != null && l.listPriceCents !== l.unitPriceCents && <div className="adm-sub">{tr('was {price}', { price: money(l.listPriceCents) })}</div>}</td>
            </tr>
          ))}
          {n('subtotalCents') != null && <tr><th scope="row" style={{ textAlign: 'left' }} colSpan={2}>{tr('Subtotal')}</th><td className="adm-num">{money(n('subtotalCents'))}</td></tr>}
          {(n('discountCents') ?? 0) > 0 && <tr><th scope="row" style={{ textAlign: 'left' }} colSpan={2}>{tr('Discount')}</th><td className="adm-num">−{money(n('discountCents'))}</td></tr>}
          {n('totalCents') != null && <tr><th scope="row" style={{ textAlign: 'left' }} colSpan={2}>{tr('Total')}</th><td className="adm-num">{money(n('totalCents'))}</td></tr>}
          {typeof details.customer === 'string' && details.customer && <tr><th scope="row" style={{ textAlign: 'left' }} colSpan={2}>{tr('Customer')}</th><td style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{details.customer}</td></tr>}
        </tbody>
      </table>
      </div>
    );
  }
  // A return stores the sale number as details.order (QA loop 2026-12-03, L1 T-9)
  return <p className="adm-sub">{tr('For {ref} {number}', { ref: tr.msg(label(r.refType)), number: String(details.number ?? details.order ?? r.refId) })}{details.subtotalCents != null && ` · ${tr('sale subtotal {amount}', { amount: money(Number(details.subtotalCents)) })}`}{details.direction ? ` · ${details.direction === 'out' ? tr('cash out') : details.direction === 'in' ? tr('cash in') : `cash ${String(details.direction)}`}` : ''}</p>;
}
