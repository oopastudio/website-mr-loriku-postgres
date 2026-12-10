// Transfers between locations (spec section 7) and location-first replenishment (spec section 12).
//
// draft → ready (committed at origin) → in_transit (leaves origin, incoming at destination) → received.
// Receiving accepts (available at destination, same lot), rejects (damaged at destination, so the units
// stay accounted for) or cancels (back to available at origin). A transfer can't close with unresolved units.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { lotPickOrder } from '@/modules/inventory/picking';
import { withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { idempotent } from '@/lib/idempotency';
import { allocate } from '@/lib/numbering';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { lotLevels, lots, stockLevels } from '@/modules/inventory/schema';
import { applyMovement } from '@/modules/inventory/service';
import { allocateBackorders } from '@/modules/orders/checkout';
import { locations } from '@/modules/platform/schema';
import { purchaseOrders, stockRules, supplierItems, suppliers, transferLines, transfers } from './schema';
import { PurchasingError } from './service';

const fail = (m: string): never => { throw new PurchasingError(m); };

export async function createTransfer(actor: Actor, input: { originId: number; destinationId: number; note?: string; lines: { lotId: number; quantity: number }[] }, ctx: { ip?: string | null; idempotencyKey?: string } = {}) {
  requirePermission(actor, 'transfer.create', { locationId: input.originId });
  if (input.originId === input.destinationId) fail('Choose two different locations.');
  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length) fail('Add what is moving.');
  if (lines.some((l) => !Number.isInteger(l.quantity))) fail('Quantities are whole numbers.');
  return withOrg(async (tx) => {
    // The form's key makes a double-click draft one transfer; the second click gets the first back (QA loop 2026-12-03, O2-5)
    if (ctx.idempotencyKey) return (await idempotent(tx, actor.organisationId, 'transfer.create', ctx.idempotencyKey, input, () => insertTransfer(tx, actor, input, lines, ctx))).result;
    return insertTransfer(tx, actor, input, lines, ctx);
  }, actor.organisationId);
}

async function insertTransfer(tx: Tx, actor: Actor, input: Parameters<typeof createTransfer>[1], lines: { lotId: number; quantity: number }[], ctx: { ip?: string | null }) {
  {
    const locs = await tx.select().from(locations).where(inArray(locations.id, [input.originId, input.destinationId]));
    if (locs.length !== 2) fail('Location not found.');
    const lotRows = await tx.select().from(lots).where(inArray(lots.id, lines.map((l) => l.lotId)));
    const { number } = await allocate(tx, actor.organisationId, 'transfer');
    const [{ id: trId }] = await tx.insert(transfers).values({ organisationId: actor.organisationId, number, originId: input.originId, destinationId: input.destinationId, status: 'draft', note: input.note?.trim() || null, createdBy: actor.staffId }).returning();
    const [tr] = await tx.select().from(transfers).where(eq(transfers.id, trId));
    await tx.insert(transferLines).values(lines.map((l) => ({ organisationId: actor.organisationId, transferId: tr.id, stockItemId: (lotRows.find((x) => x.id === l.lotId) ?? fail('Lot not found.')).stockItemId, lotId: l.lotId, quantity: l.quantity })));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'transfer.create', actorStaffId: actor.staffId, locationId: input.originId, entityType: 'transfer', entityId: tr.id, after: { number, lines }, ip: ctx.ip });
    return tr;
  }
}

async function lockTransfer(tx: Tx, id: number) {
  const [t] = await tx.select().from(transfers).where(eq(transfers.id, id)).for('update');
  if (!t) return fail('Transfer not found.');
  if (!t.originId || !t.destinationId) fail('Receipts against purchase orders are received from the purchase order.');
  return t as typeof t & { originId: number; destinationId: number };
}

/** draft → ready: the units are committed at the origin. */
export async function markReady(actor: Actor, id: number) {
  return withOrg(async (tx) => {
    const t = await lockTransfer(tx, id);
    requirePermission(actor, 'transfer.create', { locationId: t.originId });
    if (t.status !== 'draft') fail('Only a draft transfer can be made ready.');
    const lines = await tx.select().from(transferLines).where(eq(transferLines.transferId, id));
    await applyMovement(tx, { organisationId: actor.organisationId, reason: 'transfer_ready', staffId: actor.staffId, refType: 'transfer', refId: t.number }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: t.originId, lotId: l.lotId, deltas: { available: -l.quantity, committed: l.quantity } })));
    await tx.update(transfers).set({ status: 'ready' }).where(eq(transfers.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'transfer.ready', actorStaffId: actor.staffId, entityType: 'transfer', entityId: id });
  }, actor.organisationId);
}

