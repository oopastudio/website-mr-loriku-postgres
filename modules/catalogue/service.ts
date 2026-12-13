// Catalogue rules (spec section 2): one lowest-level category per product, moves logged and SKUs kept,
// barcodes unique, services never stock-tracked.

import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { catalogChanged } from '@/lib/catalog-changes';
import { can, requirePermission, type Actor } from '@/lib/permissions';
import { stockItems } from '@/modules/inventory/schema';
import { categories, productOptions, products, variants } from './schema';

export class CatalogueError extends Error {
  readonly status = 400;
}

/** An open, lowest-level category: the only kind a product can sit in. */
async function openLeaf(tx: Tx, categoryId: number) {
  const [cat] = await tx.select().from(categories).where(eq(categories.id, categoryId));
  if (!cat) throw new CatalogueError('Unknown category.');
  if (!cat.active) throw new CatalogueError(`${cat.nameEn} (${cat.path}) is closed. Choose an open category.`);
  const [child] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.parentId, categoryId)).limit(1);
  if (child) throw new CatalogueError('Choose the most specific category (one with no sub-categories).');
  return cat;
}

/** Moves products to a category. The category must be a leaf (no children). */
export async function setProductCategory(actor: Actor, productIds: number[], categoryId: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  if (!productIds.length) return 0;
  return withOrg(async (tx) => {
    const cat = await openLeaf(tx, categoryId);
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
  const code = cleanBarcode(barcode);
  return withOrg(async (tx) => {
    await barcodeFree(tx, code, variantId);
    const [before] = await tx.select({ barcode: variants.barcode }).from(variants).where(eq(variants.id, variantId));
    await tx.update(variants).set({ barcode: code }).where(eq(variants.id, variantId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'product.barcode_change', actorStaffId: actor.staffId, entityType: 'variant', entityId: variantId, before, after: { barcode: code }, ip: ctx.ip });
  }, actor.organisationId);
}

// ---- Product create, edit, price and archive (29 Nov test, M2) ----
// product.edit (Owner, Manager) creates products and edits their details, SKUs and barcodes; product.price.edit
// (Owner) sets prices. A product goes on sale ("active") only when every variant has a price, so a Manager
// creates it as a draft and the Owner prices it and puts it on sale. Every change is in the audit log.

const MAX_PRICE_CENTS = 10_000_000; // $100,000

function cleanBarcode(barcode: string | null | undefined) {
  const code = (barcode ?? '').trim() || null;
  if (code && !/^[A-Za-z0-9\-. ]{4,64}$/.test(code)) throw new CatalogueError('Barcodes use letters, numbers and hyphens (4–64 characters).');
  return code;
}

async function barcodeFree(tx: Tx, code: string | null, variantId?: number) {
  if (!code) return;
  const [dupe] = await tx.select({ id: variants.id }).from(variants).where(and(sql`lower(${variants.barcode}) = lower(${code})`, variantId ? ne(variants.id, variantId) : undefined));
  if (dupe) throw new CatalogueError('Another variant already uses that barcode.');
}

function cleanSku(sku: string | null | undefined) {
  const s = (sku ?? '').trim() || null;
  if (s && !/^[A-Za-z0-9\-_./]{1,64}$/.test(s)) throw new CatalogueError('SKUs use letters, numbers, hyphens, dots and slashes (up to 64 characters, no spaces).');
  return s;
}

async function skuFree(tx: Tx, sku: string | null, variantId?: number) {
  if (!sku) return;
  const [dupe] = await tx.select({ id: variants.id }).from(variants).where(and(sql`lower(${variants.sku}) = lower(${sku})`, variantId ? ne(variants.id, variantId) : undefined)).limit(1);
  if (dupe) throw new CatalogueError(`Another variant already uses SKU ${sku}.`);
}

/** "12.50", "$12.5" or "12" as cents; blank is no price (null). */
export function parsePrice(text: string | null | undefined): number | null {
  const t = (text ?? '').trim().replace(/^\$/, '').replace(/,/g, '');
  if (!t) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new CatalogueError(`“${text}” isn’t a price. Type dollars and cents, like 12.50.`);
  const cents = Math.round(Number(t) * 100);
  if (cents > MAX_PRICE_CENTS) throw new CatalogueError('Prices go up to $100,000.');
  return cents;
}

const dollars = (cents: number | null) => ((cents ?? 0) / 100).toFixed(2);

const cleanTitle = (title: string | null | undefined, what = 'The product') => {
  const t = (title ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new CatalogueError(`${what} needs a name.`);
  if (t.length > 255) throw new CatalogueError(`${what}’s name is too long (255 characters at most).`);
  return t;
};

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Staff type the description as plain text; it is stored as paragraphs. Never raw HTML from the form. */
export const descriptionHtml = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n');
/** The stored HTML as plain text for the edit box. */
export const descriptionText = (html: string) => html
  .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d)>/gi, '\n\n').replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const slug = (title: string) => title.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 200) || 'product';

