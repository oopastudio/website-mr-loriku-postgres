// Purchasing (spec section 7, section 12 phase 2): suppliers, multi-currency purchase orders and their
// approval, receiving on a transfer with a blank origin, average cost, and landed cost adjustments.
//
// Costing: on each accepted receipt, new average = (on hand × current average + accepted × landed unit cost)
// ÷ (on hand + accepted). Landed unit cost = line unit cost at the receipt date's rate + the extra costs
// (freight, duty, fees, each converted from its own currency) spread over the order by line value. Stock
// value, average cost and profit are always USD.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { idempotent } from '@/lib/idempotency';
import { allocate } from '@/lib/numbering';
import { enqueue } from '@/lib/outbox';
import { decide, PermissionDenied, requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { stockItems } from '@/modules/inventory/schema';
import { allocateBackorders } from '@/modules/orders/checkout';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { addDays, diliDay, rateOn, requireEnabled, toUsd } from '@/modules/platform/fx';
import { locations, settings } from '@/modules/platform/schema';
import { queueSkuSync, skuProblem } from '@/modules/wms/sync';
import { cancelInWms, isWmsSupplier, queueWmsOrder, unlinkedLines, wmsCostSplit, wmsOrderOf, WmsOrderError } from '@/modules/wms/orders';
import { wmsOrders } from '@/modules/wms/schema';
import { costAdjustments, poExtraCosts, poLines, purchaseOrders, receiptLines, receipts, supplierItems, suppliers, transferLines, transfers, type PurchaseOrder } from './schema';

export class PurchasingError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new PurchasingError(m); };

export async function settingNumber(tx: Tx, key: string, fallback: number) {
  const [r] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key));
  const n = Number(r?.value);
  return Number.isFinite(n) ? n : fallback;
}

/** Units on hand for an item across every location (available + committed + damaged + on hold). */
export async function onHandTotal(tx: Tx, stockItemId: number) {
  const [r] = rowsOf<{ n: number }>(await tx.execute(sql`select coalesce(sum(available + committed + damaged + on_hold), 0) as n from stock_levels where stock_item_id = ${stockItemId}`));
  return Number(r?.n ?? 0);
}

/** The pure costing formula (spec section 7), shared with the tests. */
export function averageCost(onHand: number, currentAvg: number, accepted: number, landedUnit: number) {
  if (accepted <= 0) return currentAvg;
  if (onHand <= 0) return landedUnit; // nothing (or less than nothing) on hand: the new units set the cost
  return Math.round((onHand * currentAvg + accepted * landedUnit) / (onHand + accepted));
}

/** Splits an amount over weights, in whole cents, with the remainder on the largest weight. */
export function spread(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const parts = weights.map((w) => Math.floor((total * w) / sum));
  const rest = total - parts.reduce((a, b) => a + b, 0);
  if (rest) parts[weights.indexOf(Math.max(...weights))] += rest;
  return parts;
}

// ---- Suppliers ----

export type SupplierInput = { name: string; country: string; phone?: string; email?: string; defaultCurrency: string; termsDays: number; leadTimeDays: number; note?: string };

function writeAllowed(actor: Actor) {
  const d = requirePermission(actor, 'supplier.manage');
  if (d.outcome === 'limited' && (d.rule as { access?: string }).access === 'view') throw new PermissionDenied('supplier.manage');
}

function cleanSupplier(i: SupplierInput) {
  const name = i.name.trim();
  const country = i.country.trim().toUpperCase();
  if (!name) fail('Enter the supplier’s name.');
  if (!/^[A-Z]{2}$/.test(country)) fail('Enter the two-letter country code, e.g. AU.');
  if (!(i.termsDays >= 0 && i.termsDays <= 365)) fail('Payment terms are 0 to 365 days.');
  if (!(i.leadTimeDays >= 0 && i.leadTimeDays <= 365)) fail('Lead time is 0 to 365 days.');
  return { name, country, phone: i.phone?.trim() || null, email: i.email?.trim() || null, defaultCurrency: i.defaultCurrency.toUpperCase(), termsDays: Math.round(i.termsDays), leadTimeDays: Math.round(i.leadTimeDays), note: i.note?.trim() || null };
}

export async function createSupplier(actor: Actor, input: SupplierInput, ctx: { ip?: string | null } = {}) {
  writeAllowed(actor);
  const v = cleanSupplier(input);
  return withOrg(async (tx) => {
    await requireEnabled(tx, v.defaultCurrency);
    const { number: code } = await allocate(tx, actor.organisationId, 'supplier', { country: v.country });
    const [{ id }] = await tx.insert(suppliers).values({ organisationId: actor.organisationId, code, ...v }).returning();
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'supplier.create', actorStaffId: actor.staffId, entityType: 'supplier', entityId: s.id, after: { code, ...v }, ip: ctx.ip });
    return s;
  }, actor.organisationId);
}

export async function updateSupplier(actor: Actor, id: number, input: SupplierInput & { active?: boolean }, ctx: { ip?: string | null } = {}) {
  writeAllowed(actor);
  const v = cleanSupplier(input);
  return withOrg(async (tx) => {
    await requireEnabled(tx, v.defaultCurrency);
    const [before] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    if (!before) fail('Supplier not found.');
    if (before.country !== v.country) fail('The country is part of the supplier code and can’t change. Add a new supplier instead.');
    await tx.update(suppliers).set({ ...v, active: input.active ?? before.active }).where(eq(suppliers.id, id));
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'supplier.update', actorStaffId: actor.staffId, entityType: 'supplier', entityId: id, before, after: s, ip: ctx.ip });
    return s;
  }, actor.organisationId);
}

