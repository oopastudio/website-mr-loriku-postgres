import { revalidatePath } from 'next/cache';

// Tells the shop that products, prices or stock changed, so lib/catalog-sync.ts reloads the in-memory catalogue
// and the cached shop pages are rebuilt on their next visit. Called by the catalogue and inventory services after
// a change; kept free of database imports so any module can call it.

type State = { changedAt: number };
const state = (): State => ((globalThis as typeof globalThis & { __mlCatalogChanges?: State }).__mlCatalogChanges ??= { changedAt: 0 });

/** Marks the catalogue as changed (reloaded on the next shop page) and drops the cached shop pages. */
export function catalogChanged(): void {
  state().changedAt = Date.now();
  try {
    revalidatePath('/', 'layout');
  } catch {
    // Outside a request (the worker, scripts, tests) or during a render: the shop's one-minute refresh picks it up.
  }
}

/** When the catalogue last changed in this server process (0 = not since it started). */
export const lastCatalogChange = (): number => state().changedAt;
