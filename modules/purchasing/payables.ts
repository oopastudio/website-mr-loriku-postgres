// Supplier bills, payments, credit notes and returns to supplier (spec section 12, phase 2).
//
// A bill is in the supplier's currency and is checked three ways: ordered (PO), received (receipts) and
// billed quantities, and billed against ordered unit prices. Differences are flagged; a flagged bill can't
// be paid until the Owner or Accountant accepts the variance with a note.
//
// The costed USD amount of a bill uses the rate stock was costed at (the receipt date's rate). When it is
// paid, the USD that actually left the bank may differ: that difference is an exchange gain or loss on the
// allocation, never pushed back into stock cost (spec section 7).

import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { idempotent } from '@/lib/idempotency';
import { money } from '@/lib/format';
import { allocate } from '@/lib/numbering';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { ledgerEntries, lots, stockItems } from '@/modules/inventory/schema';
import { applyMovement } from '@/modules/inventory/service';
import { addDays, diliDay, rateOn, requireEnabled, toUsd } from '@/modules/platform/fx';
import { requireOpenPeriod, requireRecentDay } from '@/modules/finance/periods';
import { poLines, purchaseOrders, receiptLines, receipts, returnsToSupplier, rtsLines, supplierAllocations, supplierBillLines, supplierBills, supplierPayments, suppliers, type SupplierBill } from './schema';
import { PurchasingError, settingNumber } from './service';

const fail = (m: string): never => { throw new PurchasingError(m); };
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** The Branditall warehouse (suppliers.kind = 'wms') is the same company: it sends no bills, is never paid, gives no
 *  credit notes and takes nothing back as a return to supplier. Its shipments are costed from the WMS instead. */
export const WMS_SUPPLIER_REFUSED = {
  bill: 'The Branditall warehouse (WMS) is part of the same company and sends no bills. Its goods are costed from the warehouse’s shipment.',
  payment: 'The Branditall warehouse (WMS) is part of the same company and is never paid. Nothing is owed to it.',
  credit: 'The Branditall warehouse (WMS) is part of the same company and gives no credit notes.',
  rts: 'Goods don’t go back to the Branditall warehouse (WMS) as a return to supplier. Returns to the warehouse come in a later phase.',
} as const;

async function refuseWms(tx: Tx, supplierId: number, what: keyof typeof WMS_SUPPLIER_REFUSED) {
  const [s] = await tx.select({ kind: suppliers.kind }).from(suppliers).where(eq(suppliers.id, supplierId));
  if (s?.kind === 'wms') fail(WMS_SUPPLIER_REFUSED[what]);
}

export type Variance = { kind: 'over_received' | 'over_ordered' | 'price' | 'not_on_po' | 'not_received'; poLineId?: number | null; message: string };

/**
 * The three-way check for one bill's lines against its PO. `previous` is what earlier bills on the same PO
 * already billed per PO line. Pure, so the tests can call it directly.
 */
export function threeWayMatch(
  po: { lines: { id: number; quantity: number; unitCost: number; accepted: number }[] },
  billLines: { poLineId?: number | null; quantity: number; unitCost: number; description?: string | null }[],
  previous: Map<number, number>,
  tolerancePercent: number,
): Variance[] {
  const out: Variance[] = [];
  const billed = new Map<number, number>();
  for (const b of billLines) {
    const pl = b.poLineId ? po.lines.find((l) => l.id === b.poLineId) : undefined;
    if (!pl) { if (b.poLineId !== undefined) out.push({ kind: 'not_on_po', poLineId: b.poLineId ?? null, message: `“${b.description ?? 'Line'}” isn’t on the purchase order.` }); continue; }
    billed.set(pl.id, (billed.get(pl.id) ?? 0) + b.quantity);
    const diff = pl.unitCost ? Math.abs(b.unitCost - pl.unitCost) / pl.unitCost * 100 : b.unitCost ? Infinity : 0;
    if (diff > tolerancePercent) out.push({ kind: 'price', poLineId: pl.id, message: `Unit price ${(b.unitCost / 100).toFixed(2)} against ${(pl.unitCost / 100).toFixed(2)} ordered.` });
  }
  for (const [id, q] of billed) {
    const pl = po.lines.find((l) => l.id === id)!;
    const total = q + (previous.get(id) ?? 0);
    if (total > pl.quantity) out.push({ kind: 'over_ordered', poLineId: id, message: `${total} billed, ${pl.quantity} ordered.` });
    if (total > pl.accepted) out.push({ kind: pl.accepted ? 'over_received' : 'not_received', poLineId: id, message: `${total} billed, ${pl.accepted} received.` });
  }
  return out;
}

