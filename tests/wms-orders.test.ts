import { randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rowsOf, withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { journal } from '@/modules/finance/journal';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { diliDay } from '@/modules/platform/fx';
import { locations } from '@/modules/platform/schema';
import { poLines, purchaseOrders, receiptLines, suppliers } from '@/modules/purchasing/schema';
import { addExtraCost, cancelPo, createPo, decidePo, markOrdered, receivePo, setPoLine, submitPo } from '@/modules/purchasing/service';
import { centsOf, ORDER_CREATE_TOPIC, resendOrder, sendOrder, wmsCostSplit, WmsOrderError } from '@/modules/wms/orders';
import { reconcileWms } from '@/modules/wms/reconcile';
import { wmsInbox, wmsOrders, wmsSkuLinks } from '@/modules/wms/schema';
import { ensureWmsSupplier } from '@/modules/wms/supplier';
import { INBOX_TOPIC, processInbox, receiveWebhook, signWebhook, verifySignature } from '@/modules/wms/webhook';
import { ORG, seededActor, uid } from './helpers';

// Branditall warehouse link, phase 2: a PO to the warehouse becomes a WMS order, its webhooks are checked and stored
// once, replenishment.shipped sets the cost, and receiving moves that cost out of in transit (1310) to the cent.
// The WMS is played by a fake fetch.

let owner: Actor;
let wmsSupplierId: number;
let shop: number;
let categoryId: number;
const SECRET = 'test-webhook-secret';
const today = diliDay();

type Call = { method: string; url: string; body: unknown; headers: Record<string, string> };
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const err = (status: number, code: string, message = code) => json(status, { error: { code, message, requestId: `r-${code}` } });
const wms = {
  calls: [] as Call[],
  create: (): Response | Promise<Response> => json(201, { data: { id: 'ord-1', orderNumber: 'SO-0001', status: 'NEW', allocated: true } }),
  view: (ext: string): Response => json(200, { data: { orderNumber: 'SO-0001', externalOrderId: ext, status: 'NEW', shippedAt: null, lines: [], shipments: [] } }),
  cancel: (): Response => json(200, { data: { orderNumber: 'SO-0001', status: 'CANCELLED' } }),
};
const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  wms.calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> });
  const path = new URL(url).pathname;
  if (method === 'POST' && path === '/api/v1/orders') return wms.create();
  if (method === 'POST' && path.endsWith('/cancel')) return wms.cancel();
  if (method === 'GET' && path.startsWith('/api/v1/orders/')) return wms.view(decodeURIComponent(path.split('/').at(-1)!));
  return err(404, 'notFound');
}) as typeof fetch;
const noWait = async () => {};
const reset = () => {
  wms.calls = [];
  wms.create = () => json(201, { data: { id: 'ord-1', orderNumber: `SO-${uid().slice(0, 6)}`, status: 'NEW', allocated: true } });
  wms.cancel = () => json(200, { data: { orderNumber: 'SO-0001', status: 'CANCELLED' } });
  wms.view = (ext) => json(200, { data: { orderNumber: 'SO-0001', externalOrderId: ext, status: 'NEW', shippedAt: null, lines: [], shipments: [] } });
};

/** A new stock item, linked to a WMS SKU unless told otherwise. */
async function item(status: 'linked' | 'error' | null = 'linked') {
  return withOrg(async (tx) => {
    const id = 9_200_000_000_000 + Math.floor(Math.random() * 1_000_000_000);
    const now = new Date();
    await tx.insert(products).values({ id, organisationId: ORG, handle: `wms-po-${uid()}`, title: `WMS PO test ${uid()}`, bodyHtml: '', tags: [], categoryId, createdAt: now, updatedAt: now });
    await tx.insert(variants).values({ id: id + 1, organisationId: ORG, productId: id, position: 1, title: 'Default Title', sku: `WMS-PO-${uid().toUpperCase()}`, price: '10.00', priceCents: 1000 });
    const [si] = await tx.insert(stockItems).values({ organisationId: ORG, variantId: id + 1 }).returning();
    if (status) await tx.insert(wmsSkuLinks).values({ organisationId: ORG, stockItemId: si.id, wmsSkuCode: `WMS-PO-${si.id}`, status });
    return si.id;
  }, ORG);
}

