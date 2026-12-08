import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { and, asc, inArray, isNull, like as likeOp, or, sql, type SQL } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products } from '@/modules/catalogue/schema';
import { setCategoryAction } from '../inventory/actions';
import { categoryIndex, PAGE_SIZE, pageOf } from '../inventory/queries';
import { Flash } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { Pager, withParams } from '../Pager';
import { EmptyRows } from '../EmptyRows';
import { statusLabel } from '../labels';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Products') };
}

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Params = { q?: string; category?: string; price?: string; status?: string; page?: string; ok?: string; error?: string };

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
    where.push(or(likeOp(products.title, like), likeOp(products.handle, like), sql`exists (select 1 from variants v where v.product_id = products.id and (v.sku like ${like} or v.barcode like ${like}))`)!);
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
  const here = (p: Record<string, string | number | undefined>) => withParams('/staff/products', { q: sp.q, category: sp.category, price: sp.price, status: sp.status, ...p });
  const tops = cats.rows.filter((r) => r.depth <= 2);

  return (
    <>
      <div className="adm-between">
        <h1>{tr('Products')}</h1>
        <div className="adm-row">
          {canEdit && <a className="adm-btn" href="/staff/products/new">{tr('New product')}</a>}
          {unplaced > 0 && sp.category !== 'none' && <a className="adm-btn ghost" href="/staff/products?category=none">{unplaced === 1 ? tr('{n} needs a category', { n: unplaced.toLocaleString() }) : tr('{n} need a category', { n: unplaced.toLocaleString() })}</a>}
        </div>
      </div>
      <Flash ok={sp.ok} error={sp.error} />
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
          <table className="adm-table">
            <thead><tr>{canEdit && <th aria-label={tr('Select')} />}<th /><th>{tr('Product')}</th><th>{tr('Category')}</th><th className="adm-num">{tr('Price')}</th><th className="adm-num">{tr('Variants')}</th><th className="adm-num">{tr('On hand')}</th><th>{tr('Status')}</th></tr></thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  {canEdit && <td><input type="checkbox" name="productId" value={p.id} aria-label={tr('Select {name}', { name: p.title })} style={{ width: 'auto' }} /></td>}
                  <td>{p.image ? <img className="adm-thumb" src={p.image} alt="" loading="lazy" /> : <span className="adm-thumb" />}</td>
                  <td className="adm-wrap"><a href={`/staff/products/${p.id}`}>{p.title}</a><div className="adm-sub">{p.vendor}</div></td>
                  <td className="adm-nowrap">{p.categoryId ? cats.label(p.categoryId) : <span className="adm-pill warn">{tr('Needs a category')}</span>}</td>
                  <td className="adm-num">{!p.minPrice ? <span className="adm-pill warn">{tr('No price')}</span> : p.minPrice === p.maxPrice ? money(p.minPrice) : `${money(p.minPrice)}–${money(p.maxPrice)}`}</td>
                  <td className="adm-num">{p.variants}</td>
                  <td className="adm-num">{p.onHand.toLocaleString()}</td>
                  <td><span className={`adm-pill ${p.status === 'active' ? 'ok' : ''}`}>{statusLabel(tr, p.status)}</span></td>
                </tr>
              ))}
              {!list.length && <EmptyRows cols={8}>{tr('No products match.')}</EmptyRows>}
            </tbody>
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