/** What earlier bills (not void) on a purchase order already billed, per order line. The new-bill form fills in
 *  received minus this, so a second bill doesn't bill the same units again (QA loop 2026-12-03, L1 O-5). */
export async function billedSoFar(tx: Tx, poId: number) {
  const earlier = await tx.select({ poLineId: supplierBillLines.poLineId, q: sql<number>`sum(${supplierBillLines.quantity})`.mapWith(Number) }).from(supplierBillLines)
    .innerJoin(supplierBills, eq(supplierBills.id, supplierBillLines.billId)).where(and(eq(supplierBills.poId, poId), eq(supplierBills.kind, 'bill'), sql`${supplierBills.status} <> 'void'`)).groupBy(supplierBillLines.poLineId);
  const prev = new Map<number, number>();
  for (const e of earlier) if (e.poLineId) prev.set(e.poLineId, Number(e.q));
  return prev;
}

export type BillInput = {
  supplierId: number;
  poId?: number | null;
  supplierRef: string;
  billDate: string;
  currency?: string;
  lines: { poLineId?: number | null; description?: string; quantity: number; unitCost: number }[];
  extras?: { description: string; amount: number }[]; // freight etc. billed on the same invoice, supplier currency
};

/** Records a supplier bill (supplier.bill_pay: Owner, Accountant) and runs the three-way check. */
export async function createBill(actor: Actor, input: BillInput, ctx: { ip?: string | null; idempotencyKey?: string } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!input.supplierRef.trim()) fail('Enter the supplier’s invoice number.');
  if (!isDay(input.billDate) || input.billDate > diliDay()) fail('Enter the bill date (not in the future).');
  requireRecentDay(input.billDate, fail); // (QA loop 2026-12-03, L1 F-1)
  const lines = input.lines.filter((l) => l.quantity);
  const extras = (input.extras ?? []).filter((x) => x.amount);
  if (!lines.length && !extras.length) fail('Add at least one line.');
  for (const l of lines) if (!Number.isInteger(l.quantity) || l.quantity < 0 || !Number.isInteger(l.unitCost) || l.unitCost < 0) fail('Quantities and prices are whole numbers of units and cents.');
  return withOrg(async (tx) => {
    // A second click of Record bill gets the bill the first one recorded, not "already recorded" (QA loop 2026-12-03, L1 O-11)
    if (ctx.idempotencyKey) return (await idempotent(tx, actor.organisationId, 'bill.create', ctx.idempotencyKey, input, () => insertBill(tx, actor, input, lines, extras, ctx))).result;
    return insertBill(tx, actor, input, lines, extras, ctx);
  }, actor.organisationId);
}

async function insertBill(tx: Tx, actor: Actor, input: BillInput, lines: BillInput['lines'], extras: NonNullable<BillInput['extras']>, ctx: { ip?: string | null }) {
  {
    await requireOpenPeriod(tx, actor.organisationId, input.billDate, fail);
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!s) fail('Supplier not found.');
    if (s.kind === 'wms') fail(WMS_SUPPLIER_REFUSED.bill);
    let currency = (input.currency || s.defaultCurrency).toUpperCase();
    let variances: Variance[] = [];
    let costRate: string;
    let termsDays = s.termsDays;
    if (input.poId) {
      const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, input.poId));
      if (!po || po.supplierId !== s.id) fail('That purchase order is for a different supplier.');
      currency = po.currency;
      termsDays = po.termsDays;
      const pls = await tx.select().from(poLines).where(eq(poLines.poId, po.id));
      const prev = await billedSoFar(tx, po.id);
      variances = threeWayMatch({ lines: pls }, lines.map((l) => ({ ...l, poLineId: l.poLineId ?? null })), prev, await settingNumber(tx, 'three_way_price_tolerance_percent', 1));
      // Costed at the rate the goods were costed at: the latest receipt's
      const [rec] = await tx.select({ rate: receipts.rateToUsd }).from(receipts).where(eq(receipts.poId, po.id)).orderBy(sql`${receipts.id} desc`).limit(1);
      costRate = rec?.rate ?? (await rateOn(tx, currency, input.billDate));
    } else {
      await requireEnabled(tx, currency);
      costRate = await rateOn(tx, currency, input.billDate);
    }
    const total = lines.reduce((n, l) => n + l.quantity * l.unitCost, 0) + extras.reduce((n, x) => n + x.amount, 0);
    if (total > 1_000_000_000) fail('That bill comes to more than 10,000,000. Check the quantities and prices.'); // (QA loop 2026-12-03, L1 F-6)
    const { number } = await allocate(tx, actor.organisationId, 'supplier_bill');
    const billId = await insertBillOnce(tx, {
      organisationId: actor.organisationId, number, kind: 'bill', supplierId: s.id, poId: input.poId ?? null, supplierRef: input.supplierRef.trim(), billDate: input.billDate,
      dueDate: addDays(input.billDate, termsDays), currency, total, costedUsdCents: toUsd(total, costRate), costRate, match: variances.length ? 'variance' : 'matched', variances, createdBy: actor.staffId,
    });
    if (!billId) fail(`Bill ${input.supplierRef.trim()} from this supplier is already recorded.`);
    const [bill] = await tx.select().from(supplierBills).where(eq(supplierBills.id, billId!));
    const rows = [
      ...lines.map((l) => ({ organisationId: actor.organisationId, billId: bill.id, poLineId: l.poLineId ?? null, description: l.description?.trim() || null, quantity: l.quantity, unitCost: l.unitCost })),
      ...extras.map((x) => ({ organisationId: actor.organisationId, billId: bill.id, poLineId: null, description: x.description.trim() || 'Extra cost', quantity: 1, unitCost: x.amount })),
    ];
    if (rows.length) await tx.insert(supplierBillLines).values(rows);
    if (variances.length) await notify(tx, actor.organisationId, await staffWithRoles(tx, ['owner', 'accountant']), { type: 'bill.variance', title: `${number} from ${s.name} doesn’t match the order`, body: variances.map((v) => v.message).join(' '), href: `/staff/purchasing/bills/${bill.id}` });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'bill.create', actorStaffId: actor.staffId, entityType: 'supplier_bill', entityId: bill.id, after: { number, total, currency, match: bill.match, variances }, ip: ctx.ip });
    return bill;
  }
}

