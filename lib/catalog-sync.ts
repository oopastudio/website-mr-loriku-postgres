import 'server-only';
import { lastCatalogChange } from './catalog-changes';
import { loadCatalogFromDb } from './db/load-catalog';

// Keeps the in-memory catalogue (lib/catalog.ts) in step with the database. A full reload takes about 130 ms, so
// instead of patching it piece by piece it's simply loaded again:
// - after a change made through this server (catalogChanged(): staff product edits, every stock movement), on
//   the next shop page, which waits for it (the public layout calls freshCatalog());
// - at least once a minute otherwise, for changes made elsewhere (the Shopify import, the worker, another server).
// Until 13 Dec 2026 it was loaded once at start-up only (pre-production test #3).

const TTL_MS = 60_000;
/** A reload that starts this soon after a change may not see it yet (the change's transaction can still be open). */
const COMMIT_GRACE_MS = 2_000;

type Sync = { startedAt: number; inflight: Promise<void> | null };
const g = globalThis as typeof globalThis & { __mlCatalog?: unknown; __mlCatalogSync?: Sync };
const sync = (): Sync => (g.__mlCatalogSync ??= { startedAt: 0, inflight: null });

/** Loads the catalogue from the database again (one load at a time; callers share it). */
export function reloadCatalog(): Promise<void> {
  const s = sync();
  if (s.inflight) return s.inflight;
  s.startedAt = Date.now();
  s.inflight = (async () => {
    try {
      const catalog = await loadCatalogFromDb();
      if (catalog.products.length) g.__mlCatalog = catalog;
      else console.warn('[catalog] The database has no products; keeping the catalogue already loaded.');
    } catch (e) {
      console.error('[catalog] Could not reload from the database; keeping the catalogue already loaded.', e);
    } finally {
      s.inflight = null;
    }
  })();
  return s.inflight;
}

/** Whether the loaded catalogue may be out of date. */
export function catalogStale(now = Date.now()): boolean {
  if (!process.env.DATABASE_URL) return false; // the JSON export never changes while running
  const { startedAt } = sync();
  return !startedAt || now - startedAt > TTL_MS || lastCatalogChange() + COMMIT_GRACE_MS >= startedAt;
}

/** Reloads the catalogue first when it may be out of date. Never throws; a failed load keeps the old one. */
export async function freshCatalog(): Promise<void> {
  if (catalogStale()) await reloadCatalog();
}

/** Checks once a minute in the background, so a quiet shop is still current when the next visitor comes. */
export function startCatalogRefresh(): void {
  const s = sync() as Sync & { timer?: ReturnType<typeof setInterval> };
  if (s.timer || !process.env.DATABASE_URL) return;
  s.timer = setInterval(() => void freshCatalog(), TTL_MS);
  s.timer.unref?.();
}
