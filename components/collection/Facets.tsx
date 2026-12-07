import type { CSSProperties, ReactNode } from 'react';
import type { Settings } from '@/lib/types';
import { CATALOGUE } from './catalogue';
import { iconHtml, svgParts, type IconName } from './icons';
import { itemCount, moneyNoZeros, moneyPlain, toQuery, type Filter, type Listing, type ListFilter, type PriceFilter, type SearchParams } from './listing';
import { money } from '@/lib/format';

// Horizon blocks/filters.liquid with its snippets: sorting, list-filter, price-filter,
// filter-remove-buttons, grid-density-controls, theme-drawer-header, plus the ML additions
// ml-facet-cats (sidebar categories, wall title, Hide filters) and ml-per-page (Show 20/40/80).
// Markup only; ListingController (listing.client.tsx) turns input changes into URL changes.

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

export type FacetsProps = {
  listing: Listing;
  settings: Settings;
  sectionId: string;
  pageType: 'collection' | 'search';
  collection?: { id: number; handle: string; title: string };
  /** request.path / collection.url, for ml-per-page and the sidebar categories */
  path: string;
  /** form action (results_url) */
  resultsUrl: string;
  /** category links for the filter column in place of the catalogue's (industry pages) */
  categories?: { title: string; url: string }[];
  /** current page size choice: 20, 40 or 80 (template suffix) */
  perPage: number;
  searchParams: SearchParams;
};

const paramId = (paramName: string) => paramName.replace(/\./g, '-');

function spacingStyle(s: Settings): Style {
  return {
    '--padding-block-start': `${s['padding-block-start'] ?? 0}px`,
    '--padding-block-end': `${s['padding-block-end'] ?? 0}px`,
    '--padding-inline-start': `${s['padding-inline-start'] ?? 0}px`,
    '--padding-inline-end': `${s['padding-inline-end'] ?? 0}px`,
    ...(s.text_label_case === 'uppercase' ? { '--facet-label-transform': 'uppercase' } : {}),
  };
}

const Icon = ({ name, className = 'svg-wrapper' }: { name: IconName; className?: string }) => (
  <span className={className} dangerouslySetInnerHTML={iconHtml(name)} />
);

/** The icon's <svg> itself (no wrapper), for `{{ 'icon.svg' | inline_asset_content }}` inside other markup. */
export function Svg({ name }: { name: IconName }) {
  const { attrs, inner } = svgParts(name);
  return <svg {...attrs} dangerouslySetInnerHTML={{ __html: inner }} />;
}

/** snippets/accordion-custom-component.liquid */
function Accordion({ className, vertical, paramName, children }: { className?: string; vertical: boolean; paramName?: string; children: ReactNode }) {
  const attrs: Record<string, string> = {};
  if (vertical) {
    attrs.open = '';
    attrs['open-by-default-on-desktop'] = '';
    attrs['open-by-default-on-mobile'] = '';
  } else {
    attrs['data-disable-animation-on-desktop'] = 'true';
    attrs['data-close-with-escape'] = 'true';
  }
  if (paramName) attrs['data-filter-param-name'] = paramId(paramName);
  return (
    <accordion-custom className={className} {...attrs}>
      {children}
    </accordion-custom>
  );
}

// ---------- ml-per-page ----------

export function PerPage({ mode, current, baseUrl }: { mode: 'desktop' | 'mobile' | 'input'; current: number; baseUrl: string }) {
  if (mode === 'input') return current !== 20 ? <input type="hidden" name="view" value={current} /> : null;
  return (
    <div className={`ml-perpage ml-perpage--${mode}`} role="group" aria-label="Products per page">
      <span className="ml-perpage__label" aria-hidden="true">
        Show
      </span>
      {[20, 40, 80].map((n) => (
        <a
          key={n}
          className={`ml-perpage__option${n === current ? ' is-active' : ''}`}
          href={`${baseUrl}${n !== 20 ? `?view=${n}` : ''}`}
          data-ml-perpage={n}
          rel="nofollow"
          {...(n === current ? { 'aria-current': 'true' as const } : {})}
          aria-label={`Show ${n} products per page`}
        >
          {n}
        </a>
      ))}
    </div>
  );
}

// ---------- ml-facet-cats ----------

