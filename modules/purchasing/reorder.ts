// Reorder suggestions (spec section 8, phase 4). Phase 2 replenishment tops stock up to a minimum and
// maximum someone typed in; this works those numbers out from what actually sells:
//
//   per day   units sold at the location in the look-back window (returns taken off) ÷ days the item has
//             been stocked there, within that window (at least 14, so a new item isn't overstated)
//   minimum   per day × (supplier lead time + safety days)            the reorder point
//   maximum   minimum + per day × cover days, rounded up to the case pack
//
// Lead time comes from the preferred supplier's item, then the supplier, then 14 days. A suggestion that
// matches the current rule is dropped; a dismissed one comes back only when the numbers it suggests change.
// Accepting one writes the stock rule through setStockRule, with its permission check.

import { and, eq, sql } from 'drizzle-orm';
import { rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { reorderSuggestions } from './schema';
import { PurchasingError, settingNumber } from './service';
import { setStockRule } from './transfers';

const MIN_DAYS = 14;
const DEFAULT_LEAD = 14;

export type Calculated = { stockItemId: number; locationId: number; unitsSold: number; days: number; perDay: number; leadTimeDays: number; casePack: number; available: number; currentMin: number | null; currentMax: number | null; suggestedMin: number; suggestedMax: number };

/** The arithmetic on its own, so the tests can check it without a database. */
export function suggest(input: { unitsSold: number; days: number; leadTimeDays: number; safetyDays: number; coverDays: number; casePack: number }) {
  const perDay = input.days > 0 ? input.unitsSold / input.days : 0;
  const min = Math.max(1, Math.ceil(perDay * (input.leadTimeDays + input.safetyDays) - 1e-9));
  const pack = Math.max(1, input.casePack);
  const max = Math.ceil(Math.max(min + 1, Math.ceil(min + perDay * input.coverDays - 1e-9)) / pack) * pack;
  return { perDay, min, max };
}

/** Works out the suggestions for every item and location that sold in the window. */
export async function calculate(tx: Tx, now = new Date()): Promise<Calculated[]> {
  const lookback = await settingNumber(tx, 'reorder_lookback_days', 90);
  const safetyDays = await settingNumber(tx, 'reorder_safety_days', 7);
  const coverDays = await settingNumber(tx, 'reorder_cover_days', 30);
  const since = new Date(now.getTime() - lookback * 86_400_000);
  const rows = rowsOf<{ stock_item_id: number; location_id: number; units: number; first_at: Date | string; lead: number | null; case_pack: number; available: number; min_qty: number | null; max_qty: number | null }>(await tx.execute(sql`
    with sold as (
      select ol.stock_item_id, o.location_id, sum(ol.quantity - ol.returned) as units
      from order_lines ol join orders o on o.id = ol.order_id join stock_items si on si.id = ol.stock_item_id
      where o.training = false and o.status <> 'cancelled' and si.tracked and ol.service is null and o.created_at >= ${since}
      group by 1, 2 having sum(ol.quantity - ol.returned) > 0
    ),
    first_seen as (
      select le.stock_item_id, le.location_id, min(le.created_at) as at from ledger_entries le
      join sold s on s.stock_item_id = le.stock_item_id and s.location_id = le.location_id group by 1, 2
    ),
    supplier as (
      select stock_item_id, lead, case_pack from (
        select sit.stock_item_id, coalesce(sit.lead_time_days, sp.lead_time_days) as lead, sit.case_pack,
          row_number() over (partition by sit.stock_item_id order by sit.preferred desc, sit.id) as rn
        from supplier_items sit join suppliers sp on sp.id = sit.supplier_id where sp.active
      ) ranked where rn = 1
    )
    select s.stock_item_id, s.location_id, s.units, coalesce(f.at, ${since}) as first_at, sup.lead, coalesce(sup.case_pack, 1) as case_pack,
      coalesce(l.available, 0) as available, r.min_qty, r.max_qty
    from sold s
    left join first_seen f on f.stock_item_id = s.stock_item_id and f.location_id = s.location_id
    left join supplier sup on sup.stock_item_id = s.stock_item_id
    left join stock_levels l on l.stock_item_id = s.stock_item_id and l.location_id = s.location_id
    left join stock_rules r on r.stock_item_id = s.stock_item_id and r.location_id = s.location_id
    order by 1, 2`));

  return rows.map((r) => {
    const stocked = Math.floor((now.getTime() - new Date(r.first_at).getTime()) / 86_400_000);
    const days = Math.min(lookback, Math.max(MIN_DAYS, stocked));
    const leadTimeDays = r.lead ?? DEFAULT_LEAD;
    const { perDay, min, max } = suggest({ unitsSold: Number(r.units), days, leadTimeDays, safetyDays, coverDays, casePack: r.case_pack });
    return {
      stockItemId: Number(r.stock_item_id), locationId: Number(r.location_id), unitsSold: Number(r.units), days, perDay, leadTimeDays, casePack: r.case_pack,
      available: r.available, currentMin: r.min_qty, currentMax: r.max_qty, suggestedMin: min, suggestedMax: max,
    };
  });
}

/** Recalculates and stores the suggestions. Returns how many are newly open. */
export async function refreshSuggestions(tx: Tx, organisationId: number, now = new Date()) {
  const calc = await calculate(tx, now);
  const existing = await tx.select().from(reorderSuggestions);
  const key = (x: { stockItemId: number; locationId: number }) => `${x.stockItemId}:${x.locationId}`;
  const byKey = new Map(existing.map((e) => [key(e), e]));
  const seen = new Set<string>();
  let opened = 0;
  for (const c of calc) {
    const k = key(c);
    seen.add(k);
    const prev = byKey.get(k);
    const matchesRule = c.currentMin === c.suggestedMin && c.currentMax === c.suggestedMax;
    if (matchesRule) {
      if (prev?.status === 'open') await tx.delete(reorderSuggestions).where(eq(reorderSuggestions.id, prev.id));
      continue;
    }
    const figures = { unitsSold: c.unitsSold, days: c.days, perDay: c.perDay.toFixed(4), leadTimeDays: c.leadTimeDays, currentMin: c.currentMin, currentMax: c.currentMax, available: c.available, calculatedAt: now };
    if (!prev) {
      await tx.insert(reorderSuggestions).values({ organisationId, stockItemId: c.stockItemId, locationId: c.locationId, ...figures, suggestedMin: c.suggestedMin, suggestedMax: c.suggestedMax });
      opened++;
      continue;
    }
    const changed = prev.suggestedMin !== c.suggestedMin || prev.suggestedMax !== c.suggestedMax;
    // A decided suggestion reopens only when it would now suggest something different
    const reopen = prev.status !== 'open' && changed;
    await tx.update(reorderSuggestions).set({ ...figures, suggestedMin: c.suggestedMin, suggestedMax: c.suggestedMax, ...(reopen ? { status: 'open', decidedBy: null, decidedAt: null } : {}) }).where(eq(reorderSuggestions.id, prev.id));
    if (reopen) opened++;
  }
  // Items that no longer sell drop off the open list (decisions are kept)
  for (const e of existing) if (!seen.has(key(e)) && e.status === 'open') await tx.delete(reorderSuggestions).where(eq(reorderSuggestions.id, e.id));
  if (opened) {
    await notify(tx, organisationId, await staffWithRoles(tx, ['logistics', 'manager']), {
      type: 'reorder.suggested', title: `${opened} new reorder suggestion${opened === 1 ? '' : 's'}`, body: 'Minimum and maximum worked out from recent sales and supplier lead times.', href: '/staff/inventory/reorder',
    });
  }
  return opened;
}

export async function recalculate(actor: Actor) {
  requirePermission(actor, 'transfer.create');
  return withOrg((tx) => refreshSuggestions(tx, actor.organisationId), actor.organisationId);
}

async function openSuggestion(actor: Actor, id: number) {
  const [row] = await withOrg((tx) => tx.select().from(reorderSuggestions).where(eq(reorderSuggestions.id, id)), actor.organisationId);
  if (!row) throw new PurchasingError('That suggestion no longer exists.');
  if (row.status !== 'open') throw new PurchasingError('That suggestion has already been decided.');
  return row;
}

/** Writes the stock rule (the suggested figures, or the ones the person changed them to). */
export async function acceptSuggestion(actor: Actor, id: number, figures?: { minQty: number; maxQty: number }) {
  const row = await openSuggestion(actor, id);
  const minQty = figures?.minQty ?? row.suggestedMin;
  const maxQty = figures?.maxQty ?? row.suggestedMax;
  await setStockRule(actor, { stockItemId: row.stockItemId, locationId: row.locationId, minQty, maxQty });
  await withOrg(async (tx) => {
    await tx.update(reorderSuggestions).set({ status: 'accepted', currentMin: minQty, currentMax: maxQty, decidedBy: actor.staffId, decidedAt: new Date() }).where(and(eq(reorderSuggestions.id, id), eq(reorderSuggestions.status, 'open')));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'reorder.accept', actorStaffId: actor.staffId, locationId: row.locationId, entityType: 'reorder_suggestion', entityId: id, before: { min: row.currentMin, max: row.currentMax }, after: { min: minQty, max: maxQty, suggested: [row.suggestedMin, row.suggestedMax] } });
  }, actor.organisationId);
}

export async function dismissSuggestion(actor: Actor, id: number) {
  requirePermission(actor, 'transfer.create');
  const row = await openSuggestion(actor, id);
  await withOrg(async (tx) => {
    await tx.update(reorderSuggestions).set({ status: 'dismissed', decidedBy: actor.staffId, decidedAt: new Date() }).where(eq(reorderSuggestions.id, id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'reorder.dismiss', actorStaffId: actor.staffId, locationId: row.locationId, entityType: 'reorder_suggestion', entityId: id, after: { suggested: [row.suggestedMin, row.suggestedMax] } });
  }, actor.organisationId);
}
