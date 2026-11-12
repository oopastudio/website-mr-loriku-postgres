import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { productType, productTypeParam } from './product-types';
import type { Collection, Menu, Page, Product } from './types';

// Catalogue data access. Products and collections come from the database (MySQL / MariaDB): the server
// loads them once at start-up (instrumentation.ts -> lib/db/load-catalog.ts) and they're served from
// memory here, so these functions stay synchronous. Without a database (no DATABASE_URL, or it can't be
// reached) they fall back to the JSON export in data/. Menus and pages still come from data/.
// After changing the catalogue in the database, restart the server to pick it up.
// Pages only import from here.

const DATA = path.join(process.cwd(), 'data');

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')) as T;
}

type Store = {
  source: 'database' | 'json';
  products: Product[];
  byHandle: Map<string, Product>;
  collections: Collection[];
  collectionByHandle: Map<string, Collection>;
  menus: Record<string, Menu>;
  pages: Page[];
};

/** Shop-facing names that differ from the catalogue's own title (the handle stays, so links keep working). */
const TITLES: Record<string, string> = {
  'fast-sale': 'On sale',
  'newest-products': 'New arrivals',
  'best-selling-products': 'Bestsellers',
  'safety-equipments': 'PPE',
  'workwear-shirt': 'Workwear shirts',
  'workwear-pants-mens': 'Work pants',
  'jacket-hoodies': 'Jackets and hoodies',
  'hi-vis': 'Hi-vis clothing',
  mask: 'Respiratory protection',
  'business-corporate': 'Corporate uniforms',
};

let store: Store | null = null;
/** Products whose product_type has already been turned into the shop-facing type (the loaded list is reused). */
const typed = new WeakSet<Product>();

/** Set by instrumentation.ts when the catalogue was loaded from the database. */
type Loaded = { products: Product[]; collections: Collection[] };
const fromDb = () => (globalThis as typeof globalThis & { __mlCatalog?: Loaded }).__mlCatalog;

/** Where the catalogue is being served from (for checks and debugging). */
export const catalogSource = (): 'database' | 'json' => (fromDb() ? 'database' : 'json');

function db(): Store {
  if (store && store.source === catalogSource()) return store;
  const loaded = fromDb();
  const products = loaded?.products ?? readJson<Product[]>('products.json');
  for (const p of products) {
    p.body_html ??= ''; // some products have no description (null in the export)
    if (!typed.has(p)) p.product_type = productType(p.title, p.product_type ?? ''); // shop-facing type, see lib/product-types.ts
    typed.add(p);
  }
  const collections = loaded?.collections ?? readJson<Collection[]>('collections.json');
  for (const c of collections) {
    c.description ??= ''; // 7 collections have no description (null in the export)
    c.title = TITLES[c.handle] ?? c.title;
  }
  store = {
    source: catalogSource(),
    products,
    byHandle: new Map(products.map((p) => [p.handle, p])),
    collections,
    collectionByHandle: new Map(collections.map((c) => [c.handle, c])),
    menus: readJson<Record<string, Menu>>('menus.json'),
    pages: readJson<Page[]>('pages.json'),
  };
  return store;
}

/** Route params arrive percent-encoded when a handle has ® or ™ in it ("5-11%C2%AE-…"); the store keys are not. */
function plain(handle: string): string {
  try { return decodeURIComponent(handle); } catch { return handle; }
}

export function getProduct(handle: string): Product | undefined {
  return db().byHandle.get(handle) ?? db().byHandle.get(plain(handle));
}

export function getProducts(handles: string[]): Product[] {
  return handles.map((h) => db().byHandle.get(h)).filter((p): p is Product => !!p);
}

export function allProducts(): Product[] {
  return db().products;
}

export function getCollection(handle: string): Collection | undefined {
  if (handle === 'all') {
    return {
      id: 0,
      title: 'Products',
      handle: 'all',
      description: '',
      published_at: '',
      image: null,
      products_count: db().products.length,
      product_handles: db().products.map((p) => p.handle),
    };
  }
  return db().collectionByHandle.get(handle) ?? db().collectionByHandle.get(plain(handle));
}

export function allCollections(): Collection[] {
  return db().collections;
}

