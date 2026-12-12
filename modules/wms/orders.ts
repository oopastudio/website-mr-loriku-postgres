// Replenishment orders to the Branditall warehouse (phase 2). A purchase order to the WMS supplier (kind 'wms')
// becomes a sales order of channel ML-TOKO in the WMS, with externalOrderId = the PO number and one line per PO
// line (sku = our stock item id, which the channel listing resolves; externalLineId = the PO line id).
//
//   unlinkedLines     the PO's items not yet linked to a WMS SKU: markOrdered refuses the order while there are any
//   queueWmsOrder     records the order (pending) and queues wms.order.create in markOrdered's transaction
//   sendOrder         the worker's handler: POST /api/v1/orders with Idempotency-Key ml-po-<number>. 409 orderDuplicate
//                     means the WMS already has it (a lost answer): read it back with GET. Other 4xx → error; 5xx throws.
//   cancelInWms       cancelPo calls this first: the WMS cancels until something is picked (422 orderHasPicked)
//   applyShipped      replenishment.shipped: the shipped quantity and WMS cost per PO line, the AWB; what didn't ship
//                     is cancelled on the PO and released from incoming
//   wmsCostSplit      how much of a line's WMS cost one receipt takes out of in transit (1310), to the cent

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { enqueue, type OutboxMessage } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { applyMovement } from '@/modules/inventory/service';
import { locations, settings } from '@/modules/platform/schema';
import { poLines, purchaseOrders, suppliers, transferLines, transfers, type PoLine, type PurchaseOrder } from '@/modules/purchasing/schema';
import { wmsConfig } from './config';
import { cancelOrder, createOrder, getOrder, WmsError, type Fetch, type WmsClient, type WmsOrderBody } from './client';
import { wmsOrders, wmsSkuLinks, type WmsOrder } from './schema';

export const ORDER_CREATE_TOPIC = 'wms.order.create';

export class WmsOrderError extends Error {
  readonly status = 400;
}

/** The supplier of a PO is the warehouse. */
export async function isWmsSupplier(tx: Tx, supplierId: number) {
  const [s] = await tx.select({ kind: suppliers.kind }).from(suppliers).where(eq(suppliers.id, supplierId));
  return s?.kind === 'wms';
}

export async function wmsOrderOf(tx: Tx, poId: number, lock = false): Promise<WmsOrder | null> {
  const q = tx.select().from(wmsOrders).where(eq(wmsOrders.poId, poId));
  const [o] = lock ? await q.for('update') : await q;
  return o ?? null;
}

/** Names of the PO's items whose WMS link isn't `linked`. */
export async function unlinkedLines(tx: Tx, lines: Pick<PoLine, 'stockItemId'>[]): Promise<string[]> {
  if (!lines.length) return [];
  const ids = [...new Set(lines.map((l) => l.stockItemId))];
  const linked = new Set((await tx.select({ id: wmsSkuLinks.stockItemId }).from(wmsSkuLinks).where(and(inArray(wmsSkuLinks.stockItemId, ids), eq(wmsSkuLinks.status, 'linked')))).map((r) => r.id));
  const missing = ids.filter((id) => !linked.has(id));
  if (!missing.length) return [];
  const rows = rowsOf<{ product: string; variant: string; sku: string | null }>(await tx.execute(sql`
    select si.id, p.title as product, v.title as variant, v.sku from stock_items si join variants v on v.id = si.variant_id join products p on p.id = v.product_id
    where si.id in (${sql.join(missing.map((m) => sql`${m}`), sql`, `)}) order by p.title`));
  return rows.map((r) => `${r.product}${r.variant && r.variant !== 'Default Title' ? ` (${r.variant})` : ''}${r.sku ? ` ${r.sku}` : ''}`);
}

/** In markOrdered's transaction: the order waits to be sent. */
export async function queueWmsOrder(tx: Tx, organisationId: number, po: PurchaseOrder) {
  const values = { externalOrderId: po.number, status: 'pending', lastError: null, updatedAt: new Date() };
  await tx.insert(wmsOrders).values({ organisationId, poId: po.id, ...values }).onConflictDoUpdate({ target: wmsOrders.poId, set: values });
  await enqueue(tx, organisationId, ORDER_CREATE_TOPIC, { poId: po.id });
}

const clientFor = (f: Fetch, sleep?: (ms: number) => Promise<void>): WmsClient | null => {
  const config = wmsConfig();
  return config ? { config, fetch: f, sleep } : null;
};