/** An approved PO to the warehouse with the given lines (quantity, unit cost in cents). */
async function approvedPo(lines: [number, number, number][]) {
  const po = await createPo(owner, { supplierId: wmsSupplierId, destinationId: shop });
  for (const [stockItemId, quantity, unitCost] of lines) await setPoLine(owner, po.id, { stockItemId, quantity, unitCost });
  await submitPo(owner, po.id);
  await decidePo(owner, po.id, 'approve');
  return po;
}
const send = (poId: number) => sendOrder({ organisationId: ORG, payload: { poId } }, fake, { sleep: noWait });
const orderOf = (poId: number) => withOrg(async (tx) => (await tx.select().from(wmsOrders).where(eq(wmsOrders.poId, poId)))[0], ORG);
const poOf = (poId: number) => withOrg(async (tx) => (await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId)))[0], ORG);
const linesOf = (poId: number) => withOrg((tx) => tx.select().from(poLines).where(eq(poLines.poId, poId)).orderBy(poLines.id), ORG);
const incoming = (stockItemId: number) => withOrg(async (tx) => (await tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, stockItemId), eq(stockLevels.locationId, shop))))[0]?.incoming ?? 0, ORG);

/** An ordered and sent PO to the warehouse. */
async function sentPo(lines: [number, number, number][]) {
  const po = await approvedPo(lines);
  await markOrdered(owner, po.id);
  await send(po.id);
  return { po, lines: await linesOf(po.id) };
}

/** Delivers a signed webhook and processes it as the worker would. */
async function deliver(type: string, data: Record<string, unknown>, eventId = `evt-${uid()}`) {
  const raw = JSON.stringify({ id: eventId, type, version: 1, createdAt: new Date().toISOString(), data });
  const headers = new Headers({ 'x-wms-signature': signWebhook(SECRET, Math.floor(Date.now() / 1000), raw), 'x-wms-event-id': eventId, 'x-wms-event': type });
  const res = await receiveWebhook(ORG, headers, raw, { secret: SECRET });
  const [row] = await withOrg((tx) => tx.select().from(wmsInbox).where(eq(wmsInbox.eventId, eventId)), ORG);
  if (res.status === 202) await processInbox({ organisationId: ORG, payload: { inboxId: row.id } });
  const [after] = await withOrg((tx) => tx.select().from(wmsInbox).where(eq(wmsInbox.eventId, eventId)), ORG);
  return { res, row: after };
}
const shippedData = (po: { number: string }, lines: { id: number; stockItemId: number; qty: number; unitCost: string; cost: string }[], total?: string) => ({
  orderNumber: `SO-${po.number}`, channel: 'ML-TOKO', externalOrderId: po.number, awbNumber: 'AWB-123', courier: 'Internal', shipment: 'SH-1', shippedAt: new Date().toISOString(),
  total: total ?? (lines.reduce((n, l) => n + centsOf(l.cost), 0) / 100).toFixed(2),
  lines: lines.map((l) => ({ sku: `WMS-PO-${l.stockItemId}`, externalSku: String(l.stockItemId), externalLineId: String(l.id), qty: String(l.qty), unitCost: l.unitCost, cost: l.cost })),
});
const receive = (poId: number, lines: Parameters<typeof receivePo>[2]['lines']) => receivePo(owner, poId, { idempotencyKey: randomUUID(), lines });
const transitOf = async (number: string) => {
  const lines = (await withOrg((tx) => journal(tx, today, today), ORG)).filter((l) => l.journal === 'receipt' && l.reference.startsWith(`${number}/`));
  const by = (code: string) => lines.filter((l) => l.code === code).reduce((n, l) => n + l.debit - l.credit, 0);
  return { inventory: by('1200'), loss: by('5900'), transit: by('1310'), grni: by('2050'), all: lines };
};

