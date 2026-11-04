import type { CSSProperties } from 'react';
import type { SectionProps } from './registry';
import { ContrastOverride, GroupBlock, spacingStyle, ThemeBlocks } from './content-helpers';
import { allProducts, collectionProducts, getCollection } from '@/lib/catalog';
import type { Block } from '@/lib/types';
import { ProductCard } from '@/components/product/ProductCard';
import { resourceListStyle } from './main-collection-list';

// sections/product-list.liquid (404, cart, oil & gas page): a header group (_product-list-content with
// _product-list-text / _product-list-button), then the collection's first `max_products` products as
// `_product-card` blocks in snippets/resource-list.liquid's grid (carousel layout not used by the templates).

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

export default function ProductList({ section }: SectionProps) {
  const s = section.settings ?? {};
  const id = section.id;
  const bg = s.background_color;
  const max = Number(s.max_products ?? 4);
  const handle = String(s.collection ?? '');
  const collection = handle ? getCollection(handle) : undefined;
  const products =
    handle === 'all'
      ? [...allProducts()].sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' })).slice(0, max)
      : collection
        ? collectionProducts(handle, max)
        : [];
  const collectionUrl = collection ? `/collections/${collection.handle}` : '';

  // The header's own block types map onto the generic text / button blocks
  const header = section.blocks?.['static-header'];
  let headerBlock: Block | null = null;
  if (header) {
    const blocks: Record<string, Block> = {};
    for (const [bid, b] of Object.entries(header.blocks ?? {})) {
      if (b.type === '_product-list-text') blocks[bid] = { ...b, type: 'text' };
      else if (b.type === '_product-list-button') {
        // Shown only when the collection has more products than the list
        if (collection && collection.products_count > max) {
          blocks[bid] = { ...b, type: 'button', settings: { ...b.settings, link: collectionUrl, style_class: b.settings?.style_class ?? 'link' } };
        }
      } else blocks[bid] = b;
    }
    headerBlock = { ...header, blocks, block_order: (header.block_order ?? Object.keys(header.blocks ?? {})).filter((k) => blocks[k]) };
  }

  const card = section.blocks?.['static-product-card'];
  const columns = Number(s.columns ?? 4);
  const sizes = `(min-width: 750px) ${(100 / columns).toFixed(1)}vw, 100vw`;
  const ctx = { sectionId: id };

  return (
    <>
      {bg && <ContrastOverride id={id} background={bg} />}
      <div className={`section-background${bg ? ` color-custom-${id}` : ''}`} />
      <div
        data-testid="product-list"
        className={`section section--${s.section_width ?? 'page-width'}${bg ? ` color-custom-${id}` : ''} section-resource-list spacing-style gap-style`}
        style={{ ...spacingStyle(s), '--gap': Number(s.gap ?? 0) > 20 ? `max(24px, calc(var(--gap-scale, 1.0) * ${s.gap}px))` : `${s.gap ?? 0}px` } as Style}
      >
        <div className="section-resource-list__header">{headerBlock && <GroupBlock id={`${id}__static-header`} block={headerBlock} ctx={ctx} />}</div>
        <div className="resource-list resource-list--grid" style={resourceListStyle(s)} data-testid="resource-list-grid">
          {products.map((p, i) => (
            <div key={p.id} className="resource-list__item">
              <ProductCard product={p} card={card} cardId={`${id}__static-product-card${i ? `-${i}` : ''}`} sectionId={id} sizes={sizes} loading="eager" />
            </div>
          ))}
        </div>
        <div className="section-resource-list__content" style={{ '--horizontal-alignment': s.horizontal_alignment } as Style}>
          <ThemeBlocks block={{ ...section, blocks: Object.fromEntries(Object.entries(section.blocks ?? {}).filter(([, b]) => !b.static)) }} ctx={ctx} />
        </div>
      </div>
    </>
  );
}