export async function setSupplierItem(actor: Actor, supplierId: number, input: { stockItemId: number; supplierSku?: string; casePack?: number; minOrder?: number; leadTimeDays?: number | null; lastCost?: number | null; preferred?: boolean }) {
  writeAllowed(actor);
  if ((input.casePack ?? 1) < 1 || (input.minOrder ?? 1) < 1) fail('Case pack and minimum order are at least 1.');
  // A negative cost was saved and then copied into replenishment orders (QA loop 2026-12-03, B4-7)
  if (input.lastCost != null && !(Number.isSafeInteger(input.lastCost) && input.lastCost >= 0)) fail('The cost can’t be negative. Leave it blank if you don’t know it.');
  return withOrg(async (tx) => {
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId));
    if (!s) fail('Supplier not found.');
    // Stocked at the Branditall warehouse: the variant's SKU becomes its WMS code, so it must be there and its own
    let wmsSku: string | null = null;
    if (s.kind === 'wms') {
      const p = await skuProblem(tx, input.stockItemId);
      if (p.error) fail(p.error);
      wmsSku = p.sku;
    }
    if (input.preferred) await tx.update(supplierItems).set({ preferred: false }).where(eq(supplierItems.stockItemId, input.stockItemId));
    const values = { supplierSku: input.supplierSku?.trim() || null, casePack: input.casePack ?? 1, minOrder: input.minOrder ?? 1, leadTimeDays: input.leadTimeDays ?? null, lastCost: input.lastCost ?? null, currency: s.defaultCurrency, preferred: !!input.preferred };
    await tx.insert(supplierItems).values({ organisationId: actor.organisationId, supplierId, stockItemId: input.stockItemId, ...values })
      .onConflictDoUpdate({ target: [supplierItems.supplierId, supplierItems.stockItemId], set: values });
    // ...and the SKU is created in the WMS and listed on the shop's channel by the worker (wms.sku.sync)
    if (wmsSku) await queueSkuSync(tx, actor.organisationId, input.stockItemId, wmsSku);
    const [row] = await tx.select().from(supplierItems).where(and(eq(supplierItems.supplierId, supplierId), eq(supplierItems.stockItemId, input.stockItemId)));
    return row;
  }, actor.organisationId);
}

// ---- Purchase orders ----

async function lockPo(tx: Tx, id: number) {
  const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for('update');
  return po ?? fail('Purchase order not found.');
}

async function recalc(tx: Tx, poId: number) {
  const [r] = await tx.select({ total: sql<number>`coalesce(sum(${poLines.quantity} * ${poLines.unitCost}), 0)`.mapWith(Number) }).from(poLines).where(eq(poLines.poId, poId));
  await tx.update(purchaseOrders).set({ goodsTotal: Number(r.total) }).where(eq(purchaseOrders.id, poId));
  return Number(r.total);
}

export type PoLineInput = { stockItemId: number; quantity: number; unitCost: number };

/** A draft purchase order, with its first lines when the form sends them (all in one transaction). */
export async function createPo(actor: Actor, input: { supplierId: number; destinationId: number; currency?: string; reference?: string; expectedOn?: string | null; note?: string; lines?: PoLineInput[] }, ctx: { ip?: string | null; idempotencyKey?: string } = {}) {
  requirePermission(actor, 'po.draft');
  const lines = [...new Map((input.lines ?? []).map((l) => [l.stockItemId, l])).values()];
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1_000_000) fail('Enter a whole number of units for each product.');
    if (!Number.isInteger(l.unitCost) || l.unitCost < 0) fail('Enter the unit cost for each product.');
  }
  return withOrg(async (tx) => {
    // The form's key makes a double-click create one order; the second click gets the first one back (QA loop 2026-12-03, L1 O-2)
    if (ctx.idempotencyKey) return (await idempotent(tx, actor.organisationId, 'po.create', ctx.idempotencyKey, input, () => insertPo(tx, actor, input, lines, ctx))).result;
    return insertPo(tx, actor, input, lines, ctx);
  }, actor.organisationId);
}

async function insertPo(tx: Tx, actor: Actor, input: Parameters<typeof createPo>[1], lines: PoLineInput[], ctx: { ip?: string | null }) {
  {
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, input.supplierId));
    if (!s || !s.active) fail('Choose an active supplier.');
    const [loc] = await tx.select().from(locations).where(eq(locations.id, input.destinationId));
    if (!loc) fail('Choose where the goods are delivered.');
    const currency = (input.currency || s.defaultCurrency).toUpperCase();
    await requireEnabled(tx, currency);
    const { number } = await allocate(tx, actor.organisationId, 'purchase_order');
    const [{ id: poId }] = await tx.insert(purchaseOrders).values({
      organisationId: actor.organisationId, number, supplierId: s.id, destinationId: loc.id, currency, termsDays: s.termsDays,
      reference: input.reference?.trim() || null, expectedOn: input.expectedOn || null, note: input.note?.trim() || null, createdBy: actor.staffId,
    }).returning();
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    if (lines.length) {
      const found = await tx.select({ id: stockItems.id }).from(stockItems).where(inArray(stockItems.id, lines.map((l) => l.stockItemId)));
      if (found.length !== lines.length) fail('One of the products is no longer stocked. Remove it and try again.');
      await tx.insert(poLines).values(lines.map((l) => ({ organisationId: actor.organisationId, poId: po.id, stockItemId: l.stockItemId, quantity: l.quantity, unitCost: l.unitCost })));
      po.goodsTotal = await recalc(tx, po.id);
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.create', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: po.id, after: { number, supplier: s.code, currency, lines: lines.length }, ip: ctx.ip });
    return po;
  }
}