beforeAll(async () => {
  process.env.WMS_API_URL = 'https://wms.test/';
  process.env.WMS_API_KEY = 'test-key';
  delete process.env.WMS_WAREHOUSE;
  delete process.env.WMS_CHANNEL;
  owner = await seededActor('owner');
  await withOrg(async (tx) => {
    await ensureWmsSupplier(tx, ORG);
    [{ id: wmsSupplierId }] = await tx.select({ id: suppliers.id }).from(suppliers).where(and(eq(suppliers.organisationId, ORG), eq(suppliers.code, 'SUP-WMS')));
    [{ id: shop }] = await tx.insert(locations).values({ organisationId: ORG, code: `W${uid().slice(0, 4).toUpperCase()}-01`, name: 'WMS order test shop', type: 'shop' }).returning();
    const [cat] = rowsOf<{ id: number }>(await tx.execute(sql`select id from categories order by id limit 1`));
    categoryId = Number(cat.id);
  }, ORG);
});

afterAll(async () => {
  await withOrg(async (tx) => {
    await tx.execute(sql`update outbox set status = 'dead', last_error = 'wms test' where topic in (${ORDER_CREATE_TOPIC}, ${INBOX_TOPIC}) and status = 'pending'`);
  }, ORG);
  delete process.env.WMS_API_URL;
  delete process.env.WMS_API_KEY;
});

