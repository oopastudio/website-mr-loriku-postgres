import type { Metadata } from 'next';
import { canBills } from '../../access';
import { desc, eq, inArray } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { lots } from '@/modules/inventory/schema';
import { diliDay } from '@/modules/platform/fx';
import { RTS_REASONS } from '@/modules/purchasing/payables';
import { returnsToSupplier, rtsLines, supplierBills, suppliers } from '@/modules/purchasing/schema';
import { createRtsAction, rtsStepAction } from '../actions';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { fmtDate, fmtDay, listLocations } from '../../data';
import { canPurchasing, findLots, itemNames, label, listCurrencies, listSuppliers } from '../data';
import { FindMore } from '../../FindMore';

export const metadata: Metadata = { title: 'Returns to supplier' };
const PILL: Record<string, string> = { on_hold: 'warn', sent: 'lim', credited: 'ok', cancelled: '' };

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<{ location?: string; find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [locations, sups, currencies] = await Promise.all([listLocations(orgId), listSuppliers(orgId), listCurrencies(orgId)]);
  const locationId = Number(sp.location) || locations[0]?.id || 0;
  const [data, found] = await Promise.all([
    withOrg(async (tx) => {
      const rows = await tx.select({ r: returnsToSupplier, supplier: suppliers.name, currency: suppliers.defaultCurrency, credit: supplierBills.number }).from(returnsToSupplier)
        .innerJoin(suppliers, eq(suppliers.id, returnsToSupplier.supplierId)).leftJoin(supplierBills, eq(supplierBills.id, returnsToSupplier.creditBillId))
        .orderBy(desc(returnsToSupplier.id)).limit(100);
      const lines = rows.length ? await tx.select({ l: rtsLines, lot: lots.code }).from(rtsLines).innerJoin(lots, eq(lots.id, rtsLines.lotId)).where(inArray(rtsLines.rtsId, rows.map((x) => x.r.id))) : [];
      return { rows, lines, names: await itemNames(tx, lines.map((x) => x.l.stockItemId)) };
    }, orgId),
    findLots(orgId, locationId, sp.find),
  ]);
  const { rows, lines, names } = data;
  const canMove = can(s.actor, 'transfer.create');
  const canCredit = can(s.actor, 'supplier.bill_pay');
  const loc = new Map(locations.map((l) => [l.id, l.code]));

  return (
    <>
      <h1>Returns to supplier</h1>
      <p className="adm-muted">Faulty or wrong goods going back. Units are put on hold when the return is created, leave stock when it is sent, and the supplier’s credit note closes it.</p>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Supplier</th><th>From</th><th>Items</th><th>Reason</th><th>Created</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rows.map(({ r, supplier, currency, credit }) => (
              <tr key={r.id}>
                <td>{r.number}</td>
                <td>{supplier}</td>
                <td>{loc.get(r.locationId)}</td>
                <td>{lines.filter((x) => x.l.rtsId === r.id).map(({ l, lot }) => { const n = names.get(l.stockItemId); return <div key={l.id}>{l.quantity} × {n?.product} <span className="adm-sub">{n?.variant} · {lot}</span></div>; })}</td>
                <td>{RTS_REASONS[r.reason as keyof typeof RTS_REASONS] ?? r.reason}{r.note && <div className="adm-sub">{r.note}</div>}</td>
                <td>{fmtDate(r.createdAt)}</td>
                <td><span className={`adm-pill ${PILL[r.status] ?? ''}`}>{label(r.status)}</span>{credit && r.creditBillId && <div className="adm-sub">{canBills(s.actor) ? <a href={`/admin/purchasing/bills/${r.creditBillId}`}>{credit}</a> : credit}</div>}</td>
                <td>
                  {r.status === 'on_hold' && canMove && (
                    <div className="adm-row">
                      <form action={rtsStepAction}><input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="send" /><button className="adm-btn small">Mark as sent</button></form>
                      <form action={rtsStepAction}><input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="cancel" /><button className="adm-btn ghost small">Cancel</button></form>
                    </div>
                  )}
                  {r.status === 'sent' && canCredit && (
                    <form action={rtsStepAction} className="adm-row">
                      <input type="hidden" name="rtsId" value={r.id} /><input type="hidden" name="step" value="credit" />
                      <input name="supplierRef" required placeholder="Credit note no." aria-label="Supplier credit note number" style={{ width: 130 }} />
                      <input name="billDate" type="date" required max={diliDay()} defaultValue={diliDay()} aria-label="Credit note date" style={{ width: 150 }} />
                      <input name="amount" inputMode="decimal" required placeholder="Amount" aria-label="Credit amount" style={{ width: 100 }} />
                      <select name="currency" defaultValue={currency} aria-label="Currency">{currencies.map((c) => <option key={c.code}>{c.code}</option>)}</select>
                      <button className="adm-btn small">Record credit</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="adm-muted">No returns yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {canMove && (
        <section className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>Start a return</h2>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <label>From
              <select name="location" defaultValue={locationId}>{locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select>
            </label>
            <label className="grow">Item or lot <input name="find" placeholder="Scan a barcode, or type a SKU, name or lot" defaultValue={sp.find} /></label>
            <button className="adm-btn ghost">Find</button>
          </form>
          {found.length > 0 && (
            <form action={createRtsAction}>
              <input type="hidden" name="locationId" value={locationId} />
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Item</th><th>Lot</th><th className="adm-num">Available</th><th>Return</th></tr></thead>
                  <tbody>
                    {found.map((f) => (
                      <tr key={f.lotId}>
                        <td>{f.product}<div className="adm-sub">{f.variant} · {f.sku}</div><input type="hidden" name="lotId" value={f.lotId} /></td>
                        <td><code>{f.code}</code>{f.expires && <div className="adm-sub">exp {fmtDay(f.expires)}</div>}</td>
                        <td className="adm-num">{f.available}</td>
                        <td><input name={`qty_${f.lotId}`} type="number" min={0} max={f.available} defaultValue={0} aria-label="Quantity to return" style={{ width: 90 }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="adm-filters" style={{ marginTop: 12 }}>
                <label>Supplier <select name="supplierId">{sups.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
                <label>Reason <select name="reason">{Object.entries(RTS_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
                <label className="grow">Note <input name="note" placeholder="What’s wrong with them" /></label>
                <button className="adm-btn">Create return</button>
              </div>
            </form>
          )}
          {sp.find && !found.length && <p className="adm-muted">Nothing available at {loc.get(locationId)} matches “{sp.find}”.</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}
    </>
  );
}
