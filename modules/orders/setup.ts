// Back-office setup for the portal: delivery zones, pickup slots, deposit rules and price lists. Each change checks its permission and writes an audit row.

import { and, asc, eq, gte } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { affectedRows, withOrg } from '@/lib/db/client';
import { requirePermission, type Actor } from '@/lib/permissions';
import { companies } from '@/modules/customers/schema';
import { priceListItems, priceLists } from '@/modules/portal/schema';
import { depositRules, deliveryZones, pickupSlots } from './schema';

export class SetupError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new SetupError(m); };

// ---- Delivery zones ----

export type ZoneInput = { name: string; areas: string[]; feeCents: number; freeFromCents: number | null; days: number[]; active: boolean };

export async function saveZone(actor: Actor, input: ZoneInput, id?: number) {
  requirePermission(actor, 'settings.manage');
  const areas = [...new Set(input.areas.map((a) => a.trim()).filter(Boolean))];
  if (!input.name.trim()) fail('Name the zone.');
  if (!areas.length) fail('List at least one area in the zone.');
  // A blank fee was read as $0, and a negative "Free from" made every order ship free (QA loop 2026-12-03, B4-8, B4-18)
  if (!Number.isSafeInteger(input.feeCents)) fail('Enter the fee, like 5.00. Enter 0 for free delivery.');
  if (!(input.feeCents >= 0)) fail('The fee can’t be negative.');
  if (input.freeFromCents != null && !(Number.isSafeInteger(input.freeFromCents) && input.freeFromCents > 0)) fail('“Free from” must be more than 0. Leave it blank if delivery is never free.');
  const days = [...new Set(input.days)].filter((d) => d >= 1 && d <= 7).sort();
  if (!days.length) fail('Choose the days the zone runs.');
  const values = { name: input.name.trim(), areas, feeCents: Math.round(input.feeCents), freeFromCents: input.freeFromCents == null ? null : Math.round(input.freeFromCents), days, active: input.active };
  return withOrg(async (tx) => {
    const others = await tx.select().from(deliveryZones).where(eq(deliveryZones.active, true));
    const clash = others.find((z) => z.id !== id && z.areas.some((a) => areas.some((b) => a.toLowerCase() === b.toLowerCase())));
    if (clash && values.active) fail(`An area is already in ${clash.name}.`);
    let zid = id;
    if (zid) await tx.update(deliveryZones).set(values).where(eq(deliveryZones.id, zid));
    else [{ id: zid }] = await tx.insert(deliveryZones).values({ organisationId: actor.organisationId, ...values }).returning();
    const [z] = await tx.select().from(deliveryZones).where(eq(deliveryZones.id, zid!));
    if (!z) fail('Zone not found.');
    await writeAudit(tx, { organisationId: actor.organisationId, action: id ? 'zone.update' : 'zone.create', actorStaffId: actor.staffId, entityType: 'delivery_zone', entityId: z.id, after: values });
    return z;
  }, actor.organisationId);
}

// ---- Pickup slots ----

export type SlotPlan = { locationId: number; from: string; to: string; weekdays: number[]; startTime: string; endTime: string; minutes: number; capacity: number };

/** Dili has no daylight saving: local time is always UTC+9. */
const diliTime = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+09:00`);

/** Creates slots for each chosen weekday between two dates. Existing slots are kept as they are. */
export async function generateSlots(actor: Actor, p: SlotPlan) {
  requirePermission(actor, 'settings.manage');
  if (!/^\d{2}:\d{2}$/.test(p.startTime) || !/^\d{2}:\d{2}$/.test(p.endTime) || p.endTime <= p.startTime) fail('The closing time must be after the opening time.');
  if (!(p.minutes >= 15 && p.minutes <= 240)) fail('A slot is between 15 and 240 minutes.');
  if (!(p.capacity >= 1)) fail('Each slot takes at least one order.');
  if (!p.from || !p.to || p.to < p.from) fail('The end date is before the start date.');
  const days: string[] = [];
  for (let d = new Date(`${p.from}T00:00:00Z`); d <= new Date(`${p.to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    if (p.weekdays.includes(d.getUTCDay() || 7)) days.push(d.toISOString().slice(0, 10));
  }
  if (days.length > 62) fail('Create at most two months of slots at a time.');
  const rows = days.flatMap((day) => {
    const out: { startsAt: Date; endsAt: Date }[] = [];
    const close = diliTime(day, p.endTime).getTime();
    for (let t = diliTime(day, p.startTime).getTime(); t + p.minutes * 60_000 <= close; t += p.minutes * 60_000) out.push({ startsAt: new Date(t), endsAt: new Date(t + p.minutes * 60_000) });
    return out;
  });
  if (!rows.length) fail('Those dates and times make no slots.');
  return withOrg(async (tx) => {
    // ON CONFLICT DO NOTHING skips slots that already exist; affectedRows counts only the new ones
    const made = affectedRows(await tx.insert(pickupSlots).values(rows.map((r) => ({ organisationId: actor.organisationId, locationId: p.locationId, capacity: p.capacity, ...r }))).onConflictDoNothing());
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'slots.generate', actorStaffId: actor.staffId, entityType: 'location', entityId: p.locationId, after: { ...p, created: made } });
    return made;
  }, actor.organisationId);
}