function draftOnly(po: PurchaseOrder) {
  if (po.status !== 'draft') fail('Only a draft purchase order can be changed. Ask for it to be rejected back to draft first.');
}

/** Adds a line, or replaces the line for the same item. Quantity 0 removes it. */
export async function setPoLine(actor: Actor, poId: number, input: { stockItemId: number; quantity: number; unitCost: number }) {
  requirePermission(actor, 'po.draft');
  if (!Number.isInteger(input.quantity) || input.quantity < 0 || input.quantity > 1_000_000) fail('Enter a whole number of units.');
  // Say what is wrong with the cost, not only that it is missing (QA loop 2026-12-03, B4-17)
  if (!Number.isInteger(input.unitCost)) fail('Enter the unit cost, like 12.50.');
  if (input.unitCost < 0) fail('The unit cost can’t be negative.');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    draftOnly(po);
    const [item] = await tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.id, input.stockItemId));
    if (!item) fail('Item not found.');
    await tx.delete(poLines).where(and(eq(poLines.poId, poId), eq(poLines.stockItemId, input.stockItemId)));
    if (input.quantity > 0) await tx.insert(poLines).values({ organisationId: actor.organisationId, poId, stockItemId: input.stockItemId, quantity: input.quantity, unitCost: input.unitCost });
    return recalc(tx, poId);
  }, actor.organisationId);
}

export const EXTRA_TYPES = { freight: 'Freight', duty: 'Customs duty', fee: 'Fees' } as const;

/**
 * Freight, duty or fees in their own currency. Before anything is received they become part of the landed
 * cost (po.draft). After goods were received, within the window (60 days), they are a landed cost
 * adjustment: the Accountant or Owner (cost.edit) adds them and the cost is spread at once.
 */
export async function addExtraCost(actor: Actor, poId: number, input: { type: keyof typeof EXTRA_TYPES; description?: string; amount: number; currency: string }, ctx: { ip?: string | null } = {}) {
  if (!(input.type in EXTRA_TYPES)) fail('Choose freight, duty or fees.');
  if (!Number.isInteger(input.amount) || input.amount <= 0) fail('Enter the amount.');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    // The warehouse's cost already is the landed cost: nothing is added on top (design, phase 2)
    if (await isWmsSupplier(tx, po.supplierId)) fail('An order from the Branditall warehouse is costed at the warehouse’s cost; freight, duty and fees aren’t added to it.');
    const currency = input.currency.toUpperCase();
    await requireEnabled(tx, currency);
    const [{ received }] = await tx.select({ received: sql<number>`coalesce(sum(${poLines.accepted}), 0)`.mapWith(Number) }).from(poLines).where(eq(poLines.poId, poId));
    if (['cancelled', 'rejected'].includes(po.status)) fail('This purchase order is cancelled.');
    if (Number(received) === 0) {
      requirePermission(actor, 'po.draft');
      const approved = ['approved', 'ordered'].includes(po.status);
      const [{ id }] = await tx.insert(poExtraCosts).values({ organisationId: actor.organisationId, poId, type: input.type, description: input.description?.trim() || null, amount: input.amount, currency, addedBy: actor.staffId }).returning();
      const [x] = await tx.select().from(poExtraCosts).where(eq(poExtraCosts.id, id));
      if (approved) {
        // The order was approved at a total; a cost added since is within that approval only for someone who could approve the new one
        const d = decide(actor, 'po.approve');
        if (d.outcome === 'deny' || d.outcome === 'approval' || (po.createdBy === actor.staffId && !actor.roles.some((r) => r.role === 'owner'))) fail('This order is already approved. Ask whoever approves purchase orders to add the cost.');
        const { usd } = await estimateUsd(tx, po, diliDay());
        if (d.outcome === 'limited') {
          const key = String((d.rule as { maxUsdCentsSetting?: string }).maxUsdCentsSetting ?? 'po_manager_approval_limit_cents');
          const limit = await settingNumber(tx, key, 50000);
          if (usd > limit) fail(`With this cost the order is about $${(usd / 100).toFixed(2)}, above your approval limit of $${(limit / 100).toFixed(2)}. The Owner adds it.`);
        }
        await tx.update(purchaseOrders).set({ estUsdCents: usd }).where(eq(purchaseOrders.id, poId));
      }
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.extra_cost', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: x, ip: ctx.ip });
      return { extra: x, adjustment: null };
    }
    return { extra: null, adjustment: await landedAdjustment(tx, actor, po, { ...input, currency }, ctx) };
  }, actor.organisationId);
}

