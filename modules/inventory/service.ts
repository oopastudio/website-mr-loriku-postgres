// Inventory service: the only code that changes stock (brief A4.1–A4.2, spec section 3).
// Every change is a "movement": stock level and lot level updates plus their ledger rows, in one
// transaction, with a version check per level. The database rejects anything that doesn't add up.

import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { catalogChanged } from '@/lib/catalog-changes';
import { idempotent } from '@/lib/idempotency';
import { allocate } from '@/lib/numbering';
import { PermissionDenied, requirePermission, type Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { consumeApproval, notify, requestApproval, staffWithRoles } from '@/modules/approvals/service';
import { categories, products, variants } from '@/modules/catalogue/schema';
import { ledgerEntries, lotLevels, lots, stockCountLines, stockCounts, stockItems, stockLevels, type StockState } from './schema';

export class InventoryError extends Error {
  readonly status: number = 400;
}
export class VersionConflict extends InventoryError {
  readonly status = 409;
  constructor(readonly stockItemId: number, readonly locationId: number, readonly expected: number, readonly actual: number) {
    super('This stock changed since you loaded it. Reload and try again.');
  }
}
export class ApprovalRequired extends InventoryError {
  readonly status = 403;
  constructor(permission: string) {
    super(`Your role needs a Manager’s approval for ${permission}. Approval requests arrive with the till (M3).`);
  }
}

/** Ledger reasons (spec section 3), snake_case. */
export const REASONS = ['sale', 'order_placed', 'fulfilled', 'order_cancelled', 'restock', 'return_damaged', 'transfer_ready', 'transfer_shipped',
  'transfer_incoming', 'received', 'received_rejected', 'transfer_cancelled', 'damaged', 'on_hold', 'released', 'count', 'correction', 'shrinkage', 'opening', 'returned_to_supplier', 'consumed'] as const;
export type Reason = (typeof REASONS)[number];

const LOT_STATES = ['available', 'committed', 'damaged', 'on_hold'] as const;
const COL = { available: 'available', committed: 'committed', damaged: 'damaged', on_hold: 'onHold', incoming: 'incoming' } as const;

export type MoveLine = {
  stockItemId: number;
  locationId: number;
  lotId?: number | null; // required when an on-hand state changes
  deltas: Partial<Record<StockState, number>>;
  expectedVersion?: number; // the stock level version the caller read (compare-and-swap)
};
export type MoveContext = { organisationId: number; reason: Reason; staffId?: number | null; deviceId?: number | null; refType?: string; refId?: string | number; note?: string; allowNegative?: boolean };

/**
 * Applies stock movements inside the caller's transaction and returns the ledger group id.
 * Levels are locked in a fixed order (item, location) so concurrent movements can't deadlock.
 */
export async function applyMovement(tx: Tx, ctx: MoveContext, lines: MoveLine[]): Promise<string> {
  const groupId = randomUUID();
  const sorted = [...lines].sort((a, b) => a.stockItemId - b.stockItemId || a.locationId - b.locationId || (a.lotId ?? 0) - (b.lotId ?? 0));
  for (const line of sorted) {
    const touched = (Object.entries(line.deltas) as [StockState, number][]).filter(([, d]) => d);
    if (!touched.length) continue;
    if (touched.some(([s]) => (LOT_STATES as readonly string[]).includes(s)) && !line.lotId) throw new InventoryError('Choose the lot this stock belongs to.');

    // Stock level: create at zero if new, lock, check version, apply
    await tx.insert(stockLevels).values({ organisationId: ctx.organisationId, stockItemId: line.stockItemId, locationId: line.locationId }).onConflictDoUpdate({ target: [stockLevels.stockItemId, stockLevels.locationId], set: { stockItemId: sql`${stockLevels.stockItemId}` } });
    const [lvl] = await tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, line.stockItemId), eq(stockLevels.locationId, line.locationId))).for('update');
    if (line.expectedVersion != null && lvl.version !== line.expectedVersion) throw new VersionConflict(line.stockItemId, line.locationId, line.expectedVersion, lvl.version);
    const next = { ...lvl };
    for (const [state, d] of touched) next[COL[state]] += d;
    if (next.available < 0 && !ctx.allowNegative) throw new InventoryError(`Not enough stock: only ${lvl.available} available.`);
    for (const s of ['committed', 'damaged', 'onHold', 'incoming'] as const) if (next[s] < 0) throw new InventoryError(`Not enough stock in ${s}.`);
    await tx.update(stockLevels).set({ available: next.available, committed: next.committed, damaged: next.damaged, onHold: next.onHold, incoming: next.incoming, version: lvl.version + 1, updatedAt: new Date() })
      .where(and(eq(stockLevels.stockItemId, line.stockItemId), eq(stockLevels.locationId, line.locationId)));

    // Lot level for the on-hand states
    const lotTouched = touched.filter(([s]) => s !== 'incoming');
    if (line.lotId && lotTouched.length) {
      await tx.insert(lotLevels).values({ organisationId: ctx.organisationId, lotId: line.lotId, locationId: line.locationId, stockItemId: line.stockItemId }).onConflictDoUpdate({ target: [lotLevels.lotId, lotLevels.locationId], set: { lotId: sql`${lotLevels.lotId}` } });
      const [ll] = await tx.select().from(lotLevels).where(and(eq(lotLevels.lotId, line.lotId), eq(lotLevels.locationId, line.locationId))).for('update');
      if (ll.stockItemId !== line.stockItemId) throw new InventoryError('That lot belongs to a different item.');
      const nl = { ...ll };
      for (const [state, d] of lotTouched) nl[COL[state as (typeof LOT_STATES)[number]]] += d;
      if (nl.available < 0 && !ctx.allowNegative) throw new InventoryError(`Not enough stock in that lot: only ${ll.available} available.`);
      for (const s of ['committed', 'damaged', 'onHold'] as const) if (nl[s] < 0) throw new InventoryError(`Not enough stock in that lot (${s}).`);
      await tx.update(lotLevels).set({ available: nl.available, committed: nl.committed, damaged: nl.damaged, onHold: nl.onHold, updatedAt: new Date() })
        .where(and(eq(lotLevels.lotId, line.lotId), eq(lotLevels.locationId, line.locationId)));
    }

    // Running balances (a BEFORE INSERT trigger on Postgres): previous row for the same item/location/state
    // (and lot) + delta. Safe because the stock level (and lot level) rows are locked FOR UPDATE above.
    const rows = [];
    for (const [state, delta] of touched) {
      const lotId = state === 'incoming' ? null : line.lotId ?? null;
      const [prev] = await tx.select({ q: ledgerEntries.qtyAfter }).from(ledgerEntries)
        .where(and(eq(ledgerEntries.stockItemId, line.stockItemId), eq(ledgerEntries.locationId, line.locationId), eq(ledgerEntries.state, state)))
        .orderBy(desc(ledgerEntries.id)).limit(1);
      let lotQtyAfter: number | null = null;
      if (lotId) {
        const [prevLot] = await tx.select({ q: ledgerEntries.lotQtyAfter }).from(ledgerEntries)
          .where(and(eq(ledgerEntries.lotId, lotId), eq(ledgerEntries.locationId, line.locationId), eq(ledgerEntries.state, state)))
          .orderBy(desc(ledgerEntries.id)).limit(1);
        lotQtyAfter = (prevLot?.q ?? 0) + delta;
      }
      rows.push({
        organisationId: ctx.organisationId, groupId, stockItemId: line.stockItemId, locationId: line.locationId, lotId,
        state, delta, qtyAfter: (prev?.q ?? 0) + delta, lotQtyAfter, reason: ctx.reason, refType: ctx.refType ?? null, refId: ctx.refId == null ? null : String(ctx.refId), note: ctx.note ?? null,
        staffId: ctx.staffId ?? null, deviceId: ctx.deviceId ?? null,
      });
    }
    await tx.insert(ledgerEntries).values(rows);
  }
  // Sales, receipts, adjustments, transfers and counts all land here: the shop's stock badges follow
  // (the catalogue reloads on its next page, lib/catalog-sync.ts).
  catalogChanged();
  return groupId;
}

