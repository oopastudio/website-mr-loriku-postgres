// Adding, editing and removing categories (Han, 10 Dec 2026). The rules that keep SKUs and reports right:
// - a code is 3 letters, unique among its siblings, and never changes once made (SKUs are built from it);
// - three levels at most, and products sit only in a category with no sub-categories, so a category that
//   holds products can't get sub-categories until they are moved;
// - only an empty category (no products, no sub-categories, no sales history, not in a discount) can be removed;
//   any other is closed instead, which hides it from the pickers and keeps its history.

import { and, eq, sql } from 'drizzle-orm';
import { rowsOf, withOrg } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { categories, categoryAttributes, products } from './schema';
import { CatalogueError } from './service';

const CODE = /^[A-Z]{3}$/;

/** A free 3-letter code from the name: first letters of the words, then consonants, then any free letters. */
function suggestCode(name: string, taken: Set<string>): string {
  const letters = name.toUpperCase().replace(/[^A-Z ]/g, '');
  const words = letters.split(/\s+/).filter(Boolean);
  const flat = words.join('');
  const tries: string[] = [];
  if (words.length >= 3) tries.push(words.slice(0, 3).map((w) => w[0]).join(''));
  if (words.length === 2) tries.push(words[0].slice(0, 2) + words[1][0], words[0][0] + words[1].slice(0, 2));
  tries.push(flat.slice(0, 3));
  const cons = flat[0] + flat.slice(1).replace(/[AEIOU]/g, '');
  tries.push(cons.slice(0, 3));
  for (const t of tries) if (CODE.test(t) && !taken.has(t)) return t;
  const head = (flat[0] ?? 'X') + (flat[1] ?? 'X');
  for (let c = 65; c <= 90; c++) {
    const t = head + String.fromCharCode(c);
    if (!taken.has(t)) return t;
  }
  throw new CatalogueError('Type a 3-letter code for this category.');
}

export async function createCategory(actor: Actor, input: { parentId: number | null; name: string; code?: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'category.manage');
  const name = input.name.trim();
  if (!name) throw new CatalogueError('Type a name for the category.');
  if (name.length > 120) throw new CatalogueError('Keep the name under 120 characters.');
  return withOrg(async (tx) => {
    let parent: typeof categories.$inferSelect | undefined;
    if (input.parentId) {
      [parent] = await tx.select().from(categories).where(eq(categories.id, input.parentId));
      if (!parent) throw new CatalogueError('Unknown category.');
      if (parent.depth >= 3) throw new CatalogueError('Categories go three levels deep at most.');
      const [held] = await tx.select({ id: products.id }).from(products).where(eq(products.categoryId, parent.id)).limit(1);
      if (held) throw new CatalogueError(`${parent.nameEn} holds products. Move them to another category first, then add sub-categories.`);
    }
    const siblings = await tx.select().from(categories).where(input.parentId ? eq(categories.parentId, input.parentId) : sql`${categories.parentId} is null`);
    if (siblings.some((s) => s.nameEn.toLowerCase() === name.toLowerCase())) throw new CatalogueError(`There is already a category called ${name} here.`);
    const taken = new Set(siblings.map((s) => s.code));
    const code = input.code?.trim() ? input.code.trim().toUpperCase() : suggestCode(name, taken);
    if (!CODE.test(code)) throw new CatalogueError('The code is 3 letters, A to Z.');
    if (taken.has(code)) throw new CatalogueError(`The code ${code} is already used here. Choose another.`);
    const path = parent ? `${parent.path}-${code}` : code;
    const position = siblings.reduce((m, s) => Math.max(m, s.position), -1) + 1;
    const [res] = await tx.insert(categories).values({
      organisationId: actor.organisationId, parentId: parent?.id ?? null, code, path, depth: (parent?.depth ?? 0) + 1, nameEn: name, position,
      active: true, stockTracked: parent?.stockTracked ?? true, expiryRequired: parent?.expiryRequired ?? false,
    }).returning();
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'category.create', actorStaffId: actor.staffId, entityType: 'category', entityId: res.id, after: { path, name }, ip: ctx.ip });
    return { id: res.id, path };
  }, actor.organisationId);
}

