import 'server-only';
import { bySize, facetParam, productFacets, type FacetName } from '@/lib/product-options';
import { productTypeParam } from '@/lib/product-types';
import type { Product } from '@/lib/types';

// Storefront filtering, sorting and pagination for collection and search pages, shaped like the
// Liquid objects the theme reads (collection.filters, paginate, sort_options). lib/catalog.ts has a
// simpler listProducts(); this one reproduces the store's configured filters (Availability with
// In stock / Out of stock, Price, Product type, Brand, Color, Size, Waist, Shoe size), Shopify's facet counts and URLs,
// and paginate.parts.

export type SearchParams = Record<string, string | string[] | undefined>;

export type FacetValue = { value: string; label: string; count: number; active: boolean; urlToRemove: string };
export type ListFilter = {
  type: 'list';
  label: string;
  paramName: string; // e.g. filter.p.vendor
  values: FacetValue[];
  activeValues: FacetValue[];
};
export type PriceFilter = {
  type: 'price_range';
  label: string;
  paramName: 'filter.v.price';
  min: number | null; // active values, dollars
  max: number | null;
  rangeMax: number;
  urlToRemove: string;
};
export type Filter = ListFilter | PriceFilter;

export type SortOption = { value: string; name: string };

export const COLLECTION_SORT_OPTIONS: SortOption[] = [
  { value: 'manual', name: 'Featured' },
  { value: 'most-relevant', name: 'Most relevant' },
  { value: 'best-selling', name: 'Best selling' },
  { value: 'title-ascending', name: 'Alphabetically, A-Z' },
  { value: 'title-descending', name: 'Alphabetically, Z-A' },
  { value: 'price-ascending', name: 'Price, low to high' },
  { value: 'price-descending', name: 'Price, high to low' },
  { value: 'created-ascending', name: 'Date, old to new' },
  { value: 'created-descending', name: 'Date, new to old' },
];

export const SEARCH_SORT_OPTIONS: SortOption[] = [
  { value: 'relevance', name: 'Relevance' },
  { value: 'price-ascending', name: 'Price, low to high' },
  { value: 'price-descending', name: 'Price, high to low' },
];

export type PaginatePart = { title: string; url?: string; isLink: boolean };
export type Paginate = {
  currentPage: number;
  pages: number;
  previous?: string;
  next?: string;
  parts: PaginatePart[];
};

export type Listing = {
  products: Product[];
  total: number;
  page: number;
  pages: number;
  perPage: number;
  sortBy: string;
  defaultSortBy: string;
  sortOptions: SortOption[];
  filters: Filter[];
  activeCount: number;
  paginate: Paginate;
  /** URL of this listing without filters (results.url / the search url) */
  baseUrl: string;
};

const all = (sp: SearchParams, k: string): string[] => {
  const v = sp[k];
  return (v == null ? [] : Array.isArray(v) ? v : [v]).filter((x) => x !== '');
};
const one = (sp: SearchParams, k: string) => all(sp, k)[0];

// $0 = price not set ("Price on request"): left out of price filters, and sorted last either way.
const prices = (p: Product) => p.variants.map((v) => parseFloat(v.price)).filter((n) => n > 0);
export const priceMin = (p: Product) => Math.min(...prices(p)); // Infinity when no price is set
export const priceMax = (p: Product) => Math.max(...prices(p));
const priceSortDown = (p: Product) => (prices(p).length ? priceMin(p) : -1);

const FACETS: string[] = ['color', 'size', 'waist', 'shoe_size'] satisfies FacetName[];
// Colour and size filter by colour family and cleaned size (lib/product-options.ts); other options as they are.
const optionValues = (p: Product, name: string) =>
  FACETS.includes(name) ? productFacets(p)[name as FacetName] : (p.options.find((o) => o.name.trim().toLowerCase() === name)?.values ?? []);

type Query = {
  availability: string[];
  gte: number | null;
  lte: number | null;
  types: string[];
  vendors: string[];
  options: Record<string, string[]>;
};