// ---- Lots ----

/** Today in Dili (YYYY-MM-DD), for lot expiry. */
export const todayInDili = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(d);

/** A lot code for stock without a supplier batch: L-{YYMMDD}-{nn} (spec section 12). */
export async function newLotCode(tx: Tx, organisationId: number) {
  return (await allocate(tx, organisationId, 'internal_lot')).number;
}

async function requireExpiryIfNeeded(tx: Tx, stockItemId: number, expiresOn: string | null | undefined) {
  if (expiresOn) return;
  const [row] = await tx.select({ required: categories.expiryRequired }).from(stockItems)
    .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .leftJoin(categories, eq(categories.id, products.categoryId)).where(eq(stockItems.id, stockItemId));
  if (row?.required) throw new InventoryError('This category needs an expiry date on every lot.');
}

export async function createLot(tx: Tx, actor: Actor, input: { stockItemId: number; code?: string; supplierLot?: string; expiresOn?: string | null; note?: string }) {
  await requireExpiryIfNeeded(tx, input.stockItemId, input.expiresOn);
  const code = input.code?.trim().toUpperCase() || (await newLotCode(tx, actor.organisationId));
  const [existing] = await tx.select().from(lots).where(and(eq(lots.stockItemId, input.stockItemId), eq(lots.code, code)));
  if (existing) return existing;
  const [{ id }] = await tx.insert(lots).values({ organisationId: actor.organisationId, stockItemId: input.stockItemId, code, supplierLot: input.supplierLot || null, expiresOn: input.expiresOn || null, note: input.note || null, createdBy: actor.staffId }).returning();
  const [lot] = await tx.select().from(lots).where(eq(lots.id, id));
  return lot;
}