export function FacetCats({ here, items: given }: { here: string; items?: { title: string; url: string }[] }) {
  let start = 0;
  let childLevel = '1';
  let p2 = 0;
  for (let i = 0; i < CATALOGUE.length; i++) {
    const n = CATALOGUE[i];
    if (n.level === '2') p2 = i + 1;
    if (n.level !== 'M' && n.url === here) {
      if (n.level === '1') {
        childLevel = '2';
        start = i + 1;
      } else if (n.level === '2') {
        childLevel = '3';
        start = i + 1;
      } else {
        childLevel = '3';
        start = p2;
      }
      break;
    }
  }
  const items: { title: string; url: string }[] = given ? [...given] : [];
  if (!given) for (const n of CATALOGUE.slice(start)) {
    if (childLevel === '2' && (n.level === '1' || n.level === 'M')) break;
    if (childLevel === '3' && (n.level === '1' || n.level === '2' || n.level === 'M')) break;
    if (n.level !== childLevel && n.level !== 'M') continue;
    if (n.url.includes('/pages/')) continue;
    items.push({ title: n.title, url: n.url });
  }
  return (
    <nav className="ml-fcats" aria-label="Categories">
      <ul className="ml-fcats__list list-unstyled" role="list">
        {items.map((it, i) => (
          <li key={i}>
            <a className={`ml-fcats__link${it.url === here ? ' is-current' : ''}`} href={it.url} {...(it.url === here ? { 'aria-current': 'page' as const } : {})}>
              {it.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

// ---------- sorting ----------

function Sorting({ listing, sectionId, filterStyle, suffix, sortPosition, useSelectOnMobile }: { listing: Listing; sectionId: string; filterStyle: string; suffix: string; sortPosition?: string; useSelectOnMobile: boolean }) {
  const status = listing.sortOptions.find((o) => o.value === listing.sortBy)?.name;
  const horizontal = filterStyle === 'horizontal';
  return (
    <sorting-filter-component
      className={`sorting-filter${horizontal ? ' sorting-filter__horizontal' : ''}`}
      {...(sortPosition ? { 'data-testid': `sorting-filter-component-${sortPosition}` } : {})}
      data-should-use-select-on-mobile={String(useSelectOnMobile)}
    >
      <div className={`sorting-filter__container ${useSelectOnMobile ? ' desktop:hidden ' : ' hidden '}`}>
        <label htmlFor={`sort-select-${sectionId}`} className="facets__label">
          Sort
        </label>
        <div className="sorting-filter__select-wrapper">
          <select id={`sort-select-${sectionId}`} name="sort_by" className="sorting-filter__select" disabled={!useSelectOnMobile} defaultValue={listing.sortBy} data-ml-sort="">
            {listing.sortOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.name}
              </option>
            ))}
          </select>
          <svg aria-hidden="true" focusable="false" className="icon icon-caret" width="8" height="13" viewBox="0 0 8 13" dangerouslySetInnerHTML={iconHtml('double-caret')} />
        </div>
      </div>
      <accordion-custom {...(horizontal ? { 'data-disable-animation-on-desktop': 'true', 'data-close-with-escape': 'true' } : {})}>
        <details id={`Sorting-${sectionId}`} data-default-sort-by={listing.defaultSortBy} className={`facets__panel ${useSelectOnMobile ? ' mobile:hidden ' : ''}`} data-auto-close-details="desktop,mobile">
          <summary className="facets__summary" role="button" aria-expanded="false" aria-controls={`sorting-options-${sectionId}-${suffix}`}>
            <span className="facets__label" id={`sort-label-${sectionId}`}>
              Sort
            </span>
            <span className="facets__status h6 desktop:hidden">{status}</span>
            <Icon name="caret" className="svg-wrapper icon-caret icon-animated" />
          </summary>
          <floating-panel-component id={`sorting-options-${sectionId}-${suffix}`} className="sorting-filter__options color-custom-popover" role="listbox" aria-labelledby={`sort-label-${sectionId}`}>
            <div className="sorting-filter__options-inner">
              {listing.sortOptions.map((o) => {
                const on = o.value === listing.sortBy;
                return (
                  <label key={o.value} htmlFor={`sort-option-${o.value}-${sectionId}`}>
                    <div className="sorting-filter__option" role="option" aria-selected={on} tabIndex={on ? 0 : -1}>
                      <input
                        type="radio"
                        name="sort_by"
                        id={`sort-option-${o.value}-${sectionId}`}
                        form={`FacetFiltersForm--${sectionId}-${suffix}`}
                        value={o.value}
                        className="sorting-filter__input"
                        data-option-name={o.name}
                        data-ml-sort=""
                        defaultChecked={on}
                        aria-hidden="true"
                      />
                      <Icon name="checkmark" className="svg-wrapper icon-checkmark sorting-filter__checkmark" />
                      <span className="sorting-filter__label">{o.name}</span>
                    </div>
                  </label>
                );
              })}
            </div>
          </floating-panel-component>
        </details>
      </accordion-custom>
    </sorting-filter-component>
  );
}

// ---------- grid density ----------

function GridDensity({ viewport }: { viewport: 'desktop' | 'mobile' }) {
  return (
    <div className="column-options-wrapper">
      <fieldset className="column-options">
        <legend className="column-options__legend visually-hidden">Column grid</legend>
        {viewport === 'mobile' ? (
          <>
            <label className="column-options__option">
              <input type="radio" name="grid-mobile" value="mobile-single" className="column-options__option-input" aria-label="Single" data-ml-grid="mobile" />
              <Icon name="one-col-mobile" className="column-picker column-picker-mobile--single" />
            </label>
            <label className="column-options__option">
              <input type="radio" className="column-options__option-input" name="grid-mobile" value="default" defaultChecked aria-label="Default" data-grid-layout="mobile-option" data-ml-grid="mobile" />
              <Icon name="grid-default" className="column-picker column-picker-mobile--double" />
            </label>
          </>
        ) : (
          <>
            <label className="column-options__option">
              <input type="radio" name="grid" value="default" className="column-options__option-input" defaultChecked aria-label="Default" data-grid-layout="desktop-default-option" data-ml-grid="desktop" />
              <Icon name="grid-default" className="column-picker column-picker--default" />
            </label>
            <label className="column-options__option">
              <input type="radio" name="grid" value="zoom-out" className="column-options__option-input" aria-label="Zoom out" data-ml-grid="desktop" />
              <Icon name="grid-dense" className="column-picker column-picker--zoom-out" />
            </label>
          </>
        )}
      </fieldset>
    </div>
  );
}

// ---------- filters ----------

function Checkbox({ id, name, value, label, checked, disabled }: { id: string; name: string; value: string; label: string; checked: boolean; disabled: boolean }) {
  return (
    <div className={`checkbox${disabled ? ' checkbox--disabled' : ''}`}>
      <input type="checkbox" name={name} value={value} id={id} className="checkbox__input" data-label={label} defaultChecked={checked} disabled={disabled} />
      <label className="checkbox__label" htmlFor={id}>
        <Svg name="checkmark" />
        <span className="checkbox__label-text">{label}</span>
      </label>
    </div>
  );
}

function ListFilterView({ filter, filterStyle, sectionId, inDrawer, shouldRenderClear }: { filter: ListFilter; filterStyle: string; sectionId: string; inDrawer?: boolean; shouldRenderClear: boolean }) {
  const pid = paramId(filter.paramName);
  const vertical = filterStyle === 'vertical';
  const activeCount = filter.activeValues.length;
  // Size, waist and shoe size are always pills (in size-chart order); other short-valued filters too.
  const sizeFilter = /^filter\.v\.option\.(size|waist|shoe_size)$/.test(filter.paramName);
  const usePills = sizeFilter || (filter.paramName !== 'filter.v.availability' && filter.values.every((v) => v.label.length <= 3));
  const initialVisible = usePills ? 20 : 10;
  const renderShowMore = filter.values.length > initialVisible + 1;
  const listId = `filters-list-${sectionId}-${pid}`;

  const items = (
    <div className={`facets__inputs-wrapper${usePills ? ' facets__inputs-wrapper--row' : ''}`}>
      <ul id={listId} className={`facets__inputs-list${usePills ? ' facets__inputs-list--grid' : ''} list-unstyled`} {...{ name: filter.label }}>
        {filter.values.map((v, i) => {
          const inputId = `Filter-${pid}-${i + 1}-${filterStyle}-${inDrawer ? 'true' : ''}`;
          const disabled = v.count === 0 && !v.active;
          const hiddenClass = i + 1 > initialVisible && renderShowMore ? (filterStyle === 'horizontal' ? 'mobile:hidden' : 'hidden') : '';
          return (
            <li
              key={v.value}
              data-skip-node-update="true"
              className={['facets__inputs-list-item', hiddenClass, disabled ? 'facets__inputs-list-item--disabled' : ''].filter(Boolean).join(' ')}
              {...(hiddenClass ? { 'data-show-more-item': hiddenClass } : {})}
            >
              {usePills ? (
                <div className="facets__pill-wrapper">
                  <input type="checkbox" name={filter.paramName} value={v.value} id={inputId} className="facets__pill-input" data-label={v.label} defaultChecked={v.active} disabled={disabled} tabIndex={-1} />
                  <label className="facets__pill-label" htmlFor={inputId} tabIndex={0}>
                    {v.label}
                    {disabled && (
                      <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="none">
                        <line x1="100" y1="0" x2="0" y2="100" vectorEffect="non-scaling-stroke" />
                      </svg>
                    )}
                  </label>
                </div>
              ) : (
                <Checkbox id={inputId} name={filter.paramName} value={v.value} label={v.label} checked={v.active} disabled={disabled} />
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <Accordion className="facets__item" vertical={vertical} paramName={filter.paramName}>
      <details id={`Facet-Details-${sectionId}-${pid}`} className="facets__panel" {...(filterStyle === 'horizontal' ? { 'data-auto-close-details': 'desktop' } : {})} open={vertical || undefined}>
        <summary className="facets__summary">
          <span className="facets__label">{filter.label}</span>
          <div className="facets__status-wrapper">
            <facet-status-component className="facets__status" facet-type="list" data-filter-style={filterStyle}>
              <span className={`${(filterStyle === 'horizontal' ? activeCount > 1 : activeCount > 0) ? 'facets__bubble ' : ''}hide-when-empty`}>
                {filterStyle === 'horizontal' && activeCount === 1 ? filter.activeValues[0].label : activeCount > 0 ? activeCount : null}
              </span>
            </facet-status-component>
            <Icon name="caret" className="svg-wrapper icon-caret icon-animated" />
          </div>
        </summary>
        <floating-panel-component
          {...(vertical ? {} : { 'data-close-on-resize': '' })}
          className={`facets__inputs facets__panel-content details-content${filterStyle === 'horizontal' ? ' color-custom-popover' : ''}`}
          id={`facet-inputs-${pid}`}
        >
          <facet-inputs-component id={`facet-inputs-component-${pid}`}>
            {renderShowMore ? (
              <show-more-component className="show-more" data-expanded="false" {...(filterStyle === 'horizontal' ? { 'data-disable-on-desktop': 'true' } : {})} data-skip-node-update="true">
                {items}
                <button
                  type="button"
                  className={`show-more__button button-unstyled button-unstyled--with-icon${filterStyle === 'horizontal' ? ' desktop:hidden' : ''}`}
                  aria-expanded="false"
                  aria-controls={listId}
                  data-ml-show-more=""
                >
                  <Icon name="plus" className="svg-wrapper icon-plus" />
                  <span className="show-more__label show-more__label--more">Show more</span>
                  <span className="show-more__label show-more__label--less">Show less</span>
                </button>
              </show-more-component>
            ) : (
              items
            )}
            {shouldRenderClear && (
              <facet-clear-component>
                <div className={`facets__clear ${activeCount ? 'facets__clear--active' : ''}`}>
                  <button type="button" className="clear-filter button button-unstyled" data-ml-clear-param={filter.paramName}>
                    Clear
                  </button>
                </div>
              </facet-clear-component>
            )}
          </facet-inputs-component>
        </floating-panel-component>
      </details>
    </Accordion>
  );
}

const PRICE_RANGES: [number, number][] = [
  [0, 25],
  [25, 50],
  [50, 100],
  [100, 200],
  [200, 0],
];

function priceStatus(f: PriceFilter) {
  if (f.min != null && f.max != null) return `${money(f.min)}–${money(f.max)}`;
  if (f.min != null) return `${money(f.min)}–${money(f.rangeMax)}`;
  if (f.max != null) return `${money(0)}–${money(f.max)}`;
  return null;
}

function PriceFilterView({ filter, filterStyle, idPrefix, shouldRenderClear }: { filter: PriceFilter; filterStyle: string; idPrefix: string; shouldRenderClear: boolean }) {
  const vertical = filterStyle === 'vertical';
  const active = filter.min != null || filter.max != null;
  const lo = filter.min ?? 0;
  const hi = filter.max ?? 0;
  return (
    <Accordion className="facets__item" vertical={vertical}>
      <details className="facets__panel" {...(filterStyle === 'horizontal' ? { 'data-auto-close-details': 'desktop' } : {})} open={vertical || undefined}>
        <summary className="facets__summary" data-testid="price-filter">
          <span className="facets__label">{filter.label}</span>
          <facet-status-component className="facets__status">
            <template dangerouslySetInnerHTML={{ __html: '${{amount}}' }} />
            <span className="hide-when-empty" data-currency="USD" data-range-max={moneyPlain(filter.rangeMax)}>
              {priceStatus(filter)}
            </span>
          </facet-status-component>
          <Icon name="caret" className="svg-wrapper icon-caret icon-animated" />
        </summary>
        <floating-panel-component
          {...(vertical ? {} : { 'data-close-on-resize': '' })}
          className={`facets__panel-content details-content${filterStyle === 'horizontal' ? ' color-custom-popover' : ''}`}
        >
          <price-facet-component className={`price-facet${filterStyle === 'horizontal' ? ' price-facet--horizontal' : ''}`} id={`facet-inputs-${paramId(filter.paramName)}`} data-money-format="${{amount}}" data-currency="USD">
            <ul className="ml-price-ranges list-unstyled" role="list">
              {PRICE_RANGES.filter(([l]) => l < filter.rangeMax).map(([l, h]) => {
                const on = active && l === lo && h === hi;
                return (
                  <li key={`${l}-${h}`}>
                    <button type="button" className="ml-price-range" role="radio" aria-checked={on} data-lo={l > 0 ? l : ''} data-hi={h > 0 ? h : ''} data-ml-price-range="">
                      <span className="ml-price-range__box" aria-hidden="true" />
                      {l === 0 ? `Under ${moneyNoZeros(h)}` : h === 0 ? `Over ${moneyNoZeros(l)}` : `${moneyNoZeros(l)} to ${moneyNoZeros(h)}`}
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="facets__inputs-wrapper facets__inputs-wrapper--row">
              <div className="price-facet__inputs-wrapper">
                <div className="field price-facet__field">
                  <input
                    className="field__input price-facet__input"
                    name="filter.v.price.gte"
                    id={`${filter.label}-GTE-${idPrefix}`}
                    defaultValue={filter.min != null ? moneyPlain(filter.min) : undefined}
                    type="text"
                    inputMode="decimal"
                    placeholder="0"
                    data-min="0"
                    data-max={moneyPlain(filter.max ?? filter.rangeMax)}
                    autoComplete="off"
                    aria-label="Low price"
                    data-ml-price-input=""
                  />
                  <label className="field__label price-facet__label" htmlFor={`${filter.label}-GTE-${idPrefix}`}>
                    $
                  </label>
                </div>
                <div className="price-facet__separator">to</div>
                <div className="field price-facet__field">
                  <input
                    className="field__input price-facet__input"
                    name="filter.v.price.lte"
                    id={`${filter.label}-LTE-${idPrefix}`}
                    defaultValue={filter.max != null ? moneyPlain(filter.max) : undefined}
                    type="text"
                    inputMode="decimal"
                    placeholder={moneyPlain(filter.rangeMax)}
                    data-min={moneyPlain(filter.min ?? 0)}
                    data-max={moneyPlain(filter.rangeMax)}
                    autoComplete="off"
                    aria-label="High price"
                    data-ml-price-input=""
                  />
                  <label className="field__label price-facet__label" htmlFor={`${filter.label}-LTE-${idPrefix}`}>
                    $
                  </label>
                </div>
              </div>
            </div>
            {shouldRenderClear && (
              <facet-clear-component className="clear-filter" tabIndex={active ? 0 : -1} data-ml-clear-param="filter.v.price">
                <div className={`facets__clear ${active ? 'facets__clear--active' : ''}`}>Clear</div>
              </facet-clear-component>
            )}
          </price-facet-component>
        </floating-panel-component>
      </details>
    </Accordion>
  );
}

function FilterList({ filters, filterStyle, sectionId, idPrefix, inDrawer, shouldRenderClear }: { filters: Filter[]; filterStyle: string; sectionId: string; idPrefix: string; inDrawer?: boolean; shouldRenderClear: boolean }) {
  return (
    <>
      {filters.map((f) =>
        f.type === 'price_range' ? (
          <PriceFilterView key={f.paramName} filter={f} filterStyle={filterStyle} idPrefix={idPrefix} shouldRenderClear={shouldRenderClear} />
        ) : (
          <ListFilterView key={f.paramName} filter={f} filterStyle={filterStyle} sectionId={sectionId} inDrawer={inDrawer} shouldRenderClear={shouldRenderClear} />
        ),
      )}
    </>
  );
}

/** snippets/filter-remove-buttons.liquid */
function RemoveButtons({ listing, resultsUrl, showFilterLabel, showClearAll }: { listing: Listing; resultsUrl: string; showFilterLabel: boolean; showClearAll: boolean }) {
  const pills: ReactNode[] = [];
  for (const f of listing.filters) {
    if (f.type === 'price_range') {
      const status = priceStatus(f);
      if (status) pills.push(<RemovePill key="price" url={f.urlToRemove} label={status} />);
    } else {
      for (const v of f.activeValues) {
        pills.push(<RemovePill key={`${f.paramName}-${v.value}`} url={v.urlToRemove} label={showFilterLabel ? `${f.label}: ${v.label}` : v.label} />);
      }
    }
  }
  return (
    <div className="facets-remove facets-remove--mobile-and-vertical">
      <h3 className="visually-hidden">Active filters:</h3>
      {pills}
      {showClearAll && pills.length > 0 && (
        <facet-remove-component data-url={resultsUrl}>
          <button type="button" className="button-unstyled facets__clear-all-link" data-ml-remove={resultsUrl}>
            Clear all
          </button>
        </facet-remove-component>
      )}
    </div>
  );
}

function RemovePill({ url, label }: { url: string; label: string }) {
  return (
    <facet-remove-component className="pills__pill pills__pill--desktop-small facets-remove__pill" data-url={url} tabIndex={0} role="button" data-ml-remove={url}>
      {label}
      <Icon name="filters-close" className="svg-wrapper svg-wrapper--smaller" />
      <span className="visually-hidden">Remove</span>
    </facet-remove-component>
  );
}

// ---------- the block ----------

export function Facets({ listing, settings: s, sectionId, pageType, collection, path, resultsUrl, perPage, searchParams, categories }: FacetsProps) {
  const filterStyle: string = s.filter_style ?? 'horizontal';
  const vertical = filterStyle === 'vertical';
  const enableFiltering = s.enable_filtering !== false;
  const enableSorting = s.enable_sorting !== false;
  const enableGrid = s.enable_grid_density !== false;
  const shouldShowPane = vertical ? enableFiltering : true;
  const useSelectOnMobile = !(enableFiltering === false && enableSorting);
  const total = listing.total;
  const activeCount = listing.activeCount;
  const isActive = activeCount > 0;
  const facetsMargin = `0px ${vertical ? `${s.facets_margin_right ?? 0}px 0px` : ` 0px ${s.facets_margin_bottom ?? 0}px`} 0px`;
  const dataAttrs = {
    'data-collection-id': collection ? String(collection.id) : '',
    'data-collection-handle': collection?.handle ?? '',
    'data-page-type': pageType,
    'data-results-count': String(total),
  };
  const overflowForm = `FacetFiltersFormComponent--${sectionId}-overflow`;
  // Remount the inputs when the URL's filters or sort change, so their checked state follows the URL
  const formKey = toQuery(Object.fromEntries(Object.entries(searchParams).filter(([k]) => k.startsWith('filter.') || k === 'sort_by')));

  if (!(enableFiltering || enableSorting || enableGrid)) return <div />;

  const countText = (
    <div className="products-count-wrapper" data-testid="products-count">
      <span role="status">{itemCount(total)}</span>
    </div>
  );

  const renderedFilters = <FilterList filters={listing.filters} filterStyle={filterStyle} sectionId={sectionId} idPrefix="horizontal" shouldRenderClear={!vertical} />;

  return (
    <>
      {vertical && (
        <div className="facets facets--horizontal facets-controls-wrapper spacing-style" style={spacingStyle(s)}>
          {enableFiltering && (
            <>
              <h4 className="facets--filters-title ml-wall__title">{collection?.title || 'Search results'}</h4>
              <button type="button" className="ml-wall__toggle" data-ml-filters-toggle="" aria-expanded="true">
                <span className="is-hide">Hide filters</span>
                <span className="is-show">Show filters</span>
                <Svg name="wall-toggle" />
              </button>
            </>
          )}
          {countText}
          {enableSorting && <Sorting key={`sort-d-${formKey}`} listing={listing} sectionId={sectionId} filterStyle={filterStyle} suffix="desktop" sortPosition="desktop" useSelectOnMobile={false} />}
          {enableGrid && <GridDensity viewport="desktop" />}
        </div>
      )}

      <div
        className={`${shouldShowPane ? '' : 'hidden '}facets-block-wrapper facets-block-wrapper--${filterStyle}${s.filter_width === 'full-width' ? ' facets-block-wrapper--full-width' : ''}`}
        style={
          {
            '--grid-column--desktop': filterStyle === 'horizontal' ? `var(--${s.filter_width ?? 'centered'})` : '2 / var(--facets-vertical-col-width)',
            '--facets-margin': facetsMargin,
            '--facets-inner-padding-block': `${s['padding-block-start'] ?? 0}px ${s['padding-block-end'] ?? 0}px`,
            '--facets-inner-padding-inline': 'var(--padding-lg)',
          } as Style
        }
      >
        <div className={`facets facets--${filterStyle} spacing-style`} style={spacingStyle(s)} aria-label="Filters">
          {vertical && <FacetCats here={path} items={categories} />}
          <facets-form-component className="facets__form-wrapper" section-id={sectionId} form-style={filterStyle} {...dataAttrs}>
            <form action={resultsUrl} id={`FacetFiltersForm--${sectionId}-desktop`} className="facets__form" key={formKey}>
              <PerPage mode="input" current={perPage} baseUrl={path} />
              {shouldShowPane && (
                <>
                  <RemoveButtons listing={listing} resultsUrl={resultsUrl} showFilterLabel={!!s.show_filter_label} showClearAll />
                  {enableFiltering && (
                    <>
                      <div className="facets__filters-wrapper">
                        {filterStyle === 'horizontal' ? (
                          <overflow-list className="facets__overflow-list" minimum-items="2" data-testid="horizontal-filters-overflow-list">
                            {renderedFilters}
                          </overflow-list>
                        ) : (
                          renderedFilters
                        )}
                      </div>
                      {filterStyle === 'horizontal' && (
                        <facet-remove-component className={`facets-horizontal-remove ${isActive ? 'facets-horizontal-remove--active' : ''}`} active-class="facets__clear-all-link--active" data-url={resultsUrl}>
                          <button type="button" className={`button-unstyled facets__clear-all-link facets__clear-all-link--horizontal ${isActive ? 'facets__clear-all-link--active' : ''}`} data-ml-remove={resultsUrl}>
                            Clear all
                          </button>
                        </facet-remove-component>
                      )}
                    </>
                  )}
                  {filterStyle === 'horizontal' && (
                    <>
                      {countText}
                      <PerPage mode="desktop" current={perPage} baseUrl={path} />
                      {enableSorting && <Sorting listing={listing} sectionId={sectionId} filterStyle={filterStyle} suffix="desktop" sortPosition="desktop" useSelectOnMobile={false} />}
                      {enableGrid && <GridDensity viewport="desktop" />}
                    </>
                  )}
                </>
              )}
            </form>
          </facets-form-component>
        </div>
      </div>

      <div
        className={`facets-toggle${enableFiltering ? '' : ' facets-toggle--no-filters'}`}
        style={
          {
            '--facets-inner-padding-block': `${s['padding-block-start'] ?? 0}px ${s['padding-block-end'] ?? 0}px`,
            '--facets-inner-padding-inline': 'var(--padding-lg)',
            '--facets-margin': facetsMargin,
          } as Style
        }
      >
        {enableFiltering && (
          <div className="facets-toggle__wrapper">
            <button className="button facets-toggle__button button-unstyled button-unstyled--with-icon" type="button" aria-haspopup="dialog" data-ml-drawer-open="filters-drawer">
              <Icon name="filter" />
              Filter
              {activeCount > 0 && (
                <div id="filter-count-bubble-toggle" className="filter-count-bubble" aria-label={`${activeCount} ${activeCount === 1 ? 'filter' : 'filters'} applied`}>
                  <span className="filter-count-bubble__background" />
                  <span className="filter-count-bubble__text" aria-hidden="true">
                    {activeCount}
                  </span>
                </div>
              )}
            </button>
          </div>
        )}
        <div className={`facets-mobile-wrapper facets-controls-wrapper${!enableFiltering && enableSorting && enableGrid ? ' facets-mobile-wrapper--multiple-controls' : ''}`}>
          <PerPage mode="mobile" current={perPage} baseUrl={path} />
          {!enableFiltering && enableSorting && (
            <facets-form-component section-id={sectionId} id={`FacetFiltersForm--${sectionId}-mobile-sorting-only`} {...dataAttrs}>
              <form action={resultsUrl} id={`FacetFiltersForm--${sectionId}-mobile-sorting-only`} key={formKey}>
                <PerPage mode="input" current={perPage} baseUrl={path} />
                <Sorting listing={listing} sectionId={sectionId} filterStyle={filterStyle} suffix="mobile" sortPosition="mobile" useSelectOnMobile={useSelectOnMobile} />
              </form>
            </facets-form-component>
          )}
          {enableGrid && <GridDensity viewport="mobile" />}
        </div>
      </div>

      {enableFiltering && (
        <theme-drawer id="filters-drawer" data-skip-node-update="" no-persist="" className="facets-block-wrapper facets-block-wrapper--vertical color-custom-drawer">
          <dialog className="theme-drawer__dialog" aria-labelledby="filters-drawer-heading">
            <facets-form-component className="facets facets--drawer facets__form-wrapper facets-drawer__form-wrapper" section-id={sectionId} id={overflowForm} data-filter-style={filterStyle} {...dataAttrs}>
              <form action={resultsUrl} id={`FacetFiltersForm--${sectionId}-overflow`} className="facets__form">
                <PerPage mode="input" current={perPage} baseUrl={path} />
                <div className="theme-drawer__header">
                  <h2 className="theme-drawer__title h4" id="filters-drawer-heading">
                    Filter
                    <span className="theme-drawer__badge" aria-hidden="true" id="filters-drawer-bubble" hidden={activeCount === 0}>
                      {activeCount}
                    </span>
                    {activeCount > 0 && <span className="visually-hidden">{`${activeCount} ${activeCount === 1 ? 'filter' : 'filters'} applied`}</span>}
                  </h2>
                  <button className="theme-drawer__close-button" type="button" aria-label="Close" data-ml-drawer-close="">
                    <Icon name="close" />
                  </button>
                </div>
                <scroll-hint className="facets-drawer__filters" key={formKey}>
                  <RemoveButtons listing={listing} resultsUrl={resultsUrl} showFilterLabel={!!s.show_filter_label} showClearAll={false} />
                  <div className="facets__filters-wrapper">
                    <FilterList filters={listing.filters} filterStyle="vertical" sectionId={sectionId} idPrefix="dialog" inDrawer shouldRenderClear={false} />
                  </div>
                  {enableSorting && <Sorting listing={listing} sectionId={sectionId} filterStyle={filterStyle} suffix="overflow" useSelectOnMobile={useSelectOnMobile} />}
                </scroll-hint>
              </form>
            </facets-form-component>
            <div className="facets__drawer-actions">
              <facet-remove-component data-url={resultsUrl} active-class="facets__clear-all--active">
                <button type="button" className={`button-secondary facets__clear-all${isActive ? ' facets__clear-all--active' : ''}`} data-ml-remove={resultsUrl}>
                  Clear all
                </button>
              </facet-remove-component>
              {total > 0 && (
                <button className="button facets__see-results" type="button" data-ml-drawer-close="">
                  {`See ${total} ${total === 1 ? 'item' : 'items'}`}
                </button>
              )}
            </div>
          </dialog>
        </theme-drawer>
      )}
    </>
  );
}
