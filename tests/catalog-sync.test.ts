import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { lastCatalogChange } from '@/lib/catalog-changes';
import { catalogStale, freshCatalog, reloadCatalog } from '@/lib/catalog-sync';
import { getProduct } from '@/lib/catalog';
import { rowsOf, withOrg } from '@/lib/db/client';
import { products } from '@/modules/catalogue/schema';
import { updateProductDetails } from '@/modules/catalogue/service';
import { stockLevels } from '@/modules/inventory/schema';
import { adjustStock } from '@/modules/inventory/service';
import { portalLocationId } from '@/modules/orders/pricing';
import { seededActor } from './helpers';

// Pre-production test #3 (13 Dec 2026): the shop's catalogue was loaded once at start-up and its "Sold out"
// came from the Shopify flag alone. Now stock on the shelf counts, and staff changes and stock movements
// reach the shop without a restart.

let loc = 0;
beforeAll(async () => {
  loc = await withOrg((tx) => portalLocationId(tx));
  await reloadCatalog();
});

const variantOf = (handle: string, id: number) => getProduct(handle)?.variants.find((v) => v.id === id);

describe('the shop catalogue follows stock and staff changes', () => {
  it('a variant with stock at the packing location is for sale even when the Shopify flag says sold out', async () => {
    const [row] = rowsOf<{ handle: string; id: number }>(await withOrg((tx) => tx.execute(sql`select p.handle, v.id from variants v
      join products p on p.id = v.product_id and p.status = 'active'
      join stock_items si on si.variant_id = v.id and si.tracked = true
      join stock_levels sl on sl.stock_item_id = si.id and sl.location_id = ${loc}
      where v.available = false and sl.available > 0 limit 1`)));
    if (!row) return; // nothing like that in this database
    expect(variantOf(row.handle, Number(row.id))?.available).toBe(true);
  });

  it('stock received through the inventory service shows on the shop without a restart, and selling it out hides it', async () => {
    // A variant on sale, flagged sold out in Shopify, with no stock at the packing location
    const [row] = rowsOf<{ handle: string; id: number; item: number }>(await withOrg((tx) => tx.execute(sql`select p.handle, v.id, si.id as item from variants v
      join products p on p.id = v.product_id and p.status = 'active'
      join stock_items si on si.variant_id = v.id and si.tracked = true
      left join stock_levels sl on sl.stock_item_id = si.id and sl.location_id = ${loc}
      where v.available = false and coalesce(sl.available, 0) = 0 and coalesce(sl.committed, 0) = 0 limit 1`)));
    expect(row).toBeTruthy();
    const id = Number(row.id), item = Number(row.item);
    expect(variantOf(row.handle, id)?.available).toBe(false);

    const owner = await seededActor('owner');
    const version = async () => (await withOrg((tx) => tx.select({ v: stockLevels.version }).from(stockLevels).where(and(eq(stockLevels.stockItemId, item), eq(stockLevels.locationId, loc)))))[0]?.v ?? 0;
    const before = lastCatalogChange();
    await adjustStock(owner, { stockItemId: item, locationId: loc, lotId: null, newLot: { code: `T-SYNC-${randomUUID().slice(0, 6)}`, expiresOn: '2030-01-01' }, kind: 'correction', quantity: 2, note: 'catalogue sync test', expectedVersion: await version(), idempotencyKey: randomUUID() });
    expect(lastCatalogChange()).toBeGreaterThan(before);
    expect(catalogStale()).toBe(true);
    await new Promise((r) => setTimeout(r, 2_100)); // past the commit grace, as a real next page would be
    await freshCatalog();
    expect(variantOf(row.handle, id)?.available).toBe(true);
    expect(catalogStale()).toBe(false);

    // Take it back out (same lot): sold out again
    const [lot] = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select lot_id as id from lot_levels where stock_item_id = ${item} and location_id = ${loc} and available > 0 order by lot_id desc limit 1`)));
    await adjustStock(owner, { stockItemId: item, locationId: loc, lotId: Number(lot.id), kind: 'correction', quantity: -2, note: 'catalogue sync test, undo', expectedVersion: await version(), idempotencyKey: randomUUID() });
    await new Promise((r) => setTimeout(r, 2_100));
    await freshCatalog();
    expect(variantOf(row.handle, id)?.available).toBe(false);
  });

  it('a product renamed in the back office shows its new name on the next page', async () => {
    const owner = await seededActor('owner');
    const [p] = await withOrg((tx) => tx.select({ id: products.id, handle: products.handle, title: products.title }).from(products).where(eq(products.status, 'active')).limit(1));
    const renamed = `${p.title} (sync test)`;
    try {
      await updateProductDetails(owner, p.id, { title: renamed });
      await new Promise((r) => setTimeout(r, 2_100));
      await freshCatalog();
      expect(getProduct(p.handle)?.title).toBe(renamed);
    } finally {
      await updateProductDetails(owner, p.id, { title: p.title });
    }
    await new Promise((r) => setTimeout(r, 2_100));
    await freshCatalog();
    expect(getProduct(p.handle)?.title).toBe(p.title);
  });
});
