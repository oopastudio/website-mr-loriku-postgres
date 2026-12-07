import type { CSSProperties } from 'react';
import type { SectionProps } from './registry';
import { ContrastOverride } from './content-helpers';
import { blocksOf } from '@/lib/theme';
import { allProducts, collectionProducts } from '@/lib/catalog';
import { buildListing, COLLECTION_SORT_OPTIONS, type SearchParams } from '@/components/collection/listing';
import { Facets } from '@/components/collection/Facets';
import { ProductGrid } from '@/components/collection/ProductGrid';
import { ListingController } from '@/components/collection/listing.client';

// sections/main-collection.liquid: the filters block (blocks/filters.liquid), the product grid
// (snippets/product-grid.liquid) with the `_product-card` block, and pagination.
// "Show 20 / 40 / 80" is the ?view= alternate template (collection.40 / collection.80) in the theme;
// here the page size is read from ?view= directly.

export default function MainCollection({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const collection = context.collection;
  if (!collection) return null;
  const sp: SearchParams = context.searchParams ?? {};
  const id = section.id;

  const view = typeof sp.view === 'string' ? sp.view : '';
  const perPageChoice = view === '40' ? 40 : view === '80' ? 80 : 20;
  let perPage = s.enable_infinite_scroll === false ? Number(s.products_per_page ?? 24) : 24;
  if (view === '40' || view === '80') perPage = perPageChoice;

  const path = context.listing?.path ?? `/collections/${collection.handle}`;
  const source = context.listing?.products ?? (collection.handle === 'all' ? allProducts() : collectionProducts(collection.handle));
  const infinite = s.enable_infinite_scroll !== false;
  const listing = buildListing(source, sp, {
    path,
    perPage,
    defaultSort: collection.handle === 'all' ? 'title-ascending' : 'manual',
    sortOptions: COLLECTION_SORT_OPTIONS,
    cumulative: infinite,
  });

  const blocks = Object.fromEntries(blocksOf(section).map((b) => [b.id, b]));
  const filters = blocks.filters ?? section.blocks?.filters;
  const card = blocks['product-card'] ?? section.blocks?.['product-card'];
  const bg = s.background_color;

  return (
    <>
      {bg && <ContrastOverride id={id} background={bg} />}
      <div className={`section-background${bg ? ` color-custom-${id}` : ''}`} />
      <collection-component>
        <results-list
          className={`section product-grid-container${bg ? ` color-custom-${id}` : ''}`}
          style={{ '--padding-block-start': `${s['padding-block-start'] ?? 0}px`, '--padding-block-end': `${s['padding-block-end'] ?? 0}px` } as CSSProperties}
          section-id={id}
          infinite-scroll={String(infinite)}
        >
          <a className="skip-to-content-link button-secondary" href="#ResultsList">
            Skip to results list
          </a>
          <div className={`collection-wrapper grid gap-style${s.product_grid_width === 'full-width' ? ' collection-wrapper--grid-full-width' : ''}`}>
            {filters && (
              <Facets
                listing={listing}
                settings={filters.settings ?? {}}
                sectionId={id}
                pageType="collection"
                collection={{ id: collection.id, handle: collection.handle, title: collection.title }}
                path={path}
                resultsUrl={path}
                perPage={perPageChoice}
                searchParams={sp}
                categories={context.listing?.categories}
              />
            )}
            <ProductGrid
              sectionId={id}
              settings={s}
              products={listing.products}
              card={card}
              paginate={listing.paginate}
              perPage={perPage}
              infinite={infinite}
              clearUrl={path}
              nextUrl={listing.paginate.next}
            />
          </div>
        </results-list>
      </collection-component>
      <ListingController sectionId={id} />
    </>
  );
}