/** ready → in_transit: leaves the origin, incoming at the destination. */
export async function shipTransfer(actor: Actor, id: number) {
  return withOrg(async (tx) => {
    const t = await lockTransfer(tx, id);
    requirePermission(actor, 'transfer.create', { locationId: t.originId });
    if (t.status !== 'ready') fail('Mark the transfer ready before it ships.');
    const lines = await tx.select().from(transferLines).where(eq(transferLines.transferId, id));
    const base = { organisationId: actor.organisationId, staffId: actor.staffId, refType: 'transfer', refId: t.number };
    await applyMovement(tx, { ...base, reason: 'transfer_shipped' }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: t.originId, lotId: l.lotId, deltas: { committed: -l.quantity } })));
    await applyMovement(tx, { ...base, reason: 'transfer_incoming' }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: t.destinationId, deltas: { incoming: l.quantity } })));
    await tx.update(transfers).set({ status: 'in_transit', shippedAt: new Date() }).where(eq(transfers.id, id));
    await notify(tx, actor.organisationId, await staffWithRoles(tx, ['logistics', 'manager'], t.destinationId), { type: 'transfer.shipped', title: `${t.number} is on its way`, href: `/staff/inventory/transfers/${id}` });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'transfer.ship', actorStaffId: actor.staffId, entityType: 'transfer', entityId: id });
  }, actor.organisationId);
}

export async function receiveTransfer(actor: Actor, id: number, input: { lines: { lineId: number; accept: number; reject?: number; cancel?: number }[] }, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const t = await lockTransfer(tx, id);
    requirePermission(actor, 'transfer.receive', { locationId: t.destinationId });
    if (!['in_transit', 'partially_received'].includes(t.status)) fail('Only a transfer on its way can be received.');
    const tls = await tx.select().from(transferLines).where(eq(transferLines.transferId, id));
    const base = { organisationId: actor.organisationId, staffId: actor.staffId, refType: 'transfer', refId: t.number };
    const acc: Parameters<typeof applyMovement>[2] = [], rej: Parameters<typeof applyMovement>[2] = [], can: Parameters<typeof applyMovement>[2] = [];
    for (const l of input.lines) {
      const tl = tls.find((x) => x.id === l.lineId) ?? fail('That line isn’t on this transfer.');
      const reject = l.reject ?? 0, cancel = l.cancel ?? 0;
      if ([l.accept, reject, cancel].some((n) => !Number.isInteger(n) || n < 0)) fail('Quantities are whole numbers.');
      if (l.accept + reject + cancel > tl.quantity - tl.accepted - tl.rejected - tl.cancelled) fail('More units than are still expected on a line.');
      if (l.accept) acc.push({ stockItemId: tl.stockItemId, locationId: t.destinationId, lotId: tl.lotId, deltas: { incoming: -l.accept, available: l.accept } });
      if (reject) rej.push({ stockItemId: tl.stockItemId, locationId: t.destinationId, lotId: tl.lotId, deltas: { incoming: -reject, damaged: reject } });
      if (cancel) {
        can.push({ stockItemId: tl.stockItemId, locationId: t.destinationId, deltas: { incoming: -cancel } });
        can.push({ stockItemId: tl.stockItemId, locationId: t.originId, lotId: tl.lotId, deltas: { available: cancel } });
      }
      Object.assign(tl, { accepted: tl.accepted + l.accept, rejected: tl.rejected + reject, cancelled: tl.cancelled + cancel });
      await tx.update(transferLines).set({ accepted: tl.accepted, rejected: tl.rejected, cancelled: tl.cancelled }).where(eq(transferLines.id, tl.id));
    }
    if (acc.length) await applyMovement(tx, { ...base, reason: 'received' }, acc);
    for (const a of acc) await allocateBackorders(tx, actor.organisationId, a.stockItemId, a.locationId);
    if (rej.length) await applyMovement(tx, { ...base, reason: 'received_rejected' }, rej);
    if (can.length) await applyMovement(tx, { ...base, reason: 'transfer_cancelled' }, can);
    const done = tls.every((x) => x.accepted + x.rejected + x.cancelled >= x.quantity);
    await tx.update(transfers).set({ status: done ? 'received' : 'partially_received', receivedAt: done ? new Date() : null }).where(eq(transfers.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'transfer.receive', actorStaffId: actor.staffId, locationId: t.destinationId, entityType: 'transfer', entityId: id, after: input, ip: ctx.ip });
    // What didn't arrive whole, so the message doesn't say "in full" (QA loop 2026-12-03, L1 O-21)
    const rejected = tls.reduce((n, x) => n + x.rejected, 0), cancelled = tls.reduce((n, x) => n + x.cancelled, 0);
    return { done, rejected, cancelled };
  }, actor.organisationId);
}

