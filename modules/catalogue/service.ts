// Catalogue rules (spec section 2): one lowest-level category per product, moves logged and SKUs kept,
// barcodes unique, services never stock-tracked.

import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { categories, products, variants } from './schema';

export class CatalogueError extends Error {
  readonly status = 400;
}

/** Moves products to a category. The category must be a leaf (no children). */
export async function setProductCategory(actor: Actor, productIds: number[], categoryId: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  if (!productIds.length) return 0;
  return withOrg(async (tx) => {
    const [cat] = await tx.select().from(categories).where(eq(categories.id, categoryId));
    if (!cat) throw new CatalogueError('Unknown category.');
    if (!cat.active) throw new CatalogueError(`${cat.nameEn} (${cat.path}) is closed. Choose an open category.`);
    const [child] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.parentId, categoryId)).limit(1);
    if (child) throw new CatalogueError('Choose the most specific category (one with no sub-categories).');
    const before = await tx.select({ id: products.id, categoryId: products.categoryId }).from(products).where(inArray(products.id, productIds));
    const moving = before.filter((p) => p.categoryId !== categoryId);
    if (!moving.length) return 0;
    await tx.update(products).set({ categoryId, updatedAt: new Date() }).where(inArray(products.id, moving.map((p) => p.id)));
    // Services are never stock-tracked; everything else is
    await tx.execute(sql`update stock_items si join variants v on v.id = si.variant_id set si.tracked = ${cat.stockTracked} where v.product_id in ${moving.map((p) => p.id)}`);
    for (const p of moving) {
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'product.category_change', actorStaffId: actor.staffId, entityType: 'product', entityId: p.id, before: { categoryId: p.categoryId }, after: { categoryId, path: cat.path }, ip: ctx.ip });
    }
    return moving.length;
  }, actor.organisationId);
}

/** Barcodes are unique across the organisation; blank clears it. */
export async function setBarcode(actor: Actor, variantId: number, barcode: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  const code = barcode.trim() || null;
  if (code && !/^[A-Za-z0-9\-. ]{4,64}$/.test(code)) throw new CatalogueError('Barcodes use letters, numbers and hyphens (4–64 characters).');
  return withOrg(async (tx) => {
    if (code) {
      const [dupe] = await tx.select({ id: variants.id }).from(variants).where(and(eq(variants.barcode, code), ne(variants.id, variantId)));
      if (dupe) throw new CatalogueError('Another variant already uses that barcode.');
    }
    const [before] = await tx.select({ barcode: variants.barcode }).from(variants).where(eq(variants.id, variantId));
    await tx.update(variants).set({ barcode: code }).where(eq(variants.id, variantId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'product.barcode_change', actorStaffId: actor.staffId, entityType: 'variant', entityId: variantId, before, after: { barcode: code }, ip: ctx.ip });
  }, actor.organisationId);
}
