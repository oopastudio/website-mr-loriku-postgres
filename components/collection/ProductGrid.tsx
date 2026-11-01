import type { CSSProperties, ReactNode } from 'react';
import type { Block, Product, Settings } from '@/lib/types';
import { ProductCard } from '@/components/product/ProductCard';
import { iconHtml } from './icons';
import type { Paginate } from './listing';

// snippets/product-grid.liquid (+ util-product-grid-card-size, util-autofill-img-size-attr)
// and snippets/pagination-controls.liquid.

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

const CARD_SIZE: Record<string, string> = { small: '160px', medium: '250px', large: '340px', 'extra-large': '440px' };

/** util-autofill-img-size-attr: the sizes attribute for an auto-fill grid of `cardSize` columns. */
function autofillSizes(cardSize: number, gap: number): string {
  // Breakpoints where one more column fits, from 6 columns down to 2 (desktop starts at 750px)
  const out: string[] = [];
  const steps: [number, string][] = [
    [6, '16vw'],
    [5, '20vw'],
    [4, '25vw'],
    [3, '33vw'],
  ];
  for (const [cols, vw] of steps) {
    const min = Math.round((cardSize * cols + gap * (cols - 1)) / 0.86 / 10) * 10;
    out.push(`(min-width: ${min}px) ${vw}`);
  }
  out.push('(min-width: 750px) 50vw', '100vw');
  return out.join(', ');
}

/** The theme's sizes for the collection/search grid (medium cards, 40px gap) as rendered by Shopify. */
export const GRID_SIZES = '(min-width: 1740px) 16vw, (min-width: 1450px) 20vw, (min-width: 1160px) 25vw, (min-width: 870px) 33vw, (min-width: 750px) 50vw, 100vw';

export function gridSizes(s: Settings): string {
  if (s.product_card_size === 'medium' && Number(s.columns_gap_horizontal) === 40) return GRID_SIZES;
  return autofillSizes(parseInt(CARD_SIZE[s.product_card_size] ?? '250', 10), Number(s.columns_gap_horizontal ?? 0));
}