/** The Owner or Accountant accepts a flagged difference, with a note, so the bill can be paid. */
export async function acceptVariance(actor: Actor, billId: number, note: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!note.trim()) fail('Say why the difference is accepted.');
  return withOrg(async (tx) => {
    const [b] = await tx.select().from(supplierBills).where(eq(supplierBills.id, billId)).for('update');
    if (!b || b.match !== 'variance') fail('This bill has no difference to accept.');
    await tx.update(supplierBills).set({ match: 'accepted', varianceAcceptedBy: actor.staffId, varianceNote: note.trim() }).where(eq(supplierBills.id, billId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'bill.accept_variance', actorStaffId: actor.staffId, entityType: 'supplier_bill', entityId: billId, before: { variances: b.variances }, after: { note }, ip: ctx.ip });
  }, actor.organisationId);
}

export async function voidBill(actor: Actor, billId: number, reason: string, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!reason.trim()) fail('Say why the bill is void.');
  return withOrg(async (tx) => {
    const [b] = await tx.select().from(supplierBills).where(eq(supplierBills.id, billId)).for('update');
    if (!b) fail('Bill not found.');
    if (b.paid) fail('A bill with payments or credits against it can’t be voided.');
    await tx.update(supplierBills).set({ status: 'void', varianceNote: reason.trim() }).where(eq(supplierBills.id, billId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'bill.void', actorStaffId: actor.staffId, entityType: 'supplier_bill', entityId: billId, after: { reason }, ip: ctx.ip });
  }, actor.organisationId);
}

const statusFor = (b: { total: number; paid: number }) => (b.paid >= b.total ? 'paid' : b.paid > 0 ? 'part_paid' : 'open');

async function payable(tx: Tx, billId: number, supplierId: number, currency: string) {
  const [b] = await tx.select().from(supplierBills).where(eq(supplierBills.id, billId)).for('update');
  if (!b || b.kind !== 'bill' || b.supplierId !== supplierId) return fail('That bill isn’t from this supplier.');
  if (b.currency !== currency) fail(`${b.number} is in ${b.currency}.`);
  if (b.status === 'void' || b.status === 'paid') fail(`${b.number} is ${b.status}.`);
  if (b.match === 'variance') fail(`${b.number} doesn’t match its purchase order. Accept the difference first.`);
  return b;
}

/** Costed share of an allocation, with the rounding remainder on the last allocation that settles the bill. */
async function costedShare(tx: Tx, b: SupplierBill, amount: number) {
  if (b.paid + amount >= b.total) {
    const [r] = await tx.select({ c: sql<number>`coalesce(sum(${supplierAllocations.costedUsdCents}), 0)`.mapWith(Number) }).from(supplierAllocations).where(eq(supplierAllocations.billId, b.id));
    return b.costedUsdCents - Number(r.c);
  }
  return Math.round((b.costedUsdCents * amount) / b.total);
}

