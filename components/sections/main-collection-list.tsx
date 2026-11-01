import type { CSSProperties } from 'react';
import type { SectionProps } from './registry';
import { ContrastOverride, spacingStyle, ThemeBlocks } from './content-helpers';
import { allCollections, collectionProducts } from '@/lib/catalog';
import { imageUrl } from '@/lib/format';
import type { Collection, Settings } from '@/lib/types';
import { COLLECTION_PLACEHOLDER_SVG } from '@/components/collection/placeholder';

// sections/main-collection-list.liquid (/collections): header blocks, then up to 20 collections as
// `_collection-card` blocks (blocks/_collection-card -> snippets/collection-card, _collection-card-image,
// collection-title) in snippets/resource-list.liquid's grid.

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

const MAX_ITEMS = 20;
const WIDTHS = [240, 352, 832, 1200, 1600, 1920, 2560, 3840];

function border(s: Settings): Style {
  return {
    '--border-width': `${s.border_width ?? 1}px`,
    '--border-style': s.border ?? 'none',
    '--border-color': `rgb(var(--color-border-rgb) / ${((s.border_opacity ?? 100) / 100).toFixed(1)})`,
    '--border-radius': `${s.border_radius ?? 0}px`,
  };
}

/** collection.featured_image: the collection image, else its first product's image */
function featured(c: Collection) {
  // The catalogue export has no size for collection images; treat them as square
  if (c.image) return { src: c.image.src, width: c.image.width || 3840, height: c.image.height || 3840, alt: c.image.alt || c.title };
  const p = collectionProducts(c.handle, 1)[0];
  const i = p?.images[0];
  return i ? { src: i.src, width: i.width, height: i.height, alt: i.alt || p.title } : null;
}

/** snippets/resource-list.liquid (grid layout) */
export function resourceListStyle(s: Settings): Style {
  return {
    '--resource-list-column-gap-desktop': `${s.columns_gap ?? 12}px`,
    '--resource-list-row-gap-desktop': `${s.rows_gap ?? 24}px`,
    '--resource-list-columns': `repeat(${s.columns ?? 4}, 1fr)`,
    '--resource-list-columns-mobile': `repeat(${s.mobile_columns ?? 2}, 1fr)`,
    '--column-count-mobile': s.mobile_columns ?? 2,
  };
}

function CollectionCard({ c, card, cardId, index, columns }: { c: Collection; card: Settings & { blocks?: Record<string, { type: string; settings?: Settings }>; block_order?: string[] }; cardId: string; index: number; columns: number }) {
  const s = card.settings ?? {};
  const imageBlock = card.blocks?.['collection-card-image']?.settings ?? {};
  const img = featured(c);
  const ratio = imageBlock.image_ratio === 'square' ? 1 : imageBlock.image_ratio === 'portrait' ? 0.8 : imageBlock.image_ratio === 'landscape' ? 16 / 9 : img ? img.width / img.height : 1;
  const ratioText = img && imageBlock.image_ratio === 'adapt' ? String(Number.isInteger(ratio) ? ratio.toFixed(1) : ratio) : '1';
  const titleBlocks = (card.block_order ?? []).map((id) => ({ id, ...(card.blocks?.[id] ?? { type: '' }) })).filter((b) => b.type === 'collection-title');
  const sizes = `(min-width: 750px) ${Math.round(100 / columns)}vw, 100vw`;

  return (
    <div
      className="collection-card border-style"
      data-block-id={cardId}
      style={{ ...border(s), '--horizontal-alignment': s.horizontal_alignment, '--vertical-alignment': s.vertical_alignment, '--gap': `${s.collection_card_gap ?? 8}px` } as Style}
    >
      <a className="collection-card__link" href={`/collections/${c.handle}`}>
        <span className="visually-hidden">{c.title}</span>
      </a>
      <div className="collection-card__inner">
        <style dangerouslySetInnerHTML={{ __html: `.collection-card[data-block-id="${cardId}"] { --ratio: ${ratioText}; }` }} />
        <div className={`resource-image${img ? '' : ' resource-image--placeholder'} collection-card__image${img ? '' : ' collection-card__image--placeholder'} spacing-style border-style`} style={border(imageBlock)}>
          {img ? (
            <img
              src={imageUrl(img.src, 3840)}
              alt={img.alt}
              srcSet={WIDTHS.map((w) => `${imageUrl(img.src, w)} ${w}w`).join(', ')}
              width={3840}
              height={Math.round(3840 / (img.width / img.height))}
              loading={index < 3 ? 'eager' : 'lazy'}
              className="resource-image__image"
              sizes={sizes}
            />
          ) : (
            <div className="resource-image__image" dangerouslySetInnerHTML={{ __html: COLLECTION_PLACEHOLDER_SVG }} />
          )}
        </div>
        <div className="collection-card__content layout-panel-flex--column">
          {titleBlocks.map((b) => {
            const t = b.settings ?? {};
            return (
              <div
                key={b.id}
                className={`spacing-style text-block text-block--${cardId}__${b.id} ${t.type_preset === 'rte' ? 'rte' : t.type_preset ?? ''}${t.width === '100%' ? ` text-block--align-${t.alignment}` : ''}`}
                style={
                  {
                    '--padding-block-start': `${t['padding-block-start'] ?? 0}px`,
                    '--padding-block-end': `${t['padding-block-end'] ?? 0}px`,
                    '--padding-inline-start': `${t['padding-inline-start'] ?? 0}px`,
                    '--padding-inline-end': `${t['padding-inline-end'] ?? 0}px`,
                    '--color': '#000000',
                    '--color-rgb': '0 0 0',
                    '--width': t.width,
                    '--max-width': `var(--max-width--body-${t.max_width ?? 'normal'})`,
                  } as Style
                }
              >
                <p>{c.title}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export default function MainCollectionList({ section }: SectionProps) {
  const s = section.settings ?? {};
  const id = section.id;
  const bg = s.background_color;
  const collections = allCollections().slice(0, MAX_ITEMS);
  const card = (section.blocks?.['static-collection-card'] ?? { type: '_collection-card' }) as Parameters<typeof CollectionCard>[0]['card'];

  return (
    <>
      {bg && <ContrastOverride id={id} background={bg} />}
      <div className={`section-background${bg ? ` color-custom-${id}` : ''}`} />
      <div
        className={`section section--${s.section_width ?? 'page-width'}${bg ? ` color-custom-${id}` : ''} section-resource-list spacing-style gap-style`}
        style={{ ...spacingStyle(s), '--gap': `${s.gap ?? 12}px` } as Style}
      >
        <div className="section-resource-list__content">
          <ThemeBlocks block={section} ctx={{ sectionId: id }} />
        </div>
        <div className="resource-list resource-list--grid" style={resourceListStyle(s)} data-testid="collections-list-grid">
          {collections.map((c, i) => (
            <div key={c.handle} className="resource-list__item">
              <CollectionCard c={c} card={card} cardId={`${id}__static-collection-card${i ? `-${i}` : ''}`} index={i} columns={Number(s.columns ?? 3)} />
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
