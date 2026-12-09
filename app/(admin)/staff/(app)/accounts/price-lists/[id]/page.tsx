import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { priceListItems, priceLists } from '@/modules/portal/schema';
import { money, plain } from '../../../purchasing/data';
import { findVariants, shopPrice, variantNames } from '../variants';
import { Flash } from '../../../Flash';
import { NotAllowed } from '../../../NotAllowed';
import { assignCompanyAction, removePriceListItemAction, setPriceListItemAction, updatePriceListAction } from '../actions';
import { KIND_LABEL } from '../data';
import { FIND_LIMIT } from '@/modules/catalogue/search';
import { FindMore } from '../../../FindMore';
import { staffTr } from '@/lib/i18n/server';
import { EmptyRows } from '../../../EmptyRows';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Price list') };
}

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
  const tr = await staffTr();

  return (
    <>
      <p><a className="adm-back" href="/staff/accounts/price-lists">{tr('Back')}</a></p>
      <div className="adm-between">
        <div><h1 style={{ margin: 0 }}>{p.name}</h1><div className="adm-sub">{tr.msg(KIND_LABEL[p.kind] ?? p.kind)} · {items.length === 1 ? tr('{n} price', { n: items.length }) : tr('{n} prices', { n: items.length })} · {onList.length === 1 ? tr('{n} account', { n: onList.length }) : tr('{n} accounts', { n: onList.length })}</div></div>
        {!p.active && <span className="adm-pill">{tr('off')}</span>}
      </div>
      <Flash ok={sp.ok} error={sp.error} />

      <div className="adm-two">
        <div>
          <h2 style={{ marginTop: 0 }}>{tr('Prices')}</h2>
          <p className="adm-muted">{tr('Clear a price and save to remove it. Add the same item again with a higher minimum quantity for a quantity break.')}</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead><tr><th>{tr('Item')}</th><th className="adm-num">{tr('From qty')}</th><th className="adm-num">{tr('Shop price')}</th><th>{tr('List price ($)')}</th></tr></thead>
              <tbody>
                {sorted.map((i) => {
                  const n = names.get(i.variantId);
                  return (
                    <tr key={i.id}>
                      <td>{n?.product ?? tr('Variant {id}', { id: i.variantId })}<div className="adm-sub">{n?.variant}{n?.sku ? ` · ${n.sku}` : ''}</div></td>
                      <td className="adm-num">{i.minQty}</td>
                      <td className="adm-num">{n ? money(shopPrice(n)) : ''}</td>
                      <td>
                        <div className="adm-pl-act">
                        <form action={setPriceListItemAction} className="adm-row" style={{ flexWrap: 'nowrap' }}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={i.variantId} /><input type="hidden" name="minQty" value={i.minQty} />
                          <input name="price" inputMode="decimal" defaultValue={plain(i.priceCents)} aria-label={tr('List price in dollars')} style={{ width: 96 }} />
                          <button className="adm-btn">{tr('Save')}</button>
                        </form>
                        <form action={removePriceListItemAction}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={i.variantId} /><input type="hidden" name="minQty" value={i.minQty} />
                          <button className="adm-icon-btn" aria-label={tr('Remove')} title={tr('Remove')}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg></button>
                        </form>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!sorted.length && <EmptyRows cols={4}>{tr('No prices yet. Find an item below to add one.')}</EmptyRows>}
              </tbody>
            </table>
          </div>

          <section className="adm-card" style={{ marginTop: 24 }}>
            <h2 style={{ marginTop: 0 }}>{tr('Add a price')}</h2>
            <form className="adm-filters">
              <input className="grow" name="find" defaultValue={sp.find} placeholder={tr('SKU, barcode or product name')} aria-label={tr('Find an item')} />
              <button className="adm-btn ghost">{tr('Find')}</button>
            </form>
            {/* One wrapping row per item instead of a table, so From qty, Price and Add price show at 390 px (QA loop 2026-12-03, B4-12) */}
            {sp.find && (
              <div>
                {found.map((v) => (
                  <form key={v.id} action={setPriceListItemAction} className="adm-po-found">
                    <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="variantId" value={v.id} />
                    <input type="hidden" name="adding" value="1" /><input type="hidden" name="find" value={sp.find} />
                    <div className="grow">{v.product}<div className="adm-sub">{v.variant}{v.sku ? ` · ${v.sku}` : ''} · {tr('Shop price')} {money(shopPrice(v))}</div></div>
                    <label className="adm-sub">{tr('From qty')} <input name="minQty" type="number" min={1} defaultValue={1} aria-label={tr('From quantity')} style={{ width: 80 }} /></label>
                    <label className="adm-sub">{tr('List price ($)')} <input name="price" inputMode="decimal" required placeholder={tr('Price')} aria-label={tr('List price in dollars')} style={{ width: 96 }} /></label>
                    <button className="adm-btn small">{tr('Add price')}</button>
                  </form>
                ))}
                {!found.length && <p className="adm-muted">{tr('Nothing matches “{find}”.', { find: sp.find })}</p>}
                {found.length >= FIND_LIMIT && <FindMore count={found.length} find={sp.find} />}
              </div>
            )}
          </section>
        </div>

        <div>
          <section className="adm-card">
            <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
            <form action={updatePriceListAction} className="adm-form">
              <input type="hidden" name="id" value={id} />
              <label>{tr('Name')} <input name="name" required defaultValue={p.name} /></label>
              <label>{tr('For')} <select name="kind" defaultValue={p.kind}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{tr.msg(v)}</option>)}</select></label>
              <label className="adm-check"><input type="checkbox" name="active" defaultChecked={p.active} /> {tr('Active')}</label>
              <div><button className="adm-btn">{tr('Save details')}</button></div>
            </form>
          </section>

          <section className="adm-card" style={{ marginTop: 24 }}>
            <h2 style={{ marginTop: 0 }}>{tr('Accounts on this list')}</h2>
            {onList.length ? (
              <table className="adm-table">
                <tbody>
                  {onList.map((c) => (
                    <tr key={c.id}>
                      <td><a href={`/staff/accounts/${c.id}`}>{c.name}</a><div className="adm-sub">{c.code} · {tr.msg(c.type)}</div></td>
                      <td className="adm-num">
                        <form action={assignCompanyAction}>
                          <input type="hidden" name="priceListId" value={id} /><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="remove" value="1" />
                          <button className="adm-btn ghost small">{tr('Remove')}</button>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="adm-muted">{tr('No accounts yet.')}</p>}
            {others.length > 0 && (
              <form action={assignCompanyAction} className="adm-form" style={{ marginTop: 16 }}>
                <input type="hidden" name="priceListId" value={id} />
                <label>{tr('Add an account')}
                  <small>{tr('An account buys from one list; adding it here moves it off any other list.')}</small>
                  <select name="companyId" required defaultValue="">
                    <option value="" disabled>{tr('Choose an account')}</option>
                    {others.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.code}){c.priceListId ? ` · ${tr('now on {list}', { list: listName.get(c.priceListId) ?? tr('another list') })}` : ''}</option>)}
                  </select>
                </label>
                <div><button className="adm-btn">{tr('Add to this list')}</button></div>
              </form>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