/** How far the USD paid may stray from the day's rate before it needs a note (29 Nov test, R2-M8). */
export const RATE_TOLERANCE = 0.1;

/**
 * A payment to a supplier (supplier.bill_pay): the amount in their currency and the USD actually paid,
 * allocated to their bills. Each allocation records its exchange gain or loss.
 */
export async function recordSupplierPayment(actor: Actor, input: { supplierId: number; paidOn: string; currency: string; amount: number; usdCents: number; method?: string; reference?: string; rateNote?: string; allocations: { billId: number; amount: number }[] }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!isDay(input.paidOn) || input.paidOn > diliDay()) fail('Enter the date it was paid (not in the future).');
  requireRecentDay(input.paidOn, fail); // (QA loop 2026-12-03, L1 F-1)
  if (!Number.isInteger(input.amount) || input.amount <= 0) fail('Enter the amount paid in the supplier’s currency.');
  if (input.amount > 1_000_000_000 || input.usdCents > 1_000_000_000) fail('That payment is more than 10,000,000. Check the amounts.'); // (QA loop 2026-12-03, L1 F-6)
  if (!Number.isInteger(input.usdCents) || input.usdCents <= 0) fail('Enter the US dollars that left the bank.');
  const allocs = input.allocations.filter((a) => a.amount > 0);
  if (allocs.reduce((n, a) => n + a.amount, 0) !== input.amount) fail('Allocate the whole payment to the bills it pays.');
  const currency = input.currency.toUpperCase();
  if (currency === 'USD' && input.usdCents !== input.amount) fail('A USD payment’s two amounts are the same.');
  return withOrg(async (tx) => {
    await refuseWms(tx, input.supplierId, 'payment');
    await requireOpenPeriod(tx, actor.organisationId, input.paidOn, fail);
    // The USD that left the bank should be near the day's rate: a typo (4 AUD as $9,999) would post a huge
    // exchange loss. Far off the rate it needs a note saying why (29 Nov test, R2-M8).
    let rateCheck: { implied: number; day: number } | null = null;
    if (currency !== 'USD') {
      const day = Number(await rateOn(tx, currency, input.paidOn).catch(() => '0'));
      const implied = input.usdCents / input.amount;
      if (day > 0) {
        rateCheck = { implied, day };
        if (Math.abs(implied / day - 1) > RATE_TOLERANCE && !input.rateNote?.trim()) {
          fail(`${money(input.usdCents / 100)} for ${(input.amount / 100).toFixed(2)} ${currency} is a rate of ${implied.toFixed(4)}, but the rate on ${input.paidOn} is ${day.toFixed(4)} (about ${money(toUsd(input.amount, day) / 100)}). Check the amounts; if they are right, say why the rate differs and save again.`);
        }
      }
    }
    const { number } = await allocate(tx, actor.organisationId, 'supplier_payment');
    const [{ id: payId }] = await tx.insert(supplierPayments).values({ organisationId: actor.organisationId, number, supplierId: input.supplierId, paidOn: input.paidOn, currency, amount: input.amount, usdCents: input.usdCents, method: input.method || 'bank_transfer', reference: input.reference?.trim() || null, createdBy: actor.staffId }).returning();
    const [pay] = await tx.select().from(supplierPayments).where(eq(supplierPayments.id, payId));
    const usdParts = allocs.map((a, i) => (i === allocs.length - 1 ? 0 : Math.round((input.usdCents * a.amount) / input.amount)));
    usdParts[usdParts.length - 1] = input.usdCents - usdParts.reduce((n, x) => n + x, 0);
    let fx = 0;
    for (const [i, a] of allocs.entries()) {
      const b = await payable(tx, a.billId, input.supplierId, currency);
      // Money can't leave for a bill before the bill's date (QA loop 2026-12-03, L1 F-1)
      if (input.paidOn < b.billDate) fail(`The payment date ${input.paidOn} is before the date of ${b.number} (${b.billDate}). Check the date.`);
      if (a.amount > b.total - b.paid) fail(`${b.number} has only ${((b.total - b.paid) / 100).toFixed(2)} ${b.currency} left to pay.`);
      const costed = await costedShare(tx, b, a.amount);
      const gain = costed - usdParts[i];
      fx += gain;
      await tx.insert(supplierAllocations).values({ organisationId: actor.organisationId, billId: b.id, paymentId: pay.id, amount: a.amount, usdCents: usdParts[i], costedUsdCents: costed, fxGainCents: gain });
      const paid = b.paid + a.amount;
      await tx.update(supplierBills).set({ paid, status: statusFor({ total: b.total, paid }) }).where(eq(supplierBills.id, b.id));
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'supplier.pay', actorStaffId: actor.staffId, entityType: 'supplier_payment', entityId: pay.id, after: { number, amount: input.amount, currency, usdCents: input.usdCents, fxGainCents: fx, allocations: allocs, impliedRate: rateCheck?.implied, dayRate: rateCheck?.day, rateNote: input.rateNote?.trim() || undefined }, ip: ctx.ip });
    return { payment: pay, fxGainCents: fx, impliedRate: rateCheck?.implied ?? null };
  }, actor.organisationId);
}