/** Landed cost adjustment (spec section 12): the share still in stock updates average cost; the share sold is cost of goods. */
async function landedAdjustment(tx: Tx, actor: Actor, po: PurchaseOrder, input: { type: string; description?: string; amount: number; currency: string }, ctx: { ip?: string | null }) {
  if (requirePermission(actor, 'cost.edit').outcome !== 'allow') throw new PermissionDenied('cost.edit');
  const [first] = await tx.select({ day: sql<string>`to_char(min(${receipts.receivedOn}), 'YYYY-MM-DD')` }).from(receipts).where(eq(receipts.poId, po.id));
  const window = await settingNumber(tx, 'landed_cost_window_days', 60);
  const today = diliDay();
  if (first?.day && addDays(first.day, window) < today) fail(`Costs can be added for ${window} days after the goods arrived (first receipt ${first.day}).`);
  const rate = await rateOn(tx, input.currency, today);
  const usd = toUsd(input.amount, rate);
  const [{ id: extraId }] = await tx.insert(poExtraCosts).values({ organisationId: actor.organisationId, poId: po.id, type: input.type, description: input.description?.trim() || null, amount: input.amount, currency: input.currency, rateToUsd: rate, usdCents: usd, adjustment: true, addedBy: actor.staffId }).returning();
  const [x] = await tx.select().from(poExtraCosts).where(eq(poExtraCosts.id, extraId));

  // Spread over accepted units by line value (accepted × unit cost), then per item
  const lines = (await tx.select().from(poLines).where(eq(poLines.poId, po.id)).orderBy(asc(poLines.id))).filter((l) => l.accepted > 0);
  const shares = spread(usd, lines.map((l) => l.accepted * Math.max(l.unitCost, 1)));
  const byItem = new Map<number, { share: number; accepted: number }>();
  lines.forEach((l, i) => { const b = byItem.get(l.stockItemId) ?? { share: 0, accepted: 0 }; byItem.set(l.stockItemId, { share: b.share + shares[i], accepted: b.accepted + l.accepted }); });
  const out = [];
  for (const [stockItemId, { share, accepted }] of [...byItem].sort((a, b) => a[0] - b[0])) {
    const [si] = await tx.select().from(stockItems).where(eq(stockItems.id, stockItemId)).for('update');
    const onHand = await onHandTotal(tx, stockItemId);
    const inStockUnits = Math.max(0, Math.min(onHand, accepted));
    const inStock = Math.round((share * inStockUnits) / accepted);
    const sold = share - inStock;
    const avgAfter = onHand > 0 ? Math.round((onHand * si.avgCostCents + inStock) / onHand) : si.avgCostCents;
    await tx.update(stockItems).set({ avgCostCents: avgAfter }).where(eq(stockItems.id, stockItemId));
    const [{ id }] = await tx.insert(costAdjustments).values({ organisationId: actor.organisationId, extraCostId: x.id, poId: po.id, stockItemId, inStockUsdCents: inStock, soldUsdCents: sold, avgBefore: si.avgCostCents, avgAfter }).returning();
    const [row] = await tx.select().from(costAdjustments).where(eq(costAdjustments.id, id));
    out.push(row);
  }
  await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.landed_cost_adjustment', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: po.id, after: { extra: x, items: out }, ip: ctx.ip });
  return { extra: x, items: out };
}

/** The USD estimate at a day's rates: goods at the PO currency's rate, each extra at its own. */
async function estimateUsd(tx: Tx, po: PurchaseOrder, day: string) {
  const rate = await rateOn(tx, po.currency, day);
  let usd = toUsd(po.goodsTotal, rate);
  for (const x of await tx.select().from(poExtraCosts).where(and(eq(poExtraCosts.poId, po.id), eq(poExtraCosts.adjustment, false)))) usd += toUsd(x.amount, await rateOn(tx, x.currency, day));
  return { rate, usd };
}

/** A submitted order above this person's approval limit: its USD estimate and the limit, else null. The PO page
 *  shows this instead of an Approve button that could only be refused (QA loop 2026-12-03, B5-10). */
export async function overApprovalLimit(tx: Tx, actor: Actor, po: PurchaseOrder) {
  const d = decide(actor, 'po.approve');
  if (d.outcome !== 'limited' || po.status !== 'submitted') return null;
  const key = String((d.rule as { maxUsdCentsSetting?: string }).maxUsdCentsSetting ?? 'po_manager_approval_limit_cents');
  const limit = await settingNumber(tx, key, 50000);
  const usd = await estimateUsd(tx, po, diliDay()).then((e) => e.usd, () => null); // no rate yet: Approve says so
  return usd != null && usd > limit ? { usd, limit } : null;
}

/** Draft → submitted. The Owner, and Managers when it is within their limit, are told. */
export async function submitPo(actor: Actor, poId: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'po.draft');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    draftOnly(po);
    const total = await recalc(tx, poId);
    if (!total) fail('Add at least one line with a cost first.');
    const { usd } = await estimateUsd(tx, { ...po, goodsTotal: total }, diliDay());
    const limit = await settingNumber(tx, 'po_manager_approval_limit_cents', 50000);
    await tx.update(purchaseOrders).set({ status: 'submitted', submittedAt: new Date(), estUsdCents: usd }).where(eq(purchaseOrders.id, poId));
    const approvers = (await staffWithRoles(tx, usd <= limit ? ['owner', 'manager'] : ['owner'])).filter((id) => id !== actor.staffId);
    await notify(tx, actor.organisationId, approvers, { type: 'po.submitted', title: `Purchase order ${po.number} to approve`, body: `About $${(usd / 100).toFixed(2)} · ${actor.name}`, href: `/staff/purchasing/orders/${poId}`, refType: 'purchase_order', refId: poId });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.submit', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { estUsdCents: usd }, ip: ctx.ip });
  }, actor.organisationId);
}

/**
 * Owner, or a Manager within their limit (Settings). Whoever drafted it can't approve it, except the Owner,
 * who has no one above them. Approval copies the day's rate onto the PO so its USD estimate is fixed.
 */
