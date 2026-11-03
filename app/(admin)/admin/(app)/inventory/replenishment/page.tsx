import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { stockRules } from '@/modules/purchasing/schema';
import { suggestions } from '@/modules/purchasing/transfers';
import { createFromSuggestionsAction, setStockRuleAction } from '../../purchasing/actions';
import { findItems, itemNames, listSuppliers } from '../../purchasing/data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { listLocations } from '../../data';
import { canReplenishment } from '../../access';
import { FindMore } from '../../FindMore';

export const metadata: Metadata = { title: 'Replenishment' };

export default async function ReplenishmentPage({ searchParams }: { searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canReplenishment(s.actor)) return <NotAllowed />;
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [{ rules, sugg, names }, locations, sups, found] = await Promise.all([
    withOrg(async (tx) => {
      const rules = await tx.select().from(stockRules);
      const sugg = await suggestions(tx);
      return { rules, sugg, names: await itemNames(tx, [...rules.map((r) => r.stockItemId), ...sugg.map((x) => x.stockItemId)]) };
    }, orgId),
    listLocations(orgId),
    listSuppliers(orgId),
    findItems(orgId, sp.find),
  ]);
  const code = (id: number) => locations.find((l) => l.id === id)?.code;
  const supName = (id: number | null) => sups.find((x) => x.id === id)?.name;
  // Each suggestion can be ticked only by someone who can draft it: transfers (transfer.create), orders (po.draft)
  const canMove = can(s.actor, 'transfer.create'), canBuy = can(s.actor, 'po.draft');
  const canAct = canMove || canBuy;
  const mayDraft = (x: (typeof sugg)[number]) => (x.kind === 'transfer' ? canMove : canBuy && !!x.supplierId);
  const item = (id: number) => { const n = names.get(id); return <>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></>; };

  return (
    <>
      <h1>Replenishment</h1>
      <p className="adm-muted">Where stock plus what’s on its way falls below the minimum, top it up to the maximum: first by moving stock from another location (warehouses first, never taking them below their own minimum), then by ordering from the preferred supplier.</p>
      <Flash ok={sp.ok} error={sp.error} />

      <h2>Suggestions</h2>
      <form action={createFromSuggestionsAction}>
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr>{canAct && <th />}<th>Item</th><th>Do</th><th>To</th><th className="adm-num">Quantity</th></tr></thead>
            <tbody>
              {sugg.map((x, i) => (
                <tr key={i}>
                  {canAct && <td>{mayDraft(x) && <input type="checkbox" name="pick" value={JSON.stringify(x)} defaultChecked aria-label="Include" style={{ width: 'auto', height: 'auto' }} />}</td>}
                  <td>{item(x.stockItemId)}</td>
                  <td>{x.kind === 'transfer' ? `Move from ${code(x.fromId)}` : x.supplierId ? `Order from ${supName(x.supplierId)}` : <span className="adm-neg">Order (no preferred supplier)</span>}</td>
                  <td>{code(x.toId)}</td>
                  <td className="adm-num">{x.quantity}</td>
                </tr>
              ))}
              {!sugg.length && <tr><td colSpan={5} className="adm-muted">Nothing below its minimum.</td></tr>}
            </tbody>
          </table>
        </div>
        {sugg.some(mayDraft) && <button className="adm-btn" style={{ marginTop: 12 }}>{canMove && canBuy ? 'Draft the ticked transfers and orders' : canMove ? 'Draft the ticked transfers' : 'Draft the ticked orders'}</button>}
      </form>

      <h2>Minimum and maximum</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Item</th><th>Location</th><th className="adm-num">Minimum</th><th className="adm-num">Maximum</th></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={`${r.stockItemId}-${r.locationId}`}><td>{item(r.stockItemId)}</td><td>{code(r.locationId)}</td><td className="adm-num">{r.minQty}</td><td className="adm-num">{r.maxQty}</td></tr>
            ))}
            {!rules.length && <tr><td colSpan={4} className="adm-muted">No levels set yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {can(s.actor, 'transfer.create') && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Set a level</h3>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <input className="grow" name="find" placeholder="Scan a barcode, or type a SKU or name" defaultValue={sp.find} aria-label="Find an item" />
            <button className="adm-btn ghost">Find</button>
          </form>
          {found.map((f) => (
            <form key={f.id} action={setStockRuleAction} className="adm-filters" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="stockItemId" value={f.id} />
              <div className="grow"><b>{f.product}</b><div className="adm-sub">{f.variant} · {f.sku}</div></div>
              <select name="locationId" aria-label="Location">{locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select>
              <input name="minQty" type="number" min={0} required placeholder="Min" aria-label="Minimum" style={{ width: 90 }} />
              <input name="maxQty" type="number" min={0} required placeholder="Max" aria-label="Maximum" style={{ width: 90 }} />
              <button className="adm-btn">Save</button>
            </form>
          ))}
          {sp.find && !found.length && <p className="adm-muted">No stocked item matches “{sp.find}”.</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}
    </>
  );
}
