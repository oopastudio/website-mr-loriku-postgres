import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { and, asc, eq, gte, inArray, isNull, ilike as likeOp, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { orderLines, orders } from '@/modules/sales/schema';
import { setCategoryAction } from '../inventory/actions';
import { categoryIndex, PAGE_SIZE, pageOf } from '../inventory/queries';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';
import { change, periodOf } from '../periods';
import { PeriodStrip } from '../PeriodStrip';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Products') };
}

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Params = { q?: string; category?: string; price?: string; status?: string; page?: string; period?: string; ok?: string; error?: string };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'product.view')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const page = pageOf(sp.page);
  const orgId = s.actor.organisationId;
  const cats = await categoryIndex(orgId);
  const canEdit = can(s.actor, 'product.edit');

  const where: SQL[] = [];
  if (sp.q) {
    const like = `%${sp.q.replace(/[%_]/g, '')}%`;
    where.push(or(likeOp(products.title, like), likeOp(products.handle, like), sql`exists (select 1 from variants v where v.product_id = products.id and (v.sku ilike ${like} or v.barcode ilike ${like}))`)!);
  }
  if (sp.category === 'none') where.push(isNull(products.categoryId), sql`${products.status} <> 'archived'`);
  else if (sp.category) {
    // A category and everything under it
    const root = cats.byId.get(Number(sp.category));
    const ids = root ? cats.rows.filter((r) => r.path === root.path || r.path.startsWith(`${root.path}-`)).map((r) => r.id) : [];
    where.push(ids.length ? inArray(products.categoryId, ids) : sql`false`);
  }
  // Items priced at $0 or with no price, so staff can find and price them (29 Nov test, M2)
  if (sp.price === 'none') where.push(sql`exists (select 1 from variants v where v.product_id = products.id and coalesce(v.price_cents, 0) = 0)`);
  if (sp.status && ['active', 'draft', 'archived'].includes(sp.status)) where.push(sql`${products.status} = ${sp.status}`);

  const rows = await withOrg(
    (tx) => tx.select({
      id: products.id, title: products.title, vendor: products.vendor, status: products.status, categoryId: products.categoryId,
      image: sql<string | null>`(select src from product_images i where i.product_id = products.id order by position limit 1)`,
      variants: sql<number>`(select count(*) from variants v where v.product_id = products.id)`.mapWith(Number),
      minPrice: sql<number>`(select min(coalesce(v.price_cents, 0)) from variants v where v.product_id = products.id)`.mapWith(Number),
      maxPrice: sql<number>`(select max(coalesce(v.price_cents, 0)) from variants v where v.product_id = products.id)`.mapWith(Number),
      onHand: sql<number>`coalesce((select sum(sl.available + sl.committed + sl.damaged + sl.on_hold) from stock_levels sl join stock_items si on si.id = sl.stock_item_id join variants v on v.id = si.variant_id where v.product_id = products.id), 0)`.mapWith(Number),
    }).from(products).where(where.length ? and(...where) : undefined).orderBy(asc(products.title)).limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE),
    orgId,
  );
  const [{ unplaced }] = await withOrg((tx) => tx.select({ unplaced: sql<number>`count(*)`.mapWith(Number) }).from(products).where(and(isNull(products.categoryId), sql`${products.status} <> 'archived'`)), orgId);
  const hasMore = rows.length > PAGE_SIZE;
  const list = rows.slice(0, PAGE_SIZE);
  // Stock for each variant of the listed products, shown under the product name
  const variantRows = list.length ? await withOrg(
    (tx) => tx.select({ productId: variants.productId, id: variants.id, title: variants.title, sku: variants.sku, priceCents: variants.priceCents,
      onHand: sql<number>`coalesce((select sum(sl.available + sl.committed + sl.damaged + sl.on_hold) from stock_levels sl join stock_items si on si.id = sl.stock_item_id where si.variant_id = variants.id), 0)`.mapWith(Number),
    }).from(variants).where(inArray(variants.productId, list.map((p) => p.id))).orderBy(asc(variants.productId), asc(variants.position)),
    orgId,
  ) : [];
  const byProduct = new Map<number, typeof variantRows>();
  for (const v of variantRows) byProduct.set(v.productId, [...(byProduct.get(v.productId) ?? []), v]);
  const here = (p: Record<string, string | number | undefined>) => withParams('/staff/products', { q: sp.q, category: sp.category, price: sp.price, status: sp.status, period: sp.period, ...p });

  // The strip above the list, like Shopify's: what sold in the chosen period (last 30 days by default), compared with the period before
  const { period, from, to, prevFrom, prevTo } = periodOf(sp.period, '30d');
  const onHandOf = sql`coalesce((select sum(sl.available + sl.committed + sl.damaged + sl.on_hold) from stock_levels sl join stock_items si on si.id = sl.stock_item_id join variants v on v.id = si.variant_id where v.product_id = products.id), 0)`;
  const sold = async (start: Date, end: Date) => {
    const [t] = await withOrg((tx) => tx.select({
      units: sql<number>`coalesce(sum(${orderLines.quantity}), 0)`.mapWith(Number),
      products: sql<number>`count(distinct ${variants.productId})`.mapWith(Number),
    }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).innerJoin(variants, eq(variants.id, orderLines.variantId))
      .where(and(eq(orders.training, false), ne(orders.status, 'cancelled'), gte(orders.createdAt, start), lt(orders.createdAt, end))), orgId);
    return { units: t?.units ?? 0, products: t?.products ?? 0 };
  };
  const [cur, prev, [stock]] = await Promise.all([sold(from, to), sold(prevFrom, prevTo), withOrg((tx) => tx.select({
    onHand: sql<number>`coalesce(sum(${onHandOf}), 0)`.mapWith(Number),
    out: sql<number>`coalesce(sum(case when ${products.status} = 'active' and ${onHandOf} <= 0 then 1 end), 0)`.mapWith(Number),
  }).from(products), orgId)]);
  const sellThrough = cur.units + stock.onHand > 0 ? (cur.units / (cur.units + Math.max(0, stock.onHand))) * 100 : 0;
  const strip = [
    { label: tr('Sell-through rate'), value: `${sellThrough.toLocaleString('en-AU', { maximumFractionDigits: 2 })}%`, change: null, hint: tr('Units sold in the period, out of units sold plus stock on hand now') },
    { label: tr('Units sold'), value: cur.units.toLocaleString('en-AU'), change: change(cur.units, prev.units), hint: undefined },
    { label: tr('Products sold'), value: cur.products.toLocaleString('en-AU'), change: change(cur.products, prev.products), hint: undefined },
    { label: tr('Active products out of stock'), value: stock.out.toLocaleString('en-AU'), change: null, hint: undefined },
  ];
  const keep = { q: sp.q, category: sp.category, price: sp.price, status: sp.status };
  const tops = cats.rows.filter((r) => r.depth <= 2);

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Products')}</h1>
        <div className="adm-row">
          {canEdit && <a className="adm-btn" href="/staff/products/new">{tr('Add product')}</a>}
          {unplaced > 0 && sp.category !== 'none' && <a className="adm-btn ghost" href="/staff/products?category=none">{unplaced === 1 ? tr('{n} needs a category', { n: unplaced.toLocaleString() }) : tr('{n} need a category', { n: unplaced.toLocaleString() })}</a>}
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
      <PeriodStrip tr={tr} period={period} path="/staff/products" keep={keep} items={strip} short />
      <form className="adm-filters">
        <input className="grow" name="q" placeholder={tr('Search name, SKU or barcode')} defaultValue={sp.q} />
        <select name="category" defaultValue={sp.category ?? ''}>
          <option value="">{tr('All categories')}</option>
          <option value="none">{tr('Needs a category')}</option>
          {tops.map((c) => <option key={c.id} value={c.id}>{c.depth === 2 ? '   ' : ''}{c.nameEn}</option>)}
        </select>
        <select name="price" defaultValue={sp.price ?? ''} aria-label={tr('Price')}>
          <option value="">{tr('Any price')}</option>
          <option value="none">{tr('No price ($0)')}</option>
        </select>
        <select name="status" defaultValue={sp.status ?? ''} aria-label={tr('Status')}>
          <option value="">{tr('Any status')}</option>
          {['active', 'draft', 'archived'].map((k) => <option key={k} value={k}>{statusLabel(tr, k)}</option>)}
        </select>
        <button className="adm-btn ghost">{tr('Filter')}</button>
      </form>

      <form action={setCategoryAction}>
        <input type="hidden" name="back" value={here({ page })} />
        <div className="adm-table-wrap">
          <table className="adm-table adm-list">
            <thead><tr>{canEdit && <th aria-label={tr('Select')} />}<th /><th>{tr('Product')}</th><th>{tr('Status')}</th><th>{tr('Inventory')}</th><th>{tr('Category')}</th><th>{tr('Vendor')}</th><th className="adm-num">{tr('Price')}</th></tr></thead>
            {list.map((p) => {
              const vs = byProduct.get(p.id) ?? [];
              const many = vs.length > 1;
              return (
                <tbody key={p.id} className="adm-prod">
                  <tr>
                    {canEdit && <td><input type="checkbox" name="productId" value={p.id} aria-label={tr('Select {name}', { name: p.title })} style={{ width: 'auto' }} /></td>}
                    <td>{p.image ? <img className="adm-thumb" src={p.image} alt="" loading="lazy" /> : <span className="adm-thumb" />}</td>
                    <td className="adm-prod-name">
                      <a href={`/staff/products/${p.id}`}>{p.title}</a>
                      {many && (
                        <label className="adm-expand">
                          <input type="checkbox" aria-label={tr('Show variants of {name}', { name: p.title })} />
                          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M6 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          {tr('{n} variants', { n: vs.length })}
                        </label>
                      )}
                    </td>
                    <td><span className={`adm-pill dot ${p.status === 'active' ? 'ok' : p.status === 'draft' ? 'lim' : ''}`}>{statusLabel(tr, p.status)}</span></td>
                    <td className={`adm-nowrap${p.onHand <= 0 ? ' adm-out' : ''}`}>
                      {many ? tr('{n} in stock for {v} variants', { n: p.onHand.toLocaleString(), v: p.variants }) : tr('{n} in stock', { n: p.onHand.toLocaleString() })}
                    </td>
                    <td className="adm-nowrap" title={p.categoryId ? cats.label(p.categoryId) : undefined}>{p.categoryId ? cats.label(p.categoryId).split(' › ').pop() : <span className="adm-pill warn">{tr('Needs a category')}</span>}</td>
                    <td className="adm-nowrap">{p.vendor || <span className="adm-muted">—</span>}</td>
                    <td className="adm-num">{!p.minPrice ? <span className="adm-pill warn">{tr('No price')}</span> : p.minPrice === p.maxPrice ? money(p.minPrice) : `${money(p.minPrice)}–${money(p.maxPrice)}`}</td>
                  </tr>
                  {many && vs.map((v) => (
                    <tr key={v.id} className="adm-var">
                      {canEdit && <td />}
                      <td />
                      <td className="adm-wrap">{v.title}{v.sku && <div className="adm-sub">{tr('SKU')} {v.sku}</div>}</td>
                      <td />
                      <td className={`adm-nowrap${v.onHand <= 0 ? ' adm-out' : ''}`}>{tr('{n} in stock', { n: v.onHand.toLocaleString() })}</td>
                      <td />
                      <td />
                      <td className="adm-num">{v.priceCents ? money(v.priceCents) : <span className="adm-pill warn">{tr('No price')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
            {!list.length && <tbody><EmptyRows cols={canEdit ? 8 : 7}>{tr('No products match.')}</EmptyRows></tbody>}
          </table>
        </div>
        {canEdit && list.length > 0 && (
          <div className="adm-row" style={{ marginTop: 16 }}>
            <select name="categoryId" defaultValue="" style={{ maxWidth: 420 }} aria-label={tr('Move selected products to')}>
              <option value="" disabled>{tr('Move selected to…')}</option>
              {cats.leaves.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button className="adm-btn">{tr('Move')}</button>
          </div>
        )}
      </form>
      <Pager page={page} hasMore={hasMore} href={(n) => here({ page: n })} />
    </>
  );
}