// ---- Adjustments (stock.adjust: Owner, Manager; Logistics needs approval) ----

export const ADJUST_KINDS = {
  correction: { label: 'Correction (count was wrong)', reason: 'correction' },
  shrinkage: { label: 'Shrinkage (lost or stolen)', reason: 'shrinkage' },
  damaged: { label: 'Move to damaged', reason: 'damaged' },
  on_hold: { label: 'Put on hold', reason: 'on_hold' },
  release_hold: { label: 'Release from hold', reason: 'released' },
  write_off_damaged: { label: 'Write off damaged stock', reason: 'shrinkage' },
} as const;
export type AdjustKind = keyof typeof ADJUST_KINDS;

export type AdjustInput = { stockItemId: number; locationId: number; lotId: number | null; newLot?: { code?: string; supplierLot?: string; expiresOn?: string | null }; kind: AdjustKind; quantity: number; note: string; expectedVersion: number; idempotencyKey: string; approvalId?: number | null };
type AdjustDetails = Pick<AdjustInput, 'stockItemId' | 'locationId' | 'lotId' | 'newLot' | 'kind' | 'quantity' | 'note'>;

/** What a change takes out of which state (the state it can't take more than is there). */
const ADJUST_TAKES: Record<AdjustKind, { col: 'available' | 'damaged' | 'onHold'; word: string } | null> = {
  correction: { col: 'available', word: 'available' }, shrinkage: { col: 'available', word: 'available' }, damaged: { col: 'available', word: 'available' },
  on_hold: { col: 'available', word: 'available' }, release_hold: { col: 'onHold', word: 'on hold' }, write_off_damaged: { col: 'damaged', word: 'damaged' },
};

/**
 * Refuses a change that can't be applied with the stock there now, with a message saying what is there
 * (29 Nov test, R2-M11: "shrink 50 of 3" or "release from an empty hold" went to the Manager and failed later).
 */