/** Cancels a transfer before it ships; committed units go back to available (spec section 7). */
export async function cancelTransfer(actor: Actor, id: number) {
  return withOrg(async (tx) => {
    const t = await lockTransfer(tx, id);
    requirePermission(actor, 'transfer.create', { locationId: t.originId });
    if (!['draft', 'ready'].includes(t.status)) fail('A transfer on its way is cancelled line by line when it is received.');
    if (t.status === 'ready') {
      const lines = await tx.select().from(transferLines).where(eq(transferLines.transferId, id));
      await applyMovement(tx, { organisationId: actor.organisationId, reason: 'transfer_cancelled', staffId: actor.staffId, refType: 'transfer', refId: t.number }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: t.originId, lotId: l.lotId, deltas: { committed: -l.quantity, available: l.quantity } })));
    }
    await tx.update(transfers).set({ status: 'cancelled' }).where(eq(transfers.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'transfer.cancel', actorStaffId: actor.staffId, entityType: 'transfer', entityId: id });
  }, actor.organisationId);
}

// ---- Replenishment ----

export async function setStockRule(actor: Actor, input: { stockItemId: number; locationId: number; minQty: number; maxQty: number }) {
  requirePermission(actor, 'transfer.create', { locationId: input.locationId });
  if (!Number.isInteger(input.minQty) || !Number.isInteger(input.maxQty) || input.minQty < 0 || input.maxQty < input.minQty) fail('Minimum is 0 or more and maximum at least the minimum.');
  return withOrg(async (tx) => {
    if (input.maxQty === 0) return tx.delete(stockRules).where(and(eq(stockRules.stockItemId, input.stockItemId), eq(stockRules.locationId, input.locationId)));
    await tx.insert(stockRules).values({ organisationId: actor.organisationId, ...input }).onConflictDoUpdate({ target: [stockRules.stockItemId, stockRules.locationId], set: { minQty: input.minQty, maxQty: input.maxQty, updatedAt: new Date() } });
  }, actor.organisationId);
}

export type Suggestion =
  | { kind: 'transfer'; stockItemId: number; fromId: number; toId: number; quantity: number }
  | { kind: 'purchase'; stockItemId: number; toId: number; quantity: number; supplierId: number | null };

/**
 * Location-first replenishment: where available + incoming is below the minimum, top up to the maximum,
 * first from other locations' stock above their own minimum (warehouses first), then by purchase order
 * from the preferred supplier, rounded up to the case pack and minimum order.
 */
export async function suggestions(tx: Tx): Promise<Suggestion[]> {
  const rules = await tx.select().from(stockRules);
  const levels = await tx.select().from(stockLevels);
  const locs = await tx.select().from(locations).where(eq(locations.active, true));
  const level = (item: number, loc: number) => levels.find((l) => l.stockItemId === item && l.locationId === loc);
  const ruleOf = (item: number, loc: number) => rules.find((r) => r.stockItemId === item && r.locationId === loc);
  const spare = new Map<string, number>();
  const spareOf = (item: number, loc: number) => {
    const k = `${item}:${loc}`;
    if (!spare.has(k)) spare.set(k, Math.max(0, (level(item, loc)?.available ?? 0) - (ruleOf(item, loc)?.minQty ?? 0)));
    return spare.get(k)!;
  };
  const out: Suggestion[] = [];
  const order = [...locs].sort((a, b) => (a.type === 'warehouse' ? 0 : 1) - (b.type === 'warehouse' ? 0 : 1) || a.code.localeCompare(b.code));
  for (const r of rules.sort((a, b) => a.stockItemId - b.stockItemId || a.locationId - b.locationId)) {
    const l = level(r.stockItemId, r.locationId);
    const have = (l?.available ?? 0) + (l?.incoming ?? 0);
    if (have >= r.minQty) continue;
    let need = r.maxQty - have;
    for (const src of order) {
      if (src.id === r.locationId || need <= 0) continue;
      const q = Math.min(need, spareOf(r.stockItemId, src.id));
      if (q > 0) {
        out.push({ kind: 'transfer', stockItemId: r.stockItemId, fromId: src.id, toId: r.locationId, quantity: q });
        spare.set(`${r.stockItemId}:${src.id}`, spareOf(r.stockItemId, src.id) - q);
        need -= q;
      }
    }
    if (need > 0) {
      const [si] = await tx.select().from(supplierItems).where(eq(supplierItems.stockItemId, r.stockItemId)).orderBy(sql`${supplierItems.preferred} desc`, asc(supplierItems.id)).limit(1);
      const pack = si?.casePack ?? 1;
      const q = Math.max(si?.minOrder ?? 1, Math.ceil(need / pack) * pack);
      out.push({ kind: 'purchase', stockItemId: r.stockItemId, toId: r.locationId, quantity: q, supplierId: si?.supplierId ?? null });
    }
  }
  return out;
}

