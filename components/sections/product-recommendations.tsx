import { ProductCard } from '@/components/product/ProductCard';
import { allCollections, allProducts } from '@/lib/catalog';
import { pairsFor } from '@/lib/pairs';
import { blocksOf } from '@/lib/theme';
import type { Product } from '@/lib/types';
import type { SectionProps } from './registry';
import { ContrastOverride, TextBlock, cssVars, gapStyle, spacingStyle } from './product-shared';

// Horizon sections/product-recommendations.liquid. Shopify's recommendations API isn't available any more,
// so "related" products are picked on the server from the collections this product belongs to: products that
// share the most (and the most specific, i.e. smallest) collections rank first, available ones before sold out.

export default function ProductRecommendations({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const product = context.product;
  const max = Number(s.max_products ?? 4);
  const products = product ? related(product, max) : [];
  // "Pairs well with" under the related products (Han, 2 Dec 2026)
  const pairs = product && s.recommendation_type === 'related' ? pairsFor(product, max, products) : [];
  const heading = blocksOf(section).find((b) => b.type === 'text');
  const custom = !!s.background_color;
  const colorClass = custom ? ` color-custom-${section.id}` : '';

  const styles =
    `--column-count-mobile: ${s.mobile_columns};--resource-list-column-gap-desktop: ${s.columns_gap}px;--resource-list-row-gap-desktop: ${s.rows_gap}px;` +
    `--resource-list-columns: repeat(${s.columns}, 1fr);--resource-list-columns-mobile: repeat(${s.mobile_columns}, 1fr);` +
    `--resource-list-column-gap-desktop: ${s.columns_gap}px;--column-count: ${s.columns};--column-count-mobile: ${s.mobile_columns};`;

  const listClass = ['resource-list', s.layout_type === 'carousel' ? 'resource-list__carousel force-full-width' : 'resource-list--grid'].join(' ');

  return (
    <product-recommendations
      id={`product-recommendations-${section.id}`}
      className="product-recommendations"
      data-section-id={section.id}
      data-product-id={product?.id}
      data-intent={s.recommendation_type}
      data-testid="product-recommendations-section"
      data-recommendations-performed="true"
    >
      {custom && <ContrastOverride id={section.id} />}
      <div className={`section-background${colorClass}`} />
      <div
        className={`section section--${s.section_width || 'page-width'}${colorClass} section-resource-list spacing-style gap-style`}
        style={cssVars(`${spacingStyle(s)}${gapStyle(s.gap)}${styles}`)}
      >
        <div className="section-resource-list__content">
          {blocksOf(section).map((b) =>
            b.type === 'text' ? <TextBlock key={b.id} id={b.id} settings={b.settings ?? {}} html={String(b.settings?.text ?? '')} /> : null,
          )}
        </div>
        <div className={listClass} data-testid={s.layout_type === 'grid' ? 'resource-list-grid' : undefined} data-has-recommendations={String(products.length > 0)}>
          {products.map((p) => (
            <div key={p.id} className="resource-list__item">
              <ProductCard product={p} />
            </div>
          ))}
        </div>
        {pairs.length > 0 && (
          <>
            <div className="section-resource-list__content ml-pairs__heading">
              <TextBlock id={`${heading?.id ?? section.id}-pairs`} settings={heading?.settings ?? {}} html="<h3>Pairs well with</h3>" />
            </div>
            <div className={listClass} data-testid="pairs-well-with">
              {pairs.map((p) => (
                <div key={p.id} className="resource-list__item">
                  <ProductCard product={p} />
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </product-recommendations>
  );
}

function related(product: Product, limit: number): Product[] {
  const mine = allCollections().filter((c) => c.product_handles.includes(product.handle));
  const score = new Map<string, number>();
  for (const c of mine) {
    const weight = 1 / Math.max(1, c.product_handles.length);
    for (const h of c.product_handles) if (h !== product.handle) score.set(h, (score.get(h) ?? 0) + weight);
  }
  const all = allProducts();
  const byHandle = new Map(all.map((p) => [p.handle, p]));
  const available = (p: Product) => p.variants.some((v) => v.available);
  const ranked = [...score.entries()]
    .map(([h, sc]) => ({ p: byHandle.get(h), sc }))
    .filter((x): x is { p: Product; sc: number } => !!x.p)
    .sort((a, b) => Number(available(b.p)) - Number(available(a.p)) || b.sc - a.sc);
  const out = ranked.slice(0, limit).map((x) => x.p);
  // Like the Liquid fallback when there are no recommendations: fill from the whole catalogue
  for (const p of all) {
    if (out.length >= limit) break;
    if (p.id !== product.id && !out.includes(p)) out.push(p);
  }
  return out;
}