async function checkAdjustPossible(tx: Tx, d: Pick<AdjustDetails, 'stockItemId' | 'locationId' | 'lotId' | 'kind' | 'quantity'>) {
  const takes = ADJUST_TAKES[d.kind];
  const out = d.kind === 'correction' ? -d.quantity : d.quantity; // how much leaves that state
  if (!takes || out <= 0) return;
  if (!d.lotId) throw new InventoryError('Choose the lot this stock belongs to.');
  const [ll] = await tx.select().from(lotLevels).where(and(eq(lotLevels.lotId, d.lotId), eq(lotLevels.locationId, d.locationId)));
  if (ll && ll.stockItemId !== d.stockItemId) throw new InventoryError('That lot belongs to a different item.');
  const there = ll?.[takes.col] ?? 0;
  if (out > there) {
    throw new InventoryError(there
      ? `Only ${there} ${takes.word} in that lot here, so ${out} can’t be taken out. Check the quantity and the lot.`
      : `Nothing is ${takes.word} in that lot here, so this change can’t be made. Check the lot and the location.`);
  }
}

/** Logistics ask for a stock change: the request carries the change, and applying it later uses exactly that. */
/** No single stock change is this big: a typo, not a delivery (QA loop 2026-12-03, L1 O-27). */
export const MAX_ADJUST_QTY = 100_000;
const checkSize = (q: number) => { if (Math.abs(Math.trunc(q)) > MAX_ADJUST_QTY) throw new InventoryError('That is more than 100,000 units in one change. Check the quantity; for a large delivery, receive it on a purchase order.'); };

const COUNT_DISCARDED = 'This count was discarded, so it can’t change. Start a new count.';
const WHOLE_UNITS = 'Enter a whole number of units, like 2 or -3.';

export async function requestStockAdjust(actor: Actor, input: AdjustDetails & { reason: string }) {
  if (!(input.kind in ADJUST_KINDS)) throw new InventoryError('Choose what kind of change this is.');
  if (!Number.isInteger(input.quantity)) throw new InventoryError(WHOLE_UNITS); // 2.5 was saved as 2 (QA loop 2026-12-03, O2-10)
  if (!Math.trunc(input.quantity) || (input.kind !== 'correction' && input.quantity < 0)) throw new InventoryError('Enter a quantity (negative only for corrections).');
  checkSize(input.quantity);
  if (!input.note?.trim()) throw new InventoryError('Add a note saying why.');
  const details: AdjustDetails = { stockItemId: input.stockItemId, locationId: input.locationId, lotId: input.lotId, newLot: input.newLot, kind: input.kind, quantity: Math.trunc(input.quantity), note: input.note.trim() };
  return withOrg(async (tx) => {
    await checkAdjustPossible(tx, details); // 29 Nov test, R2-M11
    return requestApproval(tx, actor, { type: 'stock_adjust', refType: 'stock_item', refId: String(input.stockItemId), details, reason: input.reason, note: input.note.trim(), locationId: input.locationId });
  }, actor.organisationId);
}