export function GridStyles({ sectionId, settings: s }: { sectionId: string; settings: Settings }) {
  const size = CARD_SIZE[s.product_card_size] ?? '250px';
  let css = '@media screen and (min-width: 750px) {\n';
  if (s.layout_type === 'organic') {
    const g = `.product-grid--${sectionId}:not([product-grid-view='zoom-out']):is(.product-grid--organic)`;
    css += `${g} .product-grid__item:nth-of-type(6n + 1) { grid-column: 1 / span 2; }\n${g} .product-grid__item:nth-of-type(6n + 2), ${g} .product-grid__item:nth-of-type(6n + 5) { align-self: end; }\n${g} .product-grid__item:nth-of-type(6n + 6) { grid-column: 3 / span 2; }\n${g} { --product-grid-columns-desktop: repeat(4, 1fr); }\n`;
  } else {
    css += `.product-grid--${sectionId}:is(.product-grid--grid) { --product-grid-columns-desktop: repeat(auto-fill, minmax(${size}, 1fr)); }\n`;
  }
  if (s.product_card_size === 'large' || s.product_card_size === 'extra-large') {
    css += `@container product-grid (max-width: calc(${size} * 3 + ${s.columns_gap_horizontal}px * 2)) { .product-grid--${sectionId}:is(.product-grid--grid) { --product-grid-columns-desktop: repeat(2, 1fr); } }\n`;
  }
  css += `.product-grid--${sectionId}[product-grid-view='zoom-out'] { --product-grid-columns-desktop: repeat(auto-fill, minmax(6.25rem, 1fr)); }
.product-grid--${sectionId}[product-grid-view='zoom-out'] .product-grid__card { padding-inline-start: var(--zoom-out-padding-inline-start, 0); padding-inline-end: var(--zoom-out-padding-inline-end, 0); padding-block-start: var(--zoom-out-padding-block-start, 0); padding-block-end: var(--zoom-out-padding-block-end, 0); }
}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

export function Pagination({ paginate }: { paginate: Paginate }) {
  if (paginate.pages <= 1) return null;
  const current = paginate.currentPage;
  const items: ReactNode[] = [];
  let lastVisible = 0;
  let sawEllipsis = false;
  paginate.parts.forEach((part, i) => {
    const isGap = part.title === '&hellip;';
    let hideOnMobile = false;
    let isPageNumber = false;
    let pageNumber = 0;
    if (part.isLink) {
      pageNumber = parseInt(part.title, 10);
      if (pageNumber > 0) {
        isPageNumber = true;
        if (pageNumber !== 1 && pageNumber !== paginate.pages && Math.abs(pageNumber - current) > 1) hideOnMobile = true;
      }
    } else if (!isGap) {
      isPageNumber = true;
      pageNumber = current;
    }
    if (isGap) sawEllipsis = true;
    else if (isPageNumber && !hideOnMobile) {
      if (lastVisible > 0 && pageNumber > lastVisible + 1 && !sawEllipsis) {
        items.push(
          <li key={`m${i}`} className="pagination__item pagination__item--mobile-only pagination__item--gap">
            <span className="pagination__link pagination__link--gap" aria-hidden="true">
              …
            </span>
          </li>,
        );
      }
      lastVisible = pageNumber;
      sawEllipsis = false;
    }
    const cls = ['pagination__item', hideOnMobile && 'pagination__item--mobile-hide', isGap && 'pagination__item--gap'].filter(Boolean).join(' ');
    items.push(
      <li key={i} className={cls}>
        {part.isLink ? (
          <a href={part.url} aria-label={`Page ${part.title}`} className="pagination__link pagination__link--page" data-ml-page-link="">
            {part.title}
          </a>
        ) : isGap ? (
          <span className="pagination__link pagination__link--gap" aria-hidden="true">
            …
          </span>
        ) : (
          <span className="pagination__link pagination__link--page pagination__link--current" aria-current="page">
            {part.title}
          </span>
        )}
      </li>,
    );
  });
  return (
    <nav className="pagination" aria-label="Pagination" data-current_page={current}>
      <ul className="pagination__list" role="list">
        <li className="pagination__item">
          {paginate.previous ? (
            <a href={paginate.previous} aria-label="Previous" className="pagination__link pagination__link--arrow" data-ml-page-link="" dangerouslySetInnerHTML={iconHtml('chevron-left')} />
          ) : (
            <span aria-label="Previous" className="pagination__link pagination__link--arrow pagination__link--disabled" aria-disabled="true" dangerouslySetInnerHTML={iconHtml('chevron-left')} />
          )}
        </li>
        {items}
        <li className="pagination__item">
          {paginate.next ? (
            <a href={paginate.next} aria-label="Next" className="pagination__link pagination__link--arrow" data-ml-page-link="" dangerouslySetInnerHTML={iconHtml('chevron-right')} />
          ) : (
            <span aria-label="Next" className="pagination__link pagination__link--arrow pagination__link--disabled" aria-disabled="true" dangerouslySetInnerHTML={iconHtml('chevron-right')} />
          )}
        </li>
      </ul>
    </nav>
  );
}

export type ProductGridProps = {
  sectionId: string;
  settings: Settings;
  products: Product[];
  card?: Block;
  paginate: Paginate;
  perPage: number;
  infinite: boolean;
  /** Search empty state heading */
  title?: string;
  /** For the empty state: link that clears the filters */
  clearUrl: string;
  /** Infinite scroll: URL of the next page (cumulative rendering) */
  nextUrl?: string;
  eager?: boolean;
};

export function ProductGrid({ sectionId, settings: s, products, card, paginate, perPage, infinite, title, clearUrl, nextUrl, eager = true }: ProductGridProps) {
  const centered = s.product_grid_width === 'centered';
  const fullOnMobile = !!s.full_width_on_mobile;
  const gapV = Number(s.columns_gap_vertical ?? 0);
  const gapH = Number(s.columns_gap_horizontal ?? 0);
  const sizes = gridSizes(s);
  return (
    <>
      <GridStyles sectionId={sectionId} settings={s} />
      <div
        id="ResultsList"
        className={[
          'grid main-collection-grid',
          s.background_color ? `color-custom-${sectionId}` : '',
          s.product_grid_width === 'full-width' ? 'collection-wrapper--full-width' : '',
          fullOnMobile ? 'collection-wrapper--full-width-on-mobile' : '',
          'spacing-style',
        ]
          .filter(Boolean)
          .join(' ')}
        style={
          {
            '--grid--margin--mobile': `0${centered && !fullOnMobile ? ' var(--margin-lg)' : ' 0'}`,
            '--grid-column--desktop': `var(--${centered ? 'centered' : 'full-width'})`,
            '--grid-column--mobile': `var(--${fullOnMobile ? 'full-width' : centered ? 'centered' : 'full-width'})`,
            '--padding-inline-start': `${s['padding-inline-start'] ?? 0}px`,
            '--padding-inline-end': `${s['padding-inline-end'] ?? 0}px`,
          } as Style
        }
      >
        <div
          style={
            {
              gridColumn: 'var(--full-width)',
              '--product-grid-gap-mobile': `${Math.min(gapV, 12)}px ${Math.min(gapH, 12)}px`,
              '--product-grid-gap-desktop': `${gapV}px ${gapH}px`,
              containerType: 'inline-size',
              containerName: 'product-grid',
            } as Style
          }
        >
          {products.length === 0 ? (
            <div className="main-collection-grid__empty">
              <h2 className="main-collection-grid__empty-title h2">No products found.</h2>
              <p>
                Try using fewer filters, or{' '}
                <a className="main-collection-grid__empty-link" href={clearUrl}>
                  clear all filters
                </a>
                .
              </p>
            </div>
          ) : (
            <>
              {infinite && <span />}
              {title && <h4 className="main-collection-grid__title">{title}</h4>}
              <ul
                className={`product-grid product-grid--${sectionId} product-grid--${s.layout_type ?? 'grid'} ${s.mobile_product_card_size === 'large' ? ' product-grid-mobile--large' : ''}`}
                data-testid="product-grid"
                product-grid-view="default"
                role="list"
                data-last-page={paginate.pages || 1}
                data-product-card-size={s.product_card_size}
                style={{ '--mobile-columns': s.mobile_product_card_size === 'large' ? 1 : 2 } as Style}
              >
                {products.map((p, i) => {
                  const page = Math.floor(i / perPage) + (infinite ? 1 : paginate.currentPage);
                  return (
                    <li key={p.id} id={`${sectionId}-${p.id}`} className={`product-grid__item product-grid__item--${i}`} data-page={page} data-product-id={p.id}>
                      <ProductCard product={p} card={card} cardId={`${sectionId}__product-card-${i}`} sectionId={sectionId} sizes={sizes} loading={eager ? 'eager' : undefined} />
                    </li>
                  );
                })}
              </ul>
              {infinite ? <span data-ml-view-more-next={nextUrl ?? ''} /> : <Pagination paginate={paginate} />}
            </>
          )}
        </div>
      </div>
    </>
  );
}
