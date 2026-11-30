import type { Metadata } from 'next';
import { staffTr } from '@/lib/i18n/server';
import { notFound } from 'next/navigation';
import { asc, eq, sql } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { setCategoryAction } from '../../inventory/actions';
import { descriptionText } from '@/modules/catalogue/service';
import { addVariantAction, setProductStatusAction, updateProductAction, updateVariantAction } from '../actions';
import { statusLabel } from '../../labels';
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
  const canPrice = can(s.actor, 'product.price.edit');
  const canStock = can(s.actor, 'stock.view');
  const single = vs.length === 1 && vs[0].v.title === 'Default Title';
  const unpriced = vs.filter(({ v }) => !v.priceCents).length;
  const descText = descriptionText(product.bodyHtml);
  const status = (to: string, label: string, ghost = true) => (
    <form action={setProductStatusAction}>
      <input type="hidden" name="productId" value={product.id} />
      <button className={`adm-btn${ghost ? ' ghost' : ''}`} name="status" value={to}>{label}</button>
    </form>
  );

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
        <div className="adm-row">
          <span className={`adm-pill ${product.status === 'active' ? 'ok' : ''}`}>{statusLabel(tr, product.status)}</span>
          {/* Archive, restore and put on sale (29 Nov test, M2) */}
          {canEdit && product.status === 'draft' && status('active', tr('Put on sale'), false)}
          {canEdit && product.status === 'active' && status('draft', tr('Set to draft'))}
          {canEdit && product.status !== 'archived' && status('archived', tr('Archive'))}
          {canEdit && product.status === 'archived' && status('draft', tr('Restore as draft'))}
        </div>
      </div>
      <Flash {...await searchParams} />
      {unpriced > 0 && product.status !== 'archived' && (
        <p className="adm-msg info">{unpriced === 1 ? tr('1 variant has no price.') : tr('{n} variants have no price.', { n: unpriced })} {canPrice ? tr('Set the prices below.') : tr('The Owner sets prices.')}</p>
      )}

      {canEdit && (
        <div className="adm-card" style={{ marginBottom: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Details')}</h2>
          <form action={updateProductAction} className="adm-form" style={{ maxWidth: 720 }}>
            <input type="hidden" name="productId" value={product.id} />
            <input type="hidden" name="descriptionWas" value={descText} />
            <label>{tr('Name')} <input name="title" required maxLength={255} defaultValue={product.title} /></label>
            <label>{tr('Brand')} <input name="vendor" maxLength={255} defaultValue={product.vendor} /></label>
            <label>{tr('Description')} <textarea name="description" rows={6} defaultValue={descText} />
              <small>{tr('Plain text; a blank line starts a new paragraph. Left as it is, the website keeps its current formatting.')}</small>
            </label>
            <div><button className="adm-btn">{tr('Save changes')}</button></div>
          </form>
        </div>
      )}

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
      {(canEdit || canPrice) && <p className="adm-sub">{canPrice ? tr('Price changes are recorded in the audit log with the old and new price.') : tr('You can change names, SKUs and barcodes. The Owner sets prices.')}</p>}
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Variant')}</th><th>{tr('SKU')}</th><th>{tr('Barcode')}</th><th className="adm-num">{tr('Price')}</th><th className="adm-num">{tr('Available')}</th><th className="adm-num">{tr('On hand')}</th><th /></tr></thead>
          <tbody>
            {vs.map(({ v, stockItemId, tracked, available, onHand }) => {
              const form = `variant-${v.id}`;
              return (
                <tr key={v.id}>
                  <td>
                    {canEdit && v.title !== 'Default Title' ? <input form={form} name="title" required maxLength={255} defaultValue={v.title} aria-label={tr('Name of {name}', { name: v.title })} style={{ minWidth: 140 }} /> : v.title === 'Default Title' ? tr('Single item') : v.title}
                  </td>
                  <td>{canEdit ? <input form={form} name="sku" maxLength={64} defaultValue={v.sku ?? ''} aria-label={tr('SKU for {name}', { name: v.title })} style={{ width: 150 }} /> : <code>{v.sku || '—'}</code>}</td>
                  <td>{canEdit ? <input form={form} name="barcode" maxLength={64} defaultValue={v.barcode ?? ''} placeholder={tr('Scan or type')} aria-label={tr('Barcode for {name}', { name: v.title })} style={{ width: 160 }} /> : (v.barcode ?? '—')}</td>
                  <td className="adm-num">
                    {canPrice
                      ? <input form={form} name="price" inputMode="decimal" defaultValue={v.priceCents ? (v.priceCents / 100).toFixed(2) : ''} placeholder="0.00" aria-label={tr('Price for {name}', { name: v.title })} style={{ width: 110, textAlign: 'right' }} />
                      : v.priceCents ? money(v.priceCents) : <span className="adm-pill warn">{tr('No price')}</span>}
                  </td>
                  <td className="adm-num">{tracked === false ? tr('Service') : available.toLocaleString()}</td>
                  <td className="adm-num">{tracked === false ? '' : onHand.toLocaleString()}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {(canEdit || canPrice) && (
                      <form id={form} action={updateVariantAction} style={{ display: 'inline' }}>
                        <input type="hidden" name="productId" value={product.id} />
                        <input type="hidden" name="variantId" value={v.id} />
                        <button className="adm-btn ghost small">{tr('Save')}</button>
                      </form>
                    )}
                    {canStock && stockItemId && tracked !== false && <> <a href={`/admin/inventory/${stockItemId}`}>{tr('Stock')}</a></>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canEdit && !single && (
        <div className="adm-card" style={{ marginTop: 24 }}>
          <h2 style={{ marginTop: 0 }}>{tr('Add a variant')}</h2>
          <form action={addVariantAction} className="adm-filters" style={{ marginBottom: 0 }}>
            <input type="hidden" name="productId" value={product.id} />
            <label className="grow">{tr('Name')} <input name="title" required maxLength={255} placeholder={tr('For example: Large')} /></label>
            <label>{tr('SKU')} <input name="sku" maxLength={64} /></label>
            <label>{tr('Barcode')} <input name="barcode" maxLength={64} /></label>
            {canPrice && <label>{tr('Price')} <input name="price" inputMode="decimal" placeholder="0.00" style={{ width: 110 }} /></label>}
            <button className="adm-btn">{tr('Add variant')}</button>
          </form>
          {product.status === 'active' && !canPrice && <p className="adm-sub" style={{ marginBottom: 0 }}>{tr('A product on sale needs a price on every variant: ask the Owner to add this one.')}</p>}
        </div>
      )}
    </>
  );
}