function parseQuery(sp: SearchParams): Query {
  const num = (k: string) => {
    const v = one(sp, k);
    if (v == null) return null;
    const n = parseFloat(v.replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  const options: Record<string, string[]> = {};
  for (const key of Object.keys(sp)) {
    const m = key.match(/^filter\.v\.option\.(.+)$/);
    if (m && OPTION_FILTERS.some((f) => f.name === m[1].toLowerCase())) options[m[1].toLowerCase()] = all(sp, key).map((v) => facetParam(m[1].toLowerCase(), v)); // old links (Dark Navy, XXL) still work
  }
  return {
    availability: all(sp, 'filter.v.availability'),
    gte: num('filter.v.price.gte'),
    lte: num('filter.v.price.lte'),
    types: all(sp, 'filter.p.product_type').map(productTypeParam), // old links (?filter.p.product_type=Tees) still work
    vendors: all(sp, 'filter.p.vendor'),
    options,
  };
}

function matches(p: Product, q: Query, skip?: string): boolean {
  if (q.availability.length && skip !== 'availability') {
    const ok =
      (q.availability.includes('1') && p.variants.some((v) => v.available)) ||
      (q.availability.includes('0') && p.variants.some((v) => !v.available));
    if (!ok) return false;
  }
  if (skip !== 'price' && (q.gte != null || q.lte != null)) {
    const ok = prices(p).some((x) => (q.gte == null || x >= q.gte) && (q.lte == null || x <= q.lte));
    if (!ok) return false;
  }
  if (q.types.length && skip !== 'type' && !q.types.includes(p.product_type)) return false;
  if (q.vendors.length && skip !== 'vendor' && !q.vendors.includes(p.vendor)) return false;
  for (const [name, values] of Object.entries(q.options)) {
    if (!values.length || skip === `option:${name}`) continue;
    if (!optionValues(p, name).some((v) => values.includes(v))) return false;
  }
  return true;
}

function sortProducts(list: Product[], sort: string): Product[] {
  const out = [...list];
  const byTitle = (a: Product, b: Product) => a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
  switch (sort) {
    case 'title-ascending': return out.sort(byTitle);
    case 'title-descending': return out.sort((a, b) => byTitle(b, a));
    case 'price-ascending': return out.sort((a, b) => (priceMin(a) === priceMin(b) ? 0 : priceMin(a) - priceMin(b)));
    case 'price-descending': return out.sort((a, b) => priceSortDown(b) - priceSortDown(a));
    case 'created-ascending': return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
    case 'created-descending': return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
    default: return out; // manual, best-selling, most-relevant, relevance: source order
  }
}

/** Query string from params (keeps repeated keys), Shopify style: "a=1&b=2". */
export function toQuery(sp: SearchParams): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v == null) continue;
    for (const x of Array.isArray(v) ? v : [v]) u.append(k, x);
  }
  return u.toString();
}

/** Params minus one value of a key (or the whole key), without page. */
function without(sp: SearchParams, key: string | ((k: string) => boolean), value?: string): SearchParams {
  const out: SearchParams = {};
  for (const [k, v] of Object.entries(sp)) {
    if (k === 'page' || k === 'section_id') continue;
    const hit = typeof key === 'string' ? k === key : key(k);
    if (!hit) {
      out[k] = v;
      continue;
    }
    if (value === undefined) continue;
    const rest = (Array.isArray(v) ? v : v == null ? [] : [v]).filter((x) => x !== value);
    if (rest.length) out[k] = rest;
  }
  return out;
}

const withQuery = (path: string, sp: SearchParams) => {
  const q = toQuery(sp);
  return q ? `${path}?${q}` : path;
};

/** Shopify's paginate.parts (window size 3) with page URLs that keep the other params. */
function paginateParts(path: string, sp: SearchParams, current: number, pages: number): Paginate {
  const pageUrl = (n: number) => withQuery(path, { ...without(sp, 'page'), page: String(n) });
  const parts: PaginatePart[] = [];
  const window = 3;
  let gap = false;
  for (let n = 1; n <= pages; n++) {
    if (n === current) {
      parts.push({ title: String(n), isLink: false });
      gap = false;
    } else if (n === 1 || n === pages) {
      parts.push({ title: String(n), url: pageUrl(n), isLink: true });
      gap = false;
    } else if (n <= current - window || n >= current + window) {
      if (!gap) parts.push({ title: '&hellip;', isLink: false });
      gap = true;
    } else {
      parts.push({ title: String(n), url: pageUrl(n), isLink: true });
      gap = false;
    }
  }
  return {
    currentPage: current,
    pages,
    previous: current > 1 ? pageUrl(current - 1) : undefined,
    next: current < pages ? pageUrl(current + 1) : undefined,
    parts: pages > 1 ? parts : [],
  };
}

export type ListingOptions = {
  path: string; // /collections/hi-vis or /search
  perPage: number;
  defaultSort: string;
  sortOptions: SortOption[];
  /** Infinite scroll: render pages 1..page instead of only `page`. */
  cumulative?: boolean;
  /** Search: the results url keeps q and options[prefix] (filters block results_url). */
  baseParams?: SearchParams;
};