export async function adjustStock(actor: Actor, input: AdjustInput, ctx: { ip?: string | null; deviceId?: number | null } = {}) {
  const d = requirePermission(actor, 'stock.adjust', { locationId: input.locationId });
  if (d.outcome === 'approval') {
    if (!input.approvalId) throw new ApprovalRequired('stock.adjust');
    // Only the change that was approved: take it from the request
    const [r] = await withOrg((tx) => tx.select().from(approvalRequests).where(eq(approvalRequests.id, input.approvalId!)), actor.organisationId);
    const a = (r?.details ?? {}) as Partial<AdjustDetails>;
    if (!r || r.type !== 'stock_adjust' || a.stockItemId !== input.stockItemId) throw new InventoryError('That approval is for a different item.');
    input = { ...input, locationId: a.locationId!, lotId: a.lotId ?? null, newLot: a.newLot, kind: a.kind!, quantity: a.quantity!, note: a.note! };
  }
  if (!Number.isInteger(input.quantity)) throw new InventoryError(WHOLE_UNITS); // 2.5 was saved as 2 (QA loop 2026-12-03, O2-10)
  const q = Math.trunc(input.quantity);
  if (!q || (input.kind !== 'correction' && q < 0)) throw new InventoryError('Enter a quantity (negative only for corrections).');
  checkSize(q);
  if (!input.note?.trim()) throw new InventoryError('Add a note saying why.');
  const deltas: Partial<Record<StockState, number>> = {
    correction: { available: q },
    shrinkage: { available: -q },
    damaged: { available: -q, damaged: q },
    on_hold: { available: -q, on_hold: q },
    release_hold: { on_hold: -q, available: q },
    write_off_damaged: { damaged: -q },
  }[input.kind];
  const reason = ADJUST_KINDS[input.kind].reason as Reason;
  return withOrg(async (tx) => {
    const { result } = await idempotent(tx, actor.organisationId, 'stock.adjust', input.idempotencyKey, input, async () => {
      if (input.approvalId && d.outcome === 'approval') await consumeApproval(tx, actor.organisationId, input.approvalId, { type: 'stock_adjust', refType: 'stock_item', refId: String(input.stockItemId), staffId: actor.staffId });
      if (!input.lotId && !(input.kind === 'correction' && q > 0)) throw new InventoryError('Choose the lot this stock belongs to.');
      await checkAdjustPossible(tx, { ...input, quantity: q }); // a clear message instead of "Not enough stock" (29 Nov test, R2-M11)
      const lotId = input.lotId ?? (await createLot(tx, actor, { stockItemId: input.stockItemId, ...input.newLot })).id;
      const groupId = await applyMovement(tx, { organisationId: actor.organisationId, reason, staffId: actor.staffId, deviceId: ctx.deviceId, refType: 'adjustment', note: input.note.trim() },
        [{ stockItemId: input.stockItemId, locationId: input.locationId, lotId, deltas, expectedVersion: input.expectedVersion }]);
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'stock.adjust', actorStaffId: actor.staffId, locationId: input.locationId, entityType: 'stock_item', entityId: input.stockItemId,
        after: { kind: input.kind, quantity: q, lotId, note: input.note.trim(), groupId, approval: input.approvalId ?? null }, ip: ctx.ip, deviceId: ctx.deviceId });
      return { groupId };
    });
    return result;
  }, actor.organisationId);
}

// ---- Stock counts (stock.count.submit: Owner, Manager, Logistics; stock.count.approve: Owner, Manager) ----

export async function createCount(actor: Actor, locationId: number, note?: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'stock.count.submit', { locationId });
  return withOrg(async (tx) => {
    const { number } = await allocate(tx, actor.organisationId, 'stock_count');
    const [{ id }] = await tx.insert(stockCounts).values({ organisationId: actor.organisationId, number, locationId, note: note || null, createdBy: actor.staffId }).returning();
    const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'stock_count.create', actorStaffId: actor.staffId, locationId, entityType: 'stock_count', entityId: c.id, after: { number }, ip: ctx.ip });
    return c;
  }, actor.organisationId);
}

async function openCount(tx: Tx, countId: number) {
  const [c] = await tx.select().from(stockCounts).where(eq(stockCounts.id, countId)).for('update');
  if (!c) throw new InventoryError('Count not found.');
  return c;
}

/** Records the counted quantity for one lot (creating the lot when it's new, e.g. opening stock). */
export async function setCountLine(actor: Actor, countId: number, input: { stockItemId: number; lotId?: number | null; newLot?: { code?: string; supplierLot?: string; expiresOn?: string | null }; counted: number; confirmExpired?: boolean }) {
  return withOrg(async (tx) => {
    const c = await openCount(tx, countId);
    requirePermission(actor, 'stock.count.submit', { locationId: c.locationId });
    if (c.status !== 'open') throw new InventoryError(c.status === 'discarded' ? COUNT_DISCARDED : 'This count is already submitted.'); // QA loop 2026-12-03, O2-11
    if (!Number.isInteger(input.counted) || input.counted < 0) throw new InventoryError('Counted quantity must be 0 or more.');
    // A new lot that has already expired needs a tick to confirm it (29 Nov test, R2-M12)
    const exp = input.lotId ? null : input.newLot?.expiresOn;
    if (exp && exp < todayInDili() && !input.confirmExpired) throw new InventoryError(`That lot expired on ${exp}. Check the date, or tick “It has expired” to count it anyway, then move it to damaged or on hold.`);
    const lotId = input.lotId ?? (await createLot(tx, actor, { stockItemId: input.stockItemId, ...input.newLot })).id;
    const [lot] = await tx.select().from(lots).where(eq(lots.id, lotId));
    if (!lot || lot.stockItemId !== input.stockItemId) throw new InventoryError('That lot belongs to a different item.');
    // What the system expects is taken now, when the line is counted: a sale between counting and submitting
    // is then kept instead of being added back by the count (29 Nov test, R2-M2).
    const [ll] = await tx.select({ available: lotLevels.available }).from(lotLevels).where(and(eq(lotLevels.lotId, lotId), eq(lotLevels.locationId, c.locationId)));
    const expected = ll?.available ?? 0;
    await tx.insert(stockCountLines).values({ organisationId: actor.organisationId, countId, stockItemId: input.stockItemId, lotId, counted: input.counted, expected })
      .onConflictDoUpdate({ target: [stockCountLines.countId, stockCountLines.lotId], set: { counted: input.counted, expected } });
  }, actor.organisationId);
}

