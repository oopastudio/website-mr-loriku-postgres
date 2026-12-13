import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { productType, productTypeParam } from './product-types';
import type { Collection, Menu, Page, Product } from './types';

// Catalogue data access. Products and collections come from the database (PostgreSQL): the server
// loads them at start-up (instrumentation.ts -> lib/db/load-catalog.ts) and they're served from
// memory here, so these functions stay synchronous. Without a database (no DATABASE_URL, or it can't be
// reached) they fall back to the JSON export in data/. Menus and pages still come from data/.
// lib/catalog-sync.ts loads the catalogue again after a change and at least once a minute; the store below
// is rebuilt when a new one arrives (catalogVersion() counts the rebuilds, for caches built from it).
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
/** The loaded catalogue the store was built from (a reload replaces it). */
let builtFrom: Loaded | undefined;
let version = 0;
/** Products whose product_type has already been turned into the shop-facing type (the loaded list is reused). */
const typed = new WeakSet<Product>();

/** Set by instrumentation.ts when the catalogue was loaded from the database. */
type Loaded = { products: Product[]; collections: Collection[] };
const fromDb = () => (globalThis as typeof globalThis & { __mlCatalog?: Loaded }).__mlCatalog;

/** Where the catalogue is being served from (for checks and debugging). */
export const catalogSource = (): 'database' | 'json' => (fromDb() ? 'database' : 'json');

/** Goes up each time a newly loaded catalogue replaces the store. */
export function catalogVersion(): number {
  db();
  return version;
}

function db(): Store {
  const loaded = fromDb();
  if (store && store.source === catalogSource() && builtFrom === loaded) return store;
  builtFrom = loaded;
  version++;
  searchIndex = null;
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

// Like Shopify's storefront search: every word must match the title, vendor, type, tags, SKUs or description.
// (Han, 11 Dec 2026: "the search engine is not accurate") Words match whole words or the start of one, never the
// middle ("hat" is not in "that"); "5.11" stays one word; singular and plural are the same word; a few everyday
// words find their usual synonyms ("hat" finds caps); and a match in the title outranks the brand, the type, the
// tags, a SKU and, last, the description.
const SYNONYMS: Record<string, string[]> = {
  hat: ['cap', 'beanie', 'boonie'], cap: ['hat'], beanie: ['hat'],
  tee: ['t-shirt', 'tshirt'], 't-shirt': ['tee'], tshirt: ['tee', 't-shirt'],
  hoodie: ['hooded', 'hoody'], hoody: ['hoodie'], jumper: ['sweater', 'pullover'], sweater: ['jumper', 'pullover'],
  pant: ['trouser'], trouser: ['pant'], 'hi-vis': ['hi vis', 'hivis'], hivis: ['hi-vis', 'hi vis'],
};
const stem = (w: string) => (/^[0-9.]+$/.test(w) ? w : w.replace(/ies$/, 'y').replace(/(?<=[a-z]{3})(es|s)$/, ''));
const tokens = (term: string) =>
  term.toLowerCase().replace(/[®™]/g, '').split(/[^a-z0-9.\-]+/).map((w) => w.replace(/^[.\-]+|[.\-]+$/g, '')).filter(Boolean).map(stem);
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The start of a word; a short word or a number must be the whole word (a plural ending allowed)
const wordRe = (w: string) => new RegExp(`(?:^|[^a-z0-9])${esc(w)}${w.length <= 3 || /[0-9]/.test(w) ? '(?:e?s)?(?![a-z0-9])' : ''}`);
type Indexed = { p: Product; fields: [string, number][] };
let searchIndex: Indexed[] | null = null;
const clean = (t: string) => t.toLowerCase().replace(/[®™]/g, '');

export function searchProducts(term: string): Product[] {
  const words = tokens(term);
  if (!words.length) return [];
  searchIndex ??= db().products.map((p) => ({
    p,
    fields: [
      [clean(p.title), 10],
      [clean(p.vendor), 6],
      [clean(p.product_type), 5],
      [clean(p.tags.join(' ')), 4],
      [clean(p.variants.map((v) => v.sku).join(' ')), 3],
      [clean(stripTags(p.body_html)), 1],
    ],
  }));
  const res = words.map((w) => ({ own: wordRe(w), alt: (SYNONYMS[w] ?? []).map(wordRe) }));
  const hits: { p: Product; score: number; title: string }[] = [];
  for (const { p, fields } of searchIndex) {
    let score = 0;
    const all = res.every(({ own, alt }) => {
      let best = 0;
      for (const [text, weight] of fields) {
        if (weight <= best) break; // fields are in order of weight
        if (own.test(text)) best = weight;
        else if (alt.some((r) => r.test(text))) best = Math.max(best, weight * 0.8);
      }
      score += best;
      return best > 0;
    });
    if (all) hits.push({ p, score, title: p.title });
  }
  return hits.sort((a, b) => b.score - a.score || a.title.length - b.title.length).map((h) => h.p);
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, ' ');