describe('order create', () => {
  it('refuses to order items not linked to the warehouse', async () => {
    const [ok, notLinked, failed] = [await item(), await item(null), await item('error')];
    const po = await approvedPo([[ok, 2, 500], [notLinked, 1, 500], [failed, 1, 500]]);
    await expect(markOrdered(owner, po.id)).rejects.toThrow(/aren’t linked to the warehouse/);
    expect((await poOf(po.id)).status).toBe('approved');
    expect(await orderOf(po.id)).toBeUndefined();
  });

  it('queues the order on markOrdered and sends it with the PO number, channel, warehouse and line ids', async () => {
    reset();
    const [a, b] = [await item(), await item()];
    const po = await approvedPo([[a, 3, 500], [b, 2, 700]]);
    await markOrdered(owner, po.id);
    expect(await orderOf(po.id)).toMatchObject({ status: 'pending', externalOrderId: po.number });
    const queued = await withOrg(async (tx) => rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from outbox where topic = ${ORDER_CREATE_TOPIC} and (payload ->> 'poId')::bigint = ${po.id}`))[0].n, ORG);
    expect(Number(queued)).toBe(1);
    // no supplier email for the warehouse
    const emails = await withOrg(async (tx) => rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from outbox where topic = 'email.send' and (payload ->> 'poId')::bigint = ${po.id}`))[0].n, ORG);
    expect(Number(emails)).toBe(0);

    await send(po.id);
    expect(wms.calls).toHaveLength(1);
    const c = wms.calls[0];
    expect(c.method).toBe('POST');
    expect(c.url).toBe('https://wms.test/api/v1/orders');
    expect(c.headers['Idempotency-Key'] ?? c.headers['idempotency-key']).toBe(`ml-po-${po.number}`);
    const lines = await linesOf(po.id);
    expect(c.body).toMatchObject({ channel: 'ML-TOKO', warehouse: 'BRD-DIL', externalOrderId: po.number, lines: lines.map((l) => ({ sku: String(l.stockItemId), qty: l.quantity, externalLineId: String(l.id) })) });
    const wo = await orderOf(po.id);
    expect(wo).toMatchObject({ status: 'sent', wmsOrderId: 'ord-1', wmsStatus: 'NEW', lastError: null });
    expect(wo.wmsOrderNumber).toMatch(/^SO-/);
    // sent already: the worker running it again does nothing
    await send(po.id);
    expect(wms.calls).toHaveLength(1);
  });

  it('reads the order back when the WMS already has it (409 orderDuplicate)', async () => {
    reset();
    wms.create = () => err(409, 'orderDuplicate', 'Order exists');
    wms.view = (ext) => json(200, { data: { orderNumber: 'SO-DUP', externalOrderId: ext, status: 'ALLOCATED', shippedAt: null, lines: [], shipments: [] } });
    const po = await approvedPo([[await item(), 1, 500]]);
    await markOrdered(owner, po.id);
    await send(po.id);
    expect(await orderOf(po.id)).toMatchObject({ status: 'sent', wmsOrderNumber: 'SO-DUP', wmsStatus: 'ALLOCATED' });
    expect(wms.calls.map((c) => c.method)).toEqual(['POST', 'GET']);
  });

  it('marks a refused order (4xx) as error without retrying, and can send it again', async () => {
    reset();
    wms.create = () => err(422, 'skuNotListed', 'SKU 123 is not listed on ML-TOKO');
    const po = await approvedPo([[await item(), 1, 500]]);
    await markOrdered(owner, po.id);
    await expect(send(po.id)).resolves.toBeUndefined();
    expect(await orderOf(po.id)).toMatchObject({ status: 'error', lastError: expect.stringMatching(/not listed/) });

    reset();
    await resendOrder(owner, po.id);
    expect((await orderOf(po.id)).status).toBe('pending');
    await expect(resendOrder(owner, po.id)).rejects.toBeInstanceOf(WmsOrderError); // only from error
    await send(po.id);
    expect((await orderOf(po.id)).status).toBe('sent');
  });

  it('cancels the new WMS order when the PO was cancelled here while it was being sent', async () => {
    reset();
    const po = await approvedPo([[await item(), 1, 500]]);
    await markOrdered(owner, po.id);
    wms.create = async () => {
      // cancelPo commits while the POST is on its way
      await withOrg((tx) => tx.update(wmsOrders).set({ status: 'cancelled' }).where(eq(wmsOrders.poId, po.id)), ORG);
      return json(201, { data: { id: 'ord-late', orderNumber: 'SO-LATE', status: 'NEW', allocated: true } });
    };
    await send(po.id);
    expect((await orderOf(po.id)).status).toBe('cancelled');
    const cancel = wms.calls.find((c) => c.url.endsWith('/cancel'));
    expect(cancel?.url).toBe(`https://wms.test/api/v1/orders/${encodeURIComponent(po.number)}/cancel`);
  });

  it('throws on a server error (5xx) so the outbox retries, keeping the order pending', async () => {
    reset();
    wms.create = () => err(503, 'unavailable', 'Down for maintenance');
    const po = await approvedPo([[await item(), 1, 500]]);
    await markOrdered(owner, po.id);
    await expect(send(po.id)).rejects.toThrow(/maintenance/);
    expect(await orderOf(po.id)).toMatchObject({ status: 'pending', lastError: expect.stringMatching(/maintenance/) });
  });

  it('refuses extra costs on a PO to the warehouse (the WMS cost is the whole cost)', async () => {
    const po = await createPo(owner, { supplierId: wmsSupplierId, destinationId: shop });
    await expect(addExtraCost(owner, po.id, { type: 'freight', amount: 100, currency: 'USD' })).rejects.toThrow();
  });
});

