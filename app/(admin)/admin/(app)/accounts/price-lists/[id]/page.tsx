import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { priceListItems, priceLists } from '@/modules/portal/schema';
import { money, plain } from '../../../purchasing/data';
import { findVariants, shopPrice, variantNames } from '../../../schools/data';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { assignCompanyAction, removePriceListItemAction, setPriceListItemAction, updatePriceListAction } from '../actions';
import { KIND_LABEL } from '../data';
import { FIND_LIMIT } from '@/modules/catalogue/search';
import { FindMore } from '../../../FindMore';

export const metadata: Metadata = { title: 'Price list' };

export default async function PriceListPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'pricelist.manage')) return <NotAllowed />;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [data, found] = await Promise.all([
    withOrg(async (tx) => {
      const [p] = await tx.select().from(priceLists).where(eq(priceLists.id, id));
      if (!p) return null;
      const items = await tx.select().from(priceListItems).where(eq(priceListItems.priceListId, id));
      const accounts = await tx.select({ id: companies.id, code: companies.code, name: companies.name, type: companies.type, status: companies.status, priceListId: companies.priceListId }).from(companies).orderBy(asc(companies.name));
      const otherLists = await tx.select({ id: priceLists.id, name: priceLists.name }).from(priceLists);
      return { p, items, accounts, otherLists, names: await variantNames(tx, items.map((i) => i.variantId)) };
    }, orgId),
    findVariants(orgId, sp.find),
  ]);
  if (!data) notFound();
  const { p, items, accounts, otherLists, names } = data;
  const sorted = [...items].sort((a, b) => (names.get(a.variantId)?.product ?? '').localeCompare(names.get(b.variantId)?.product ?? '') || a.variantId - b.variantId || a.minQty - b.minQty);
  const onList = accounts.filter((c) => c.priceListId === id);
  const others = accounts.filter((c) => c.priceListId !== id && c.status !== 'declined');
  const listName = new Map(otherLists.map((l) => [l.id, l.name]));

  return (
    <>
      <p><a href="/admin/accounts/price-lists">← Price lists</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{p.name}</h1><div className="adm-sub">{KIND_LABEL[p.kind] ?? p.kind} · {items.length} {items.length === 1 ? 'price' : 'prices'} · {onList.length} {onList.length === 1 ? 'account' : 'accounts'}</div></div>
        {!p.active && <span className="adm-pill">off</span>}
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-two">
        <div>
          <h2 style={{ marginTop: 0 }}>Prices</h2>
          <p className="adm-muted">Clear a price and save to remove it. Add the same item again with a higher minimum quantity for a quantity break.</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>Item</th><th className="adm-num">From qty</th><th className="adm-num">Shop price</th><th>List price ($)</th><th /></tr></thead>
              <tbody>
                {sorted.map((i) => {
                  const n = names.get(i.variantId);
                  return (
                    <tr key={i.id}>
                      <td>{n?.product ?? `Variant ${i.variantId}`}<div className="adm-sub">{n?.variant}{n?.sku ? ` · ${n.sku}` : ''}</div></td>
                      <td className="adm-num">{i.minQty}</td>
                      <td className="adm-num">{n ? money(shopPrice(n)) : ''}</td>
                      <td>
                        <form action={setPriceListItemAction} className="adm-row" style={{ flexWrap: 'nowrap' }}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={i.variantId} /><input type="hidden" name="minQty" value={i.minQty} />
                          <input name="price" inputMode="decimal" defaultValue={plain(i.priceCents)} aria-label="List price in dollars" style={{ width: 96 }} />
                          <button className="adm-btn small">Save</button>
                        </form>
                      </td>
                      <td>
                        <form action={removePriceListItemAction}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={i.variantId} /><input type="hidden" name="minQty" value={i.minQty} />
                          <button className="adm-btn ghost small">Remove</button>
                        </form>
                      </td>
                    </tr>
                  );
                })}
                {!sorted.length && <tr><td colSpan={5} className="adm-muted">No prices yet. Find an item below to add one.</td></tr>}
              </tbody>
            </table>
          </div>

          <section className="adm-card" style={{ marginTop: 24 }}>
            <h2 style={{ marginTop: 0 }}>Add a price</h2>
            <form className="adm-filters">
              <input className="grow" name="find" defaultValue={sp.find} placeholder="SKU, barcode or product name" aria-label="Find an item" />
              <button className="adm-btn ghost">Find</button>
            </form>
            {sp.find && (
              <div className="adm-table-wrap">
                <table className="adm-table">
                  <thead><tr><th>Item</th><th className="adm-num">Shop price</th><th /></tr></thead>
                  <tbody>
                    {found.map((v) => (
                      <tr key={v.id}>
                        <td>{v.product}<div className="adm-sub">{v.variant}{v.sku ? ` · ${v.sku}` : ''}</div></td>
                        <td className="adm-num">{money(shopPrice(v))}</td>
                        <td>
                          <form action={setPriceListItemAction} className="adm-row" style={{ flexWrap: 'nowrap' }}>
                            <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={v.id} />
                            <input name="minQty" type="number" min={1} defaultValue={1} aria-label="From quantity" style={{ width: 80 }} />
                            <input name="price" inputMode="decimal" required placeholder="Price" aria-label="List price in dollars" style={{ width: 96 }} />
                            <button className="adm-btn small">Add price</button>
                          </form>
                        </td>
                      </tr>
                    ))}
                    {!found.length && <tr><td colSpan={3} className="adm-muted">Nothing matches “{sp.find}”.</td></tr>}
{found.length >= FIND_LIMIT && <tr><td colSpan={3}><FindMore count={found.length} find={sp.find} /></td></tr>}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>Details</h2>
            <form action={updatePriceListAction} className="adm-form">
              <input type="hidden" name="id" value={id} />
              <label>Name <input name="name" required defaultValue={p.name} /></label>
              <label>For <select name="kind" defaultValue={p.kind}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
              <label className="adm-check"><input type="checkbox" name="active" defaultChecked={p.active} /> Active</label>
              <div><button className="adm-btn">Save details</button></div>
            </form>
          </section>

          <section className="adm-card" style={{ marginTop: 20 }}>
            <h2 style={{ marginTop: 0 }}>Accounts on this list</h2>
            {onList.length ? (
              <table className="adm-table">
                <tbody>
                  {onList.map((c) => (
                    <tr key={c.id}>
                      <td><a href={`/admin/accounts/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code} · {c.type}</div></td>
                      <td className="adm-num">
                        <form action={assignCompanyAction}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="remove" value="1" />
                          <button className="adm-btn ghost small">Remove</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="adm-muted">No accounts yet.</p>}
            {others.length > 0 && (
              <form action={assignCompanyAction} className="adm-form" style={{ marginTop: 16 }}>
                <input type="hidden" name="priceListId" value={id} />
                <label>Add an account
                  <small>An account buys from one list; adding it here moves it off any other list.</small>
                  <select name="companyId" required defaultValue="">
                    <option value="" disabled>Choose an account</option>
                    {others.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code}){c.priceListId ? ` · now on ${listName.get(c.priceListId) ?? 'another list'}` : ''}</option>)}
                  </select>
                </label>
                <div><button className="adm-btn">Add to this list</button></div>
              </form>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