// No Style filter: its values (Slim, Regular, Long Sleeve…) overlapped Product type and Size.
const OPTION_FILTERS: { name: string; label: string; order: 'use' | 'size' }[] = [
  { name: 'color', label: 'Color', order: 'use' },
  { name: 'size', label: 'Size', order: 'size' },
  { name: 'waist', label: 'Waist', order: 'size' },
  { name: 'shoe_size', label: 'Shoe size', order: 'size' },
];

export function buildListing(source: Product[], sp: SearchParams, o: ListingOptions): Listing {
  const q = parseQuery(sp);
  const sortValues = o.sortOptions.map((s) => s.value);
  const requested = one(sp, 'sort_by');
  const sortBy = requested && sortValues.includes(requested) ? requested : o.defaultSort;

  const filtered = source.filter((p) => matches(p, q));
  const sorted = sortProducts(filtered, sortBy);
  const pages = Math.max(1, Math.ceil(sorted.length / o.perPage));
  const page = Math.min(Math.max(1, parseInt(one(sp, 'page') ?? '1', 10) || 1), pages);
  const products = o.cumulative ? sorted.slice(0, page * o.perPage) : sorted.slice((page - 1) * o.perPage, page * o.perPage);

  const count = (skip: string, test: (p: Product) => boolean) => source.filter((p) => matches(p, q, skip) && test(p)).length;
  const removeUrl = (key: string, value?: string) => withQuery(o.path, without(sp, key, value));

  const filters: Filter[] = [];
  const listFilter = (paramName: string, label: string, skip: string, values: string[], active: string[], test: (p: Product, v: string) => boolean, labels?: Record<string, string>) => {
    if (!values.length) return;
    const vals: FacetValue[] = values.map((v) => ({
      value: v,
      label: labels?.[v] ?? v,
      active: active.includes(v),
      count: count(skip, (p) => test(p, v)),
      urlToRemove: removeUrl(paramName, v),
    }));
    filters.push({ type: 'list', label, paramName, values: vals, activeValues: vals.filter((v) => v.active) });
  };

  listFilter('filter.v.availability', 'Availability', 'availability', ['1', '0'], q.availability, (p, v) => (v === '1' ? p.variants.some((x) => x.available) : p.variants.some((x) => !x.available)), { '1': 'In stock', '0': 'Out of stock' });

  const rangeMax = Math.max(0, ...source.flatMap(prices));
  filters.push({
    type: 'price_range',
    label: 'Price',
    paramName: 'filter.v.price',
    min: q.gte,
    max: q.lte,
    rangeMax,
    urlToRemove: withQuery(o.path, without(sp, (k) => k.startsWith('filter.v.price'))),
  });

  const sortedSet = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  // Product types most-used first (the long tail sits behind "Show more"); brands and options A–Z.
  const byUse = (xs: string[]) => {
    const n = new Map<string, number>();
    for (const x of xs) if (x) n.set(x, (n.get(x) ?? 0) + 1);
    return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)! || a.localeCompare(b, 'en', { sensitivity: 'base' }));
  };
  listFilter('filter.p.product_type', 'Product type', 'type', byUse(source.map((p) => p.product_type)), q.types, (p, v) => p.product_type === v);
  listFilter('filter.p.vendor', 'Brand', 'vendor', sortedSet(source.map((p) => p.vendor)), q.vendors, (p, v) => p.vendor === v);
  for (const { name, label, order } of OPTION_FILTERS) {
    const seen = source.flatMap((p) => optionValues(p, name));
    const values = order === 'use' ? byUse(seen) : [...new Set(seen)].sort(bySize);
    listFilter(`filter.v.option.${name}`, label, `option:${name}`, values, q.options[name] ?? [], (p, v) => optionValues(p, name).includes(v));
  }

  let activeCount = 0;
  for (const f of filters) {
    if (f.type === 'price_range') activeCount += f.min != null || f.max != null ? 1 : 0;
    else activeCount += f.activeValues.length;
  }

  return {
    products,
    total: sorted.length,
    page,
    pages,
    perPage: o.perPage,
    sortBy,
    defaultSortBy: o.defaultSort,
    sortOptions: o.sortOptions,
    filters,
    activeCount,
    paginate: paginateParts(o.path, sp, page, pages),
    baseUrl: withQuery(o.path, o.baseParams ?? {}),
  };
}

/** {{ 'content.item_count' | t: count: n }} */
export const itemCount = (n: number) => (n > 25000 ? 'More than 25000 items' : `${n} ${n === 1 ? 'item' : 'items'}`);

/** money_without_trailing_zeros for a dollar amount */
export const moneyNoZeros = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** money_without_currency for a dollar amount ("370.50") */
export const moneyPlain = (n: number) => n.toFixed(2);