export async function updateCategory(actor: Actor, id: number, input: { name: string; active: boolean; stockTracked: boolean; expiryRequired: boolean }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'category.manage');
  const name = input.name.trim();
  if (!name) throw new CatalogueError('Type a name for the category.');
  if (name.length > 120) throw new CatalogueError('Keep the name under 120 characters.');
  return withOrg(async (tx) => {
    const [cat] = await tx.select().from(categories).where(eq(categories.id, id));
    if (!cat) throw new CatalogueError('Unknown category.');
    const siblings = await tx.select().from(categories).where(cat.parentId ? eq(categories.parentId, cat.parentId) : sql`${categories.parentId} is null`);
    if (siblings.some((s) => s.id !== id && s.nameEn.toLowerCase() === name.toLowerCase())) throw new CatalogueError(`There is already a category called ${name} here.`);
    const after = { nameEn: name, active: input.active, stockTracked: input.stockTracked, expiryRequired: input.expiryRequired };
    await tx.update(categories).set(after).where(eq(categories.id, id));
    // Stock tracking follows the category for every product in it and below it (services aren't counted)
    if (cat.stockTracked !== input.stockTracked) {
      await tx.execute(sql`update stock_items si set tracked = ${input.stockTracked}
        from variants v join products p on p.id = v.product_id join categories c on c.id = p.category_id
        where v.id = si.variant_id and c.organisation_id = ${actor.organisationId} and (c.path = ${cat.path} or c.path like ${`${cat.path}-%`})`);
      await tx.update(categories).set({ stockTracked: input.stockTracked }).where(and(eq(categories.organisationId, actor.organisationId), sql`${categories.path} like ${`${cat.path}-%`}`));
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'category.update', actorStaffId: actor.staffId, entityType: 'category', entityId: id,
      before: { nameEn: cat.nameEn, active: cat.active, stockTracked: cat.stockTracked, expiryRequired: cat.expiryRequired }, after, ip: ctx.ip });
    return cat.path;
  }, actor.organisationId);
}

/** Why a category can't be removed, or null when it can. */
export async function categoryInUse(orgId: number, id: number): Promise<string | null> {
  return withOrg(async (tx) => {
    const [kid] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.parentId, id)).limit(1);
    if (kid) return 'It has sub-categories. Remove or move those first.';
    const [prod] = await tx.select({ id: products.id }).from(products).where(eq(products.categoryId, id)).limit(1);
    if (prod) return 'It holds products. Move them to another category first.';
    const [sold] = rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from sales_daily where organisation_id = ${orgId} and category_id = ${id}`));
    if (Number(sold?.n) > 0) return 'It has sales history. Close it instead, so reports keep its name.';
    const [promo] = rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from promotions where organisation_id = ${orgId} and coalesce(scope -> 'categoryIds', '[]'::jsonb) @> ${JSON.stringify([id])}::jsonb`));
    if (Number(promo?.n) > 0) return 'A discount uses it. Take it out of the discount first.';
    return null;
  }, orgId);
}

export async function deleteCategory(actor: Actor, id: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'category.manage');
  const why = await categoryInUse(actor.organisationId, id);
  if (why) throw new CatalogueError(why);
  return withOrg(async (tx) => {
    const [cat] = await tx.select().from(categories).where(eq(categories.id, id));
    if (!cat) throw new CatalogueError('Unknown category.');
    await tx.delete(categoryAttributes).where(eq(categoryAttributes.categoryId, id));
    await tx.delete(categories).where(eq(categories.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'category.delete', actorStaffId: actor.staffId, entityType: 'category', entityId: id, before: { path: cat.path, name: cat.nameEn }, ip: ctx.ip });
    return cat;
  }, actor.organisationId);
}