/** What is sent for a PO: the shop's location as customer and address, the warehouse's internal delivery. */
export async function orderBody(tx: Tx, po: PurchaseOrder, channel: string, warehouse: string): Promise<WmsOrderBody> {
  const lines = await tx.select().from(poLines).where(eq(poLines.poId, po.id)).orderBy(asc(poLines.id));
  const [loc] = await tx.select().from(locations).where(eq(locations.id, po.destinationId));
  const [biz] = await tx.select({ value: settings.value }).from(settings).where(and(eq(settings.organisationId, po.organisationId), eq(settings.key, 'document_business_name')));
  const shop = `${String(biz?.value ?? 'Mr. Loriku')} ${loc?.name ?? ''}`.trim();
  return {
    channel,
    externalOrderId: po.number,
    warehouse,
    customer: { name: 'Toko Mr. Loriku', phone: loc?.phone ?? null },
    shipTo: { name: shop.slice(0, 160), phone: loc?.phone ?? null, line1: (loc?.address?.split(/[;\n]/)[0]?.trim() || loc?.name || 'Mr. Loriku').slice(0, 200), city: 'Dili', country: 'TL' },
    shippingMethod: 'INTERNAL',
    notes: po.note?.slice(0, 1000) || null,
    lines: lines.filter((l) => l.quantity - l.cancelled > 0).map((l) => ({ sku: String(l.stockItemId), qty: l.quantity - l.cancelled, externalLineId: String(l.id) })),
  };
}

/** wms.order.create: sends the order and keeps the WMS's order number. */
export async function sendOrder(msg: Pick<OutboxMessage, 'organisationId' | 'payload'>, f: Fetch = fetch, opts: { sleep?: (ms: number) => Promise<void> } = {}) {
  const { poId } = msg.payload as { poId: number };
  const org = msg.organisationId;
  // Only while the order is still waiting to go: a cancel here meanwhile must not be overwritten. True if written.
  const record = async (set: Partial<typeof wmsOrders.$inferInsert>) =>
    (await withOrg((tx) => tx.update(wmsOrders).set({ ...set, updatedAt: new Date() }).where(and(eq(wmsOrders.poId, poId), inArray(wmsOrders.status, ['pending', 'error']))).returning({ id: wmsOrders.id }), org)).length > 0;
  // The PO was cancelled here while the WMS was creating the order: cancel it there too, so nothing ships
  const undo = async () => {
    try {
      await cancelOrder(client!, client!.config.channel, found!.po.number, 'Cancelled in the shop while the order was being sent.');
    } catch (e) {
      await withOrg((tx) => tx.update(wmsOrders).set({ lastError: `Cancelled here, but the warehouse may still have the order: ${e instanceof Error ? e.message : String(e)}. Cancel it in the WMS.`, updatedAt: new Date() }).where(eq(wmsOrders.poId, poId)), org);
    }
  };
  const client = clientFor(f, opts.sleep);
  const found = await withOrg(async (tx) => {
    const wo = await wmsOrderOf(tx, poId);
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    if (!wo || !po || !['pending', 'error'].includes(wo.status) || po.status === 'cancelled') return null; // sent already, or cancelled meanwhile
    return { po, body: client ? await orderBody(tx, po, client.config.channel, client.config.warehouse) : null };
  }, org);
  if (!found) return;
  if (!client || !found.body) {
    await record({ status: 'error', lastError: 'The warehouse isn’t set up: WMS_API_URL and WMS_API_KEY are missing.' });
    return;
  }
  const { po, body } = found;
  try {
    const created = await createOrder(client, body, `ml-po-${po.number}`);
    if (!(await record({ status: 'sent', wmsOrderId: created.id, wmsOrderNumber: created.orderNumber, wmsStatus: created.status, lastError: null }))) await undo();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (e instanceof WmsError && e.code === 'orderDuplicate') {
      // The WMS has it already (an answer lost on the way back, or sent twice): take its number
      const view = await getOrder(client, client.config.channel, po.number);
      if (!(await record({ status: 'sent', wmsOrderNumber: view.orderNumber, wmsStatus: view.status, lastError: null, note: 'The WMS already had this order (409 orderDuplicate); read back with GET.' })) && view.status !== 'CANCELLED') await undo();
      return;
    }
    if (e instanceof WmsError && e.rejected) {
      await record({ status: 'error', lastError: message });
      return;
    }
    await record({ lastError: message });
    throw e; // network trouble or the WMS down: the outbox retries with backoff
  }
}