/** Products of a collection in the collection's own (manual) order. */
export function collectionProducts(handle: string, limit?: number): Product[] {
  const c = getCollection(handle);
  if (!c) return [];
  const handles = limit ? c.product_handles.slice(0, limit) : c.product_handles;
  return getProducts(handles);
}

export function getMenu(handle: string): Menu | undefined {
  return db().menus[handle];
}

export function getPage(handle: string): Page | undefined {
  return db().pages.find((p) => p.handle === handle);
}

export function allPages(): Page[] {
  return db().pages;
}

// ---------- Listing: sort, filter, paginate (collection and search pages) ----------

export const SORT_OPTIONS = [
  { value: 'manual', label: 'Featured' },
  { value: 'best-selling', label: 'Best selling' },
  { value: 'title-ascending', label: 'Alphabetically, A-Z' },
  { value: 'title-descending', label: 'Alphabetically, Z-A' },
  { value: 'price-ascending', label: 'Price, low to high' },
  { value: 'price-descending', label: 'Price, high to low' },
  { value: 'created-ascending', label: 'Date, old to new' },
  { value: 'created-descending', label: 'Date, new to old' },
] as const;

export type ListingQuery = {
  sort?: string;
  page?: number;
  perPage?: number;
  available?: boolean;
  priceMin?: number;
  priceMax?: number;
  vendors?: string[];
  types?: string[];
  options?: Record<string, string[]>; // option name (lowercase) -> values
};

export type FilterValue = { value: string; label: string; count: number; active: boolean };
export type Filter =
  | { type: 'list'; param: string; label: string; values: FilterValue[] }
  | { type: 'price'; label: string; min: number; max: number; rangeMax: number };

export const minPrice = (p: Product) => Math.min(...p.variants.map((v) => parseFloat(v.price)));

function matches(p: Product, q: ListingQuery, skip?: string): boolean {
  if (q.available && skip !== 'available' && !p.variants.some((v) => v.available)) return false;
  const price = minPrice(p);
  if (skip !== 'price') {
    if (q.priceMin != null && price < q.priceMin) return false;
    if (q.priceMax != null && price > q.priceMax) return false;
  }
  if (q.vendors?.length && skip !== 'vendor' && !q.vendors.includes(p.vendor)) return false;
  if (q.types?.length && skip !== 'type' && !q.types.includes(p.product_type)) return false;
  for (const [name, values] of Object.entries(q.options ?? {})) {
    if (!values.length || skip === `option:${name}`) continue;
    const opt = p.options.find((o) => o.name.toLowerCase() === name);
    if (!opt || !opt.values.some((v) => values.includes(v))) return false;
  }
  return true;
}

function sortProducts(list: Product[], sort = 'manual'): Product[] {
  const out = [...list];
  switch (sort) {
    case 'title-ascending': return out.sort((a, b) => a.title.localeCompare(b.title));
    case 'title-descending': return out.sort((a, b) => b.title.localeCompare(a.title));
    case 'price-ascending': return out.sort((a, b) => minPrice(a) - minPrice(b));
    case 'price-descending': return out.sort((a, b) => minPrice(b) - minPrice(a));
    case 'created-ascending': return out.sort((a, b) => a.created_at.localeCompare(b.created_at));
    case 'created-descending': return out.sort((a, b) => b.created_at.localeCompare(a.created_at));
    default: return out; // manual and best-selling keep the collection order
  }
}

const FILTER_OPTIONS = ['size', 'colour', 'color'];