/** Turns suggestions into draft transfers (lots earliest expiry first) and draft purchase orders, grouped. */
export async function createFromSuggestions(actor: Actor, picked: Suggestion[]) {
  // Check every permission before drafting anything, so a refusal never leaves half the drafts behind
  for (const s of picked) {
    if (s.kind === 'transfer') requirePermission(actor, 'transfer.create', { locationId: s.fromId });
    else if (s.supplierId) requirePermission(actor, 'po.draft');
  }
  const made = { transfers: [] as string[], orders: [] as string[] };
  const moves = new Map<string, Extract<Suggestion, { kind: 'transfer' }>[]>();
  const buys = new Map<string, Extract<Suggestion, { kind: 'purchase' }>[]>();
  for (const s of picked) {
    if (s.kind === 'transfer') moves.set(`${s.fromId}:${s.toId}`, [...(moves.get(`${s.fromId}:${s.toId}`) ?? []), s]);
    else if (s.supplierId) buys.set(`${s.supplierId}:${s.toId}`, [...(buys.get(`${s.supplierId}:${s.toId}`) ?? []), s]);
  }
  for (const group of moves.values()) {
    const lines: { lotId: number; quantity: number }[] = [];
    await withOrg(async (tx) => {
      for (const s of group) {
        let left = s.quantity;
        const lotRows = await tx.select({ lotId: lotLevels.lotId, available: lotLevels.available }).from(lotLevels).innerJoin(lots, eq(lots.id, lotLevels.lotId))
          .where(and(eq(lotLevels.stockItemId, s.stockItemId), eq(lotLevels.locationId, s.fromId), sql`${lotLevels.available} > 0`)).orderBy(...lotPickOrder()); // (29 Nov test, R2-M12)
        for (const lr of lotRows) { if (left <= 0) break; const q = Math.min(left, lr.available); lines.push({ lotId: lr.lotId, quantity: q }); left -= q; }
      }
    }, actor.organisationId);
    if (lines.length) made.transfers.push((await createTransfer(actor, { originId: group[0].fromId, destinationId: group[0].toId, note: 'From replenishment suggestions', lines })).number);
  }
  const { createPo, setPoLine } = await import('./service');
  for (const group of buys.values()) {
    const po = await createPo(actor, { supplierId: group[0].supplierId!, destinationId: group[0].toId, note: 'From replenishment suggestions' });
    for (const s of group) {
      const [si] = await withOrg((tx) => tx.select().from(supplierItems).where(and(eq(supplierItems.supplierId, s.supplierId!), eq(supplierItems.stockItemId, s.stockItemId))), actor.organisationId);
      await setPoLine(actor, po.id, { stockItemId: s.stockItemId, quantity: s.quantity, unitCost: si?.lastCost ?? 0 });
    }
    made.orders.push(po.number);
  }
  return made;
}

/** Open purchase orders and transfers still to arrive at a location (for Logistics' dashboard). */
export async function toReceive(tx: Tx, locationId?: number | null) {
  const po = await tx.select({ id: purchaseOrders.id, number: purchaseOrders.number, supplier: suppliers.name, expectedOn: purchaseOrders.expectedOn }).from(purchaseOrders).innerJoin(suppliers, eq(suppliers.id, purchaseOrders.supplierId))
    .where(and(inArray(purchaseOrders.status, ['ordered', 'partially_received']), locationId ? eq(purchaseOrders.destinationId, locationId) : sql`true`));
  const tr = await tx.select({ id: transfers.id, number: transfers.number }).from(transfers)
    .where(and(inArray(transfers.status, ['in_transit', 'partially_received']), sql`${transfers.originId} is not null`, locationId ? eq(transfers.destinationId, locationId) : sql`true`));
  return { po, tr };
}