export async function decidePo(actor: Actor, poId: number, decision: 'approve' | 'reject', note?: string, ctx: { ip?: string | null } = {}) {
  const d = requirePermission(actor, 'po.approve');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    if (po.status !== 'submitted') fail('Only a submitted purchase order can be approved or rejected.');
    const owner = actor.roles.some((r) => r.role === 'owner');
    if (po.createdBy === actor.staffId && !owner) throw new PermissionDenied('po.approve');
    if (decision === 'reject') {
      const why = note?.trim();
      if (!why) return fail('Say why it is rejected.');
      await tx.update(purchaseOrders).set({ status: 'draft', decidedBy: actor.staffId, decidedAt: new Date(), decisionNote: why }).where(eq(purchaseOrders.id, poId));
      await notify(tx, actor.organisationId, [po.createdBy], { type: 'po.rejected', title: `${po.number} sent back to draft`, body: why, href: `/staff/purchasing/orders/${poId}` });
      await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.reject', actorStaffId: po.createdBy, approverStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { note }, ip: ctx.ip });
      return;
    }
    const day = diliDay();
    const { rate, usd } = await estimateUsd(tx, po, day);
    if (d.outcome === 'limited') {
      const key = String((d.rule as { maxUsdCentsSetting?: string }).maxUsdCentsSetting ?? 'po_manager_approval_limit_cents');
      const limit = await settingNumber(tx, key, 50000);
      if (usd > limit) fail(`This order is about $${(usd / 100).toFixed(2)}, above your approval limit of $${(limit / 100).toFixed(2)}. The Owner approves it.`);
    }
    await tx.update(purchaseOrders).set({ status: 'approved', rateToUsd: rate, rateDate: day, estUsdCents: usd, decidedBy: actor.staffId, decidedAt: new Date(), decisionNote: note?.trim() || null }).where(eq(purchaseOrders.id, poId));
    await notify(tx, actor.organisationId, [po.createdBy], { type: 'po.approved', title: `${po.number} approved`, body: 'Send it to the supplier.', href: `/staff/purchasing/orders/${poId}` });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.approve', actorStaffId: po.createdBy, approverStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { rate, rateDate: day, estUsdCents: usd }, ip: ctx.ip });
  }, actor.organisationId);
}

/** Approved → ordered: the supplier is sent the PO, and the receiving transfer posts the units as incoming. */
export async function markOrdered(actor: Actor, poId: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'po.draft');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    if (po.status !== 'approved') fail('Only an approved purchase order can be sent.');
    const lines = await tx.select().from(poLines).where(eq(poLines.poId, poId)).orderBy(asc(poLines.id));
    // To the Branditall warehouse: every item must already be linked to its SKU in the WMS
    const toWms = await isWmsSupplier(tx, po.supplierId);
    if (toWms) {
      const missing = await unlinkedLines(tx, lines);
      if (missing.length) fail(`These items aren’t linked to the warehouse yet, so the order can’t go: ${missing.slice(0, 5).join('; ')}${missing.length > 5 ? `; and ${missing.length - 5} more` : ''}. Sync them under Settings → Warehouse (WMS), or take them off the order.`);
    }
    const { number } = await allocate(tx, actor.organisationId, 'transfer');
    const [{ id: trId }] = await tx.insert(transfers).values({ organisationId: actor.organisationId, number, originId: null, destinationId: po.destinationId, poId, status: 'in_transit', createdBy: actor.staffId, shippedAt: new Date() }).returning();
    const [tr] = await tx.select().from(transfers).where(eq(transfers.id, trId));
    await tx.insert(transferLines).values(lines.map((l) => ({ organisationId: actor.organisationId, transferId: tr.id, stockItemId: l.stockItemId, poLineId: l.id, quantity: l.quantity })));
    await applyMovement(tx, { organisationId: actor.organisationId, reason: 'transfer_incoming', staffId: actor.staffId, refType: 'transfer', refId: tr.number }, lines.map((l) => ({ stockItemId: l.stockItemId, locationId: po.destinationId, deltas: { incoming: l.quantity } })));
    await tx.update(purchaseOrders).set({ status: 'ordered', orderedAt: new Date() }).where(eq(purchaseOrders.id, poId));
    const [s] = await tx.select().from(suppliers).where(eq(suppliers.id, po.supplierId));
    // The warehouse gets the order through its API (wms.order.create), not by email
    if (toWms) await queueWmsOrder(tx, actor.organisationId, { ...po, status: 'ordered' });
    else if (s?.email) await enqueue(tx, actor.organisationId, 'email.send', { to: s.email, template: 'purchase_order', poId, number: po.number });
    await notify(tx, actor.organisationId, await staffWithRoles(tx, ['logistics', 'manager'], po.destinationId), { type: 'po.ordered', title: `${po.number} ordered: goods to receive`, href: `/staff/purchasing/orders/${poId}` });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.order', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { transfer: tr.number }, ip: ctx.ip });
    return tr;
  }, actor.organisationId);
}

