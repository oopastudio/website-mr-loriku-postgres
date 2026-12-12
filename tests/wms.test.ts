import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rowsOf, withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { accounts } from '@/modules/finance/journal';
import { stockItems } from '@/modules/inventory/schema';
import { settings } from '@/modules/platform/schema';
import { createBill, createRts, recordSupplierPayment, WMS_SUPPLIER_REFUSED } from '@/modules/purchasing/payables';
import { suppliers } from '@/modules/purchasing/schema';
import { setSupplierItem } from '@/modules/purchasing/service';
import { diliDay } from '@/modules/platform/fx';
import { putListings, upsertSku, wmsRequest, WmsError, type WmsClient } from '@/modules/wms/client';
import { wmsConfig } from '@/modules/wms/config';
import { wmsSkuLinks } from '@/modules/wms/schema';
import { ensureWmsSupplier } from '@/modules/wms/supplier';
import { parseCategoryMap, resyncSkus, skuBody, syncSku, wmsCategoryFor } from '@/modules/wms/sync';
import { ORG, seededActor, uid } from './helpers';

// Branditall warehouse link, phase 0-1: the WMS supplier refuses bills and payments, items stocked at the warehouse
// need a SKU of their own, and wms.sku.sync creates the SKU and the channel listing. The WMS is played by a fake fetch.

let owner: Actor, cashier: Actor;
let wmsSupplierId: number;
let categoryPath: string;
let savedMap: unknown;

type Call = { url: string; init: RequestInit };
const wms = {
  calls: [] as Call[],
  skuReply: (): Response => json(201, { data: { id: 'sku-1', code: 'X', created: true } }),
  listingReply: (): Response => json(200, { data: { created: 1, updated: 0 } }),
};
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  wms.calls.push({ url, init: init ?? {} });
  if (url.endsWith('/api/v1/skus')) return wms.skuReply();
  if (url.endsWith('/api/v1/listings')) return wms.listingReply();
  return json(404, { error: { code: 'not_found', message: 'Not found', requestId: 'r-404' } });
}) as typeof fetch;
const bodyOf = (c: Call) => JSON.parse(String(c.init.body));
const headersOf = (c: Call) => c.init.headers as Record<string, string>;
const noWait = async () => {};