async function freeHandle(tx: Tx, title: string) {
  const base = slug(title);
  const taken = new Set((await tx.select({ h: products.handle }).from(products).where(sql`${products.handle} = ${base} or ${products.handle} like ${`${base}-%`}`)).map((r) => r.h));
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
}

/** Product and variant ids are the Shopify ids for imported items; new ones continue above the highest. */
async function nextIds(tx: Tx, table: 'products' | 'variants', n: number) {
  // Postgres can't lock rows for an aggregate: lock the table against other inserts until this transaction ends
  await tx.execute(sql`lock table ${sql.raw(table)} in share row exclusive mode`);
  const [row] = rowsOf<{ next: number | string }>(await tx.execute(sql`select coalesce(max(id), 0) + 1 as next from ${sql.raw(table)}`));
  const first = Number(row.next);
  return Array.from({ length: n }, (_, i) => first + i);
}

export type NewVariant = { title?: string; sku?: string; barcode?: string; priceCents?: number | null };
export type NewProduct = {
  title: string; description?: string; vendor?: string; categoryId: number; status: 'active' | 'draft';
  /** A service (fitting, printing labour): never stock-tracked. Products in a services category are services anyway. */
  service?: boolean;
  optionName?: string;
  variants: NewVariant[];
};

function checkPrices(actor: Actor, prices: (number | null | undefined)[]) {
  if (prices.some((p) => p != null) && !can(actor, 'product.price.edit')) throw new CatalogueError('Only the Owner sets prices. Leave the price blank and save it as a draft; the Owner prices it.');
}
const onSaleCheck = (prices: (number | null | undefined)[]) => {
  if (prices.some((p) => !p)) throw new CatalogueError('A product goes on sale only when every variant has a price. Save it as a draft, or add the prices.');
};