/** Cancels an order that hasn't arrived. Anything already received stays; the rest is released from incoming. */
export async function cancelPo(actor: Actor, poId: number, reason: string, ctx: { ip?: string | null; fetch?: typeof fetch } = {}) {
  requirePermission(actor, 'po.draft');
  if (!reason.trim()) fail('Say why it is cancelled.');
  // An order to the Branditall warehouse is cancelled there first; once it has shipped (or is being picked) it can't be
  const wo = await withOrg(async (tx) => {
    const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
    return po && !['received', 'closed', 'cancelled'].includes(po.status) && (await isWmsSupplier(tx, po.supplierId)) ? wmsOrderOf(tx, poId) : null;
  }, actor.organisationId);
  if (wo) {
    try {
      await cancelInWms(wo, reason.trim(), ctx.fetch);
    } catch (e) {
      if (e instanceof WmsOrderError) fail(e.message);
      throw e;
    }
  }
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    if (['received', 'closed', 'cancelled'].includes(po.status)) fail(`This purchase order is already ${po.status.replace('_', ' ')}.`);
    if (wo) {
      const now = await wmsOrderOf(tx, poId, true);
      if (now?.status === 'shipped') fail(`${po.number} has already left the warehouse and can’t be cancelled. Receive it, rejecting what didn’t arrive.`);
      await tx.update(wmsOrders).set({ status: 'cancelled', wmsStatus: 'CANCELLED', note: reason.trim(), updatedAt: new Date() }).where(eq(wmsOrders.poId, poId));
    }
    if (['ordered', 'partially_received'].includes(po.status)) {
      const [tr] = await tx.select().from(transfers).where(eq(transfers.poId, poId)).for('update');
      const tl = await tx.select().from(transferLines).where(eq(transferLines.transferId, tr.id));
      const open = tl.map((l) => ({ l, n: l.quantity - l.accepted - l.rejected - l.cancelled })).filter((x) => x.n > 0);
      if (open.length) await applyMovement(tx, { organisationId: actor.organisationId, reason: 'transfer_cancelled', staffId: actor.staffId, refType: 'transfer', refId: tr.number, note: reason }, open.map(({ l, n }) => ({ stockItemId: l.stockItemId, locationId: po.destinationId, deltas: { incoming: -n } })));
      for (const { l, n } of open) {
        await tx.update(transferLines).set({ cancelled: l.cancelled + n }).where(eq(transferLines.id, l.id));
        if (l.poLineId) await tx.update(poLines).set({ cancelled: sql`${poLines.cancelled} + ${n}` }).where(eq(poLines.id, l.poLineId));
      }
      const anyReceived = tl.some((l) => l.accepted + l.rejected > 0);
      await tx.update(transfers).set({ status: anyReceived ? 'received' : 'cancelled', receivedAt: new Date() }).where(eq(transfers.id, tr.id));
      await tx.update(purchaseOrders).set({ status: anyReceived ? 'received' : 'cancelled', decisionNote: reason.trim() }).where(eq(purchaseOrders.id, poId));
    } else {
      await tx.update(purchaseOrders).set({ status: 'cancelled', decisionNote: reason.trim() }).where(eq(purchaseOrders.id, poId));
    }
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.cancel', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId, after: { reason }, ip: ctx.ip });
  }, actor.organisationId);
}