/** A product with one variant and its stock item, in the test category. */
async function item(sku: string | null, opts: { barcode?: string; grams?: number; variant?: string } = {}) {
  return withOrg(async (tx) => {
    const id = 9_100_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
    const [cat] = rowsOf<{ id: number }>(await tx.execute(sql`select id from categories where path = ${categoryPath}`));
    const now = new Date();
    await tx.insert(products).values({ id, organisationId: ORG, handle: `wms-test-${uid()}`, title: `WMS test polo ${uid()}`, bodyHtml: '', tags: [], categoryId: Number(cat.id), createdAt: now, updatedAt: now });
    await tx.insert(variants).values({ id: id + 1, organisationId: ORG, productId: id, position: 1, title: opts.variant ?? 'Navy / L', sku, price: '12.50', priceCents: 1250, barcode: opts.barcode ?? null, grams: opts.grams ?? 0 });
    const [si] = await tx.insert(stockItems).values({ organisationId: ORG, variantId: id + 1 }).returning();
    return { stockItemId: si.id, variantId: id + 1, productId: id };
  }, ORG);
}
const link = (stockItemId: number) => withOrg(async (tx) => (await tx.select().from(wmsSkuLinks).where(eq(wmsSkuLinks.stockItemId, stockItemId)))[0], ORG);
const queued = (stockItemId: number) => withOrg(async (tx) => Number(rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from outbox where topic = 'wms.sku.sync' and (payload ->> 'stockItemId')::bigint = ${stockItemId}`))[0].n), ORG);
const sync = (stockItemId: number) => syncSku({ organisationId: ORG, payload: { stockItemId } }, fake, { sleep: noWait });
async function linked(sku = `WMS-T-${uid().toUpperCase()}`, opts: Parameters<typeof item>[1] = {}) {
  const it = await item(sku, opts);
  await setSupplierItem(owner, wmsSupplierId, { stockItemId: it.stockItemId });
  return { ...it, sku };
}

beforeAll(async () => {
  process.env.WMS_API_URL = 'https://wms.test/';
  process.env.WMS_API_KEY = 'test-key';
  delete process.env.WMS_WAREHOUSE;
  delete process.env.WMS_CHANNEL;
  [owner, cashier] = await Promise.all((['owner', 'cashier'] as const).map(seededActor));
  await withOrg(async (tx) => {
    await ensureWmsSupplier(tx, ORG);
    [{ id: wmsSupplierId }] = await tx.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.organisationId, ORG), eq(suppliers.code, 'SUP-WMS')));
    const [cat] = rowsOf<{ path: string }>(await tx.execute(sql`select path from categories where depth = 3 order by path limit 1`));
    categoryPath = cat.path;
    const [s] = await tx.select().from(settings).where(and(eq(settings.organisationId, ORG), eq(settings.key, 'wms_category_map')));
    savedMap = s?.value;
    const value = [`${categoryPath.split('-').slice(0, 2).join('-')}=TST`, '*=GEN'];
    await tx.insert(settings).values({ organisationId: ORG, key: 'wms_category_map', value }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value } });
  }, ORG);
});

afterAll(async () => {
  // Leave nothing for other tests' outbox runs to pick up
  await withOrg(async (tx) => {
    await tx.execute(sql`update outbox set status = 'dead', last_error = 'wms test' where topic = 'wms.sku.sync' and status = 'pending'`);
    await tx.update(settings).set({ value: (savedMap ?? []) as object }).where(and(eq(settings.organisationId, ORG), eq(settings.key, 'wms_category_map')));
  }, ORG);
  delete process.env.WMS_API_URL;
  delete process.env.WMS_API_KEY;
});

describe('step 0', () => {
  it('reads the WMS settings from the environment, with the warehouse and channel defaults', () => {
    expect(wmsConfig({})).toBeNull();
    expect(wmsConfig({ WMS_API_URL: 'https://w/', WMS_API_KEY: 'k' })).toEqual({ apiUrl: 'https://w', apiKey: 'k', webhookSecret: null, warehouse: 'BRD-DIL', channel: 'ML-TOKO' });
    expect(wmsConfig({ WMS_API_URL: 'https://w', WMS_API_KEY: 'k', WMS_WAREHOUSE: 'X', WMS_CHANNEL: 'Y', WMS_WEBHOOK_SECRET: 's' })).toMatchObject({ warehouse: 'X', channel: 'Y', webhookSecret: 's' });
  });

  it('adds the in-transit and transit-loss accounts without changing the others', async () => {
    const acc = await withOrg((tx) => accounts(tx), ORG);
    expect(acc).toMatchObject({ in_transit: '1310', transit_loss: '5900', grni: '2050', cash: '1000', bank: '1010', inventory: '1200' });
  });

  it('the seed makes one SUP-WMS supplier of kind wms, in USD', async () => {
    await withOrg((tx) => ensureWmsSupplier(tx, ORG), ORG); // again: still one
    const rows = await withOrg((tx) => tx.select().from(suppliers).where(and(eq(suppliers.organisationId, ORG), eq(suppliers.code, 'SUP-WMS'))), ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'wms', defaultCurrency: 'USD', name: 'Gudang Branditall (WMS)' });
  });

  it('refuses bills, payments and returns to supplier for the warehouse', async () => {
    await expect(createBill(owner, { supplierId: wmsSupplierId, supplierRef: `W-${uid()}`, billDate: diliDay(), lines: [{ quantity: 1, unitCost: 100 }] })).rejects.toThrow(WMS_SUPPLIER_REFUSED.bill);
    await expect(recordSupplierPayment(owner, { supplierId: wmsSupplierId, paidOn: diliDay(), currency: 'USD', amount: 100, usdCents: 100, allocations: [{ billId: 1, amount: 100 }] })).rejects.toThrow(WMS_SUPPLIER_REFUSED.payment);
    const [shop] = rowsOf<{ id: number }>(await withOrg((tx) => tx.execute(sql`select id from locations order by id limit 1`), ORG));
    await expect(createRts(owner, { supplierId: wmsSupplierId, locationId: Number(shop.id), reason: 'faulty', lines: [{ lotId: 1, quantity: 1 }] })).rejects.toThrow(WMS_SUPPLIER_REFUSED.rts);
  });
});

describe('client', () => {
  const client = (f: typeof fetch, sleep: (ms: number) => Promise<void> = noWait): WmsClient => ({ config: { apiUrl: 'https://wms.test', apiKey: 'k-1', webhookSecret: null, warehouse: 'BRD-DIL', channel: 'ML-TOKO' }, fetch: f, sleep });

  it('sends the key as a bearer token and the idempotency key, and returns data', async () => {
    wms.calls = [];
    wms.skuReply = () => json(201, { data: { id: 'sku-9', code: 'ABC-1', created: true } });
    const out = await upsertSku(client(fake), { code: 'ABC-1', externalId: '1', name: 'A', categoryCode: 'GEN' }, 'ml-sku-1-abc');
    expect(out).toEqual({ id: 'sku-9', code: 'ABC-1', created: true });
    expect(wms.calls[0].url).toBe('https://wms.test/api/v1/skus');
    expect(wms.calls[0].init.method).toBe('POST');
    expect(headersOf(wms.calls[0])).toMatchObject({ authorization: 'Bearer k-1', 'idempotency-key': 'ml-sku-1-abc', 'content-type': 'application/json' });
    await putListings(client(fake), 'ML-TOKO', [{ externalSku: '1', sku: 'ABC-1' }]);
    expect(wms.calls[1].init.method).toBe('PUT');
    expect(bodyOf(wms.calls[1])).toEqual({ channel: 'ML-TOKO', listings: [{ externalSku: '1', sku: 'ABC-1' }] });
  });

  it('waits out a 429 for as long as Retry-After asks, then carries on', async () => {
    const waits: number[] = [];
    let n = 0;
    const f = (async () => (++n === 1 ? json(429, { error: { code: 'rate_limited', message: 'Too many requests.', requestId: 'r1' } }, { 'retry-after': '2' }) : json(200, { data: { ok: true } }))) as typeof fetch;
    expect(await wmsRequest(client(f, async (ms) => { waits.push(ms); }), 'GET', '/stock')).toEqual({ ok: true });
    expect(waits).toEqual([2000]);
  });

  it('gives a long or repeated 429 back to the outbox, with Retry-After', async () => {
    const f = (async () => json(429, { error: { code: 'rate_limited', message: 'Too many requests.', requestId: 'r2' } }, { 'retry-after': '120' })) as typeof fetch;
    const e = await wmsRequest(client(f), 'GET', '/stock').catch((x) => x);
    expect(e).toBeInstanceOf(WmsError);
    expect(e).toMatchObject({ status: 429, code: 'rate_limited', retryAfter: 120, rejected: false });
  });

  it('reads the error code, message and request id; 4xx is a rejection, 5xx and network trouble are not', async () => {
    const e409: WmsError = await wmsRequest<never>(client((async () => json(409, { error: { code: 'skuDuplicate', message: 'Taken', requestId: 'r3' } })) as typeof fetch), 'POST', '/skus', {}).catch((x: WmsError) => x);
    expect(e409).toMatchObject({ status: 409, code: 'skuDuplicate', requestId: 'r3', rejected: true });
    expect(e409.message).toMatch(/skuDuplicate: Taken \(request r3\)/);
    const e503 = await wmsRequest(client((async () => new Response('down', { status: 503 })) as typeof fetch), 'GET', '/x').catch((x) => x);
    expect(e503).toMatchObject({ status: 503, rejected: false });
    const net = await wmsRequest(client((async () => { throw new TypeError('fetch failed'); }) as typeof fetch), 'GET', '/x').catch((x) => x);
    expect(net).toMatchObject({ status: 0, code: 'network', rejected: false });
  });
});

describe('category codes and the SKU body', () => {
  it('picks the longest mapped category path, else *', () => {
    const map = parseCategoryMap(['APP=APP', 'app-top=TOP', '*=GEN', 'junk']);
    expect(wmsCategoryFor('APP-TOP-TEE', map)).toBe('TOP');
    expect(wmsCategoryFor('APP-BOT-JNS', map)).toBe('APP');
    expect(wmsCategoryFor('PPE-HND-CUT', map)).toBe('GEN');
    expect(wmsCategoryFor(null, map)).toBe('GEN');
    expect(wmsCategoryFor('PPE-HND', parseCategoryMap(['APP=APP']))).toBeNull();
  });

  it('names the SKU product + variant, with weight from grams and the barcode', () => {
    expect(skuBody({ stock_item_id: 7, product: 'Polo', variant: 'Navy / L', barcode: ' 899 ', grams: 250 }, 'POL-NV-L', 'APP')).toEqual({ code: 'POL-NV-L', externalId: '7', name: 'Polo - Navy / L', categoryCode: 'APP', weightKg: 0.25, barcodes: [{ barcode: '899', isPrimary: true }] });
    expect(skuBody({ stock_item_id: 8, product: 'Cap', variant: 'Default Title', barcode: null, grams: 0 }, 'CAP-1', 'APP')).toEqual({ code: 'CAP-1', externalId: '8', name: 'Cap', categoryCode: 'APP' });
  });
});

describe('stocking an item at the warehouse', () => {
  it('refuses an item whose variant SKU is empty, shared or not a WMS code', async () => {
    const empty = await item(null);
    await expect(setSupplierItem(owner, wmsSupplierId, { stockItemId: empty.stockItemId })).rejects.toThrow(/has no SKU/);
    const sku = `WMS-DUP-${uid().toUpperCase()}`;
    const a = await item(sku);
    await item(` ${sku.toLowerCase()} `);
    await expect(setSupplierItem(owner, wmsSupplierId, { stockItemId: a.stockItemId })).rejects.toThrow(/also used by another variant/);
    const bad = await item(`BAD SKU ${uid()}`);
    await expect(setSupplierItem(owner, wmsSupplierId, { stockItemId: bad.stockItemId })).rejects.toThrow(/can’t be a warehouse code/);
    expect(await link(a.stockItemId)).toBeUndefined();
  });

  it('links an item with its own SKU: the link waits and the sync is queued once', async () => {
    const it = await linked();
    expect(await link(it.stockItemId)).toMatchObject({ status: 'pending', wmsSkuCode: it.sku, lastError: null });
    expect(await queued(it.stockItemId)).toBe(1);
    await setSupplierItem(owner, wmsSupplierId, { stockItemId: it.stockItemId, casePack: 6 }); // saving again while pending queues again
    expect(await queued(it.stockItemId)).toBe(2);
  });
});

describe('wms.sku.sync', () => {
  it('creates the SKU and lists it on ML-TOKO under the stock item id', async () => {
    const it = await linked(undefined, { barcode: `89${uid()}`, grams: 400 });
    wms.calls = [];
    wms.skuReply = () => json(201, { data: { id: 'sku-1', code: it.sku, created: true } });
    wms.listingReply = () => json(200, { data: { created: 1 } });
    await sync(it.stockItemId);
    const [sku, listing] = wms.calls;
    expect(sku.url).toBe('https://wms.test/api/v1/skus');
    expect(bodyOf(sku)).toMatchObject({ code: it.sku, externalId: String(it.stockItemId), name: expect.stringMatching(/ - Navy \/ L$/), categoryCode: 'TST', weightKg: 0.4, barcodes: [{ isPrimary: true }] });
    expect(headersOf(sku)['idempotency-key']).toMatch(new RegExp(`^ml-sku-${it.stockItemId}-[0-9a-f]{24}$`));
    expect(headersOf(sku).authorization).toBe('Bearer test-key');
    expect(listing.url).toBe('https://wms.test/api/v1/listings');
    expect(bodyOf(listing)).toEqual({ channel: 'ML-TOKO', listings: [{ externalSku: String(it.stockItemId), sku: it.sku }] });
    expect(await link(it.stockItemId)).toMatchObject({ status: 'linked', lastError: null, lastSyncedAt: expect.any(Date) });
    // A repeated message changes nothing
    wms.calls = [];
    await sync(it.stockItemId);
    expect(wms.calls).toHaveLength(0);
  });

  it('links a SKU made by hand in the WMS (skuManagedLocally) without overwriting it', async () => {
    const it = await linked();
    wms.calls = [];
    wms.skuReply = () => json(422, { error: { code: 'skuManagedLocally', message: 'This SKU was created in the WMS itself.', requestId: 'r-l' } });
    await sync(it.stockItemId);
    expect(wms.calls.map((c) => c.url.split('/v1')[1])).toEqual(['/skus', '/listings']);
    expect(await link(it.stockItemId)).toMatchObject({ status: 'linked', lastError: null });
  });

  it('marks the link error on a 4xx and does not throw (retrying won’t help)', async () => {
    const it = await linked();
    wms.calls = [];
    wms.skuReply = () => json(409, { error: { code: 'skuDuplicate', message: 'That SKU code or external id already belongs to a different SKU.', requestId: 'r-d' } });
    await expect(sync(it.stockItemId)).resolves.toBeUndefined();
    expect(wms.calls).toHaveLength(1); // no listing for a SKU that wasn't made
    expect(await link(it.stockItemId)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/409 skuDuplicate/) });
    // A rejected listing is an error too
    const it2 = await linked();
    wms.skuReply = () => json(201, { data: { id: 's', code: it2.sku, created: true } });
    wms.listingReply = () => json(422, { error: { code: 'channelNotAllowed', message: 'Key not allowed on that channel', requestId: 'r-c' } });
    await sync(it2.stockItemId);
    expect(await link(it2.stockItemId)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/channelNotAllowed/) });
    wms.listingReply = () => json(200, { data: {} });
  });

  it('throws on a 5xx so the outbox retries, keeping the link pending with the reason', async () => {
    const it = await linked();
    wms.skuReply = () => new Response('Bad gateway', { status: 502 });
    await expect(sync(it.stockItemId)).rejects.toThrow(/WMS 502/);
    expect(await link(it.stockItemId)).toMatchObject({ status: 'pending', lastError: expect.stringMatching(/502/) });
    wms.skuReply = () => json(200, { data: { id: 's', code: it.sku, created: false } });
    await sync(it.stockItemId); // the outbox's next attempt
    expect(await link(it.stockItemId)).toMatchObject({ status: 'linked', lastError: null });
  });

  it('marks the link error when the category has no WMS code or the WMS isn’t set up', async () => {
    const it = await linked();
    await withOrg((tx) => tx.update(settings).set({ value: ['ZZZ=NOPE'] }).where(and(eq(settings.organisationId, ORG), eq(settings.key, 'wms_category_map'))), ORG);
    try {
      await sync(it.stockItemId);
      expect(await link(it.stockItemId)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/No warehouse category/) });
    } finally {
      await withOrg((tx) => tx.update(settings).set({ value: ['*=GEN'] }).where(and(eq(settings.organisationId, ORG), eq(settings.key, 'wms_category_map'))), ORG);
    }
    await withOrg((tx) => tx.update(wmsSkuLinks).set({ status: 'pending' }).where(eq(wmsSkuLinks.stockItemId, it.stockItemId)), ORG);
    const key = process.env.WMS_API_KEY;
    delete process.env.WMS_API_KEY;
    try {
      wms.calls = [];
      await sync(it.stockItemId);
      expect(wms.calls).toHaveLength(0);
      expect(await link(it.stockItemId)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/WMS_API_URL and WMS_API_KEY/) });
    } finally {
      process.env.WMS_API_KEY = key;
    }
  });
});

describe('sync again (Settings, Warehouse)', () => {
  it('only the Owner (settings.manage) can; it queues the item again', async () => {
    const it = await linked();
    await expect(resyncSkus(cashier, it.stockItemId)).rejects.toThrow();
    const before = await queued(it.stockItemId);
    expect(await resyncSkus(owner, it.stockItemId)).toEqual({ queued: 1, refused: [] });
    expect(await queued(it.stockItemId)).toBe(before + 1);
  });

  it('a SKU emptied after linking is refused and the reason kept on the link', async () => {
    const it = await linked();
    await withOrg((tx) => tx.update(variants).set({ sku: '' }).where(eq(variants.id, it.variantId)), ORG);
    const r = await resyncSkus(owner, it.stockItemId);
    expect(r.queued).toBe(0);
    expect(r.refused[0]).toMatch(/has no SKU/);
    expect(await link(it.stockItemId)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/has no SKU/) });
  });
});