describe('webhook signature and inbox', () => {
  const body = JSON.stringify({ id: 'x', type: 'integration.ping', data: {} });
  const now = 1_800_000_000;

  it('accepts a valid signature and refuses a wrong or expired one', () => {
    expect(verifySignature(SECRET, signWebhook(SECRET, now, body), body, now)).toBe(true);
    expect(verifySignature(SECRET, signWebhook(SECRET, now - 200, body), body, now)).toBe(true); // within 5 minutes
    expect(verifySignature(SECRET, signWebhook('other-secret', now, body), body, now)).toBe(false);
    expect(verifySignature(SECRET, signWebhook(SECRET, now, body), body + ' ', now)).toBe(false); // body changed
    expect(verifySignature(SECRET, signWebhook(SECRET, now - 301, body), body, now)).toBe(false); // expired
    expect(verifySignature(SECRET, signWebhook(SECRET, now + 301, body), body, now)).toBe(false); // from the future
    expect(verifySignature(SECRET, `t=${now},v1=zz`, body, now)).toBe(false);
    expect(verifySignature(SECRET, null, body, now)).toBe(false);
    // a second v1 (secret rotation) that matches is enough
    expect(verifySignature(SECRET, `${signWebhook('old', now, body)},v1=${signWebhook(SECRET, now, body).split('v1=')[1]}`, body, now)).toBe(true);
  });

  it('answers 401 for a bad signature, 503 with no secret, 400 for a body that is not JSON', async () => {
    const t = Math.floor(Date.now() / 1000);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': signWebhook('nope', t, body) }), body, { secret: SECRET })).status).toBe(401);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': signWebhook(SECRET, t - 3600, body) }), body, { secret: SECRET })).status).toBe(401);
    expect((await receiveWebhook(ORG, new Headers(), body, { secret: null })).status).toBe(503);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': signWebhook(SECRET, t, 'not json') }), 'not json', { secret: SECRET })).status).toBe(400);
  });

  it('takes the event id and type from the signed body, refusing headers that disagree', async () => {
    const t = Math.floor(Date.now() / 1000);
    const id = `evt-${uid()}`;
    const raw = JSON.stringify({ id, type: 'integration.ping', data: {} });
    const sig = signWebhook(SECRET, t, raw);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': sig, 'x-wms-event': 'order.cancelled' }), raw, { secret: SECRET })).status).toBe(400);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': sig, 'x-wms-event-id': `evt-${uid()}` }), raw, { secret: SECRET })).status).toBe(400);
    expect((await receiveWebhook(ORG, new Headers({ 'x-wms-signature': sig }), raw, { secret: SECRET })).status).toBe(202);
    const [row] = await withOrg((tx) => tx.select().from(wmsInbox).where(eq(wmsInbox.eventId, id)), ORG);
    expect(row.type).toBe('integration.ping');
    await processInbox({ organisationId: ORG, payload: { inboxId: row.id } });
  });

  it('stores an event once: a repeat delivery is answered 200 and not queued again', async () => {
    const id = `evt-${uid()}`;
    const first = await deliver('integration.ping', {}, id);
    expect(first.res.status).toBe(202);
    expect(first.row.status).toBe('processed');
    const again = await deliver('integration.ping', {}, id);
    expect(again.res).toEqual({ status: 200, body: { received: true, duplicate: true } });
    const rows = await withOrg((tx) => tx.select().from(wmsInbox).where(eq(wmsInbox.eventId, id)), ORG);
    expect(rows).toHaveLength(1);
    const queued = await withOrg(async (tx) => rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from outbox where topic = ${INBOX_TOPIC} and (payload ->> 'inboxId')::bigint = ${rows[0].id}`))[0].n, ORG);
    expect(Number(queued)).toBe(1);
  });

  it('ignores events it does not use and orders that are not ours', async () => {
    expect((await deliver('stock.adjusted', { sku: 'X' })).row).toMatchObject({ status: 'ignored' });
    expect((await deliver('order.cancelled', { externalOrderId: `NOT-OURS-${uid()}` })).row).toMatchObject({ status: 'ignored' });
  });
});

describe('shipped and receiving', () => {
  it('records the shipped quantity, cost and AWB per line, and cancels what did not ship', async () => {
    reset();
    const [a, b] = [await item(), await item()];
    const { po, lines } = await sentPo([[a, 5, 400], [b, 2, 900]]);
    expect(await incoming(a)).toBe(5);
    const [la, lb] = lines;
    const { row } = await deliver('replenishment.shipped', shippedData(po, [{ id: la.id, stockItemId: a, qty: 4, unitCost: '3.2500', cost: '13.00' }]));
    expect(row.status).toBe('processed');
    const after = await linesOf(po.id);
    expect(after[0]).toMatchObject({ wmsShippedQty: 4, wmsCostCents: 1300, unitCost: 325, cancelled: 1 });
    expect(after[1]).toMatchObject({ wmsShippedQty: 0, wmsCostCents: 0, cancelled: 2 });
    expect(await incoming(a)).toBe(4);
    expect(await incoming(b)).toBe(0);
    expect(await orderOf(po.id)).toMatchObject({ status: 'shipped', awbNumber: 'AWB-123', courier: 'Internal', shipmentNumber: 'SH-1', totalCostCents: 1300 });
    expect((await poOf(po.id)).goodsTotal).toBe(1300); // the WMS cost of what shipped
    expect(lb.wmsShippedQty).toBeNull(); // read before the shipment
  });

  it('refuses a shipment whose lines do not add up to its total, or that ships more than ordered', async () => {
    reset();
    const a = await item();
    const { po, lines } = await sentPo([[a, 2, 400]]);
    const bad = await deliver('replenishment.shipped', shippedData(po, [{ id: lines[0].id, stockItemId: a, qty: 2, unitCost: '4.0000', cost: '8.00' }], '9.00'));
    expect(bad.row).toMatchObject({ status: 'error', error: expect.stringMatching(/total/) });
    const over = await deliver('replenishment.shipped', shippedData(po, [{ id: lines[0].id, stockItemId: a, qty: 3, unitCost: '4.0000', cost: '12.00' }]));
    expect(over.row).toMatchObject({ status: 'error', error: expect.stringMatching(/only 2 were ordered/) });
    expect((await orderOf(po.id)).status).toBe('sent');
  });

  it('refuses receiving before the goods left the warehouse, and more than shipped', async () => {
    reset();
    const a = await item();
    const { po, lines } = await sentPo([[a, 3, 400]]);
    await expect(receive(po.id, [{ poLineId: lines[0].id, accept: 1 }])).rejects.toThrow(/left the warehouse|shipped/);
    await deliver('replenishment.shipped', shippedData(po, [{ id: lines[0].id, stockItemId: a, qty: 2, unitCost: '3.3333', cost: '6.67' }]));
    await expect(receive(po.id, [{ poLineId: lines[0].id, accept: 3 }])).rejects.toThrow(/more can’t be received than were shipped/);
  });

  it('receives at the WMS cost and moves exactly that cost out of in transit, rejected units to transit loss', async () => {
    reset();
    const a = await item();
    const { po, lines } = await sentPo([[a, 3, 500]]);
    // 3 units for $10.00: a third of a cent each
    await deliver('replenishment.shipped', shippedData(po, [{ id: lines[0].id, stockItemId: a, qty: 3, unitCost: '3.3333', cost: '10.00' }]));
    const r1 = await receive(po.id, [{ poLineId: lines[0].id, accept: 1 }]);
    expect(r1.done).toBe(false);
    const r2 = await receive(po.id, [{ poLineId: lines[0].id, accept: 1, reject: 1, rejectReason: 'damaged' }]);
    expect(r2.done).toBe(true);
    const rls = await withOrg((tx) => tx.select().from(receiptLines).where(inArray(receiptLines.receiptId, [r1.receiptId, r2.receiptId])).orderBy(receiptLines.id), ORG);
    expect(rls.map((r) => [r.wmsValueCents, r.wmsLossCents, r.landedUnitUsdCents])).toEqual([[333, 0, 333], [334, 333, 333]]);
    const j = await transitOf(po.number);
    expect(j.transit).toBe(-1000); // credit 1310: exactly the WMS cost
    expect(j.inventory).toBe(667);
    expect(j.loss).toBe(333);
    expect(j.grni).toBe(0); // no GRNI and no bill
    expect(j.all.reduce((n, l) => n + l.debit - l.credit, 0)).toBe(0);
    expect((await poOf(po.id)).status).toBe('received');
  });

  it('splits a cost to the cent in pure arithmetic too', () => {
    expect(wmsCostSplit({ costCents: 1000, shippedQty: 3 }, { units: 0, cents: 0 }, 1, 0)).toEqual({ value: 333, loss: 0 });
    expect(wmsCostSplit({ costCents: 1000, shippedQty: 3 }, { units: 1, cents: 333 }, 1, 0)).toEqual({ value: 334, loss: 0 });
    expect(wmsCostSplit({ costCents: 1000, shippedQty: 3 }, { units: 2, cents: 667 }, 0, 1)).toEqual({ value: 0, loss: 333 });
    expect(wmsCostSplit({ costCents: 1001, shippedQty: 7 }, { units: 0, cents: 0 }, 3, 4)).toEqual({ value: 429, loss: 572 });
    expect(() => wmsCostSplit({ costCents: 1000, shippedQty: 3 }, { units: 2, cents: 667 }, 2, 0)).toThrow(WmsOrderError);
    expect(centsOf('6.675')).toBe(668);
    expect(centsOf('12')).toBe(1200);
    expect(centsOf('0.1')).toBe(10);
    expect(Number.isNaN(centsOf('abc'))).toBe(true);
  });
});

describe('cancel and reconcile', () => {
  it('cancels in the WMS before it ships, then here', async () => {
    reset();
    const a = await item();
    const { po } = await sentPo([[a, 2, 400]]);
    await cancelPo(owner, po.id, 'Not needed', { fetch: fake });
    const c = wms.calls.find((x) => x.url.endsWith('/cancel'))!;
    expect(c.url).toBe(`https://wms.test/api/v1/orders/${encodeURIComponent(po.number)}/cancel`);
    expect(c.body).toEqual({ channel: 'ML-TOKO', reason: 'Not needed' });
    expect((await poOf(po.id)).status).toBe('cancelled');
    expect((await orderOf(po.id)).status).toBe('cancelled');
    expect(await incoming(a)).toBe(0);
  });

  it('refuses to cancel once the warehouse is picking it or it has shipped', async () => {
    reset();
    wms.cancel = () => err(422, 'orderHasPicked', 'Order has picked lines');
    const a = await item();
    const { po, lines } = await sentPo([[a, 2, 400]]);
    await expect(cancelPo(owner, po.id, 'Changed my mind', { fetch: fake })).rejects.toThrow(/started picking/);
    expect((await poOf(po.id)).status).toBe('ordered');

    reset();
    await deliver('replenishment.shipped', shippedData(po, [{ id: lines[0].id, stockItemId: a, qty: 2, unitCost: '4.0000', cost: '8.00' }]));
    await expect(cancelPo(owner, po.id, 'Too late', { fetch: fake })).rejects.toThrow(/already left the warehouse/);
    expect(wms.calls.filter((x) => x.url.endsWith('/cancel'))).toHaveLength(0);
  });

  it('applies a cancel from the warehouse (order.cancelled)', async () => {
    reset();
    const a = await item();
    const { po } = await sentPo([[a, 2, 400]]);
    const { row } = await deliver('order.cancelled', { externalOrderId: po.number, reason: 'Out of stock' });
    expect(row.status).toBe('processed');
    expect((await poOf(po.id)).status).toBe('cancelled');
    expect((await orderOf(po.id)).status).toBe('cancelled');
    expect(await incoming(a)).toBe(0);
  });

  it('reports orders whose status differs in the WMS, and what is still in transit', async () => {
    reset();
    const a = await item();
    const missed = await sentPo([[a, 2, 400]]);
    const transit = await sentPo([[a, 2, 400]]);
    await deliver('replenishment.shipped', shippedData(transit.po, [{ id: transit.lines[0].id, stockItemId: a, qty: 2, unitCost: '2.5000', cost: '5.00' }]));
    await receive(transit.po.id, [{ poLineId: transit.lines[0].id, accept: 1 }]);
    wms.view = (ext) => json(200, { data: { orderNumber: 'SO', externalOrderId: ext, status: ext === missed.po.number ? 'CANCELLED' : 'SHIPPED', shippedAt: null, lines: [], shipments: [] } });
    const r = await reconcileWms(ORG, fake);
    expect(r.orders.find((o) => o.po === missed.po.number)).toMatchObject({ wmsStatus: 'CANCELLED', issue: expect.stringMatching(/Cancelled in the warehouse but not here/) });
    expect(r.orders.find((o) => o.po === transit.po.number)).toMatchObject({ wmsStatus: 'SHIPPED', issue: null });
    expect(r.transit.find((t) => t.po === transit.po.number)).toMatchObject({ shippedCents: 500, receivedCents: 250, balanceCents: 250 });
  });
});
