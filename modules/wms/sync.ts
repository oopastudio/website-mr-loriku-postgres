// Linking stock items to SKUs in the Branditall warehouse (WMS), phase 1.
//
//   skuProblem     why an item can't be stocked at the warehouse yet: its variant SKU is empty, shared with another
//                  variant (case and spaces ignored) or not a valid WMS code. setSupplierItem refuses the link then.
//   queueSkuSync   marks the item's link pending and writes a wms.sku.sync outbox message, in the caller's transaction
//   syncSku        the worker's handler: POST /api/v1/skus (code = variant SKU, externalId = stock item id), then
//                  PUT /api/v1/listings on channel ML-TOKO with externalSku = stock item id. A SKU made by hand in the
//                  WMS (skuManagedLocally) is linked as it is, never overwritten. A request the WMS refuses (4xx)
//                  marks the link error with the reason; network trouble and 5xx throw, so the outbox retries.

import { and, asc, eq, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { sha256 } from '@/lib/crypto';
import { enqueue, type OutboxMessage } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { settings } from '@/modules/platform/schema';
import { supplierItems, suppliers } from '@/modules/purchasing/schema';
import { isWmsCode, wmsConfig } from './config';
import { putListings, upsertSku, WmsError, type Fetch, type WmsClient, type WmsSkuBody } from './client';
import { wmsSkuLinks, type WmsLinkStatus } from './schema';

export class WmsLinkError extends Error {
  readonly status = 400;
}

export const SKU_SYNC_TOPIC = 'wms.sku.sync';

type ItemRow = { stock_item_id: number; variant_id: number; sku: string | null; barcode: string | null; grams: number; variant: string; product: string; category_path: string | null };

async function itemRow(tx: Tx, stockItemId: number): Promise<ItemRow | null> {
  const [r] = rowsOf<ItemRow>(await tx.execute(sql`
    select si.id as stock_item_id, v.id as variant_id, v.sku, v.barcode, v.grams, v.title as variant, p.title as product, c.path as category_path
    from stock_items si join variants v on v.id = si.variant_id join products p on p.id = v.product_id left join categories c on c.id = p.category_id
    where si.id = ${stockItemId}`));
  return r ? { ...r, stock_item_id: Number(r.stock_item_id), variant_id: Number(r.variant_id), grams: Number(r.grams) } : null;
}

/** The item's SKU as the WMS code, or why it can't be one. */
export async function skuProblem(tx: Tx, stockItemId: number): Promise<{ sku: string; error: null } | { sku: string | null; error: string }> {
  const item = await itemRow(tx, stockItemId);
  if (!item) return { sku: null, error: 'Item not found.' };
  const sku = item.sku?.trim() ?? '';
  const name = item.variant && item.variant !== 'Default Title' ? `${item.product} (${item.variant})` : item.product;
  if (!sku) return { sku: null, error: `${name} has no SKU. Give the variant a SKU of its own before it is stocked at the warehouse.` };
  if (!isWmsCode(sku)) return { sku, error: `The SKU “${sku}” of ${name} can’t be a warehouse code: use letters, digits and . _ - / only (at most 64, starting with a letter or digit).` };
  const [dup] = rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from variants where lower(trim(sku)) = lower(${sku}) and id <> ${item.variant_id}`));
  if (Number(dup?.n ?? 0) > 0) return { sku, error: `The SKU “${sku}” of ${name} is also used by ${Number(dup.n) === 1 ? 'another variant' : `${dup.n} other variants`}. Each item stocked at the warehouse needs a SKU of its own.` };
  return { sku, error: null };
}

/** Marks the link pending and queues the sync, unless it is already linked under the same code. Returns whether it queued. */
export async function queueSkuSync(tx: Tx, organisationId: number, stockItemId: number, sku: string, opts: { force?: boolean } = {}) {
  const [link] = await tx.select().from(wmsSkuLinks).where(eq(wmsSkuLinks.stockItemId, stockItemId));
  if (link && !opts.force && link.status === 'linked' && link.wmsSkuCode === sku) return false;
  const values = { wmsSkuCode: sku, status: 'pending' as WmsLinkStatus, lastError: null, updatedAt: new Date() };
  await tx.insert(wmsSkuLinks).values({ organisationId, stockItemId, ...values }).onConflictDoUpdate({ target: wmsSkuLinks.stockItemId, set: values });
  await enqueue(tx, organisationId, SKU_SYNC_TOPIC, { stockItemId });
  return true;
}

// ---- Category codes ----

/** Pairs from the wms_category_map setting: our category path (or *) = the WMS category code. */
export function parseCategoryMap(value: unknown): Map<string, string> {
  const map = new Map<string, string>();
  for (const pair of Array.isArray(value) ? value : []) {
    const [k, v] = String(pair).split('=').map((x) => x.trim());
    if (k && v) map.set(k.toUpperCase(), v);
  }
  return map;
}

/** The WMS category for a category path: the longest mapped path it sits under, else *, else null. */
export function wmsCategoryFor(path: string | null, map: Map<string, string>): string | null {
  const parts = (path ?? '').toUpperCase().split('-').filter(Boolean);
  for (let n = parts.length; n > 0; n--) {
    const hit = map.get(parts.slice(0, n).join('-'));
    if (hit) return hit;
  }
  return map.get('*') ?? null;
}

/** What is sent to POST /api/v1/skus for an item. */
export function skuBody(item: Pick<ItemRow, 'stock_item_id' | 'product' | 'variant' | 'barcode' | 'grams'>, code: string, categoryCode: string): WmsSkuBody {
  const variant = item.variant?.trim();
  const name = variant && variant !== 'Default Title' ? `${item.product.trim()} - ${variant}` : item.product.trim();
  const barcode = item.barcode?.trim();
  return {
    code,
    externalId: String(item.stock_item_id),
    name: name.slice(0, 200),
    categoryCode,
    ...(item.grams > 0 ? { weightKg: Math.round(item.grams) / 1000 } : {}),
    ...(barcode ? { barcodes: [{ barcode: barcode.slice(0, 64), isPrimary: true }] } : {}),
  };
}

// ---- The outbox handler ----

const fail = (m: string): never => { throw new WmsLinkError(m); };

/** wms.sku.sync: creates the SKU in the WMS and lists it on the shop's channel. */
export async function syncSku(msg: Pick<OutboxMessage, 'organisationId' | 'payload'>, f: Fetch = fetch, opts: { sleep?: (ms: number) => Promise<void> } = {}) {
  const { stockItemId } = msg.payload as { stockItemId: number };
  const org = msg.organisationId;
  const record = async (status: WmsLinkStatus, set: { lastError: string | null; wmsSkuCode?: string; synced?: boolean }): Promise<void> => {
    await withOrg((tx) => tx.update(wmsSkuLinks).set({
      status, lastError: set.lastError, updatedAt: new Date(),
      ...(set.wmsSkuCode ? { wmsSkuCode: set.wmsSkuCode } : {}),
      ...(set.synced ? { lastSyncedAt: new Date() } : {}),
    }).where(eq(wmsSkuLinks.stockItemId, stockItemId)), org);
  };

  const found = await withOrg(async (tx) => {
    const [link] = await tx.select().from(wmsSkuLinks).where(eq(wmsSkuLinks.stockItemId, stockItemId));
    if (!link || link.status === 'linked') return null; // already done (a repeated message), or no longer linked
    const item = await itemRow(tx, stockItemId);
    const problem = await skuProblem(tx, stockItemId);
    const [map] = await tx.select({ value: settings.value }).from(settings).where(and(eq(settings.organisationId, org), eq(settings.key, 'wms_category_map')));
    return { item, problem, categories: parseCategoryMap(map?.value) };
  }, org);
  if (!found) return;
  const { item, problem, categories } = found;
  if (problem.error !== null || !item) return record('error', { lastError: problem.error ?? 'Item not found.' });
  const code = problem.sku;
  const categoryCode = wmsCategoryFor(item.category_path, categories);
  if (!categoryCode) return record('error', { lastError: `No warehouse category for ${item.category_path ? `category ${item.category_path}` : 'items without a category'}. Add it to “Warehouse (WMS): category codes” in Settings, then sync again.`, wmsSkuCode: code });
  const config = wmsConfig();
  if (!config) return record('error', { lastError: 'The warehouse isn’t set up: WMS_API_URL and WMS_API_KEY are missing.', wmsSkuCode: code });

  const client: WmsClient = { config, fetch: f, sleep: opts.sleep };
  const body = skuBody(item, code, categoryCode);
  const step = async (run: () => Promise<unknown>, tolerate?: (e: WmsError) => boolean): Promise<boolean> => {
    try {
      await run();
      return true;
    } catch (e) {
      if (e instanceof WmsError && tolerate?.(e)) return true;
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof WmsError && e.rejected) {
        await record('error', { lastError: message, wmsSkuCode: code });
        return false;
      }
      await record('pending', { lastError: message, wmsSkuCode: code });
      throw e; // network trouble, rate limit or the WMS down: the outbox retries with backoff
    }
  };
  // The key changes with the body, so an edited item is sent again instead of replaying the old answer
  const key = `ml-sku-${stockItemId}-${sha256(JSON.stringify(body)).slice(0, 24)}`;
  if (!(await step(() => upsertSku(client, body, key), (e) => e.code === 'skuManagedLocally'))) return;
  if (!(await step(() => putListings(client, config.channel, [{ externalSku: String(stockItemId), sku: code }])))) return;
  await record('linked', { lastError: null, wmsSkuCode: code, synced: true });
}

// ---- Back office ----

/** Items stocked at the warehouse (supplier items of the WMS supplier) with their link, for the Settings page. */
export async function wmsLinkOverview(actor: Actor) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const rows = rowsOf<{ stock_item_id: number; product: string; variant: string; sku: string | null; category_path: string | null; status: string | null; wms_sku_code: string | null; last_synced_at: string | null; last_error: string | null }>(await tx.execute(sql`
      select si.id as stock_item_id, p.title as product, v.title as variant, v.sku, c.path as category_path,
             l.status, l.wms_sku_code, l.last_synced_at, l.last_error
      from supplier_items x join suppliers s on s.id = x.supplier_id and s.kind = 'wms'
      join stock_items si on si.id = x.stock_item_id join variants v on v.id = si.variant_id join products p on p.id = v.product_id
      left join categories c on c.id = p.category_id left join wms_sku_links l on l.stock_item_id = si.id
      where x.organisation_id = ${actor.organisationId}
      order by case coalesce(l.status, 'none') when 'error' then 0 when 'none' then 1 when 'pending' then 2 else 3 end, p.title, v.position`));
    const [sup] = await tx.select({ id: suppliers.id, code: suppliers.code, name: suppliers.name }).from(suppliers).where(and(eq(suppliers.organisationId, actor.organisationId), eq(suppliers.kind, 'wms'))).orderBy(asc(suppliers.id)).limit(1);
    return { supplier: sup ?? null, rows: rows.map((r) => ({ ...r, stock_item_id: Number(r.stock_item_id) })), configured: !!wmsConfig() };
  }, actor.organisationId);
}

/** Sync again: one item, or every item not linked yet. Refused (with the reason) while an item's SKU has a problem. */
export async function resyncSkus(actor: Actor, stockItemId: number | 'all', ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const ids = stockItemId === 'all'
      ? rowsOf<{ id: number }>(await tx.execute(sql`
          select x.stock_item_id as id from supplier_items x join suppliers s on s.id = x.supplier_id and s.kind = 'wms'
          left join wms_sku_links l on l.stock_item_id = x.stock_item_id
          where x.organisation_id = ${actor.organisationId} and coalesce(l.status, 'none') <> 'linked'`)).map((r) => Number(r.id))
      : [stockItemId];
    if (stockItemId !== 'all') {
      const [atWms] = await tx.select({ id: supplierItems.id }).from(supplierItems).innerJoin(suppliers, eq(suppliers.id, supplierItems.supplierId)).where(and(eq(supplierItems.stockItemId, stockItemId), eq(suppliers.kind, 'wms')));
      if (!atWms) fail('That item isn’t stocked at the warehouse.');
    }
    let queued = 0;
    const refused: string[] = [];
    for (const id of ids) {
      const p = await skuProblem(tx, id);
      if (p.error !== null) {
        refused.push(p.error);
        await tx.insert(wmsSkuLinks).values({ organisationId: actor.organisationId, stockItemId: id, wmsSkuCode: (p.sku ?? '').slice(0, 64), status: 'error', lastError: p.error })
          .onConflictDoUpdate({ target: wmsSkuLinks.stockItemId, set: { status: 'error', lastError: p.error, updatedAt: new Date() } });
        continue;
      }
      if (await queueSkuSync(tx, actor.organisationId, id, p.sku, { force: true })) queued++;
    }
    // The refusals are kept on the links (status error with the reason), so the caller reports them instead of throwing
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'wms.sku.resync', actorStaffId: actor.staffId, entityType: 'stock_item', entityId: stockItemId === 'all' ? null : stockItemId, after: { queued, refused: refused.length }, ip: ctx.ip });
    return { queued, refused };
  }, actor.organisationId);
}
