import { loadCatalogFromDb } from './lib/db/load-catalog';

// Node.js part of instrumentation.ts (kept apart so the edge build never sees the database driver):
// loads the catalogue from the database into memory for lib/catalog.ts. If there's no database configured
// or it can't be reached, the site keeps using the JSON export in data/ and logs why.
export async function loadCatalog() {
  if (!process.env.DATABASE_URL) return;
  try {
    const started = Date.now();
    const catalog = await loadCatalogFromDb();
    if (!catalog.products.length) {
      console.warn('[catalog] The database has no products; using the JSON export. Run `npm run db:import`.');
      return;
    }
    (globalThis as typeof globalThis & { __mlCatalog?: unknown }).__mlCatalog = catalog;
    console.log(`[catalog] Loaded ${catalog.products.length} products and ${catalog.collections.length} collections from the database in ${Date.now() - started}ms`);
  } catch (e) {
    console.error('[catalog] Could not load from the database; using the JSON export.', e);
  }
}