/** Resend an order the WMS refused, once the reason is fixed (Settings → Warehouse, settings.manage). */
export async function resendOrder(actor: Actor, poId: number) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const wo = await wmsOrderOf(tx, poId, true);
    if (!wo || wo.status !== 'error') throw new WmsOrderError('Only an order the warehouse refused can be sent again.');
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    const missing = await unlinkedLines(tx, await tx.select().from(poLines).where(eq(poLines.poId, poId)));
    if (missing.length) throw new WmsOrderError(`These items aren’t linked to the warehouse yet: ${missing.slice(0, 5).join('; ')}.`);
    await tx.update(wmsOrders).set({ status: 'pending', lastError: null, updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
    await enqueue(tx, actor.organisationId, ORDER_CREATE_TOPIC, { poId });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.wms_resend', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { number: po?.number } });
  }, actor.organisationId);
}

/** Recent orders to the warehouse and webhook events that failed, for Settings → Warehouse. */
export async function wmsOrdersOverview(actor: Actor) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => ({
    orders: rowsOf<{ po_id: number; number: string; po_status: string; status: string; wms_order_number: string | null; awb_number: string | null; total_cost_cents: number | null; last_error: string | null; note: string | null; updated_at: string }>(await tx.execute(sql`
      select po.id as po_id, po.number, po.status as po_status, wo.status, wo.wms_order_number, wo.awb_number, wo.total_cost_cents, wo.last_error, wo.note, wo.updated_at
      from wms_orders wo join purchase_orders po on po.id = wo.po_id where wo.organisation_id = ${actor.organisationId} order by wo.id desc limit 30`)),
    inbox: rowsOf<{ id: number; type: string; event_id: string; status: string; error: string | null; received_at: string }>(await tx.execute(sql`
      select id, type, event_id, status, error, received_at from wms_inbox where organisation_id = ${actor.organisationId} and status = 'error' order by id desc limit 20`)),
  }), actor.organisationId);
}

/**
 * Before a PO to the warehouse is cancelled here, it is cancelled in the WMS. Returns normally when the WMS has
 * cancelled it or never had it; throws a message for the person when it can't be cancelled (picked, shipped, or the
 * WMS can't be reached).
 */
export async function cancelInWms(wo: WmsOrder, reason: string, f: Fetch = fetch) {
  if (wo.status === 'cancelled') return;
  if (wo.status === 'shipped') throw new WmsOrderError(`${wo.externalOrderId} has already left the warehouse and can’t be cancelled. Receive it, rejecting what didn’t arrive.`);
  const client = clientFor(f);
  if (!client) {
    if (wo.status === 'pending' || wo.status === 'error') return; // nothing can have reached the WMS
    throw new WmsOrderError('The warehouse isn’t set up on this server, so the order can’t be cancelled there. Cancel it in the WMS first.');
  }
  try {
    await cancelOrder(client, client.config.channel, wo.externalOrderId, reason);
  } catch (e) {
    if (e instanceof WmsError && e.code === 'notFound' && wo.status !== 'sent') return; // never reached the WMS
    if (e instanceof WmsError && (e.code === 'invalidState' || e.code === 'notFound')) {
      const view = await getOrder(client, client.config.channel, wo.externalOrderId).catch(() => null);
      if (view?.status === 'CANCELLED') return;
    }
    if (e instanceof WmsError && e.code === 'orderHasPicked') throw new WmsOrderError(`The warehouse has started picking ${wo.externalOrderId}, so it can’t be cancelled any more.`);
    if (e instanceof WmsError && e.rejected) throw new WmsOrderError(`The warehouse refused to cancel ${wo.externalOrderId}: ${e.message}`);
    throw new WmsOrderError(`The warehouse can’t be reached to cancel ${wo.externalOrderId}. Try again in a few minutes. (${e instanceof Error ? e.message : String(e)})`);
  }
}

// ---- Shipped ----

/** "12.34" → 1234, without floating point drift. */
export function centsOf(amount: string | number): number {
  const s = String(amount).trim();
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number((frac + '000').slice(0, 3)) / 10;
  return (s.startsWith('-') ? -1 : 1) * Math.round(cents);
}

export type ShippedEvent = {
  orderNumber?: string; channel?: string; externalOrderId?: string; awbNumber?: string | null; courier?: string | null; shipment?: string | null; shippedAt?: string; total?: string;
  lines?: { sku?: string; externalSku?: string | null; externalLineId?: string | null; qty?: string | number; unitCost?: string; cost?: string }[];
};