export function listProducts(source: Product[], q: ListingQuery) {
  const perPage = q.perPage ?? 24;
  const filtered = source.filter((p) => matches(p, q));
  const sorted = sortProducts(filtered, q.sort);
  const pages = Math.max(1, Math.ceil(sorted.length / perPage));
  const page = Math.min(Math.max(1, q.page ?? 1), pages);

  // Facet counts follow Shopify: each facet counts against the other active filters.
  const count = (skip: string, test: (p: Product) => boolean) =>
    source.filter((p) => matches(p, q, skip) && test(p)).length;

  const filters: Filter[] = [];
  filters.push({
    type: 'list', param: 'filter.v.availability', label: 'Availability',
    values: [{ value: '1', label: 'In stock', count: count('available', (p) => p.variants.some((v) => v.available)), active: !!q.available }],
  });

  const prices = source.map(minPrice);
  const rangeMax = Math.ceil(Math.max(0, ...prices));
  filters.push({ type: 'price', label: 'Price', min: q.priceMin ?? 0, max: q.priceMax ?? rangeMax, rangeMax });

  for (const optName of FILTER_OPTIONS) {
    const values = new Set<string>();
    source.forEach((p) => p.options.find((o) => o.name.toLowerCase() === optName)?.values.forEach((v) => values.add(v)));
    if (values.size < 2) continue;
    const active = q.options?.[optName] ?? [];
    filters.push({
      type: 'list', param: `filter.v.option.${optName}`, label: optName[0].toUpperCase() + optName.slice(1),
      values: [...values].map((v) => ({
        value: v, label: v, active: active.includes(v),
        count: count(`option:${optName}`, (p) => !!p.options.find((o) => o.name.toLowerCase() === optName)?.values.includes(v)),
      })).filter((v) => v.count > 0 || v.active),
    });
  }

  const listFacet = (param: string, label: string, skip: string, key: (p: Product) => string, active: string[] = []) => {
    const values = new Set(source.map(key).filter(Boolean));
    if (values.size < 2) return;
    filters.push({
      type: 'list', param, label,
      values: [...values].sort().map((v) => ({ value: v, label: v, active: active.includes(v), count: count(skip, (p) => key(p) === v) })),
    });
  };
  listFacet('filter.p.product_type', 'Product type', 'type', (p) => p.product_type, q.types);
  listFacet('filter.p.vendor', 'Brand', 'vendor', (p) => p.vendor, q.vendors);

  return {
    products: sorted.slice((page - 1) * perPage, page * perPage),
    total: sorted.length,
    page,
    pages,
    perPage,
    filters,
  };
}

/** Parse Shopify-style listing params (?sort_by=&page=&filter.v.price.gte=...). */
export function parseListingQuery(sp: Record<string, string | string[] | undefined>): ListingQuery {
  const all = (k: string) => {
    const v = sp[k];
    return v == null ? [] : Array.isArray(v) ? v : [v];
  };
  const one = (k: string) => all(k)[0];
  const num = (k: string) => (one(k) ? parseFloat(one(k)!) : undefined);
  const options: Record<string, string[]> = {};
  for (const key of Object.keys(sp)) {
    const m = key.match(/^filter\.v\.option\.(.+)$/);
    if (m) options[m[1].toLowerCase()] = all(key);
  }
  return {
    sort: one('sort_by'),
    page: num('page'),
    perPage: num('per_page'),
    available: one('filter.v.availability') === '1',
    priceMin: num('filter.v.price.gte'),
    priceMax: num('filter.v.price.lte'),
    vendors: all('filter.p.vendor'),
    types: all('filter.p.product_type').map(productTypeParam), // old links (?filter.p.product_type=Tees) still work
    options,
  };
}

// Like Shopify's storefront search: every word must match the title, vendor, type, tags, SKUs or
// description, singular and plural count as the same word, and title matches rank first.
const stem = (w: string) => w.replace(/(ies)$/, 'y').replace(/(?<=[a-z]{3})(es|s)$/, '');
let searchIndex: { p: Product; head: string; body: string }[] | null = null;

export function searchProducts(term: string): Product[] {
  const words = term.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean).map(stem);
  if (!words.length) return [];
  searchIndex ??= db().products.map((p) => ({
    p,
    head: `${p.title} ${p.vendor} ${p.product_type} ${p.tags.join(' ')} ${p.variants.map((v) => v.sku).join(' ')}`.toLowerCase(),
    body: stripTags(p.body_html).toLowerCase(),
  }));
  const hits: { p: Product; score: number }[] = [];
  for (const { p, head, body } of searchIndex) {
    let score = 0;
    const all = words.every((w) => {
      if (head.includes(w)) return (score += 2);
      if (body.includes(w)) return (score += 1);
      return false;
    });
    if (all) hits.push({ p, score });
  }
  return hits.sort((a, b) => b.score - a.score).map((h) => h.p);
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, ' ');