/** Inserts a bill or credit note; null when the supplier's reference is already recorded (unique key). */
async function insertBillOnce(tx: Tx, values: typeof supplierBills.$inferInsert): Promise<number | null> {
  try {
    // In a savepoint: a failed insert would otherwise abort the whole transaction in Postgres
    const [{ id }] = await tx.transaction((sp) => sp.insert(supplierBills).values(values).returning());
    return id;
  } catch (e) {
    if (isDuplicateRef(e)) return null;
    throw e;
  }
}
const isDuplicateRef = (e: unknown): boolean => {
  const err = e as { code?: string; constraint_name?: string; cause?: unknown };
  if (err?.code === '23505') return err.constraint_name !== 'supplier_bills_org_number_unique'; // unique_violation
  return err?.cause ? isDuplicateRef(err.cause) : false;
};

/** A supplier's credit note (for example from a return to supplier), in their currency. */
export async function createSupplierCredit(tx: Tx, actor: Actor, input: { supplierId: number; supplierRef: string; billDate: string; currency: string; amount: number; rtsId?: number | null; poId?: number | null; costRate?: string }) {
  await refuseWms(tx, input.supplierId, 'credit');
  const rate = input.costRate ?? (await rateOn(tx, input.currency, input.billDate));
  const { number } = await allocate(tx, actor.organisationId, 'supplier_bill');
  const creditId = await insertBillOnce(tx, {
    organisationId: actor.organisationId, number, kind: 'credit', supplierId: input.supplierId, poId: input.poId ?? null, rtsId: input.rtsId ?? null, supplierRef: input.supplierRef.trim(),
    billDate: input.billDate, dueDate: input.billDate, currency: input.currency, total: input.amount, costedUsdCents: toUsd(input.amount, rate), costRate: rate, createdBy: actor.staffId,
  });
  if (!creditId) fail(`Credit note ${input.supplierRef.trim()} from this supplier is already recorded.`);
  const [c] = await tx.select().from(supplierBills).where(eq(supplierBills.id, creditId!));
  return c;
}

/** Applies a supplier credit note to one of their bills. The gain or loss is the bill's costed share less the credit's. */
export async function applyCredit(actor: Actor, creditId: number, billId: number, amount: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!Number.isInteger(amount) || amount <= 0) fail('Enter the amount to apply.');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(supplierBills).where(eq(supplierBills.id, creditId)).for('update');
    if (!c || c.kind !== 'credit' || c.status === 'void') fail('Credit note not found.');
    await refuseWms(tx, c.supplierId, 'credit');
    if (amount > c.total - c.paid) fail('That is more than is left on the credit note.');
    const b = await payable(tx, billId, c.supplierId, c.currency);
    if (amount > b.total - b.paid) fail(`${b.number} has only ${((b.total - b.paid) / 100).toFixed(2)} ${b.currency} left to pay.`);
    const costed = await costedShare(tx, b, amount);
    const creditUsd = await costedShare(tx, c, amount);
    await tx.insert(supplierAllocations).values({ organisationId: actor.organisationId, billId: b.id, creditId: c.id, amount, usdCents: creditUsd, costedUsdCents: costed, fxGainCents: costed - creditUsd });
    await tx.insert(supplierAllocations).values({ organisationId: actor.organisationId, billId: c.id, creditId: c.id, amount, usdCents: creditUsd, costedUsdCents: creditUsd, fxGainCents: 0 });
    await tx.update(supplierBills).set({ paid: b.paid + amount, status: statusFor({ total: b.total, paid: b.paid + amount }) }).where(eq(supplierBills.id, b.id));
    await tx.update(supplierBills).set({ paid: c.paid + amount, status: statusFor({ total: c.total, paid: c.paid + amount }) }).where(eq(supplierBills.id, c.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'supplier.apply_credit', actorStaffId: actor.staffId, entityType: 'supplier_bill', entityId: b.id, after: { credit: c.number, amount }, ip: ctx.ip });
  }, actor.organisationId);
}