/** Applies replenishment.shipped to the PO. Throws WmsOrderError for an event that doesn't fit the PO. */
export async function applyShipped(tx: Tx, organisationId: number, wo: WmsOrder, d: ShippedEvent) {
  if (wo.status === 'shipped') return { already: true };
  if (wo.status === 'cancelled') throw new WmsOrderError(`${wo.externalOrderId} was cancelled here but the warehouse shipped it. Sort it out with the warehouse.`);
  const channel = wmsConfig()?.channel ?? process.env.WMS_CHANNEL ?? 'ML-TOKO';
  if (d.channel && d.channel !== channel) throw new WmsOrderError(`Shipment for channel ${d.channel}, not ${channel}.`);
  const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, wo.poId)).for('update');
  if (!po || !['ordered', 'partially_received'].includes(po.status)) throw new WmsOrderError(`${wo.externalOrderId} is ${po?.status ?? 'missing'} here, so the shipment can’t be applied.`);
  const pls = await tx.select().from(poLines).where(eq(poLines.poId, po.id)).orderBy(asc(poLines.id));
  const shipped = new Map<number, { qty: number; unitCost: string; cents: number }>();
  for (const l of d.lines ?? []) {
    const pl = pls.find((p) => String(p.id) === String(l.externalLineId ?? ''));
    if (!pl) throw new WmsOrderError(`The shipment has a line (${l.sku ?? '?'}, line ${l.externalLineId ?? 'none'}) that isn’t on ${po.number}.`);
    if (l.externalSku && l.externalSku !== String(pl.stockItemId)) throw new WmsOrderError(`Line ${pl.id} of ${po.number} was shipped as item ${l.externalSku}, not ${pl.stockItemId}.`);
    const qty = Number(l.qty);
    const cents = centsOf(l.cost ?? '');
    if (!Number.isInteger(qty) || qty < 0 || !Number.isFinite(cents) || cents < 0 || !/^\d+(\.\d+)?$/.test(String(l.unitCost ?? ''))) throw new WmsOrderError(`Line ${pl.id} of ${po.number}: quantity or cost unreadable.`);
    const prev = shipped.get(pl.id);
    shipped.set(pl.id, { qty: (prev?.qty ?? 0) + qty, unitCost: String(l.unitCost), cents: (prev?.cents ?? 0) + cents });
  }
  const total = [...shipped.values()].reduce((n, s) => n + s.cents, 0);
  if (d.total != null && centsOf(d.total) !== total) throw new WmsOrderError(`The shipment's lines come to ${(total / 100).toFixed(2)} but its total is ${d.total}.`);

  const [tr] = await tx.select().from(transfers).where(eq(transfers.poId, po.id)).for('update');
  const tls = tr ? await tx.select().from(transferLines).where(eq(transferLines.transferId, tr.id)) : [];
  const release: Parameters<typeof applyMovement>[2] = [];
  for (const pl of pls) {
    const s = shipped.get(pl.id) ?? { qty: 0, unitCost: '0', cents: 0 };
    const due = pl.quantity - pl.cancelled;
    if (s.qty > due) throw new WmsOrderError(`${s.qty} units shipped on line ${pl.id} of ${po.number}, but only ${due} were ordered.`);
    const unit = Math.round(Number(s.unitCost) * 100);
    await tx.update(poLines).set({ wmsShippedQty: s.qty, wmsUnitCost: s.unitCost, wmsCostCents: s.cents, ...(s.qty ? { unitCost: unit } : {}) }).where(eq(poLines.id, pl.id));
    // What didn't ship never will (an order ships once, complete or closed short): cancelled here and out of incoming
    const rest = due - s.qty;
    const tl = tls.find((t) => t.poLineId === pl.id);
    if (rest > 0 && tl) {
      await tx.update(poLines).set({ cancelled: pl.cancelled + rest }).where(eq(poLines.id, pl.id));
      await tx.update(transferLines).set({ cancelled: tl.cancelled + rest }).where(eq(transferLines.id, tl.id));
      release.push({ stockItemId: pl.stockItemId, locationId: po.destinationId, deltas: { incoming: -rest } });
    }
  }
  if (release.length) await applyMovement(tx, { organisationId, reason: 'transfer_cancelled', refType: 'transfer', refId: tr!.number, note: `Not shipped by the warehouse (${wo.externalOrderId})` }, release);
  // The order's value is now what the warehouse charged for what it shipped, to the cent
  await tx.update(purchaseOrders).set({ goodsTotal: total }).where(eq(purchaseOrders.id, po.id));
  if (!total && pls.every((p) => !(shipped.get(p.id)?.qty))) {
    // Nothing at all shipped: the order is over
    await tx.update(purchaseOrders).set({ status: 'cancelled', decisionNote: 'Nothing shipped by the warehouse.' }).where(eq(purchaseOrders.id, po.id));
    if (tr) await tx.update(transfers).set({ status: 'cancelled' }).where(eq(transfers.id, tr.id));
  }
  await tx.update(wmsOrders).set({
    status: 'shipped', wmsStatus: 'SHIPPED', wmsOrderNumber: wo.wmsOrderNumber ?? d.orderNumber ?? null, awbNumber: d.awbNumber ?? null, courier: d.courier ?? null,
    shipmentNumber: d.shipment ?? null, shippedAt: d.shippedAt ? new Date(d.shippedAt) : new Date(), totalCostCents: total, lastError: null, updatedAt: new Date(),
  }).where(eq(wmsOrders.id, wo.id));
  await notify(tx, organisationId, await staffWithRoles(tx, ['logistics', 'manager'], po.destinationId), { type: 'po.shipped', title: `${po.number} left the warehouse${d.awbNumber ? ` (AWB ${d.awbNumber})` : ''}`, body: `${[...shipped.values()].reduce((n, s) => n + s.qty, 0)} units, $${(total / 100).toFixed(2)} at warehouse cost.`, href: `/staff/purchasing/orders/${po.id}` });
  await writeAudit(tx, { organisationId, action: 'po.wms_shipped', entityType: 'purchase_order', entityId: po.id, after: { awb: d.awbNumber, total, lines: [...shipped].map(([id, s]) => ({ id, ...s })) } });
  return { already: false, total };
}

