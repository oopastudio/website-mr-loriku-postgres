import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { desc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { canSeeCost } from '@/modules/purchasing/service';
import { purchaseOrders, supplierItems, suppliers } from '@/modules/purchasing/schema';
import { setSupplierItemAction, updateSupplierAction } from '../../actions';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { canEditSuppliers, canPurchasing, findItems, itemNames, label, listCurrencies, money, PO_PILL, plain } from '../../data';
import { SupplierFields } from '../page';
import { FindMore } from '../../../FindMore';
import { fmtDay } from '../../../data';

export const metadata: Metadata = { title: 'Supplier' };

export default async function SupplierPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!canPurchasing(s.actor)) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const data = await withOrg(async (tx) => {
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    if (!sup) return null;
    const items = await tx.select().from(supplierItems).where(eq(supplierItems.supplierId, id));
    const pos = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.supplierId, id)).orderBy(desc(purchaseOrders.id)).limit(20);
    return { sup, items, pos, names: await itemNames(tx, items.map((i) => i.stockItemId)) };
  }, orgId);
  if (!data) notFound();
  const { sup, items, pos, names } = data;
  const [currencies, found] = await Promise.all([listCurrencies(orgId), findItems(orgId, sp.find)]);
  const edit = canEditSuppliers(s.actor);
  const cost = canSeeCost(s.actor, 'purchase_orders');

  return (
    <>
      <p><a href="/admin/purchasing/suppliers">← Suppliers</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{sup.name}</h1><div className="adm-sub">{sup.code} · {sup.defaultCurrency} · {sup.termsDays} days to pay</div></div>
        <span className={`adm-pill ${sup.active ? 'ok' : ''}`}>{sup.active ? 'active' : 'inactive'}</span>
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      {edit && (
        <section className="adm-card">
          <form action={updateSupplierAction} className="adm-filters">
            <input type="hidden" name="id" value={id} />
            <SupplierFields s={sup} currencies={currencies} />
            <label className="adm-check"><input type="checkbox" name="active" defaultChecked={sup.active} /> Active</label>
            <button className="adm-btn">Save changes</button>
          </form>
        </section>
      )}

      <h2>What we buy from them</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Item</th><th>Their SKU</th><th className="adm-num">Case pack</th><th className="adm-num">Minimum</th>{cost && <th className="adm-num">Last cost</th>}<th>Preferred</th></tr></thead>
          <tbody>
            {items.map((i) => { const n = names.get(i.stockItemId); return (
              <tr key={i.id}>
                <td>{n?.product}<div className="adm-sub">{n?.variant} · {n?.sku}</div></td>
                <td>{i.supplierSku}</td>
                <td className="adm-num">{i.casePack}</td>
                <td className="adm-num">{i.minOrder}</td>
                {cost && <td className="adm-num">{i.lastCost == null ? '—' : money(i.lastCost, i.currency ?? sup.defaultCurrency)}</td>}
                <td>{i.preferred ? 'Yes' : ''}</td>
              </tr>
            ); })}
            {!items.length && <tr><td colSpan={6} className="adm-muted">No items linked yet. Replenishment uses these to suggest orders.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && (
        <section className="adm-card" style={{ marginTop: 16 }}>
          <h3 style={{ marginTop: 0 }}>Link an item</h3>
          <form className="adm-filters" style={{ marginBottom: 12 }}>
            <input className="grow" name="find" placeholder="Scan a barcode, or type a SKU or name" defaultValue={sp.find} aria-label="Find an item" />
            <button className="adm-btn ghost">Find</button>
          </form>
          {found.map((f) => { const cur = items.find((i) => i.stockItemId === f.id); return (
            <form key={f.id} action={setSupplierItemAction} className="adm-filters" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
              <input type="hidden" name="supplierId" value={id} /><input type="hidden" name="stockItemId" value={f.id} />
              <div className="grow"><b>{f.product}</b><div className="adm-sub">{f.variant} · {f.sku}</div></div>
              <input name="supplierSku" placeholder="Their SKU" defaultValue={cur?.supplierSku ?? ''} aria-label="Their SKU" style={{ width: 120 }} />
              <input name="casePack" type="number" min={1} defaultValue={cur?.casePack ?? 1} aria-label="Case pack" title="Case pack" style={{ width: 80 }} />
              <input name="minOrder" type="number" min={1} defaultValue={cur?.minOrder ?? 1} aria-label="Minimum order" title="Minimum order" style={{ width: 80 }} />
              <input name="lastCost" inputMode="decimal" placeholder={`Cost ${sup.defaultCurrency}`} defaultValue={plain(cur?.lastCost)} aria-label="Last cost" style={{ width: 110 }} />
              <label className="adm-check"><input type="checkbox" name="preferred" defaultChecked={cur?.preferred} /> Preferred</label>
              <button className="adm-btn">Save</button>
            </form>
          ); })}
          {sp.find && !found.length && <p className="adm-muted">No stocked item matches “{sp.find}”.</p>}
          <FindMore count={found.length} find={sp.find} />
        </section>
      )}

      <h2>Recent purchase orders</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>Number</th><th>Expected</th>{cost && <th className="adm-num">Goods</th>}<th>Status</th></tr></thead>
          <tbody>
            {pos.map((p) => (
              <tr key={p.id}>
                <td><a href={`/admin/purchasing/orders/${p.id}`}>{p.number}</a></td>
                <td>{fmtDay(p.expectedOn)}</td>
                {cost && <td className="adm-num">{money(p.goodsTotal, p.currency)}</td>}
                <td><span className={`adm-pill ${PO_PILL[p.status] ?? ''}`}>{label(p.status)}</span></td>
              </tr>
            ))}
            {!pos.length && <tr><td colSpan={4} className="adm-muted">None yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