// ---- Returns to supplier ----

export const RTS_REASONS = { faulty: 'Faulty', wrong_item: 'Wrong item', warranty: 'Customer warranty return', recall: 'Supplier recall' } as const;

/** Creates a return and puts the units on hold at once (rts.create: Owner, Manager, Logistics). */
export async function createRts(actor: Actor, input: { supplierId: number; poId?: number | null; locationId: number; reason: keyof typeof RTS_REASONS; note?: string; lines: { lotId: number; quantity: number; damaged?: boolean }[] }, ctx: { ip?: string | null; idempotencyKey?: string } = {}) {
  requirePermission(actor, 'rts.create', { locationId: input.locationId });
  if (!(input.reason in RTS_REASONS)) fail('Choose why the goods go back.');
  const lines = input.lines.filter((l) => l.quantity > 0);
  if (!lines.length) fail('Add the lots and quantities going back.');
  return withOrg(async (tx) => {
    // The form's key makes a double-click create one return, not an error (QA loop 2026-12-03, O2-8)
    if (ctx.idempotencyKey) return (await idempotent(tx, actor.organisationId, 'rts.create', ctx.idempotencyKey, input, () => insertRts(tx, actor, input, lines, ctx))).result;
    return insertRts(tx, actor, input, lines, ctx);
  }, actor.organisationId);
}

async function insertRts(tx: Tx, actor: Actor, input: Parameters<typeof createRts>[1], lines: Parameters<typeof createRts>[1]['lines'], ctx: { ip?: string | null }) {
  {
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!s) fail('Supplier not found.');
    if (s.kind === 'wms') fail(WMS_SUPPLIER_REFUSED.rts);
    const lotRows = await tx.select().from(lots).where(inArray(lots.id, lines.map((l) => l.lotId)));
    const { number } = await allocate(tx, actor.organisationId, 'return_to_supplier');
    const [{ id: rtsId }] = await tx.insert(returnsToSupplier).values({ organisationId: actor.organisationId, number, supplierId: s.id, poId: input.poId ?? null, locationId: input.locationId, status: 'on_hold', reason: input.reason, note: input.note?.trim() || null, createdBy: actor.staffId }).returning();
    const [rts] = await tx.select().from(returnsToSupplier).where(eq(returnsToSupplier.id, rtsId));
    const move = lines.map((l) => {
      const lot = lotRows.find((x) => x.id === l.lotId) ?? fail('Lot not found.');
      // Damaged units can go back too, from damaged instead of available (QA loop 2026-12-03, L1 O-4)
      return { stockItemId: lot.stockItemId, locationId: input.locationId, lotId: lot.id, deltas: l.damaged ? { damaged: -l.quantity, on_hold: l.quantity } : { available: -l.quantity, on_hold: l.quantity } };
    });
    // The same lot from available and from damaged is two moves but one return line
    const perLot = new Map<number, { stockItemId: number; quantity: number }>();
    move.forEach((m, i) => perLot.set(m.lotId, { stockItemId: m.stockItemId, quantity: (perLot.get(m.lotId)?.quantity ?? 0) + lines[i].quantity }));
    await tx.insert(rtsLines).values([...perLot].map(([lotId, x]) => ({ organisationId: actor.organisationId, rtsId: rts.id, stockItemId: x.stockItemId, lotId, quantity: x.quantity })));
    await applyMovement(tx, { organisationId: actor.organisationId, reason: 'on_hold', staffId: actor.staffId, refType: 'rts', refId: number, note: RTS_REASONS[input.reason] }, move);
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'rts.create', actorStaffId: actor.staffId, locationId: input.locationId, entityType: 'rts', entityId: rts.id, after: { number, lines }, ip: ctx.ip });
    return rts;
  }
}

async function lockRts(tx: Tx, id: number) {
  const [r] = await tx.select().from(returnsToSupplier).where(eq(returnsToSupplier.id, id)).for('update');
  return r ?? fail('Return not found.');
}

/** The goods leave: on hold → out, valued at average cost (which doesn't change). */
export async function sendRts(actor: Actor, id: number, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const r = await lockRts(tx, id);
    requirePermission(actor, 'rts.create', { locationId: r.locationId });
    if (r.status !== 'on_hold') fail('Only a return on hold can be sent.');
    const lines = await tx.select().from(rtsLines).where(eq(rtsLines.rtsId, id));
    for (const l of lines) {
      const [si] = await tx.select({ avg: stockItems.avgCostCents }).from(stockItems).where(eq(stockItems.id, l.stockItemId));
      await tx.update(rtsLines).set({ unitCostUsdCents: si.avg }).where(eq(rtsLines.id, l.id));
    }
    await applyMovement(tx, { organisationId: actor.organisationId, reason: 'returned_to_supplier', staffId: actor.staffId, refType: 'rts', refId: r.number }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: r.locationId, lotId: l.lotId, deltas: { on_hold: -l.quantity } })));
    await tx.update(returnsToSupplier).set({ status: 'sent', sentAt: new Date() }).where(eq(returnsToSupplier.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'rts.send', actorStaffId: actor.staffId, locationId: r.locationId, entityType: 'rts', entityId: id, ip: ctx.ip });
  }, actor.organisationId);
}