/** The WMS cancelled the order (order.cancelled): cancel the PO here too, if nothing has shipped or arrived. */
export async function applyCancelled(tx: Tx, organisationId: number, wo: WmsOrder, reason: string | undefined) {
  if (wo.status === 'cancelled') return;
  if (wo.status === 'shipped') throw new WmsOrderError(`The warehouse reports ${wo.externalOrderId} cancelled after it shipped.`);
  const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, wo.poId)).for('update');
  if (po && ['ordered', 'partially_received', 'approved'].includes(po.status)) {
    const [tr] = await tx.select().from(transfers).where(eq(transfers.poId, po.id)).for('update');
    if (tr) {
      const tl = await tx.select().from(transferLines).where(eq(transferLines.transferId, tr.id));
      const open = tl.map((l) => ({ l, n: l.quantity - l.accepted - l.rejected - l.cancelled })).filter((x) => x.n > 0);
      if (open.length) await applyMovement(tx, { organisationId, reason: 'transfer_cancelled', refType: 'transfer', refId: tr.number, note: 'Cancelled by the warehouse' }, open.map(({ l, n }) => ({ stockItemId: l.stockItemId, locationId: po.destinationId, deltas: { incoming: -n } })));
      for (const { l, n } of open) {
        await tx.update(transferLines).set({ cancelled: l.cancelled + n }).where(eq(transferLines.id, l.id));
        if (l.poLineId) await tx.update(poLines).set({ cancelled: sql`${poLines.cancelled} + ${n}` }).where(eq(poLines.id, l.poLineId));
      }
      await tx.update(transfers).set({ status: 'cancelled' }).where(eq(transfers.id, tr.id));
    }
    await tx.update(purchaseOrders).set({ status: 'cancelled', decisionNote: `Cancelled by the warehouse${reason ? `: ${reason}` : ''}` }).where(eq(purchaseOrders.id, po.id));
    await notify(tx, organisationId, await staffWithRoles(tx, ['owner', 'manager']), { type: 'po.cancelled', title: `The warehouse cancelled ${po.number}`, body: reason ?? '', href: `/staff/purchasing/orders/${po.id}` });
    await writeAudit(tx, { organisationId, action: 'po.wms_cancelled', entityType: 'purchase_order', entityId: po.id, after: { reason } });
  }
  await tx.update(wmsOrders).set({ status: 'cancelled', wmsStatus: 'CANCELLED', note: reason ?? null, updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
}

// ---- Receiving ----

/**
 * The part of a PO line's WMS cost one receipt takes out of in transit. Units are cumulative over the line's
 * receipts: once every shipped unit is accounted for (accepted, rejected or lost), the receipts add up to the line's
 * cost exactly; before that each takes its pro-rata share, rounded to the cent. The receipt's share is split between
 * accepted (inventory) and rejected or lost (transit loss) the same way.
 */
export function wmsCostSplit(line: { costCents: number; shippedQty: number }, before: { units: number; cents: number }, accept: number, loss: number) {
  const units = before.units + accept + loss;
  if (units > line.shippedQty) throw new WmsOrderError('More units than left the warehouse.');
  const upTo = units === line.shippedQty ? line.costCents : Math.round((line.costCents * units) / line.shippedQty);
  const share = upTo - before.cents;
  const value = accept + loss ? Math.round((share * accept) / (accept + loss)) : 0;
  return { value, loss: share - value };
}