export async function closePo(actor: Actor, poId: number) {
  requirePermission(actor, 'po.draft');
  return withOrg(async (tx) => {
    const po = await lockPo(tx, poId);
    if (po.status !== 'received') fail('Only a fully received purchase order can be closed.');
    await tx.update(purchaseOrders).set({ status: 'closed', closedAt: new Date() }).where(eq(purchaseOrders.id, poId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.close', actorStaffId: actor.staffId, entityType: 'purchase_order', entityId: poId });
  }, actor.organisationId);
}

// ---- Receiving ----

export const REJECT_REASONS = { damaged: 'Damaged', wrong_item: 'Wrong item', short_shipped: 'Short-shipped' } as const;

export type ReceiveLine = { poLineId: number; expectedDue?: number | null; accept: number; reject?: number; rejectReason?: keyof typeof REJECT_REASONS; cancel?: number; supplierLot?: string; lotCode?: string; expiresOn?: string | null };

/**
 * Receives goods against an ordered PO (po.receive). Each line's units are accepted, rejected (with a reason)
 * or cancelled; over-receipt is allowed and flagged. Accepted units go into a lot at the destination and
 * update the item's average cost. Whoever drafted the PO can't receive it (spec section 4).
 */
export async function receivePo(actor: Actor, poId: number, input: { lines: ReceiveLine[]; idempotencyKey: string; receivedOn?: string }, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'po.receive');
  return withOrg(async (tx) => (await idempotent(tx, actor.organisationId, 'po.receive', input.idempotencyKey, { poId, lines: input.lines }, async () => {
    const po = await lockPo(tx, poId);
    // The Owner may receive their own order, as they may approve it (29 Nov test, round-1 low)
    if (po.createdBy === actor.staffId && !actor.roles.some((r) => r.role === 'owner')) fail('Whoever drafted a purchase order can’t receive it. Ask Logistics or a Manager.');
    if (!['ordered', 'partially_received'].includes(po.status)) fail('Only an ordered purchase order can be received.');
    const day = input.receivedOn ?? diliDay();
    if (day > diliDay()) fail('Goods can’t be received in the future.');
    const [tr] = await tx.select().from(transfers).where(eq(transfers.poId, poId)).for('update');
    const pls = await tx.select().from(poLines).where(eq(poLines.poId, poId)).orderBy(asc(poLines.id));
    const tls = await tx.select().from(transferLines).where(eq(transferLines.transferId, tr.id));
    const work = input.lines.map((l) => ({ ...l, reject: l.reject ?? 0, cancel: l.cancel ?? 0 })).filter((l) => l.accept || l.reject || l.cancel);
    if (!work.length) fail('Enter what arrived on at least one line.');
    for (const l of work) {
      if ([l.accept, l.reject, l.cancel].some((n) => n < 0)) fail('Quantities can’t be negative. Enter 0 or more.'); // 29 Nov test, R2-L4
      if ([l.accept, l.reject, l.cancel].some((n) => !Number.isInteger(n))) fail('Quantities are whole numbers.');
      if (l.reject && !l.rejectReason) fail('Choose why units were rejected.');
      if (!pls.some((p) => p.id === l.poLineId)) fail('That line isn’t on this purchase order.');
    }
    // From the Branditall warehouse: only after replenishment.shipped, never more than left the warehouse, at its cost
    const fromWms = await isWmsSupplier(tx, po.supplierId);
    if (fromWms) {
      const wo = await wmsOrderOf(tx, poId);
      if (wo?.status !== 'shipped') fail(`${po.number} hasn’t left the warehouse yet. It can be received once the warehouse ships it.`);
    }
    // What earlier receipts already took of each line's WMS cost (units and cents)
    const wmsBefore = new Map<number, { units: number; cents: number }>();
    if (fromWms) {
      for (const r of await tx.select({ poLineId: receiptLines.poLineId, units: sql<number>`sum(${receiptLines.accepted} + ${receiptLines.rejected} + ${receiptLines.cancelled})`.mapWith(Number), cents: sql<number>`sum(coalesce(${receiptLines.wmsValueCents}, 0) + coalesce(${receiptLines.wmsLossCents}, 0))`.mapWith(Number) })
        .from(receiptLines).innerJoin(receipts, eq(receipts.id, receiptLines.receiptId)).where(eq(receipts.poId, poId)).groupBy(receiptLines.poLineId)) {
        if (r.poLineId) wmsBefore.set(r.poLineId, { units: Number(r.units), cents: Number(r.cents) });
      }
    }

    // Landed cost: goods at the receipt date's rate + extras spread by line value over the whole order
    const rate = await rateOn(tx, po.currency, day);
    let extrasUsd = 0;
    for (const x of await tx.select().from(poExtraCosts).where(and(eq(poExtraCosts.poId, poId), eq(poExtraCosts.adjustment, false)))) {
      const r = x.rateToUsd ?? (await rateOn(tx, x.currency, day));
      const u = x.usdCents ?? toUsd(x.amount, r);
      if (x.usdCents == null) await tx.update(poExtraCosts).set({ rateToUsd: r, usdCents: u }).where(eq(poExtraCosts.id, x.id));
      extrasUsd += u;
    }
    const extraShare = spread(extrasUsd, pls.map((p) => p.quantity * Math.max(p.unitCost, 1)));
    // The warehouse's unit cost (USD, rate 1, no extras) for its orders
    const landed = new Map(pls.map((p, i) => [p.id, fromWms ? Math.round(Number(p.wmsUnitCost ?? 0) * 100) : Math.round(p.unitCost * Number(rate) + extraShare[i] / p.quantity)]));

    const [{ id: receiptId }] = await tx.insert(receipts).values({ organisationId: actor.organisationId, transferId: tr.id, poId, receivedOn: day, rateToUsd: rate, receivedBy: actor.staffId }).returning();
    const [receipt] = await tx.select().from(receipts).where(eq(receipts.id, receiptId));
    const accepted: Parameters<typeof applyMovement>[2] = [];
    const rejected: Parameters<typeof applyMovement>[2] = [];
    const cancelled: Parameters<typeof applyMovement>[2] = [];
    let over = 0;
    for (const l of work.sort((a, b) => a.poLineId - b.poLineId)) {
      const pl = pls.find((p) => p.id === l.poLineId)!;
      const tl = tls.find((t) => t.poLineId === pl.id)!;
      let open = Math.max(0, tl.quantity - tl.accepted - tl.rejected - tl.cancelled);
      // The form shows what was still due when it opened; if someone received meanwhile, count again (29 Nov round 2)
      if (l.expectedDue != null && l.expectedDue !== open) fail(`Someone recorded a receipt on ${po.number} since you opened it: ${open} still due on a line where your page showed ${l.expectedDue}. Reload and count again.`);
      const take = (n: number) => { const d = Math.min(n, open); open -= d; return d; };
      const incA = take(l.accept), incR = take(l.reject), incC = take(l.cancel);
      const overHere = l.accept + l.reject + l.cancel - incA - incR - incC;
      if (l.cancel > incC) fail('Only units still expected can be cancelled.');
      if (fromWms && overHere) fail(`Only ${pl.wmsShippedQty ?? 0} units of one line of ${po.number} left the warehouse; ${overHere} more than that were entered. Count again: more can’t be received than were shipped.`);
      over += overHere;
      // In transit (1310) out, to the cent: accepted units to inventory, rejected or lost (cancelled) to transit loss
      const wmsSplit = fromWms ? wmsCostSplit({ costCents: pl.wmsCostCents ?? 0, shippedQty: pl.wmsShippedQty ?? 0 }, wmsBefore.get(pl.id) ?? { units: 0, cents: 0 }, l.accept, l.reject + l.cancel) : null;
      if (wmsSplit) {
        const b = wmsBefore.get(pl.id) ?? { units: 0, cents: 0 };
        wmsBefore.set(pl.id, { units: b.units + l.accept + l.reject + l.cancel, cents: b.cents + wmsSplit.value + wmsSplit.loss });
      }

      let lotId: number | null = null;
      let avgBefore: number | null = null, avgAfter: number | null = null;
      if (l.accept) {
        const lot = await createLot(tx, actor, { stockItemId: pl.stockItemId, code: l.lotCode || undefined, supplierLot: l.supplierLot, expiresOn: l.expiresOn ?? null, note: `${po.number}` });
        lotId = lot.id;
        const [si] = await tx.select().from(stockItems).where(eq(stockItems.id, pl.stockItemId)).for('update');
        const onHand = await onHandTotal(tx, pl.stockItemId);
        avgBefore = si.avgCostCents;
        avgAfter = averageCost(onHand, si.avgCostCents, l.accept, landed.get(pl.id)!);
        await tx.update(stockItems).set({ avgCostCents: avgAfter, lastCostCents: landed.get(pl.id)! }).where(eq(stockItems.id, pl.stockItemId));
        accepted.push({ stockItemId: pl.stockItemId, locationId: po.destinationId, lotId, deltas: { available: l.accept, incoming: -incA } });
      }
      if (incR) rejected.push({ stockItemId: pl.stockItemId, locationId: po.destinationId, deltas: { incoming: -incR } });
      if (incC) cancelled.push({ stockItemId: pl.stockItemId, locationId: po.destinationId, deltas: { incoming: -incC } });
      await tx.insert(receiptLines).values({ organisationId: actor.organisationId, receiptId: receipt.id, transferLineId: tl.id, poLineId: pl.id, stockItemId: pl.stockItemId, lotId, accepted: l.accept, rejected: l.reject, cancelled: l.cancel, rejectReason: l.reject ? l.rejectReason : null, overReceived: overHere, landedUnitUsdCents: l.accept ? landed.get(pl.id)! : null, avgBefore, avgAfter, wmsValueCents: wmsSplit?.value ?? null, wmsLossCents: wmsSplit?.loss ?? null });
      await tx.update(transferLines).set({ accepted: tl.accepted + l.accept, rejected: tl.rejected + l.reject, cancelled: tl.cancelled + l.cancel }).where(eq(transferLines.id, tl.id));
      await tx.update(poLines).set({ accepted: pl.accepted + l.accept, rejected: pl.rejected + l.reject, cancelled: pl.cancelled + l.cancel }).where(eq(poLines.id, pl.id));
      Object.assign(tl, { accepted: tl.accepted + l.accept, rejected: tl.rejected + l.reject, cancelled: tl.cancelled + l.cancel });
    }
    const base = { organisationId: actor.organisationId, staffId: actor.staffId, refType: 'transfer', refId: tr.number };
    const group = accepted.length ? await applyMovement(tx, { ...base, reason: 'received' }, accepted) : null;
    if (rejected.length) await applyMovement(tx, { ...base, reason: 'received_rejected' }, rejected);
    if (cancelled.length) await applyMovement(tx, { ...base, reason: 'transfer_cancelled' }, cancelled);
    if (group) await tx.update(receipts).set({ ledgerGroupId: group }).where(eq(receipts.id, receipt.id));
    // Units that arrived go to waiting back orders first (oldest order first)
    for (const a of accepted) await allocateBackorders(tx, actor.organisationId, a.stockItemId, a.locationId);

    const done = tls.every((t) => t.accepted + t.rejected + t.cancelled >= t.quantity);
    await tx.update(transfers).set({ status: done ? 'received' : 'partially_received', receivedAt: done ? new Date() : null }).where(eq(transfers.id, tr.id));
    await tx.update(purchaseOrders).set({ status: done ? 'received' : 'partially_received' }).where(eq(purchaseOrders.id, poId));
    if (over) await notify(tx, actor.organisationId, await staffWithRoles(tx, ['owner', 'manager']), { type: 'po.over_received', title: `${po.number}: ${over} more units arrived than were ordered`, href: `/staff/purchasing/orders/${poId}` });
    await notify(tx, actor.organisationId, [po.createdBy], { type: 'po.received', title: `${po.number} ${done ? 'received' : 'partly received'}`, href: `/staff/purchasing/orders/${poId}` });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'po.receive', actorStaffId: actor.staffId, locationId: po.destinationId, entityType: 'purchase_order', entityId: poId, after: { receipt: receipt.id, rate, lines: work, overReceived: over }, ip: ctx.ip });
    return { receiptId: receipt.id, done, overReceived: over };
  })).result, actor.organisationId);
}

/** Cost visibility: Sales Staff see costs on purchase orders only (spec section 4). */
export function canSeeCost(actor: Actor, context: 'purchase_orders' | 'other') {
  const d = decide(actor, 'cost.view');
  if (d.outcome === 'allow') return true;
  return d.outcome === 'limited' && (d.rule as { context?: string }).context === context;
}

export async function poWithLines(tx: Tx, poId: number) {
  const [po] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, poId));
  if (!po) return null;
  const lines = await tx.select().from(poLines).where(eq(poLines.poId, poId)).orderBy(asc(poLines.id));
  const extras = await tx.select().from(poExtraCosts).where(eq(poExtraCosts.poId, poId)).orderBy(asc(poExtraCosts.id));
  const [tr] = await tx.select().from(transfers).where(eq(transfers.poId, poId));
  const recs = await tx.select().from(receipts).where(eq(receipts.poId, poId)).orderBy(asc(receipts.id));
  const recLines = recs.length ? await tx.select().from(receiptLines).where(inArray(receiptLines.receiptId, recs.map((r) => r.id))) : [];
  return { po, lines, extras, transfer: tr ?? null, receipts: recs, receiptLines: recLines };
}