/** Creates a product with its variants and their stock items. Returns the new product id. */
export async function createProduct(actor: Actor, input: NewProduct, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  const title = cleanTitle(input.title);
  const rows = input.variants.filter((v) => v.title?.trim() || v.sku?.trim() || v.barcode?.trim() || v.priceCents != null);
  if (!rows.length) throw new CatalogueError('Add at least one variant (a SKU or a price is enough for a single one).');
  if (rows.length > 100) throw new CatalogueError('A product can have up to 100 variants.');
  const single = rows.length === 1 && !rows[0].title?.trim();
  const vs = rows.map((v, i) => ({
    title: single ? 'Default Title' : cleanTitle(v.title, `Variant ${i + 1}`),
    sku: cleanSku(v.sku), barcode: cleanBarcode(v.barcode), priceCents: v.priceCents ?? null,
  }));
  const dupeTitle = vs.find((v, i) => vs.findIndex((w) => w.title.toLowerCase() === v.title.toLowerCase()) !== i);
  if (dupeTitle) throw new CatalogueError(`Two variants are both called “${dupeTitle.title}”. Give each its own name.`);
  for (const k of ['sku', 'barcode'] as const) {
    const dupe = vs.find((v, i) => v[k] && vs.findIndex((w) => w[k] === v[k]) !== i);
    if (dupe) throw new CatalogueError(k === 'sku' ? `Two variants both use SKU ${dupe.sku}.` : 'Two variants use the same barcode.');
  }
  checkPrices(actor, vs.map((v) => v.priceCents));
  if (input.status === 'active') onSaleCheck(vs.map((v) => v.priceCents));
  const optionName = single ? 'Title' : (input.optionName ?? '').trim().slice(0, 60) || 'Option';

  const result = await withOrg(async (tx) => {
    const cat = await openLeaf(tx, input.categoryId);
    for (const v of vs) { await skuFree(tx, v.sku); await barcodeFree(tx, v.barcode); }
    const [id] = await nextIds(tx, 'products', 1);
    const variantIds = await nextIds(tx, 'variants', vs.length);
    const now = new Date();
    const handle = await freeHandle(tx, title);
    await tx.insert(products).values({
      id, organisationId: actor.organisationId, handle, title, bodyHtml: descriptionHtml(input.description ?? ''), vendor: (input.vendor ?? '').trim().slice(0, 255) || 'Mr. Loriku',
      productType: '', tags: [], status: input.status, categoryId: cat.id, publishedAt: input.status === 'active' ? now : null, createdAt: now, updatedAt: now,
    });
    await tx.insert(productOptions).values({ organisationId: actor.organisationId, productId: id, position: 1, name: optionName, values: vs.map((v) => v.title) });
    await tx.insert(variants).values(vs.map((v, i) => ({
      id: variantIds[i], organisationId: actor.organisationId, productId: id, position: i + 1, title: v.title, option1: v.title, sku: v.sku, barcode: v.barcode,
      price: dollars(v.priceCents), priceCents: v.priceCents, requiresShipping: !input.service,
    })));
    const tracked = cat.stockTracked && !input.service;
    await tx.insert(stockItems).values(variantIds.map((variantId) => ({ organisationId: actor.organisationId, variantId, tracked })));
    await writeAudit(tx, {
      organisationId: actor.organisationId, action: 'product.create', actorStaffId: actor.staffId, entityType: 'product', entityId: id, ip: ctx.ip,
      after: { title, handle, status: input.status, categoryId: cat.id, path: cat.path, tracked, variants: vs.map((v, i) => ({ id: variantIds[i], ...v })) },
    });
    return id;
  }, actor.organisationId);
  catalogChanged(); // the shop shows it on its next page (lib/catalog-sync.ts)
  return result;
}

/** Name, description and vendor. A description left as it was keeps its original formatting. */
export async function updateProductDetails(actor: Actor, productId: number, input: { title: string; vendor?: string; description?: string | null }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  const title = cleanTitle(input.title);
  const result = await withOrg(async (tx) => {
    const [p] = await tx.select({ title: products.title, vendor: products.vendor, bodyHtml: products.bodyHtml }).from(products).where(eq(products.id, productId));
    if (!p) throw new CatalogueError('That product no longer exists.');
    const next = { title, vendor: input.vendor == null ? p.vendor : input.vendor.trim().slice(0, 255), bodyHtml: input.description == null ? p.bodyHtml : descriptionHtml(input.description) };
    const changed = (Object.keys(next) as (keyof typeof next)[]).filter((k) => next[k] !== p[k]);
    if (!changed.length) return 0;
    await tx.update(products).set({ ...next, updatedAt: new Date() }).where(eq(products.id, productId));
    await writeAudit(tx, {
      organisationId: actor.organisationId, action: 'product.update', actorStaffId: actor.staffId, entityType: 'product', entityId: productId, ip: ctx.ip,
      before: Object.fromEntries(changed.map((k) => [k, p[k]])), after: Object.fromEntries(changed.map((k) => [k, next[k]])),
    });
    return changed.length;
  }, actor.organisationId);
  catalogChanged(); // the shop shows it on its next page (lib/catalog-sync.ts)
  return result;
}

