import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { staffTr } from '@/lib/i18n/server';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { suppliers } from '@/modules/purchasing/schema';
import { canSeeCost, EXTRA_TYPES, poWithLines, REJECT_REASONS } from '@/modules/purchasing/service';
import { addExtraCostAction, cancelPoAction, closePoAction, decidePoAction, markOrderedAction, receivePoAction, setPoLineAction, submitPoAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../../data';
import { canPurchasing, findItems, itemNames, label, listCurrencies, money, PO_PILL, plain } from '../../data';
import { FindMore } from '../../../FindMore';
import { EmptyRows } from '../../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Purchase order') };
}

export default async function PoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const d = await poWithLines(tx, id);
    if (!d) return null;
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d.po.supplierId));
    const people = await tx.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, [d.po.createdBy, d.po.decidedBy ?? d.po.createdBy]));
    return { ...d, sup, people: new Map(people.map((p) => [p.id, p.name])), names: await itemNames(tx, d.lines.map((l) => l.stockItemId)) };
  }, orgId);
  if (!data) notFound();
  const { po, lines, extras, receipts, receiptLines, sup, people, names } = data;
  const draft = po.status === 'draft';
  const [locations, currencies, found] = await Promise.all([listLocations(orgId), listCurrencies(orgId), draft ? findItems(orgId, sp.find) : Promise.resolve([])]);
  const dest = locations.find((l) => l.id === po.destinationId);
  const cost = canSeeCost(s.actor, 'purchase_orders');
  const canDraft = can(s.actor, 'po.draft');
  const isOwner = s.actor.roles.some((r) => r.role === 'owner');
  const canApprove = po.status === 'submitted' && can(s.actor, 'po.approve') && (po.createdBy !== s.staff.id || isOwner);
  const receiving = ['ordered', 'partially_received'].includes(po.status);
  const canReceive = receiving && can(s.actor, 'po.receive', { locationId: po.destinationId }) && po.createdBy !== s.staff.id;
  const anyReceived = lines.some((l) => l.accepted > 0);
  const open = (l: (typeof lines)[number]) => Math.max(0, l.quantity - l.accepted - l.rejected - l.cancelled);
  const extraTotal = extras.reduce((t, x) => t + (x.usdCents ?? 0), 0);

  return (
    <>
      <p><a className="adm-back" href="/admin/purchasing/orders">{tr('Back')}</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{po.number}</h1>
          <div className="adm-sub">
            <a href={`/admin/purchasing/suppliers/${sup.id}`}>{sup.name}</a> · {tr('to {code}', { code: dest?.code ?? '' })} · {po.currency} · {po.termsDays === 1 ? tr('{n} day', { n: 1 }) : tr('{n} days', { n: po.termsDays })}{po.reference && ` · ${tr('ref {ref}', { ref: po.reference })}`}{po.expectedOn && ` · ${tr('expected {date}', { date: fmtDay(po.expectedOn, tr.lang) })}`}
          </div>
        </div>
        <div className="adm-row">
          <a className="adm-btn ghost small" href={`/admin/purchasing/orders/${po.id}/pdf`} target="_blank" rel="noopener">{tr('Download PDF')}</a>
          <span className={`adm-pill ${PO_PILL[po.status] ?? ''}`}>{tr.msg(label(po.status))}</span>
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {draft && po.decisionNote && <p className="adm-msg bad">{tr('Sent back by {name}: {note}', { name: people.get(po.decidedBy ?? 0) ?? '', note: po.decisionNote })}</p>}
      {po.status === 'submitted' && <p className="adm-msg info">{tr('Sent for approval {date} by {name}.', { date: fmtDate(po.submittedAt, tr.lang), name: people.get(po.createdBy) ?? '' })} {canApprove ? tr('Check the lines, then approve or send it back.') : po.createdBy === s.staff.id ? tr('Someone else approves it: nobody approves their own order, except the Owner.') : tr('Waiting for a Manager or the Owner.')}</p>}
      {po.rateToUsd && cost && (
        <p className="adm-msg ok">
          {tr('Approved {date} by {name} at 1 {currency} = {rate} USD ({day}). Estimate {estimate}. Stock is costed at the rate on the day it arrives.', { date: fmtDate(po.decidedAt, tr.lang), name: people.get(po.decidedBy ?? 0) ?? '', currency: po.currency, rate: Number(po.rateToUsd), day: fmtDay(po.rateDate, tr.lang), estimate: money(po.estUsdCents) })}
        </p>
      )}
      {po.status === 'cancelled' && <p className="adm-msg bad">{po.decisionNote ? tr('Cancelled: {note}.', { note: po.decisionNote }) : tr('Cancelled.')}</p>}

      <h2>{tr('Lines')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>{tr('Item')}</th><th className="adm-num">{tr('Ordered')}</th>{cost && <th className="adm-num">{tr('Unit cost')}</th>}{cost && <th className="adm-num">{tr('Line')}</th>}
              {!draft && <><th className="adm-num">{tr('Accepted')}</th><th className="adm-num">{tr('Rejected')}</th><th className="adm-num">{tr('Cancelled')}</th></>}
              {draft && canDraft && <th />}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => { const n = names.get(l.stockItemId); return (
              <tr key={l.id}>
                <td>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></td>
                <td className="adm-num">{l.quantity}</td>
                {cost && <td className="adm-num">{money(l.unitCost, po.currency)}</td>}
                {cost && <td className="adm-num">{money(l.unitCost * l.quantity, po.currency)}</td>}
                {!draft && <><td className="adm-num">{l.accepted}</td><td className="adm-num">{l.rejected || ''}</td><td className="adm-num">{l.cancelled || ''}</td></>}
                {draft && canDraft && (
                  <td style={{ textAlign: 'right' }}>
                    <form action={setPoLineAction} className="adm-inline">
                      <input type="hidden" name="poId" value={id} /><input type="hidden" name="stockItemId" value={l.stockItemId} />
                      <input type="hidden" name="unitCost" value={plain(l.unitCost)} /><input type="hidden" name="quantity" value={0} />
                      <button className="adm-btn ghost small">{tr('Remove')}</button>
                    </form>
                  </td>
                )}
              </tr>
            ); })}
            {!lines.length && <EmptyRows cols={7}>{tr('No lines yet.')}</EmptyRows>}
          </tbody>
          {cost && lines.length > 0 && <tfoot><tr><td><b>{tr('Goods')}</b></td><td /><td /><td className="adm-num"><b>{money(po.goodsTotal, po.currency)}</b></td></tr></tfoot>}
        </table>
      </div>

      {draft && canDraft && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>{tr('Add or change a line')}</h3>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <input className="grow" name="find" placeholder={tr('Scan a barcode, or type a SKU or name')} defaultValue={sp.find} aria-label={tr('Find an item')} autoFocus={!!sp.find} />
            <button className="adm-btn ghost">{tr('Find')}</button>
          </form>
          {found.map((f) => { const cur = lines.find((l) => l.stockItemId === f.id); return (
            <form key={f.id} action={setPoLineAction} className="adm-filters" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="poId" value={id} /><input type="hidden" name="stockItemId" value={f.id} />
              <div className="grow"><b>{f.product}</b><div className="adm-sub">{f.variant} · {f.sku}</div></div>
              <input name="quantity" type="number" min={1} required placeholder={tr('Quantity')} defaultValue={cur?.quantity} aria-label={tr('Quantity')} style={{ width: 100 }} />
              <input name="unitCost" inputMode="decimal" required placeholder={tr('Unit cost {currency}', { currency: po.currency })} defaultValue={plain(cur?.unitCost)} aria-label={tr('Unit cost in {currency}', { currency: po.currency })} style={{ width: 140 }} />
              <button className="adm-btn">{cur ? tr('Update') : tr('Add')}</button>
            </form>
          ); })}
          {sp.find && !found.length && <p className="adm-muted">{tr('No stocked item matches “{find}”.', { find: sp.find })}</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}

      {cost && (
        <>
          <h2>{tr('Freight, duty and fees')}</h2>
          <p className="adm-muted">{tr('Spread over the lines by value and added to each unit’s landed cost.')} {anyReceived ? tr('Goods have arrived, so a cost added now is a landed cost adjustment: the share still in stock changes the average cost, the share already sold goes to cost of goods.') : ''}</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Type')}</th><th>{tr('Description')}</th><th className="adm-num">{tr('Amount')}</th><th className="adm-num">USD</th><th /></tr></thead>
              <tbody>
                {extras.map((x) => (
                  <tr key={x.id}>
                    <td>{tr.msg(EXTRA_TYPES[x.type as keyof typeof EXTRA_TYPES] ?? x.type)}</td>
                    <td className="adm-wrap">{x.description}</td>
                    <td className="adm-num">{money(x.amount, x.currency)}</td>
                    <td className="adm-num">{x.usdCents == null ? tr('when received') : money(x.usdCents)}</td>
                    <td>{x.adjustment && <span className="adm-pill warn">{tr('adjustment')}</span>}</td>
                  </tr>
                ))}
                {!extras.length && <EmptyRows cols={5}>{tr('None.')}</EmptyRows>}
              </tbody>
              {extraTotal > 0 && <tfoot><tr><td colSpan={3}><b>{tr('Costed so far')}</b></td><td className="adm-num"><b>{money(extraTotal)}</b></td><td /></tr></tfoot>}
            </table>
          </div>
          {!['cancelled', 'closed'].includes(po.status) && (anyReceived ? can(s.actor, 'cost.edit') : canDraft) && (
            <form action={addExtraCostAction} className="adm-filters adm-card" style={{ padding: 16, marginTop: 12 }}>
              <input type="hidden" name="poId" value={id} />
              <label>{tr('Type')} <select name="type">{Object.entries(EXTRA_TYPES).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select></label>
              <label className="grow">{tr('Description')} <input name="description" placeholder={tr('e.g. Sea freight Darwin to Dili')} /></label>
              <label>{tr('Amount')} <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label>{tr('Currency')} <select name="currency" defaultValue={po.currency}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select></label>
              <button className="adm-btn">{anyReceived ? tr('Post adjustment') : tr('Add cost')}</button>
            </form>
          )}
        </>
      )}

      {canReceive && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Receive')}</h2>
          <p className="adm-muted">{tr('Count what arrived. Accepted units go into stock at {code}; rejected ones are recorded with a reason; cancel what will never come.', { code: dest?.code ?? '' })}</p>
          <form action={receivePoAction}>
            <input type="hidden" name="poId" value={id} /><input type="hidden" name="key" value={randomUUID()} />
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('Still due')}</th><th>{tr('Accept')}</th><th>{tr('Reject')}</th><th>{tr('Reason')}</th><th>{tr('Cancel')}</th><th>{tr('Supplier batch')}</th><th>{tr('Expires')}</th></tr></thead>
                <tbody>
                  {lines.map((l) => { const n = names.get(l.stockItemId); const due = open(l); return (
                    <tr key={l.id}>
                      <td>{n?.product}<div className="adm-sub">{n?.variant}</div><input type="hidden" name="lineId" value={l.id} /></td>
                      <td className="adm-num">{due}</td>
                      <td><input name={`accept_${l.id}`} type="number" min={0} defaultValue={due} aria-label={tr('Accept')} style={{ width: 80 }} /></td>
                      <td><input name={`reject_${l.id}`} type="number" min={0} defaultValue={0} aria-label={tr('Reject')} style={{ width: 80 }} /></td>
                      <td><select name={`reason_${l.id}`} aria-label={tr('Reject reason')} defaultValue=""><option value="">—</option>{Object.entries(REJECT_REASONS).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select></td>
                      <td><input name={`cancel_${l.id}`} type="number" min={0} defaultValue={0} aria-label={tr('Cancel')} style={{ width: 80 }} /></td>
                      <td><input name={`lot_${l.id}`} aria-label={tr('Supplier batch')} style={{ width: 120 }} /></td>
                      <td><input name={`expires_${l.id}`} type="date" aria-label={tr('Expiry')} style={{ width: 150 }} /></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
            <button className="adm-btn" style={{ marginTop: 12 }}>{tr('Record receipt')}</button>
          </form>
        </section>
      )}
      {receiving && po.createdBy === s.staff.id && can(s.actor, 'po.receive') && <p className="adm-msg info">{tr('You drafted this order, so someone else receives it.')}</p>}

      {receipts.length > 0 && (
        <>
          <h2>{tr('Receipts')}</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Date')}</th><th>{tr('Item')}</th><th className="adm-num">{tr('Accepted')}</th><th className="adm-num">{tr('Rejected')}</th>{cost && <th className="adm-num">{tr('Landed unit')}</th>}{cost && <th className="adm-num">{tr('Average cost')}</th>}</tr></thead>
              <tbody>
                {receiptLines.map((r) => { const rec = receipts.find((x) => x.id === r.receiptId); const n = names.get(r.stockItemId); return (
                  <tr key={r.id}>
                    <td>{rec?.receivedOn && fmtDay(rec.receivedOn, tr.lang)}{cost && rec?.rateToUsd && <div className="adm-sub">1 {po.currency} = {Number(rec.rateToUsd)}</div>}</td>
                    <td>{n?.product}<div className="adm-sub">{n?.variant}</div>{r.overReceived > 0 && <span className="adm-pill warn">{tr('{n} over', { n: r.overReceived })}</span>}</td>
                    <td className="adm-num">{r.accepted}</td>
                    <td className="adm-num">{r.rejected ? <>{r.rejected}<div className="adm-sub">{tr.msg(REJECT_REASONS[r.rejectReason as keyof typeof REJECT_REASONS] ?? '')}</div></> : ''}</td>
                    {cost && <td className="adm-num">{r.landedUnitUsdCents == null ? '—' : money(r.landedUnitUsdCents)}</td>}
                    {cost && <td className="adm-num">{r.avgBefore == null ? '—' : <>{money(r.avgBefore)} → <b>{money(r.avgAfter)}</b></>}</td>}
                  </tr>
                ); })}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="adm-row" style={{ marginTop: 24 }}>
        {draft && canDraft && lines.length > 0 && <form action={submitPoAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn">{tr('Send for approval')}</button></form>}
        {canApprove && (
          <>
            <form action={decidePoAction}><input type="hidden" name="poId" value={id} /><input type="hidden" name="decision" value="approve" /><button className="adm-btn">{tr('Approve')}</button></form>
            <form action={decidePoAction} className="adm-row">
              <input type="hidden" name="poId" value={id} /><input type="hidden" name="decision" value="reject" />
              <input name="note" placeholder={tr('What needs changing')} aria-label={tr('Why it is sent back')} style={{ width: 240 }} />
              <button className="adm-btn danger">{tr('Send back')}</button>
            </form>
          </>
        )}
        {po.status === 'approved' && canDraft && <form action={markOrderedAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn">{tr('Mark as sent to supplier')}</button></form>}
        {po.status === 'received' && canDraft && <form action={closePoAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn ghost">{tr('Close')}</button></form>}
        {['received', 'partially_received', 'closed'].includes(po.status) && can(s.actor, 'supplier.bill_pay') && <a className="adm-btn ghost" href={`/admin/purchasing/bills/new?po=${id}`}>{tr('Record the supplier’s bill')}</a>}
        {!['received', 'closed', 'cancelled'].includes(po.status) && canDraft && (
          <form action={cancelPoAction} className="adm-row">
            <input type="hidden" name="poId" value={id} />
            <input name="reason" placeholder={tr('Why it’s cancelled')} aria-label={tr('Why it is cancelled')} style={{ width: 220 }} />
            <button className="adm-btn danger ghost">{tr('Cancel order')}</button>
          </form>
        )}
      </div>
    </>
  );
}
