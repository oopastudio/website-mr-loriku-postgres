// One-off export of the public Shopify storefront catalogue into data/*.json.
// Seeds the V2 data layer until the new backend replaces it.
import { writeFile, mkdir } from 'node:fs/promises';

const STORE = process.env.STORE_URL || 'https://mrloriku.com';
const OUT = new URL('../data/', import.meta.url);

async function getJson(path) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(STORE + path);
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) { await new Promise(r => setTimeout(r, 2000 * (attempt + 1))); continue; }
    throw new Error(`${res.status} ${path}`);
  }
  throw new Error(`gave up on ${path}`);
}

async function paged(path, key) {
  const all = [];
  for (let page = 1; ; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const data = await getJson(`${path}${sep}limit=250&page=${page}`);
    const items = data[key] || [];
    all.push(...items);
    if (items.length < 250) break;
  }
  return all;
}

await mkdir(OUT, { recursive: true });

const products = await paged('/products.json', 'products');
console.log('products', products.length);
await writeFile(new URL('products.json', OUT), JSON.stringify(products));

const collections = await paged('/collections.json', 'collections');
console.log('collections', collections.length);

// Membership: collection handle -> ordered product handles
const membership = {};
let i = 0;
for (const c of collections) {
  const items = await paged(`/collections/${c.handle}/products.json`, 'products');
  membership[c.handle] = items.map(p => p.handle);
  if (++i % 25 === 0) console.log('collections done', i);
}
await writeFile(new URL('collections.json', OUT), JSON.stringify(collections.map(c => ({ ...c, product_handles: membership[c.handle] }))));
console.log('done');