/** Changed our mind before sending: the units go back to available. */
export async function cancelRts(actor: Actor, id: number, ctx: { ip?: string | null } = {}) {
  return withOrg(async (tx) => {
    const r = await lockRts(tx, id);
    requirePermission(actor, 'rts.create', { locationId: r.locationId });
    if (r.status !== 'on_hold') fail('Only a return still on hold can be cancelled.');
    const lines = await tx.select().from(rtsLines).where(eq(rtsLines.rtsId, id));
    // Units that came from damaged go back to damaged, not on sale: the stock history of the return says which (QA loop 2026-12-03, L1 O-4)
    const fromDamaged = await tx.select({ lotId: ledgerEntries.lotId, q: sql<number>`coalesce(sum(-${ledgerEntries.delta}), 0)`.mapWith(Number) }).from(ledgerEntries)
      .where(and(eq(ledgerEntries.refType, 'rts'), eq(ledgerEntries.refId, r.number), eq(ledgerEntries.reason, 'on_hold'), eq(ledgerEntries.state, 'damaged'), eq(ledgerEntries.locationId, r.locationId))).groupBy(ledgerEntries.lotId);
    await applyMovement(tx, { organisationId: actor.organisationId, reason: 'released', staffId: actor.staffId, refType: 'rts', refId: r.number }, lines.map((l) => {
      const damaged = Math.min(l.quantity, Number(fromDamaged.find((x) => x.lotId === l.lotId)?.q ?? 0));
      return { stockItemId: l.stockItemId, locationId: r.locationId, lotId: l.lotId, deltas: { on_hold: -l.quantity, available: l.quantity - damaged, damaged } };
    }));
    await tx.update(returnsToSupplier).set({ status: 'cancelled' }).where(eq(returnsToSupplier.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'rts.cancel', actorStaffId: actor.staffId, entityType: 'rts', entityId: id, ip: ctx.ip });
  }, actor.organisationId);
}

/** The supplier's credit note arrives (supplier.bill_pay); a replacement order can be linked. */
export async function creditRts(actor: Actor, id: number, input: { supplierRef: string; billDate: string; currency: string; amount: number; replacementPoId?: number | null }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'supplier.bill_pay');
  if (!input.supplierRef.trim()) fail('Enter the supplier’s credit note number.');
  if (!isDay(input.billDate) || input.billDate > diliDay()) fail('Enter the credit note date (not in the future).');
  requireRecentDay(input.billDate, fail); // (QA loop 2026-12-03, L1 F-1)
  return withOrg(async (tx) => {
    await requireOpenPeriod(tx, actor.organisationId, input.billDate, fail);
    const r = await lockRts(tx, id);
    await refuseWms(tx, r.supplierId, 'rts');
    if (r.status !== 'sent') fail('Record the credit once the goods have been sent back.');
    if (!Number.isInteger(input.amount) || input.amount <= 0) fail('Enter the credit amount.');
    // The credit comes in the currency the supplier bills in (the order's, when the goods came on one) and is
    // checked against what went back, at the cost it was sent at
    const currency = input.currency.toUpperCase();
    const [po] = r.poId ? await tx.select({ currency: purchaseOrders.currency }).from(purchaseOrders).where(eq(purchaseOrders.id, r.poId)) : [];
    const [sup] = await tx.select({ currency: suppliers.defaultCurrency }).from(suppliers).where(eq(suppliers.id, r.supplierId));
    const expected = po?.currency ?? sup?.currency;
    if (expected && currency !== expected) fail(`This supplier bills in ${expected}; enter the credit in ${expected}.`);
    // What the returned units really cost: the landed cost they were received at (their lot's receipt, else the
    // return's PO), else the higher of the average and the last cost. The blended average alone refused a credit
    // at the real purchase price (QA loop 2026-12-03, B5-4)
    let value = 0;
    for (const l of await tx.select().from(rtsLines).where(eq(rtsLines.rtsId, r.id))) {
      const [got] = await tx.select({ unit: receiptLines.landedUnitUsdCents }).from(receiptLines).innerJoin(receipts, eq(receipts.id, receiptLines.receiptId))
        .where(and(eq(receiptLines.stockItemId, l.stockItemId), isNotNull(receiptLines.landedUnitUsdCents), r.poId ? or(eq(receiptLines.lotId, l.lotId), eq(receipts.poId, r.poId)) : eq(receiptLines.lotId, l.lotId)))
        .orderBy(desc(sql`${receiptLines.lotId} is not distinct from ${l.lotId}`), desc(receiptLines.id)).limit(1);
      const [si] = got?.unit != null ? [] : await tx.select({ avg: stockItems.avgCostCents, last: stockItems.lastCostCents }).from(stockItems).where(eq(stockItems.id, l.stockItemId));
      value += l.quantity * (got?.unit ?? Math.max(l.unitCostUsdCents ?? 0, si?.avg ?? 0, si?.last ?? 0));
    }
    const usd = toUsd(input.amount, await rateOn(tx, currency, input.billDate));
    if (Number(value) > 0 && usd > Math.round(Number(value) * 1.25)) fail(`The credit is about $${(usd / 100).toFixed(2)}, well above the $${(Number(value) / 100).toFixed(2)} the returned goods cost. Check the amount and currency.`);
    const credit = await createSupplierCredit(tx, actor, { supplierId: r.supplierId, supplierRef: input.supplierRef, billDate: input.billDate, currency, amount: input.amount, rtsId: r.id, poId: r.poId });
    await tx.update(returnsToSupplier).set({ status: 'credited', creditBillId: credit.id, replacementPoId: input.replacementPoId ?? null }).where(eq(returnsToSupplier.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'rts.credit', actorStaffId: actor.staffId, entityType: 'rts', entityId: id, after: { credit: credit.number, amount: input.amount, currency: input.currency }, ip: ctx.ip });
    return credit;
  }, actor.organisationId);
}