/**
 * One variant's name, SKU, barcode and price. Fields left undefined are not changed. A price change needs
 * product.price.edit and is audited on its own (product.price_change) with the old and new price.
 */
export async function updateVariant(actor: Actor, variantId: number, input: { title?: string; sku?: string | null; barcode?: string | null; priceCents?: number | null }, ctx: { ip?: string | null } = {}) {
  const pricing = input.priceCents !== undefined;
  const details = input.title !== undefined || input.sku !== undefined || input.barcode !== undefined;
  if (pricing) requirePermission(actor, 'product.price.edit');
  if (details || !pricing) requirePermission(actor, 'product.edit');
  const result = await withOrg(async (tx) => {
    const [v] = await tx.select({ productId: variants.productId, title: variants.title, sku: variants.sku, barcode: variants.barcode, priceCents: variants.priceCents, price: variants.price, status: products.status })
      .from(variants).innerJoin(products, eq(products.id, variants.productId)).where(eq(variants.id, variantId));
    if (!v) throw new CatalogueError('That variant no longer exists.');
    const set: Partial<typeof variants.$inferInsert> = {};
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const note = (k: 'title' | 'sku' | 'barcode', val: string | null) => { if (val !== v[k]) { set[k] = val as never; before[k] = v[k]; after[k] = val; } };
    if (input.title !== undefined && v.title !== 'Default Title') {
      const t = cleanTitle(input.title, 'The variant');
      const [same] = await tx.select({ id: variants.id }).from(variants).where(and(eq(variants.productId, v.productId), ne(variants.id, variantId), sql`lower(${variants.title}) = ${t.toLowerCase()}`)).limit(1);
      if (same) throw new CatalogueError(`This product already has a variant called “${t}”.`);
      note('title', t);
      if (set.title) set.option1 = t;
    }
    if (input.sku !== undefined) { const sku = cleanSku(input.sku); if (sku !== v.sku) await skuFree(tx, sku, variantId); note('sku', sku); }
    if (input.barcode !== undefined) { const code = cleanBarcode(input.barcode); if (code !== v.barcode) await barcodeFree(tx, code, variantId); note('barcode', code); }
    const priceChanged = pricing && (input.priceCents ?? 0) !== (v.priceCents ?? 0); // blank and $0 both mean no price
    if (priceChanged && v.status === 'active' && !input.priceCents) throw new CatalogueError('A product on sale needs a price on every variant. Archive it or set it to draft first.');
    if (Object.keys(set).length) {
      await tx.update(variants).set(set).where(eq(variants.id, variantId));
      if (set.title) await renameOptionValue(tx, v.productId);
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'product.variant_update', actorStaffId: actor.staffId, entityType: 'variant', entityId: variantId, before, after, ip: ctx.ip });
    }
    if (priceChanged) {
      const cents = input.priceCents ?? null;
      await tx.update(variants).set({ priceCents: cents, price: dollars(cents) }).where(eq(variants.id, variantId));
      await writeAudit(tx, {
        organisationId: actor.organisationId, action: 'product.price_change', actorStaffId: actor.staffId, entityType: 'variant', entityId: variantId, ip: ctx.ip,
        before: { priceCents: v.priceCents, price: v.price }, after: { priceCents: cents, price: dollars(cents) },
      });
    }
    await tx.update(products).set({ updatedAt: new Date() }).where(eq(products.id, v.productId));
    return Object.keys(set).length + (priceChanged ? 1 : 0);
  }, actor.organisationId);
  catalogChanged(); // the shop shows it on its next page (lib/catalog-sync.ts)
  return result;
}

/** Keeps the product's first option listing its variants' names after a rename or a new variant. */
async function renameOptionValue(tx: Tx, productId: number) {
  const names = (await tx.select({ t: variants.option1 }).from(variants).where(eq(variants.productId, productId)).orderBy(asc(variants.position))).map((r) => r.t).filter((t): t is string => !!t);
  await tx.update(productOptions).set({ values: [...new Set(names)] }).where(and(eq(productOptions.productId, productId), eq(productOptions.position, 1)));
}

