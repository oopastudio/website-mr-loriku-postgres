import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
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

export const metadata: Metadata = { title: 'Purchase order' };

export default async function PoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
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
      <p><a href="/admin/purchasing/orders">← Purchase orders</a></p>
      <div className="adm-between">
        <div>
          <h1 style={{ margin: 0 }}>{po.number}</h1>
          <div className="adm-sub">
            <a href={`/admin/purchasing/suppliers/${sup.id}`}>{sup.name}</a> · to {dest?.code} · {po.currency} · {po.termsDays} days{po.reference && ` · ref ${po.reference}`}{po.expectedOn && ` · expected ${fmtDay(po.expectedOn)}`}
          </div>
        </div>
        <span className={`adm-pill ${PO_PILL[po.status] ?? ''}`}>{label(po.status)}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {draft && po.decisionNote && <p className="adm-msg bad">Sent back by {people.get(po.decidedBy ?? 0)}: {po.decisionNote}</p>}
      {po.status === 'submitted' && <p className="adm-msg info">Sent for approval {fmtDate(po.submittedAt)} by {people.get(po.createdBy)}. {canApprove ? 'Check the lines, then approve or send it back.' : po.createdBy === s.staff.id ? 'Someone else approves it: nobody approves their own order, except the Owner.' : 'Waiting for a Manager or the Owner.'}</p>}
      {po.rateToUsd && cost && (
        <p className="adm-msg ok">
          Approved {fmtDate(po.decidedAt)} by {people.get(po.decidedBy ?? 0)} at 1 {po.currency} = {Number(po.rateToUsd)} USD ({fmtDay(po.rateDate)}). Estimate {money(po.estUsdCents)}. Stock is costed at the rate on the day it arrives.
        </p>
      )}
      {po.status === 'cancelled' && <p className="adm-msg bad">Cancelled{po.decisionNote && `: ${po.decisionNote}`}.</p>}

      <h2>Lines</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Item</th><th className="adm-num">Ordered</th>{cost && <th className="adm-num">Unit cost</th>}{cost && <th className="adm-num">Line</th>}
              {!draft && <><th className="adm-num">Accepted</th><th className="adm-num">Rejected</th><th className="adm-num">Cancelled</th></>}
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
                      <button className="adm-btn ghost small">Remove</button>
                    </form>
                  </td>
                )}
              </tr>
            ); })}
            {!lines.length && <tr><td colSpan={7} className="adm-muted">No lines yet.</td></tr>}
          </tbody>
          {cost && lines.length > 0 && <tfoot><tr><td><b>Goods</b></td><td /><td /><td className="adm-num"><b>{money(po.goodsTotal, po.currency)}</b></td></tr></tfoot>}
        </table>
      </div>

      {draft && canDraft && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Add or change a line</h3>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <input className="grow" name="find" placeholder="Scan a barcode, or type a SKU or name" defaultValue={sp.find} aria-label="Find an item" autoFocus={!!sp.find} />
            <button className="adm-btn ghost">Find</button>
          </form>
          {found.map((f) => { const cur = lines.find((l) => l.stockItemId === f.id); return (
            <form key={f.id} action={setPoLineAction} className="adm-filters" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="poId" value={id} /><input type="hidden" name="stockItemId" value={f.id} />
              <div className="grow"><b>{f.product}</b><div className="adm-sub">{f.variant} · {f.sku}</div></div>
              <input name="quantity" type="number" min={1} required placeholder="Quantity" defaultValue={cur?.quantity} aria-label="Quantity" style={{ width: 100 }} />
              <input name="unitCost" inputMode="decimal" required placeholder={`Unit cost ${po.currency}`} defaultValue={plain(cur?.unitCost)} aria-label={`Unit cost in ${po.currency}`} style={{ width: 140 }} />
              <button className="adm-btn">{cur ? 'Update' : 'Add'}</button>
            </form>
          ); })}
          {sp.find && !found.length && <p className="adm-muted">No stocked item matches “{sp.find}”.</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}

      {cost && (
        <>
          <h2>Freight, duty and fees</h2>
          <p className="adm-muted">Spread over the lines by value and added to each unit’s landed cost. {anyReceived ? 'Goods have arrived, so a cost added now is a landed cost adjustment: the share still in stock changes the average cost, the share already sold goes to cost of goods.' : ''}</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Type</th><th>Description</th><th className="adm-num">Amount</th><th className="adm-num">USD</th><th /></tr></thead>
              <tbody>
                {extras.map((x) => (
                  <tr key={x.id}>
                    <td>{EXTRA_TYPES[x.type as keyof typeof EXTRA_TYPES] ?? x.type}</td>
                    <td>{x.description}</td>
                    <td className="adm-num">{money(x.amount, x.currency)}</td>
                    <td className="adm-num">{x.usdCents == null ? 'when received' : money(x.usdCents)}</td>
                    <td>{x.adjustment && <span className="adm-pill warn">adjustment</span>}</td>
                  </tr>
                ))}
                {!extras.length && <tr><td colSpan={5} className="adm-muted">None.</td></tr>}
              </tbody>
              {extraTotal > 0 && <tfoot><tr><td colSpan={3}><b>Costed so far</b></td><td className="adm-num"><b>{money(extraTotal)}</b></td><td /></tr></tfoot>}
            </table>
          </div>
          {!['cancelled', 'closed'].includes(po.status) && (anyReceived ? can(s.actor, 'cost.edit') : canDraft) && (
            <form action={addExtraCostAction} className="adm-filters adm-card" style={{ padding: 16, marginTop: 12 }}>
              <input type="hidden" name="poId" value={id} />
              <label>Type <select name="type">{Object.entries(EXTRA_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="grow">Description <input name="description" placeholder="e.g. Sea freight Darwin to Dili" /></label>
              <label>Amount <input name="amount" inputMode="decimal" required style={{ width: 120 }} /></label>
              <label>Currency <select name="currency" defaultValue={po.currency}>{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select></label>
              <button className="adm-btn">{anyReceived ? 'Post adjustment' : 'Add cost'}</button>
            </form>
          )}
        </>
      )}

      {canReceive && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Receive</h2>
          <p className="adm-muted">Count what arrived. Accepted units go into stock at {dest?.code}; rejected ones are recorded with a reason; cancel what will never come.</p>
          <form action={receivePoAction}>
            <input type="hidden" name="poId" value={id} /><input type="hidden" name="key" value={randomUUID()} />
            <div className="adm-table-wrap">
              <table className="adm-table">
                <thead><tr><th>Item</th><th className="adm-num">Still due</th><th>Accept</th><th>Reject</th><th>Reason</th><th>Cancel</th><th>Supplier batch</th><th>Expires</th></tr></thead>
                <tbody>
                  {lines.map((l) => { const n = names.get(l.stockItemId); const due = open(l); return (
                    <tr key={l.id}>
                      <td>{n?.product}<div className="adm-sub">{n?.variant}</div><input type="hidden" name="lineId" value={l.id} /></td>
                      <td className="adm-num">{due}</td>
                      <td><input name={`accept_${l.id}`} type="number" min={0} defaultValue={due} aria-label="Accept" style={{ width: 80 }} /></td>
                      <td><input name={`reject_${l.id}`} type="number" min={0} defaultValue={0} aria-label="Reject" style={{ width: 80 }} /></td>
                      <td><select name={`reason_${l.id}`} aria-label="Reject reason" defaultValue=""><option value="">—</option>{Object.entries(REJECT_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
                      <td><input name={`cancel_${l.id}`} type="number" min={0} defaultValue={0} aria-label="Cancel" style={{ width: 80 }} /></td>
                      <td><input name={`lot_${l.id}`} aria-label="Supplier batch" style={{ width: 120 }} /></td>
                      <td><input name={`expires_${l.id}`} type="date" aria-label="Expiry" style={{ width: 150 }} /></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
            <button className="adm-btn" style={{ marginTop: 12 }}>Record receipt</button>
          </form>
        </section>
      )}
      {receiving && po.createdBy === s.staff.id && can(s.actor, 'po.receive') && <p className="adm-msg info">You drafted this order, so someone else receives it.</p>}

      {receipts.length > 0 && (
        <>
          <h2>Receipts</h2>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Date</th><th>Item</th><th className="adm-num">Accepted</th><th className="adm-num">Rejected</th>{cost && <th className="adm-num">Landed unit</th>}{cost && <th className="adm-num">Average cost</th>}</tr></thead>
              <tbody>
                {receiptLines.map((r) => { const rec = receipts.find((x) => x.id === r.receiptId); const n = names.get(r.stockItemId); return (
                  <tr key={r.id}>
                    <td>{rec?.receivedOn && fmtDay(rec.receivedOn)}{cost && rec?.rateToUsd && <div className="adm-sub">1 {po.currency} = {Number(rec.rateToUsd)}</div>}</td>
                    <td>{n?.product}<div className="adm-sub">{n?.variant}</div>{r.overReceived > 0 && <span className="adm-pill warn">{r.overReceived} over</span>}</td>
                    <td className="adm-num">{r.accepted}</td>
                    <td className="adm-num">{r.rejected ? <>{r.rejected}<div className="adm-sub">{REJECT_REASONS[r.rejectReason as keyof typeof REJECT_REASONS] ?? ''}</div></> : ''}</td>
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
        {draft && canDraft && lines.length > 0 && <form action={submitPoAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn">Send for approval</button></form>}
        {canApprove && (
          <>
            <form action={decidePoAction}><input type="hidden" name="poId" value={id} /><input type="hidden" name="decision" value="approve" /><button className="adm-btn">Approve</button></form>
            <form action={decidePoAction} className="adm-row">
              <input type="hidden" name="poId" value={id} /><input type="hidden" name="decision" value="reject" />
              <input name="note" placeholder="What needs changing" aria-label="Why it is sent back" style={{ width: 240 }} />
              <button className="adm-btn danger">Send back</button>
            </form>
          </>
        )}
        {po.status === 'approved' && canDraft && <form action={markOrderedAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn">Mark as sent to supplier</button></form>}
        {po.status === 'received' && canDraft && <form action={closePoAction}><input type="hidden" name="poId" value={id} /><button className="adm-btn ghost">Close</button></form>}
        {['received', 'partially_received', 'closed'].includes(po.status) && can(s.actor, 'supplier.bill_pay') && <a className="adm-btn ghost" href={`/admin/purchasing/bills/new?po=${id}`}>Record the supplier’s bill</a>}
        {!['received', 'closed', 'cancelled'].includes(po.status) && canDraft && (
          <form action={cancelPoAction} className="adm-row">
            <input type="hidden" name="poId" value={id} />
            <input name="reason" placeholder="Why it’s cancelled" aria-label="Why it is cancelled" style={{ width: 220 }} />
            <button className="adm-btn danger ghost">Cancel order</button>
          </form>
        )}
      </div>
    </>
  );
}