/** An open count that isn't wanted (started by mistake, or started again): its lines go and it is marked
 *  discarded. Stock never changed, so nothing else moves (QA loop 2026-12-03, L1 O-29). */
export async function discardCount(actor: Actor, countId: number, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const c = await openCount(tx, countId);
    requirePermission(actor, 'stock.count.submit', { locationId: c.locationId });
    if (c.status === 'discarded') return;
    if (c.status !== 'open') throw new InventoryError('Only an open count can be discarded. A submitted count is approved or rejected.');
    // The counted lines stay on the discarded count as a record of what was counted (QA loop 2026-12-03, O2-11)
    await tx.update(stockCounts).set({ status: 'discarded', decidedBy: actor.staffId, decidedAt: new Date() }).where(eq(stockCounts.id, countId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'stock_count.discard', actorStaffId: actor.staffId, locationId: c.locationId, entityType: 'stock_count', entityId: countId, ip: ctx.ip });
  }, actor.organisationId);
}

export async function removeCountLine(actor: Actor, countId: number, lineId: number) {
  return withOrg(async (tx) => {
    const c = await openCount(tx, countId);
    requirePermission(actor, 'stock.count.submit', { locationId: c.locationId });
    if (c.status !== 'open') throw new InventoryError(c.status === 'discarded' ? COUNT_DISCARDED : 'This count is already submitted.'); // QA loop 2026-12-03, O2-11
    await tx.delete(stockCountLines).where(and(eq(stockCountLines.id, lineId), eq(stockCountLines.countId, countId)));
  }, actor.organisationId);
}

export async function submitCount(actor: Actor, countId: number, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const c = await openCount(tx, countId);
    requirePermission(actor, 'stock.count.submit', { locationId: c.locationId });
    // A double-click: the first click submitted it, so the second is not an error (QA loop 2026-12-03, L1 O-11)
    if (c.status === 'submitted' && c.submittedBy === actor.staffId) return;
    if (c.status !== 'open') throw new InventoryError(c.status === 'discarded' ? COUNT_DISCARDED : 'This count is already submitted.'); // QA loop 2026-12-03, O2-11
    const lines = await tx.select().from(stockCountLines).where(eq(stockCountLines.countId, countId));
    if (!lines.length) throw new InventoryError('Count at least one item before submitting.');
    // Each line's expected figure was taken when it was counted (29 Nov test, R2-M2); lines saved before that fix get it now
    await tx.execute(sql`update stock_count_lines l set expected = coalesce((select ll.available from lot_levels ll where ll.lot_id = l.lot_id and ll.location_id = ${c.locationId}), 0) where l.count_id = ${countId} and l.expected is null`);
    await tx.update(stockCounts).set({ status: 'submitted', submittedBy: actor.staffId, submittedAt: new Date() }).where(eq(stockCounts.id, countId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'stock_count.submit', actorStaffId: actor.staffId, locationId: c.locationId, entityType: 'stock_count', entityId: countId, after: { lines: lines.length }, ip: ctx.ip });
    const approvers = (await staffWithRoles(tx, ['owner', 'manager'], c.locationId)).filter((id) => id !== actor.staffId);
    await notify(tx, actor.organisationId, approvers, { type: 'stock_count.submitted', title: `Stock count ${c.number} to approve`, body: `${lines.length} item${lines.length === 1 ? '' : 's'} counted by ${actor.name}`, href: `/staff/inventory/counts/${countId}`, refType: 'stock_count', refId: countId });
  }, actor.organisationId);
}