/** Adds a variant to an existing product (with its stock item). */
export async function addVariant(actor: Actor, productId: number, input: NewVariant, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  checkPrices(actor, [input.priceCents]);
  const title = cleanTitle(input.title, 'The new variant');
  const sku = cleanSku(input.sku);
  const barcode = cleanBarcode(input.barcode);
  const result = await withOrg(async (tx) => {
    const [p] = await tx.select({ status: products.status, tracked: sql<number | null>`(select si.tracked from stock_items si join variants v on v.id = si.variant_id where v.product_id = ${productId} limit 1)` }).from(products).where(eq(products.id, productId));
    if (!p) throw new CatalogueError('That product no longer exists.');
    if (p.status === 'active') onSaleCheck([input.priceCents]);
    const existing = await tx.select({ id: variants.id, title: variants.title, position: variants.position }).from(variants).where(eq(variants.productId, productId));
    if (existing.some((v) => v.title.toLowerCase() === title.toLowerCase())) throw new CatalogueError(`This product already has a variant called “${title}”.`);
    if (existing.length === 1 && existing[0].title === 'Default Title') throw new CatalogueError('This product was set up as a single item without variants, so no variant can be added. Create a new product with its variants instead.');
    await skuFree(tx, sku);
    await barcodeFree(tx, barcode);
    const [id] = await nextIds(tx, 'variants', 1);
    const cents = input.priceCents ?? null;
    await tx.insert(variants).values({ id, organisationId: actor.organisationId, productId, position: Math.max(0, ...existing.map((v) => v.position)) + 1, title, option1: title, sku, barcode, price: dollars(cents), priceCents: cents });
    await tx.insert(stockItems).values({ organisationId: actor.organisationId, variantId: id, tracked: p.tracked == null ? true : !!Number(p.tracked) });
    await renameOptionValue(tx, productId);
    await tx.update(products).set({ updatedAt: new Date() }).where(eq(products.id, productId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'product.variant_add', actorStaffId: actor.staffId, entityType: 'product', entityId: productId, after: { variantId: id, title, sku, barcode, priceCents: cents }, ip: ctx.ip });
    return id;
  }, actor.organisationId);
  catalogChanged(); // the shop shows it on its next page (lib/catalog-sync.ts)
  return result;
}

/** On sale (active), draft, or archived. Archiving hides it from the shop and the till; nothing is deleted. */
export async function setProductStatus(actor: Actor, productId: number, status: 'active' | 'draft' | 'archived', ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'product.edit');
  if (!['active', 'draft', 'archived'].includes(status)) throw new CatalogueError('Unknown status.');
  const result = await withOrg(async (tx) => {
    const [p] = await tx.select({ status: products.status, publishedAt: products.publishedAt, categoryId: products.categoryId }).from(products).where(eq(products.id, productId));
    if (!p) throw new CatalogueError('That product no longer exists.');
    if (p.status === status) return false;
    if (status === 'active') {
      if (!p.categoryId) throw new CatalogueError('Choose a category before putting it on sale.');
      onSaleCheck((await tx.select({ c: variants.priceCents }).from(variants).where(eq(variants.productId, productId))).map((r) => r.c));
    }
    await tx.update(products).set({ status, updatedAt: new Date(), ...(status === 'active' && !p.publishedAt ? { publishedAt: new Date() } : {}) }).where(eq(products.id, productId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: status === 'archived' ? 'product.archive' : p.status === 'archived' ? 'product.unarchive' : 'product.status_change', actorStaffId: actor.staffId, entityType: 'product', entityId: productId, before: { status: p.status }, after: { status }, ip: ctx.ip });
    return true;
  }, actor.organisationId);
  catalogChanged(); // the shop shows it on its next page (lib/catalog-sync.ts)
  return result;
}