// ---- Reports ----

export const BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90_plus'] as const;
export type Aged = Record<(typeof BUCKETS)[number], number>;

export function bucketOf(dueOn: string, asOf: string): (typeof BUCKETS)[number] {
  const days = Math.round((Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${dueOn}T00:00:00Z`)) / 86_400_000);
  return days <= 0 ? 'current' : days <= 30 ? 'd1_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90_plus';
}

/** Aged payables per supplier and currency, in the supplier's currency and at costed USD (spec section 12). */
export async function agedPayables(tx: Tx, asOf = diliDay()) {
  const rows = await tx.select({ b: supplierBills, name: suppliers.name, code: suppliers.code }).from(supplierBills).innerJoin(suppliers, eq(suppliers.id, supplierBills.supplierId))
    .where(and(inArray(supplierBills.status, ['open', 'part_paid']), sql`${supplierBills.billDate} <= ${asOf}`)).orderBy(asc(suppliers.name));
  const out = new Map<string, { supplier: string; code: string; currency: string; usd: number; total: number } & Aged>();
  for (const { b, name, code } of rows) {
    const sign = b.kind === 'credit' ? -1 : 1;
    const left = sign * (b.total - b.paid);
    const key = `${code}:${b.currency}`;
    const row = out.get(key) ?? { supplier: name, code, currency: b.currency, usd: 0, total: 0, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };
    row[b.kind === 'credit' ? 'current' : bucketOf(b.dueDate, asOf)] += left;
    row.total += left;
    row.usd += Math.round((b.costedUsdCents * left) / b.total);
    out.set(key, row);
  }
  return [...out.values()];
}

/** Purchases received per supplier in a range, in the PO currency and USD at the receipt rate. */
export async function purchasesBySupplier(tx: Tx, from: string, to: string) {
  return rowsOf<{ code: string; name: string; currency: string; orders: number; amount: number; landed_usd: number }>(await tx.execute(sql`
    select s.code, s.name, po.currency, count(distinct po.id) as orders,
      coalesce(sum(rl.accepted * pl.unit_cost), 0) as amount,
      coalesce(sum(rl.accepted * rl.landed_unit_usd_cents), 0) as landed_usd
    from receipt_lines rl join receipts r on r.id = rl.receipt_id join po_lines pl on pl.id = rl.po_line_id
    join purchase_orders po on po.id = r.po_id join suppliers s on s.id = po.supplier_id
    where r.received_on between ${from} and ${to}
    group by s.code, s.name, po.currency order by s.name`)).map((r) => ({ ...r, orders: Number(r.orders), amount: Number(r.amount), landed_usd: Number(r.landed_usd) }));
}
