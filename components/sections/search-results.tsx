import type { CSSProperties } from 'react';
import type { SectionProps } from './registry';
import { ContrastOverride } from './content-helpers';
import { blocksOf } from '@/lib/theme';
import { allProducts, searchProducts } from '@/lib/catalog';
import { buildListing, SEARCH_SORT_OPTIONS, toQuery, type SearchParams } from '@/components/collection/listing';
import { Facets } from '@/components/collection/Facets';
import { ProductGrid } from '@/components/collection/ProductGrid';
import { ListingController } from '@/components/collection/listing.client';

// sections/search-results.liquid: filters + product grid for the search results. With no results
// (or no search terms) it shows the empty-state collection (collections.all) under a "Products" title.
// Infinite scroll (the section default): the grid holds pages 1..n and loads the next page as you scroll.

const EMPTY_STATE_LIMIT = 50; // Liquid's default limit for collection.products outside paginate

export default function SearchResults({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const id = section.id;
  const sp: SearchParams = context.searchParams ?? {};
  const terms = (context.searchTerms ?? '').trim();
  const results = terms ? searchProducts(terms) : [];
  const infinite = s.enable_infinite_scroll !== false;
  const perPage = infinite ? 24 : Number(s.products_per_page ?? 24);
  const bg = s.background_color;

  const blocks = Object.fromEntries(blocksOf(section).map((b) => [b.id, b]));
  const filters = blocks.filters ?? section.blocks?.filters;
  const card = blocks['product-card'] ?? section.blocks?.['product-card'];

  const baseParams: SearchParams = { q: terms, 'options[prefix]': 'last' };
  const listing = buildListing(results, sp, {
    path: '/search',
    perPage,
    defaultSort: 'relevance',
    sortOptions: SEARCH_SORT_OPTIONS,
    cumulative: infinite,
    baseParams,
  });
  const resultsUrl = `?${toQuery({ ...baseParams, sort_by: listing.sortBy })}`;
  // search.results_count counts the filtered results; with none the theme shows the empty state
  const hasResults = listing.total > 0;

  const emptyProducts = hasResults
    ? []
    : [...allProducts()].sort((a, b) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' })).slice(0, EMPTY_STATE_LIMIT);

  return (
    <>
      {bg && <ContrastOverride id={id} background={bg} />}
      <div className={`section-background${bg ? ` color-custom-${id}` : ''}`} />
      <results-list
        className={`section product-grid-container spacing-style${bg ? ` color-custom-${id}` : ''}`}
        style={{ '--padding-block-start': `${s['padding-block-start'] ?? 0}px`, '--padding-block-end': `${s['padding-block-end'] ?? 0}px` } as CSSProperties}
        section-id={id}
        infinite-scroll={String(infinite)}
      >
        <a className="skip-to-content-link button-secondary" href="#ResultsList">
          Skip to results list
        </a>
        <div className="collection-wrapper grid gap-style">
          {hasResults && filters && (
            <Facets
              listing={listing}
              settings={filters.settings ?? {}}
              sectionId={id}
              pageType="search"
              path="/search"
              resultsUrl={resultsUrl}
              perPage={20}
              searchParams={sp}
            />
          )}
          <ProductGrid
            sectionId={id}
            settings={s}
            products={hasResults ? listing.products : emptyProducts}
            card={card}
            paginate={hasResults ? listing.paginate : { currentPage: 1, pages: 1, parts: [] }}
            perPage={perPage}
            infinite={infinite}
            title={hasResults ? undefined : 'Products'}
            clearUrl={resultsUrl}
            nextUrl={hasResults ? listing.paginate.next : undefined}
          />
        </div>
      </results-list>
      <ListingController sectionId={id} />
    </>
  );
}