/**
 * Approval posts one ledger group with the differences the approver saw: counted minus what the system
 * expected at submission. Anything that moved since (sales, approved adjustments) stays applied on top,
 * instead of being overwritten by the count (29 Nov test, H7). Nobody approves their own count.
 */
export async function decideCount(actor: Actor, countId: number, decision: 'approve' | 'reject', note?: string, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const c = await openCount(tx, countId);
    requirePermission(actor, 'stock.count.approve', { locationId: c.locationId });
    // A double-click: the same person already made the same decision, so the second click changes nothing (QA loop 2026-12-03, L1 O-11)
    if (c.status === (decision === 'approve' ? 'approved' : 'rejected') && c.decidedBy === actor.staffId) return { changed: 0, groupId: c.ledgerGroupId };
    if (c.status !== 'submitted') throw new InventoryError('Only a submitted count can be approved or rejected.');
    if (c.submittedBy === actor.staffId) throw new PermissionDenied('stock.count.approve');
    let groupId: string | null = null;
    let changed = 0;
    if (decision === 'approve') {
      const lines = await tx.select({ l: stockCountLines, current: sql<number>`coalesce((select ll.available from lot_levels ll where ll.lot_id = stock_count_lines.lot_id and ll.location_id = ${c.locationId}), 0)`, lot: lots.code, product: products.title, variant: variants.title })
        .from(stockCountLines).innerJoin(lots, eq(lots.id, stockCountLines.lotId)).innerJoin(stockItems, eq(stockItems.id, stockCountLines.stockItemId))
        .innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId)).where(eq(stockCountLines.countId, countId));
      const diff = ({ l, current }: (typeof lines)[number]) => l.counted - (l.expected ?? Number(current)); // older counts without a snapshot fall back to current
      // Stock that left after counting can make the difference impossible: say which line and what to do (29 Nov test, R2-M2)
      const short = lines.find((x) => Number(x.current) + diff(x) < 0);
      if (short) {
        const name = [short.product, short.variant && short.variant !== 'Default Title' ? short.variant : null].filter(Boolean).join(' · ');
        throw new InventoryError(`${name}, lot ${short.lot}: ${short.l.expected} were expected when it was counted and ${short.l.counted} counted, but only ${Number(short.current)} are there now, so the difference (${diff(short)}) would take stock below zero. Reject this count and count that item again.`);
      }
      const moves = lines.filter((x) => diff(x) !== 0)
        .map((x) => ({ stockItemId: x.l.stockItemId, locationId: c.locationId, lotId: x.l.lotId, deltas: { available: diff(x) } }));
      changed = moves.length;
      if (moves.length) groupId = await applyMovement(tx, { organisationId: actor.organisationId, reason: 'count', staffId: actor.staffId, refType: 'stock_count', refId: c.number }, moves);
    }
    await tx.update(stockCounts).set({ status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: actor.staffId, decidedAt: new Date(), decisionNote: note || null, ledgerGroupId: groupId }).where(eq(stockCounts.id, countId));
    if (c.submittedBy) await notify(tx, actor.organisationId, [c.submittedBy], { type: `stock_count.${decision === 'approve' ? 'approved' : 'rejected'}`, title: `Stock count ${c.number} ${decision === 'approve' ? 'approved: stock updated' : 'rejected'}`, body: note || undefined, href: `/staff/inventory/counts/${countId}`, refType: 'stock_count', refId: countId });
    await writeAudit(tx, { organisationId: actor.organisationId, action: `stock_count.${decision}`, actorStaffId: actor.staffId, approverStaffId: actor.staffId, locationId: c.locationId, entityType: 'stock_count', entityId: countId, after: { changedLines: changed, groupId, note }, ip: ctx.ip });
    return { changed, groupId };
  }, actor.organisationId);
}

export { ensureStockItems } from './stock-items';
