import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { notFound } from 'next/navigation';
import { asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { setBarcodeAction, setCategoryAction } from '../../inventory/actions';
import { categoryIndex } from '../../inventory/queries';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await staffTr())('Product') };
}
const money = (cents: number | null) => (cents == null ? '—' : `$${(cents / 100).toFixed(2)}`);

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: FlashParams }) {
  const s = await requireStaff();
  if (!can(s.actor, 'product.view')) return <NotAllowed />;
  const tr = await staffTr();
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id)) notFound();
  const orgId = s.actor.organisationId;
  const [[p], vs, cats] = await Promise.all([
    withOrg((tx) => tx.select({ p: products, image: sql<string | null>`(select src from product_images i where i.product_id = products.id order by position limit 1)` }).from(products).where(eq(products.id, id)), orgId),
    withOrg((tx) => tx.select({
      v: variants, stockItemId: stockItems.id, tracked: stockItems.tracked,
      available: sql<number>`coalesce((select sum(available) from stock_levels where stock_item_id = stock_items.id), 0)`.mapWith(Number),
      onHand: sql<number>`coalesce((select sum(available + committed + damaged + on_hold) from stock_levels where stock_item_id = stock_items.id), 0)`.mapWith(Number),
    }).from(variants).leftJoin(stockItems, eq(stockItems.variantId, variants.id)).where(eq(variants.productId, id)).orderBy(asc(variants.position)), orgId),
    categoryIndex(orgId),
  ]);
  if (!p) notFound();
  const product = p.p;
  const canEdit = can(s.actor, 'product.edit');
  const canStock = can(s.actor, 'stock.view');

  return (
    <>
      <p><a className="adm-back" href="/admin/products">{tr('Back')}</a></p>
      <div className="adm-between">
        <div className="adm-row" style={{ gap: 16 }}>
          {p.image && <img className="adm-thumb" src={p.image} alt="" style={{ width: 56, height: 56 }} />}
          <div>
            <h1 style={{ margin: 0 }}>{product.title}</h1>
            <div className="adm-sub">{product.vendor} · <a href={`/products/${product.handle}`} target="_blank" rel="noopener">{tr('View on website ↗')}</a></div>
          </div>
        </div>
        <span className={`adm-pill ${product.status === 'active' ? 'ok' : ''}`}>{tr.msg(product.status)}</span>
      </div>
      <Flash {...await searchParams} />

      <div className="adm-card" style={{ marginBottom: 24 }}>
        <h2 style={{ marginTop: 0 }}>{tr('Category')}</h2>
        <p style={{ marginTop: 0 }}>{product.categoryId ? cats.label(product.categoryId) : <span className="adm-pill warn">{tr('Needs a category')}</span>}</p>
        {canEdit && (
          <form action={setCategoryAction} className="adm-row">
            <input type="hidden" name="productId" value={product.id} />
            <input type="hidden" name="back" value={`/admin/products/${product.id}`} />
            <select name="categoryId" defaultValue={product.categoryId ?? ''} style={{ maxWidth: 460 }} aria-label={tr('Category')}>
              <option value="" disabled>{tr('Choose…')}</option>
              {cats.leaves.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <button className="adm-btn ghost">{tr('Move')}</button>
          </form>
        )}
        <p className="adm-sub" style={{ marginBottom: 0 }}>{tr('Moving a product keeps its SKUs and is recorded in the audit log.')}</p>
      </div>

      <h2>{tr('Variants')}</h2>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Variant')}</th><th>{tr('SKU')}</th><th>{tr('Barcode')}</th><th className="adm-num">{tr('Price')}</th><th className="adm-num">{tr('Available')}</th><th className="adm-num">{tr('On hand')}</th><th /></tr></thead>
          <tbody>
            {vs.map(({ v, stockItemId, tracked, available, onHand }) => (
              <tr key={v.id}>
                <td>{v.title}</td>
                <td><code>{v.sku || '—'}</code></td>
                <td>
                  {canEdit ? (
                    <form action={setBarcodeAction} className="adm-row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                      <input type="hidden" name="productId" value={product.id} />
                      <input type="hidden" name="variantId" value={v.id} />
                      <input name="barcode" defaultValue={v.barcode ?? ''} placeholder={tr('Scan or type')} style={{ width: 160, padding: '4px 8px' }} aria-label={tr('Barcode for {name}', { name: v.title })} />
                      <button className="adm-btn ghost small">{tr('Save')}</button>
                    </form>
                  ) : (v.barcode ?? '—')}
                </td>
                <td className="adm-num">{money(v.priceCents)}</td>
                <td className="adm-num">{tracked === false ? tr('Service') : available.toLocaleString()}</td>
                <td className="adm-num">{tracked === false ? '' : onHand.toLocaleString()}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {canStock && stockItemId && tracked !== false && <a href={`/admin/inventory/${stockItemId}`}>{tr('Stock')}</a>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
