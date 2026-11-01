import 'server-only';
import { and, asc, eq, gt, ilike, inArray, or } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { can, decide, type Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { lotLevels, lots, stockItems } from '@/modules/inventory/schema';
import { currencies } from '@/modules/platform/schema';
import { suppliers } from '@/modules/purchasing/schema';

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
  const like = `%${q.replace(/[%_]/g, '')}%`;
  return withOrg((tx) => tx.select({ id: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku, avgCostCents: stockItems.avgCostCents })
    .from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(stockItems.tracked, true), or(eq(variants.barcode, q), ilike(variants.sku, like), ilike(products.title, like)))).limit(12), orgId);
}

/** Purchasing pages are open to anyone who drafts, approves, receives or pays; suppliers are view-only for some roles. */
export const canPurchasing = (a: Actor) => (['supplier.manage', 'po.draft', 'po.approve', 'po.receive', 'supplier.bill_pay'] as const).some((p) => can(a, p));
export const canEditSuppliers = (a: Actor) => decide(a, 'supplier.manage').outcome === 'allow';

/** Lots with units available at a location, matching a barcode, SKU or name: for returns and transfers. */
export function findLots(orgId: number, locationId: number, q: string | undefined) {
  if (!q || !locationId) return Promise.resolve([]);
  const like = `%${q.replace(/[%_]/g, '')}%`;
  return withOrg((tx) => tx.select({ lotId: lots.id, code: lots.code, expires: lots.expiresOn, available: lotLevels.available, stockItemId: stockItems.id, product: products.title, variant: variants.title, sku: variants.sku })
    .from(lotLevels).innerJoin(lots, eq(lots.id, lotLevels.lotId)).innerJoin(stockItems, eq(stockItems.id, lots.stockItemId))
    .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(lotLevels.locationId, locationId), gt(lotLevels.available, 0), or(eq(variants.barcode, q), ilike(variants.sku, like), ilike(products.title, like), ilike(lots.code, like))))
    .orderBy(asc(products.title), asc(lots.code)).limit(20), orgId);
}