export async function setSlotCapacity(actor: Actor, slotId: number, capacity: number) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const [s] = await tx.select().from(pickupSlots).where(eq(pickupSlots.id, slotId)).for('update');
    if (!s) return fail('Slot not found.');
    if (capacity < s.booked) fail(`${s.booked} orders are already booked in this slot.`);
    await tx.update(pickupSlots).set({ capacity }).where(eq(pickupSlots.id, slotId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'slot.capacity', actorStaffId: actor.staffId, entityType: 'pickup_slot', entityId: slotId, before: { capacity: s.capacity }, after: { capacity } });
  }, actor.organisationId);
}

export const upcomingSlots = (orgId: number, locationId: number) =>
  withOrg((tx) => tx.select().from(pickupSlots).where(and(eq(pickupSlots.locationId, locationId), gte(pickupSlots.startsAt, new Date()))).orderBy(asc(pickupSlots.startsAt)).limit(200), orgId);

// ---- Deposit rules ----

export type DepositRuleInput = { accountType: 'any' | 'individual' | 'business' | 'reseller'; minCents: number; maxCents: number | null; kind: 'none' | 'percent' | 'fixed'; value: number };

/** Replaces the whole rule list in order; the first matching rule applies at checkout. An order keeps its
 *  own deposit amount; the rule it came from stays readable in this audit row's "before" list. */
export async function saveDepositRules(actor: Actor, rules: DepositRuleInput[]) {
  requirePermission(actor, 'settings.manage');
  for (const r of rules) {
    if (r.kind === 'percent' && (r.value < 1 || r.value > 100)) fail('A deposit percentage is between 1 and 100.');
    if (r.kind === 'fixed' && r.value < 1) fail('A fixed deposit needs an amount.');
    if (r.maxCents != null && r.maxCents <= r.minCents) fail('Each band’s upper limit must be above its lower limit.');
  }
  return withOrg(async (tx) => {
    const before = await tx.select().from(depositRules).orderBy(asc(depositRules.position));
    await tx.delete(depositRules);
    if (rules.length) await tx.insert(depositRules).values(rules.map((r, i) => ({ organisationId: actor.organisationId, position: i + 1, ...r, value: r.kind === 'none' ? 0 : Math.round(r.value) })));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'deposit_rules.update', actorStaffId: actor.staffId, entityType: 'deposit_rules', entityId: 0, before, after: rules });
  }, actor.organisationId);
}

// ---- Price lists ----

export async function savePriceList(actor: Actor, input: { name: string; kind: 'company' | 'reseller'; active: boolean }, id?: number) {
  requirePermission(actor, 'pricelist.manage');
  if (!input.name.trim()) fail('Name the price list.');
  return withOrg(async (tx) => {
    const values = { name: input.name.trim(), kind: input.kind, active: input.active };
    let pid = id;
    if (pid) await tx.update(priceLists).set(values).where(eq(priceLists.id, pid));
    else [{ id: pid }] = await tx.insert(priceLists).values({ organisationId: actor.organisationId, ...values }).returning();
    const [p] = await tx.select().from(priceLists).where(eq(priceLists.id, pid!));
    if (!p) fail('Price list not found.');
    await writeAudit(tx, { organisationId: actor.organisationId, action: id ? 'pricelist.update' : 'pricelist.create', actorStaffId: actor.staffId, entityType: 'price_list', entityId: p.id, after: values });
    return p;
  }, actor.organisationId);
}

/** Sets (or with priceCents null removes) a variant's price on a list from a minimum quantity. */
export async function setPriceListItem(actor: Actor, priceListId: number, input: { variantId: number; minQty: number; priceCents: number | null }) {
  requirePermission(actor, 'pricelist.manage');
  if (!(input.minQty >= 1)) fail('The minimum quantity is at least 1.');
  // Say what is wrong: "-5" said only "Enter a price." (QA loop 2026-12-03, B4-17)
  if (input.priceCents != null && !Number.isSafeInteger(input.priceCents)) fail('Enter the price like 12.50.');
  if (input.priceCents != null && input.priceCents < 0) fail('A price can’t be negative. Clear it and save to remove it.');
  return withOrg(async (tx) => {
    const where = and(eq(priceListItems.priceListId, priceListId), eq(priceListItems.variantId, input.variantId), eq(priceListItems.minQty, input.minQty));
    if (input.priceCents == null) await tx.delete(priceListItems).where(where);
    else await tx.insert(priceListItems).values({ organisationId: actor.organisationId, priceListId, variantId: input.variantId, minQty: input.minQty, priceCents: input.priceCents })
      .onConflictDoUpdate({ target: [priceListItems.organisationId, priceListItems.priceListId, priceListItems.variantId, priceListItems.minQty], set: { priceCents: input.priceCents } });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'pricelist.item', actorStaffId: actor.staffId, entityType: 'price_list', entityId: priceListId, after: input });
  }, actor.organisationId);
}

export async function setCompanyPriceList(actor: Actor, companyId: number, priceListId: number | null) {
  requirePermission(actor, 'pricelist.manage');
  return withOrg(async (tx) => {
    await tx.update(companies).set({ priceListId }).where(eq(companies.id, companyId));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'company.price_list', actorStaffId: actor.staffId, entityType: 'company', entityId: companyId, after: { priceListId } });
  }, actor.organisationId);
}

