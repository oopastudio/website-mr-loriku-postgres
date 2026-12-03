import 'server-only';
import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { can, decide, type Actor } from '@/lib/permissions';
import { productImages, products, variants } from '@/modules/catalogue/schema';
import { bySize, FIND_LIMIT, itemMatch } from '@/modules/catalogue/search';
import { lotLevels, lots, stockItems, stockLevels } from '@/modules/inventory/schema';
import { currencies } from '@/modules/platform/schema';
import { purchaseOrders, receiptLines, receipts, supplierItems, suppliers } from '@/modules/purchasing/schema';

/** 12345 → "$123.45" for USD, "123.45 AUD" for anything else. */
export const money = (minor: number | string | null | undefined, currency = 'USD') => {
  const n = Number(minor ?? 0);
  const v = `${n < 0 ? '−' : ''}${(Math.abs(n) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return currency === 'USD' ? v.replace(/^(−?)/, '$1$') : `${v} ${currency}`;
};
/** Minor units → the value an input shows ("12.50"). */
export const plain = (minor: number | null | undefined) => (minor == null ? '' : (minor / 100).toFixed(2));

export const PO_PILL: Record<string, string> = { draft: '', submitted: 'warn', approved: 'lim', ordered: 'lim', partially_received: 'warn', received: 'ok', closed: 'ok', cancelled: 'bad', rejected: 'bad' };
export const label = (s: string) => s.replace(/_/g, ' ');

export const listSuppliers = (orgId: number) => withOrg((tx) => tx.select().from(suppliers).orderBy(asc(suppliers.name)), orgId);
export const listCurrencies = (orgId: number) => withOrg((tx) => tx.select().from(currencies).where(eq(currencies.enabled, true)).orderBy(asc(currencies.code)), orgId);

export type ItemName = { id: number; product: string; variant: string; sku: string | null; avgCostCents: number };

/** Names for stock items, keyed by id. */
export async function itemNames(tx: Tx, ids: number[]) {
  if (!ids.length) return new Map<number, ItemName>();
  const rows = await tx.select({ id: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku, avgCostCents: stockItems.avgCostCents })
    .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(inArray(stockItems.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

/** Stocked items matching a barcode, SKU or name, for the "add a line" finders. */
export function findItems(orgId: number, q: string | undefined) {
  if (!q) return Promise.resolve([] as ItemName[]);
  return withOrg(async (tx) => bySize(await tx.select({ id: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku, avgCostCents: stockItems.avgCostCents })
    .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(stockItems.tracked, true), itemMatch(q))).orderBy(asc(products.title), asc(variants.position)).limit(FIND_LIMIT)), orgId);
}

/** Purchasing pages are open to anyone who drafts, approves, receives or pays; suppliers are view-only for some roles. */
export const canPurchasing = (a: Actor) => (['supplier.manage', 'po.draft', 'po.approve', 'po.receive', 'supplier.bill_pay'] as const).some((p) => can(a, p));
export const canEditSuppliers = (a: Actor) => decide(a, 'supplier.manage').outcome === 'allow';

/** Lots with units available at a location, matching a barcode, SKU or name: for returns and transfers. */
export function findLots(orgId: number, locationId: number, q: string | undefined) {
  if (!q || !locationId) return Promise.resolve([]);
  return withOrg((tx) => tx.select({ lotId: lots.id, code: lots.code, expires: lots.expiresOn, available: lotLevels.available, stockItemId: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku })
    .from(lotLevels).innerJoin(lots, eq(lots.id, lotLevels.lotId)).innerJoin(stockItems, eq(stockItems.id, lots.stockItemId))
    .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(lotLevels.locationId, locationId), gt(lotLevels.available, 0), itemMatch(q, [lots.code])))
    .orderBy(asc(products.title), asc(variants.position), asc(lots.code)).limit(FIND_LIMIT), orgId);
}

/** Lots that can go back to a supplier: available and damaged units, with the supplier the lot came from
 *  (its receipt's order, else the item's preferred supplier). Damaged stock is the usual return, so it is
 *  offered too (QA loop 2026-12-03, L1 O-4 and O-26). */
export function findReturnLots(orgId: number, locationId: number, q: string | undefined) {
  if (!q || !locationId) return Promise.resolve([]);
  return withOrg(async (tx) => {
    const rows = await tx.select({ lotId: lots.id, code: lots.code, expires: lots.expiresOn, available: lotLevels.available, damaged: lotLevels.damaged, stockItemId: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku })
      .from(lotLevels).innerJoin(lots, eq(lots.id, lotLevels.lotId)).innerJoin(stockItems, eq(stockItems.id, lots.stockItemId))
      .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(lotLevels.locationId, locationId), sql`(${lotLevels.available} > 0 or ${lotLevels.damaged} > 0)`, itemMatch(q, [lots.code])))
      .orderBy(asc(products.title), asc(variants.position), asc(lots.code)).limit(FIND_LIMIT);
    if (!rows.length) return [];
    const fromPo = await tx.select({ lotId: receiptLines.lotId, supplierId: purchaseOrders.supplierId }).from(receiptLines).innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, receipts.poId)).where(inArray(receiptLines.lotId, rows.map((r) => r.lotId)));
    const preferred = await tx.select({ stockItemId: supplierItems.stockItemId, supplierId: supplierItems.supplierId, preferred: supplierItems.preferred }).from(supplierItems).where(inArray(supplierItems.stockItemId, rows.map((r) => r.stockItemId)));
    return rows.map((r) => ({
      ...r,
      supplierId: fromPo.find((x) => x.lotId === r.lotId)?.supplierId ?? preferred.filter((x) => x.stockItemId === r.stockItemId).sort((a, b) => Number(b.preferred) - Number(a.preferred))[0]?.supplierId ?? null,
    }));
  }, orgId);
}

export type PoPickRow = { stockItemId: number; productId: number; product: string; variant: string | null; sku: string | null; image: string | null; available: number; supplierSku: string | null; lastCost: number | null; avgCostCents: number };

/** Stocked items for the "Add products" dialog: the first 60 by name, or those matching a barcode, SKU or name. */
export function browsePoItems(orgId: number, q: string, supplierId: number | null): Promise<PoPickRow[]> {
  return withOrg(async (tx) => {
    const rows = await tx.select({ stockItemId: stockItems.id, productId: products.id, product: products.title, variant: variants.title, sku: variants.sku, avgCostCents: stockItems.avgCostCents })
      .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(stockItems.tracked, true), sql`${products.status} <> 'archived'`, ...(q.trim() ? [itemMatch(q.trim())] : [])))
      .orderBy(asc(products.title), asc(variants.position)).limit(60);
    if (!rows.length) return [];
    const ids = rows.map((r) => r.stockItemId);
    const pids = [...new Set(rows.map((r) => r.productId))];
    const [levels, images, supplied] = await Promise.all([
      tx.select({ id: stockLevels.stockItemId, n: sql<number>`coalesce(sum(${stockLevels.available}), 0)`.mapWith(Number) }).from(stockLevels).where(inArray(stockLevels.stockItemId, ids)).groupBy(stockLevels.stockItemId),
      tx.select({ productId: productImages.productId, src: productImages.src, position: productImages.position }).from(productImages).where(inArray(productImages.productId, pids)).orderBy(asc(productImages.position)),
      supplierId ? tx.select().from(supplierItems).where(and(eq(supplierItems.supplierId, supplierId), inArray(supplierItems.stockItemId, ids))) : Promise.resolve([]),
    ]);
    return rows.map((r) => {
      const si = supplied.find((x) => x.stockItemId === r.stockItemId);
      return {
        ...r, variant: r.variant && r.variant !== 'Default Title' ? r.variant : null,
        image: images.find((i) => i.productId === r.productId)?.src ?? null,
        available: levels.find((l) => l.id === r.stockItemId)?.n ?? 0,
        supplierSku: si?.supplierSku ?? null, lastCost: si?.lastCost ?? null,
      };
    });
  }, orgId);
}
