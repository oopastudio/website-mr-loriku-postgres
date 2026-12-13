// Till sales, cash sessions and offline sync (spec section 6 and 12, brief A4.2).
// The till works offline: it queues operations with its own ids and sends them when it can. Each
// operation is processed once in its own transaction (replays return the stored result), sales post stock
// at the till's location (earliest-expiry lot first), and approval rules are checked again on the server.

import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { currentOrgId, rowsOf, withOrg, type Tx } from '@/lib/db/client';
import { sha256 } from '@/lib/crypto';
import { writeAudit } from '@/lib/audit';
import { idempotent, IdempotencyConflict } from '@/lib/idempotency';
import { allocate, dateParts, formatTillSale } from '@/lib/numbering';
import { decide, PermissionDenied, type Actor } from '@/lib/permissions';
import type { Permission } from '@/lib/permissions/matrix';
import { ApprovalError, consumeApproval, expireForSession, notify, recordOfflineApproval, staffWithRoles, type ApprovalType } from '@/modules/approvals/service';
import { approvalRequests, notifications } from '@/modules/approvals/schema';
import { products, variants } from '@/modules/catalogue/schema';
import { devices, loginAttempts, staff, type Staff } from '@/modules/identity/schema';
import { loadActor, loadActors, LOCKOUT } from '@/modules/identity/service';
import { pinLookup, verifySecret } from '@/modules/identity/passwords';
import { applyMovement } from '@/modules/inventory/service';
import { isClosed } from '@/modules/finance/service';
import { OLDEST_DAYS_BACK } from '@/modules/finance/periods';
import { lotLevels, lots, stockItems, stockLevels } from '@/modules/inventory/schema';
import { locations, organisations, settings } from '@/modules/platform/schema';
import { returns, storeCreditEntries } from '@/modules/orders/schema';
import { customerAccounts } from '@/modules/portal/schema';
import { normalisePhone } from '@/modules/portal/auth';
import { spendStoreCredit } from '@/modules/orders/returns';
import { cashMovements, cashSessions, orderLines, orders, paymentPhotos, payments, tills, type Till } from './schema';
import { checkStaffToken, signStaffToken } from './staff-token';
import { allProducts } from '@/lib/catalog';
import { canEmbroider, embroideryPrices, serviceVariants, storePositions } from '@/lib/embroidery';
import { createEmbroideryJobs, EmbroideryError, embroideryGroups, SAVED_GONE, type EmbGroup, type SavedLogoMap } from '@/modules/orders/embroidery';
import { findOwner, savedLogos } from '@/modules/portal/logos';

export class SaleError extends Error {
  readonly status: number = 400;
}

// ---- Tills and devices ----

/**
 * Called when a device of type "till" is registered: gives it a till code {location}-T{n}. n counts across
 * the whole business, so the short form (T{n}) printed in sale and session numbers never repeats.
 */
export async function createTillForDevice(tx: Tx, organisationId: number, deviceId: number, locationId: number, name: string) {
  const [loc] = await tx.select().from(locations).where(eq(locations.id, locationId));
  if (!loc) throw new SaleError('A till needs a location.');
  // Serialises till numbering (was a Postgres advisory lock): lock the organisation row
  await tx.select({ id: organisations.id }).from(organisations).where(eq(organisations.id, organisationId)).for('update');
  const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(tills);
  const [{ id }] = await tx.insert(tills).values({ organisationId, locationId, deviceId, code: `${loc.code}-T${n + 1}`, name }).returning();
  const [till] = await tx.select().from(tills).where(eq(tills.id, id));
  return till;
}

export type TillContext = { till: Till; deviceId: number; organisationId: number; locationCode: string };

/** The device key the till sends in X-Device-Key. A revoked device gets nothing (and wipes itself). */
export async function resolveTill(deviceKey: string | null | undefined): Promise<TillContext | null> {
  if (!deviceKey) return null;
  const orgId = currentOrgId();
  const row = await withOrg(async (tx) => {
    const [r] = await tx.select({ d: devices, t: tills, l: locations.code }).from(devices).innerJoin(tills, eq(tills.deviceId, devices.id)).innerJoin(locations, eq(locations.id, tills.locationId))
      .where(and(eq(devices.tokenHash, sha256(deviceKey)), eq(devices.status, 'active')));
    return r;
  }, orgId);
  if (!row || !row.t.active) return null;
  // "Last seen" is bookkeeping: its own write, at most once a minute, and it can't fail the request. Two parallel
  // requests from one device used to collide on it (ER_CHECKREAD) and return 500 (29 Nov test, R2-M4).
  if (!row.d.lastSeenAt || Date.now() - new Date(row.d.lastSeenAt).getTime() > 60_000) {
    await withOrg((tx) => tx.update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, row.d.id)), orgId).catch(() => undefined);
  }
  return { till: row.t, deviceId: row.d.id, organisationId: orgId, locationCode: row.l };
}

async function getSettings(tx: Tx) {
  const rows = await tx.select().from(settings);
  const m = new Map(rows.map((r) => [r.key, r.value]));
  return {
    taxPercent: Number(m.get('sales_tax_rate_percent') ?? 0),
    tenders: (m.get('tenders') as string[] | undefined) ?? ['cash', 'bank_transfer', 'store_credit'],
    offlineLimitHours: Number(m.get('offline_limit_hours') ?? 24),
    discountFreePercent: Number(m.get('discount_free_limit_percent') ?? 0),
    idleLockSeconds: Number(m.get('till_idle_lock_seconds') ?? 120),
    discrepancyThreshold: Number(m.get('cash_discrepancy_threshold_cents') ?? 500),
    receiptWidth: String(m.get('receipt_width_mm') ?? '80'),
    receiptFooter: String(m.get('receipt_footer') ?? ''),
  };
}

const TILL_PERMISSIONS: Permission[] = ['sale.create', 'discount.apply', 'sale.custom_item', 'sale.void', 'cash.session.open_close', 'cash.session.adjust', 'training_mode.use'];

function tillPermissions(actor: Actor, locationId: number) {
  return Object.fromEntries(TILL_PERMISSIONS.map((p) => [p, decide(actor, p, { locationId }).outcome]));
}

/** PIN unlock while online: finds who typed the PIN, rate limited per device. */
export async function unlockWithPin(ctx: TillContext, pin: string, ip?: string | null) {
  return withOrg(async (tx) => {
    const ident = `device:${ctx.deviceId}`;
    const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(loginAttempts)
      .where(and(eq(loginAttempts.kind, 'pin'), eq(loginAttempts.identifier, ident), eq(loginAttempts.success, false), gt(loginAttempts.createdAt, new Date(Date.now() - LOCKOUT.windowMs))));
    if (n >= LOCKOUT.perAccount * 2) return { ok: false as const, reason: 'locked' as const };
    const [s] = /^\d{4}$/.test(pin) ? await tx.select().from(staff).where(eq(staff.pinLookup, pinLookup(pin, ctx.organisationId))) : [];
    const good = !!s && s.status === 'active' && (await verifySecret(s.pinHash, pin));
    await tx.insert(loginAttempts).values({ organisationId: ctx.organisationId, kind: 'pin', identifier: ident, success: good, ip: ip ?? null });
    if (!good) return { ok: false as const, reason: 'invalid' as const };
    const actor = await loadActor(tx, s);
    // A signed token for this staff member on this device: online work carries it (29 Nov test, R2-H7)
    return { ok: true as const, staff: { id: s.id, name: s.name, code: s.code }, permissions: tillPermissions(actor, ctx.till.locationId), token: signStaffToken(ctx, s.id) };
  }, ctx.organisationId);
}

/** Everything the till caches for offline work: catalogue with prices and stock, staff, settings, open session. */
export async function bootstrap(ctx: TillContext) {
  return withOrg(async (tx) => {
    const [cfg, items, people, [session]] = await Promise.all([
      getSettings(tx),
      tx.select({
        v: variants.id, p: products.title, t: variants.title, sku: variants.sku, bc: variants.barcode, price: variants.priceCents, tracked: stockItems.tracked,
        avail: sql<number>`coalesce(${stockLevels.available}, 0)`.mapWith(Number),
      }).from(variants).innerJoin(products, eq(products.id, variants.productId)).leftJoin(stockItems, eq(stockItems.variantId, variants.id))
        .leftJoin(stockLevels, and(eq(stockLevels.stockItemId, stockItems.id), eq(stockLevels.locationId, ctx.till.locationId)))
        .where(eq(products.status, 'active')).orderBy(asc(products.title), asc(variants.position)),
      tx.select({ id: staff.id, name: staff.name, code: staff.code, pinOffline: staff.pinOffline }).from(staff).where(eq(staff.status, 'active')),
      tx.select().from(cashSessions).where(and(eq(cashSessions.tillId, ctx.till.id), eq(cashSessions.status, 'open'))).limit(1),
    ]);
    // Each staff member's till permissions, so the till can decide offline what needs approval
    // (one query for everyone, not one per person: pre-production test 13 Dec 2026, finding 11)
    const withPin = people.filter((p) => p.pinOffline);
    const actors = await loadActors(tx, withPin.map((p) => ({ id: p.id, name: p.name, organisationId: ctx.organisationId })));
    const staffOut = withPin.flatMap((p, i) => {
      const actor = actors[i];
      return actor.roles.length ? [{ ...p, roles: actor.roles.map((r) => r.role), permissions: tillPermissions(actor, ctx.till.locationId) }] : [];
    });
    return {
      till: { id: ctx.till.id, code: ctx.till.code, short: ctx.till.code.split('-').pop(), name: ctx.till.name, locationId: ctx.till.locationId, locationCode: ctx.locationCode, allowOversell: ctx.till.allowOversell, lastSaleSeq: ctx.till.lastSaleSeq },
      settings: cfg,
      // Compact rows: [variantId, product, variant, sku, barcode, priceCents, tracked, available]
      items: items.filter((i) => i.price != null).map((i) => [i.v, i.p, i.t, i.sku ?? '', i.bc ?? '', i.price, i.tracked !== false, i.avail]),
      staff: staffOut,
      session: session ? { clientId: session.clientId, number: session.number, openedAt: session.openedAt, floatCents: session.openingFloatCents, training: session.training } : null,
      serverTime: new Date().toISOString(),
      embroidery: tillEmbroidery(),
    };
  }, ctx.organisationId);
}

/** What the till needs to add embroidery to a store item (Han, 9 Dec 2026): the same prices and spots as the
 *  website's embroidery flow, and which variants can be embroidered. Kept offline with the catalogue. */
function tillEmbroidery() {
  try {
    const prices = embroideryPrices();
    if (!prices.logo.length && !prices.text.length) return null;
    const variantIds = allProducts().filter(canEmbroider).flatMap((p) => p.variants.map((v) => v.id));
    return { prices, positions: storePositions(), variantIds };
  } catch {
    return null;
  }
}

// ---- Operations sent by the till ----

const cents = z.number().int().min(0).max(100_000_000);
const offlineApproval = z.object({ approverStaffId: z.number().int(), decidedAt: z.string(), reason: z.string(), note: z.string().optional() });

// staffToken: from the online PIN unlock (see staff-token.ts). offline: done after an offline unlock or without a connection.
const staffToken = z.string().max(200).optional();
const OpenSession = z.object({ kind: z.literal('open_session'), id: z.string().uuid(), staffId: z.number().int(), staffToken, at: z.string(), floatCents: cents, training: z.boolean().default(false), offline: z.boolean().default(false) });
const CashMove = z.object({ kind: z.literal('cash_move'), id: z.string().uuid(), sessionId: z.string().uuid(), staffId: z.number().int(), staffToken, at: z.string(), direction: z.enum(['in', 'out']), amountCents: cents.min(1), note: z.string().min(1).max(500), approvalId: z.number().int().optional(), offlineApproval: offlineApproval.optional(), offline: z.boolean().default(false) });
const CloseSession = z.object({ kind: z.literal('close_session'), id: z.string().uuid(), sessionId: z.string().uuid(), staffId: z.number().int(), staffToken, at: z.string(), countedCents: cents, note: z.string().max(500).optional(), offline: z.boolean().default(false) });
// (Han, 9 Dec 2026) Embroidery on a store item: the same group reference as the website's cart lines carry
const SaleEmbroidery = z.object({ group: z.string().min(1).max(40), job: z.string().max(20_000).nullish(), logo: z.number().int().nullish(), text: z.number().int().nullish() });
const SaleLine = z.object({ variantId: z.number().int().nullable(), title: z.string().max(500).optional(), quantity: z.number().int().min(1).max(10_000), unitPriceCents: cents, discountCents: cents.default(0), embroidery: SaleEmbroidery.optional() });
const SalePayment = z.object({ method: z.enum(['cash', 'bank_transfer', 'wallet', 'store_credit']), tender: z.string().max(60).optional(), amountCents: cents.min(1), tenderedCents: cents.optional(), reference: z.string().max(120).optional(),
  // The cashier ticked that the money is in the shop's bank or wallet account (Han, 3 Dec 2026: a transfer or wallet
  // payment counts as paid only once the cashier confirms it has arrived)
  confirmed: z.boolean().optional(),
  // A photo of the customer's bank slip or wallet screen, shrunk on the till to a JPEG (Han, 9 Dec 2026)
  photo: z.string().max(900_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/).optional() });
const Sale = z.object({
  kind: z.literal('sale'), id: z.string().uuid(), number: z.string().regex(/^(S|TRN)-T\d+-\d{2}-\d{6}$/), sessionId: z.string().uuid(), staffId: z.number().int(), staffToken, at: z.string(),
  lines: z.array(SaleLine).min(1).max(300), cartDiscountCents: cents.default(0), customer: z.object({ name: z.string().max(200).optional(), phone: z.string().max(30).optional() }).optional(),
  accountId: z.number().int().optional(), // the customer account whose store credit pays (online only)
  logoOwner: z.string().max(120).optional(), // whose saved logo the embroidery uses: phone, email or code (Han, 9 Dec 2026)
  payments: z.array(SalePayment).max(10), training: z.boolean().default(false), offline: z.boolean().default(false),
  approvals: z.array(z.object({ type: z.enum(['discount', 'custom_item']), id: z.number().int() })).default([]),
  offlineApprovals: z.array(offlineApproval.extend({ type: z.enum(['discount', 'custom_item']) })).default([]),
});
const Void = z.object({ kind: z.literal('void'), id: z.string().uuid(), orderId: z.string().uuid(), sessionId: z.string().uuid(), staffId: z.number().int(), staffToken, at: z.string(), reason: z.string().max(200), approvalId: z.number().int().optional() });

export const Op = z.discriminatedUnion('kind', [OpenSession, CashMove, CloseSession, Sale, Void]);
// What a till (or a test) sends: fields with defaults may be left out. ParsedOp is the same after validation.
export type TillOp = z.input<typeof Op>;
type ParsedOp = z.output<typeof Op>;
export type OpResult = { id: string; ok: boolean; error?: string; code?: string; result?: unknown };

/** Processes queued operations in order, each once. A failure doesn't stop the rest. */
export async function syncOps(ctx: TillContext, raw: unknown[]): Promise<OpResult[]> {
  const out: OpResult[] = [];
  for (const r of raw) {
    const parsed = Op.safeParse(r);
    const id = (r as { id?: string })?.id ?? '?';
    if (!parsed.success) {
      out.push({ id, ok: false, code: 'invalid', error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      continue;
    }
    try {
      // The staff token isn't part of what the op is: a retry signed with a newer token is the same op
      const { staffToken: _token, ...request } = parsed.data;
      void _token;
      const result = await withOrg((tx) => idempotent(tx, ctx.organisationId, `till:${ctx.till.id}`, parsed.data.id, request, () => runOp(tx, ctx, parsed.data)), ctx.organisationId);
      out.push({ id, ok: true, result: result.result });
    } catch (e) {
      const code = e instanceof PermissionDenied ? 'not_allowed' : e instanceof SaleError || e instanceof ApprovalError || e instanceof IdempotencyConflict ? 'rejected' : 'error';
      if (code === 'error') console.error('[till sync]', e);
      out.push({ id, ok: false, code, error: code === 'error' ? 'Server error; it will retry.' : (e as Error).message });
      // A refused sale, cash movement or void has already happened at the counter: Managers hear about it in the back
      // office, so it can't be dismissed on the till into nothing (QA loop 2026-12-03, L1 T-4)
      if (code !== 'error') await reportRefused(ctx, parsed.data, (e as Error).message).catch((err) => console.error('[till sync] report', err));
    }
  }
  // Bookkeeping that can't fail the sync (29 Nov test, R2-M4: parallel requests from one device)
  await withOrg((tx) => tx.update(tills).set({ lastSyncAt: new Date() }).where(eq(tills.id, ctx.till.id)), ctx.organisationId).catch(() => undefined);
  return out;
}

/** A phone worth calling: at least six digits (QA loop 2026-12-03, TF2-11), and not one digit repeated, like
 *  000000 (QA loop 2026-12-03, TF3-7). */
export const hasPhoneDigits = (phone?: string | null) => { const d = (phone ?? '').replace(/\D/g, ''); return d.length >= 6 && !/^(\d)\1*$/.test(d); };
/** A name someone can be found by: at least two letters, not "." or "x" (QA loop 2026-12-03, TF3-7). */
export const hasName = (name?: string | null) => ((name ?? '').match(/\p{L}/gu)?.length ?? 0) >= 2;
/** A transfer reference the bank statement can show: at least four letters or digits. A one-letter "reference"
 *  turned an unpaid transfer into a paid one (QA loop 2026-12-03, TF3-2). */
export const realReference = (ref?: string | null) => ((ref ?? '').match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 4;

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/**
 * Tells the Managers and the Owner (once per operation) about till work the server refused, and keeps the whole
 * operation in the audit log, so the money already taken or paid out can be put right (QA loop 2026-12-03, L1 T-4).
 */
export async function reportRefused(ctx: TillContext, op: ParsedOp, error: string) {
  if (op.kind !== 'sale' && op.kind !== 'cash_move' && op.kind !== 'void') return;
  await withOrg(async (tx) => {
    const [seen] = await tx.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.refType, 'till_op'), eq(notifications.refId, op.id))).limit(1);
    if (seen) return;
    const [s] = await tx.select({ id: cashSessions.id, number: cashSessions.number }).from(cashSessions).where(and(eq(cashSessions.clientId, op.sessionId), eq(cashSessions.tillId, ctx.till.id)));
    const [who] = await tx.select({ name: staff.name }).from(staff).where(eq(staff.id, op.staffId));
    let title: string;
    let body: string;
    if (op.kind === 'sale') {
      const paid = op.payments.reduce((n, p) => n + p.amountCents, 0);
      const cash = op.payments.filter((p) => p.method === 'cash').reduce((n, p) => n + p.amountCents, 0);
      title = `Till sale ${op.number} was refused`;
      // The items, so a Manager can record the sale again from the notice alone, and the reason in plain words
      // (QA loop 2026-12-03, TF2-8)
      const items = op.lines.slice(0, 15).map((l) => `${l.quantity} × ${l.title?.trim() || `item ${l.variantId ?? ''}`.trim()} at ${usd(l.unitPriceCents)}${l.discountCents ? ` less ${usd(l.discountCents)}` : ''}`).join('; ');
      const more = op.lines.length > 15 ? `; and ${op.lines.length - 15} more` : '';
      const discount = op.cartDiscountCents ? ` Discount on the whole sale ${usd(op.cartDiscountCents)}.` : '';
      const customer = op.customer?.name?.trim() || op.customer?.phone?.trim();
      body = `${plainReason(error)} Items: ${items}${more}.${discount} Paid ${usd(paid)} (cash ${usd(cash)})${customer ? ` by ${customer}` : ''}. Sold by ${who?.name ?? `staff ${op.staffId}`} on ${ctx.till.code}${s ? `, session ${s.number}` : ''}. The receipt was given: check the drawer, then record the sale again in the back office.`;
    } else if (op.kind === 'cash_move') {
      title = `Cash ${op.direction} of ${usd(op.amountCents)} on ${ctx.till.code} was refused`;
      body = `${plainReason(error)} Note: ${op.note}. By ${who?.name ?? `staff ${op.staffId}`}${s ? `, session ${s.number}` : ''}. Check the drawer.`;
    } else {
      title = `A void on ${ctx.till.code} was refused`;
      body = `${plainReason(error)} Reason: ${op.reason}. By ${who?.name ?? `staff ${op.staffId}`}. Check whether money was handed back.`;
    }
    const recipients = await staffWithRoles(tx, ['owner', 'manager'], ctx.till.locationId);
    await notify(tx, ctx.organisationId, recipients, { type: 'till.refused', title, body, href: s ? `/staff/cash-sessions/${s.id}` : '/staff/audit?action=till.refused', refType: 'till_op', refId: op.id });
    const { staffToken: _t, ...kept } = op;
    void _t;
    await writeAudit(tx, { organisationId: ctx.organisationId, action: 'till.refused', actorStaffId: op.staffId, locationId: ctx.till.locationId, deviceId: ctx.deviceId, entityType: 'cash_session', entityId: s?.id ?? null, after: { error, op: kept } });
  }, ctx.organisationId);
}

/** The calendar day in Dili, YYYY-MM-DD. */
const diliDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const diliTime = (d: Date) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

/**
 * Tells the Managers and the Owner that till work was accepted with a date that looks wrong: dated past the till's
 * offline limit, or before its cash session opened (Han, 3 Dec 2026: accept old offline sales, flagged for a Manager).
 */
async function checkDate(tx: Tx, ctx: TillContext, op: ParsedOp, order: { id: number; number: string } | null) {
  const what = op.kind === 'sale' ? 'sale' : op.kind === 'open_session' ? 'session opening' : op.kind === 'close_session' ? 'session close' : 'cash in or out';
  const which = op.kind === 'sale' ? op.number : ctx.till.code;
  const who = await staffWithRoles(tx, ['owner', 'manager'], ctx.till.locationId);
  await notify(tx, ctx.organisationId, who, {
    type: 'till.check_date', title: `Check this ${what}’s date: ${which}`,
    body: `The till dated it ${diliTime(new Date(op.at))}, which is more than a day ago or before its cash session opened. It was recorded with that date. Ask the cashier when it really happened, and check the till’s clock.`,
    href: order ? `/staff/orders/${order.id}` : '/staff/cash-sessions', refType: order ? 'order' : 'till_op', refId: order ? order.id : op.id,
  });
  await writeAudit(tx, { organisationId: ctx.organisationId, action: 'till.check_date', actorStaffId: op.staffId, locationId: ctx.till.locationId, deviceId: ctx.deviceId, entityType: order ? 'order' : 'till_op', entityId: order?.id ?? null, after: { kind: op.kind, at: op.at, receivedAt: new Date().toISOString(), number: order?.number } });
}

/** The refusal in words a Manager can act on, ending with a full stop (QA loop 2026-12-03, TF2-8). */
function plainReason(error: string) {
  const e = /idempotency key/i.test(error) ? 'The till sent this sale number twice with different contents (two tabs, or a till that lost its count), so the second sale was not recorded' : error.trim();
  return /[.!?]$/.test(e) ? e : `${e}.`;
}

async function actorFor(tx: Tx, staffId: number): Promise<{ actor: Actor; staff: Staff }> {
  const [s] = await tx.select().from(staff).where(eq(staff.id, staffId));
  if (!s) throw new SaleError('Unknown staff member.');
  return { actor: await loadActor(tx, s), staff: s };
}

async function sessionByClient(tx: Tx, ctx: TillContext, clientId: string) {
  const [s] = await tx.select().from(cashSessions).where(and(eq(cashSessions.clientId, clientId), eq(cashSessions.tillId, ctx.till.id))).for('update');
  if (!s) throw new SaleError('That cash session isn’t on the server yet.');
  return s;
}

/**
 * Who did it (29 Nov test, R2-H7): online work must carry the staff token from the online PIN unlock, signed for
 * this device and the staffId it names; a token for anyone else, or expired, is refused. Work done offline (PIN
 * checked on the device) is accepted as before and marked unverified. A void is online only.
 */
function staffVerified(ctx: TillContext, op: ParsedOp, when: Date): boolean {
  const offline = op.kind !== 'void' && op.offline;
  if (op.staffToken) {
    const r = checkStaffToken(ctx, op.staffId, op.staffToken, when);
    if (r === 'mismatch') throw new SaleError('This wasn’t signed for the staff member named on it. Lock the till and enter your PIN again.');
    if (r === 'expired') {
      if (offline) return false;
      throw new SaleError('Your sign-in on this till ran out. Lock the till and enter your PIN again.');
    }
    return true;
  }
  if (!offline) throw new SaleError('Enter your PIN again while the till is online, then try again.');
  return false;
}

async function runOp(tx: Tx, ctx: TillContext, original: ParsedOp): Promise<unknown> {
  // Period lock (spec section 12): something done on the till in a month that has since been closed is
  // posted today instead, and the sale is flagged.
  let op = original;
  const when = new Date(op.at);
  if (Number.isNaN(when.getTime())) throw new SaleError('This has no valid time. Check the till’s clock.');
  if (when.getTime() > Date.now() + 10 * 60_000) throw new SaleError('This is dated in the future. Check the till’s clock.');
  // A till whose clock reset (a flat battery) dated work months or years back, into periods nobody closes or exports.
  // Nothing older than the till's offline limit (at least a day), and never past the finance module's one-year floor
  // (QA loop 2026-12-03, TF2-4)
  // (Han, 3 Dec 2026: work done offline and dated past the offline limit, but within the one-year floor, is
  // accepted and flagged for a Manager to check its date; online work and anything past the floor are still refused)
  const maxAgeMs = (Math.max(24, (await getSettings(tx)).offlineLimitHours) + 1) * 3600_000;
  if (when.getTime() < Date.now() - OLDEST_DAYS_BACK * 86_400_000) throw new SaleError('This is dated too far in the past. Check the till’s clock, then record it again in the back office.');
  const oldDate = when.getTime() < Date.now() - maxAgeMs;
  if (oldDate && (op.kind === 'void' || !op.offline)) throw new SaleError('This is dated too far in the past. Check the till’s clock, then record it again in the back office.');
  if (oldDate && op.kind !== 'sale') await checkDate(tx, ctx, op, null);
  const verified = staffVerified(ctx, op, when);
  if (await isClosed(tx, ctx.organisationId, new Date(op.at))) op = { ...op, at: new Date().toISOString(), ...(op.kind === 'sale' ? { postedLate: true } : {}) } as ParsedOp;
  switch (op.kind) {
    case 'open_session': return openSession(tx, ctx, op, verified);
    case 'cash_move': return cashMove(tx, ctx, op, verified);
    case 'close_session': return closeSession(tx, ctx, op, verified);
    case 'sale': return recordSale(tx, ctx, op, verified, oldDate);
    case 'void': return voidSale(tx, ctx, op);
  }
}

async function openSession(tx: Tx, ctx: TillContext, op: z.infer<typeof OpenSession>, verified = true) {
  const { actor } = await actorFor(tx, op.staffId);
  const need: Permission = op.training ? 'training_mode.use' : 'cash.session.open_close';
  if (decide(actor, need, { locationId: ctx.till.locationId }).outcome !== 'allow') throw new PermissionDenied(need);
  if (!op.training) {
    const [open] = await tx.select({ id: cashSessions.id }).from(cashSessions).where(and(eq(cashSessions.tillId, ctx.till.id), eq(cashSessions.status, 'open'), eq(cashSessions.training, false)));
    if (open) throw new SaleError('This till already has an open cash session.');
  }
  const at = new Date(op.at);
  // The series pads the day's count (CS-T2-261103-01), as since 3 Nov (29 Nov test, R2-L8)
  const { number: allocated } = await allocate(tx, ctx.organisationId, 'cash_session', { at, till: ctx.till.code });
  const number = `${op.training ? 'TRN-' : ''}${allocated}`;
  const [s] = await tx.insert(cashSessions).values({ organisationId: ctx.organisationId, clientId: op.id, number, tillId: ctx.till.id, locationId: ctx.till.locationId, training: op.training, openedBy: op.staffId, openedAt: at, openingFloatCents: op.floatCents }).returning();
  await writeAudit(tx, { organisationId: ctx.organisationId, action: 'cash_session.open', actorStaffId: op.staffId, locationId: ctx.till.locationId, deviceId: ctx.deviceId, entityType: 'cash_session', entityId: s.id, after: { number, floatCents: op.floatCents, training: op.training, ...(verified ? {} : { staffUnverified: true }) } });
  return { number };
}

/** Uses an online approval, or records a Manager/Owner PIN approval made on the offline till. */
async function settleApproval(tx: Tx, ctx: TillContext, requester: Actor, need: { type: ApprovalType; refType: string; refId: string; amountCents: number; details: Record<string, unknown>; cashSessionId?: number },
  online?: number, offline?: z.infer<typeof offlineApproval>, madeOffline = false) {
  if (offline && !madeOffline) throw new SaleError('A PIN approval from the offline till is only accepted with work done offline. Ask for the approval online.');
  if (online) return consumeApproval(tx, ctx.organisationId, online, { type: need.type, refType: need.refType, refId: need.refId, amountCents: need.amountCents, staffId: requester.staffId });
  if (offline) {
    const { actor: approver } = await actorFor(tx, offline.approverStaffId);
    return recordOfflineApproval(tx, requester, approver, { type: need.type, refType: need.refType, refId: need.refId, amountCents: need.amountCents, details: need.details, reason: offline.reason, note: offline.note,
      locationId: ctx.till.locationId, tillId: ctx.till.id, cashSessionId: need.cashSessionId, clientId: `${need.refId}:${need.type}`, decidedAt: new Date(offline.decidedAt) });
  }
  throw new SaleError('This needs a Manager’s approval first.');
}

async function cashMove(tx: Tx, ctx: TillContext, op: z.infer<typeof CashMove>, verified = true) {
  const { actor } = await actorFor(tx, op.staffId);
  const s = await sessionByClient(tx, ctx, op.sessionId);
  if (s.status !== 'open') throw new SaleError('That cash session is closed.');
  if (op.offline && op.direction === 'out') throw new SaleError('Cash can’t be taken out while the till is offline.');
  const outcome = decide(actor, 'cash.session.adjust', { locationId: ctx.till.locationId }).outcome;
  if (outcome === 'deny') throw new PermissionDenied('cash.session.adjust');
  let approvalId: number | null = null;
  if (outcome === 'approval' && !s.training) {
    approvalId = (await settleApproval(tx, ctx, actor, { type: 'cash_movement', refType: 'cash_movement', refId: op.id, amountCents: op.amountCents, details: { direction: op.direction, note: op.note }, cashSessionId: s.id }, op.approvalId, op.offlineApproval, op.offline)).id;
  }
  const [m] = await tx.insert(cashMovements).values({ organisationId: ctx.organisationId, clientId: op.id, cashSessionId: s.id, kind: op.direction, amountCents: op.amountCents, note: op.note, staffId: op.staffId, approvalId, createdAt: new Date(op.at) }).returning();
  await writeAudit(tx, { organisationId: ctx.organisationId, action: `cash.${op.direction}`, actorStaffId: op.staffId, locationId: ctx.till.locationId, deviceId: ctx.deviceId, entityType: 'cash_session', entityId: s.id, after: { amountCents: op.amountCents, note: op.note, approvalId, ...(verified ? {} : { staffUnverified: true }) } });
  return { movementId: m.id };
}

/** Expected cash in the drawer: float + cash taken − cash refunded + cash in − cash out. */
export async function expectedCash(tx: Tx, sessionId: number) {
  const [r] = rowsOf<{ expected: string }>(await tx.execute(sql`
    select (select opening_float_cents from cash_sessions where id = ${sessionId})
      + coalesce((select sum(amount_cents) from payments where cash_session_id = ${sessionId} and method = 'cash'), 0)
      + coalesce((select sum(case when kind = 'in' then amount_cents else -amount_cents end) from cash_movements where cash_session_id = ${sessionId}), 0) as expected`));
  return Number(r.expected);
}

async function closeSession(tx: Tx, ctx: TillContext, op: z.infer<typeof CloseSession>, verified = true) {
  const { actor } = await actorFor(tx, op.staffId);
  const s = await sessionByClient(tx, ctx, op.sessionId);
  if (s.status === 'closed') return { number: s.number, expectedCents: s.expectedCents, discrepancyCents: s.discrepancyCents };
  if (decide(actor, s.training ? 'training_mode.use' : 'cash.session.open_close', { locationId: ctx.till.locationId }).outcome !== 'allow') throw new PermissionDenied('cash.session.open_close');
  const cfg = await getSettings(tx);
  const expected = await expectedCash(tx, s.id);
  const discrepancy = op.countedCents - expected;
  if (Math.abs(discrepancy) > cfg.discrepancyThreshold && !op.note?.trim()) throw new SaleError(`The count is $${(Math.abs(discrepancy) / 100).toFixed(2)} ${discrepancy < 0 ? 'short' : 'over'}. Explain the difference in the note.`); // (QA loop 2026-12-03, TF2-12)
  await tx.update(cashSessions).set({ status: 'closed', closedBy: op.staffId, closedAt: new Date(op.at), countedCents: op.countedCents, expectedCents: expected, discrepancyCents: discrepancy, note: op.note?.trim() || null }).where(eq(cashSessions.id, s.id));
  await expireForSession(tx, s.id);
  if (!s.training && Math.abs(discrepancy) > cfg.discrepancyThreshold) {
    const who = await staffWithRoles(tx, ['owner', 'manager', 'accountant'], ctx.till.locationId);
    await notify(tx, ctx.organisationId, who, { type: 'cash.discrepancy', title: `Cash ${discrepancy < 0 ? 'short' : 'over'} $${(Math.abs(discrepancy) / 100).toFixed(2)} on ${s.number}`, body: op.note, href: `/staff/cash-sessions/${s.id}`, refType: 'cash_session', refId: s.id });
  }
  await writeAudit(tx, { organisationId: ctx.organisationId, action: 'cash_session.close', actorStaffId: op.staffId, locationId: ctx.till.locationId, deviceId: ctx.deviceId, entityType: 'cash_session', entityId: s.id, after: { countedCents: op.countedCents, expectedCents: expected, discrepancyCents: discrepancy, note: op.note, ...(verified ? {} : { staffUnverified: true }) } });
  return { number: s.number, expectedCents: expected, discrepancyCents: discrepancy };
}

async function recordSale(tx: Tx, ctx: TillContext, op: z.infer<typeof Sale>, verified = true, oldDate = false) {
  const { actor } = await actorFor(tx, op.staffId);
  const loc = ctx.till.locationId;
  if (decide(actor, 'sale.create', { locationId: loc }).outcome !== 'allow') throw new PermissionDenied('sale.create');
  const s = await sessionByClient(tx, ctx, op.sessionId);
  if (s.training !== op.training) throw new SaleError('Training sales belong to a training session.');
  // A sale can't happen before its cash session opened: the till's clock is wrong (QA loop 2026-12-03, TF2-4)
  // (Han, 3 Dec 2026: on the day the session opened, it is accepted and flagged for a Manager to check its date)
  let checkDateFlag = oldDate;
  if (new Date(op.at).getTime() < new Date(s.openedAt).getTime() - 10 * 60_000) {
    if (diliDay(new Date(op.at)) !== diliDay(new Date(s.openedAt))) throw new SaleError('This sale is dated before its cash session opened. Check the till’s clock, then record it again in the back office.');
    checkDateFlag = true;
  }
  const short = ctx.till.code.split('-').pop()!;
  if (!op.number.includes(`-${short}-`)) throw new SaleError('Sale number doesn’t match this till.');
  const cfg = await getSettings(tx);

  // Lines: variant prices from the catalogue; anything else is a custom item or price override
  const variantIds = op.lines.map((l) => l.variantId).filter((v): v is number => v != null);
  const vrows = variantIds.length ? await tx.select({ v: variants, p: products.title, si: stockItems }).from(variants).innerJoin(products, eq(products.id, variants.productId)).leftJoin(stockItems, eq(stockItems.variantId, variants.id)).where(inArray(variants.id, variantIds)) : [];
  const byId = new Map(vrows.map((r) => [r.v.id, r]));
  let overrideCents = 0;
  const lines = op.lines.map((l, i) => {
    const r = l.variantId != null ? byId.get(l.variantId) : undefined;
    if (l.variantId != null && !r) throw new SaleError(`Line ${i + 1}: unknown item.`);
    const list = r?.v.priceCents ?? null;
    const custom = !r;
    if (custom && !l.title?.trim()) throw new SaleError(`Line ${i + 1}: a custom item needs a description.`);
    // What the override is worth: the whole line for a custom item, else the price difference
    if (custom) overrideCents += l.unitPriceCents * l.quantity;
    else if (list != null && l.unitPriceCents !== list) overrideCents += Math.abs(list - l.unitPriceCents) * l.quantity;
    const gross = l.unitPriceCents * l.quantity;
    if (l.discountCents > gross) throw new SaleError(`Line ${i + 1}: discount is more than the line.`);
    return { ...l, r, list, custom, gross, title: r ? `${r.p}${r.v.title && r.v.title !== 'Default Title' ? ` · ${r.v.title}` : ''}` : l.title!.trim(), sku: r?.v.sku ?? null };
  });
  // Embroidery groups (Han, 9 Dec 2026): checked against the embroidery prices like a website cart, so the setup fee
  // and the per-item stitching can't be dropped; the service lines sell at their price with no discount, and the
  // customer's name or phone is needed to call them when it's ready
  let embGroups: EmbGroup[] = [];
  if (op.lines.some((l) => l.embroidery)) {
    // A logo saved on the customer's account: found again from the same phone, email or code, so its file and
    // whether it is set up (no setup fee) come from the account, not the till (Han, 9 Dec 2026)
    const owner = op.logoOwner ? await findOwner(tx, op.logoOwner) : null;
    const saved: SavedLogoMap = new Map(owner ? (await savedLogos(tx, owner.owner)).map((l) => [l.id, { path: l.path, setUp: l.setUp }]) : []);
    try { embGroups = embroideryGroups(op.lines.map((l) => ({ variantId: l.variantId ?? -1, quantity: l.quantity, embroidery: l.embroidery ?? null })), saved); } catch (e) {
      if (e instanceof EmbroideryError && e.message === SAVED_GONE) throw new SaleError('The saved logo on this embroidery isn’t on that customer’s account any more. Edit the embroidery and choose the logo again.');
      if (e instanceof EmbroideryError) throw new SaleError('The embroidery on this sale changed. Remove it and add it again.');
      throw e;
    }
    const sv = serviceVariants();
    for (const [i, l] of lines.entries()) {
      const service = l.variantId != null && (sv.logo.has(l.variantId) || sv.setup.has(l.variantId) || sv.text.has(l.variantId));
      if (!service) continue;
      if (!op.lines[i].embroidery) throw new SaleError(`Line ${i + 1}: add embroidery from the item it goes on.`);
      if (l.unitPriceCents !== l.list || l.discountCents > 0) throw new SaleError('Embroidery sells at its listed price, with no discount.');
    }
    if (!hasName(op.customer?.name) && !hasPhoneDigits(op.customer?.phone) && !op.training) throw new SaleError('Embroidery needs the customer’s name or phone, so they can be told when it’s ready.');
  }
  const embroidered = new Set(embGroups.flatMap((g) => g.lineIdx));
  const subtotal = lines.reduce((n, l) => n + l.gross, 0);
  const lineDiscounts = lines.reduce((n, l) => n + l.discountCents, 0);
  const discount = lineDiscounts + op.cartDiscountCents;
  if (discount > subtotal) throw new SaleError('Discount is more than the sale.');
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * cfg.taxPercent) / 100);
  const total = taxable + tax;

  // Approval rules, checked again here: discounts and custom items/overrides for roles that need approval
  const needs: { type: 'discount' | 'custom_item'; amount: number }[] = [];
  const disc = decide(actor, 'discount.apply', { locationId: loc }).outcome;
  if (discount > 0) {
    if (disc === 'deny') throw new PermissionDenied('discount.apply');
    if (disc === 'approval' && discount > Math.floor((subtotal * cfg.discountFreePercent) / 100)) needs.push({ type: 'discount', amount: discount });
  }
  if (lines.some((l) => l.custom || (l.list != null && l.unitPriceCents !== l.list))) {
    const c = decide(actor, 'sale.custom_item', { locationId: loc }).outcome;
    if (c === 'deny') throw new PermissionDenied('sale.custom_item');
    if (c === 'approval') needs.push({ type: 'custom_item', amount: overrideCents });
  }
  if (!op.training) {
    for (const n of needs) {
      const online = op.approvals.find((a) => a.type === n.type)?.id;
      if (n.type === 'discount' && online) await requireSameSale(tx, online, op, subtotal, discount);
      const off = op.offlineApprovals.find((a) => a.type === n.type);
      await settleApproval(tx, ctx, actor, { type: n.type, refType: 'cart', refId: op.id, amountCents: n.amount, details: { number: op.number, subtotalCents: subtotal, discountCents: discount, lines: lines.length }, cashSessionId: s.id }, online, off, op.offline);
    }
  }

  // Payments: any number of split tenders; offline only cash, bank transfer reference and store credit
  const paid = op.payments.reduce((n, p) => n + p.amountCents, 0);
  if (paid > total) throw new SaleError('Payments add up to more than the total.');
  if (total > 0 && !op.payments.length) throw new SaleError('Take a payment before completing the sale.');
  // A bank transfer with no reference waits for the statement (spec section 12, bank transfer matching)
  // ... and needs a real reference (QA loop 2026-12-03, TF3-2)
  // ... and so does a mobile wallet payment: a blank one was recorded as paid with nothing to check it against (QA loop 2026-12-03, B5-5)
  // ... and is paid only when the cashier confirms the money is in the shop's account; otherwise it waits on
  // Finance › Bank, so an older till that doesn't send the tick can't record it as paid (Han, 3 Dec 2026)
  const awaiting = (p: (typeof op.payments)[number]) => (p.method === 'bank_transfer' || p.method === 'wallet') && (!realReference(p.reference) || p.confirmed !== true);
  const captured = op.payments.filter((p) => !awaiting(p)).reduce((n, p) => n + p.amountCents, 0);
  if (op.offline && op.payments.some((p) => p.method === 'wallet')) throw new SaleError('Mobile wallets can’t be taken offline.');
  for (const p of op.payments) if (p.method === 'cash' && p.tenderedCents != null && p.tenderedCents < p.amountCents) throw new SaleError('Cash handed over is less than the amount.');
  // Goods leave with a balance owing only against a name or phone to collect it from; a sale already made offline
  // is kept and flagged (QA loop 2026-12-03, L1 T-8)
  // A transfer with no reference isn't money in, so it counts as unpaid here; a phone needs digits and a name more
  // than spaces (QA loop 2026-12-03, TF2-6, TF2-11)
  const nameless = captured < total && !hasName(op.customer?.name) && !hasPhoneDigits(op.customer?.phone); // (QA loop 2026-12-03, TF3-7)
  if (nameless && !op.offline && !op.training) {
    // (Han, 3 Dec 2026) A reference without the cashier's tick
    if (paid >= total && op.payments.some((p) => (p.method === 'bank_transfer' || p.method === 'wallet') && realReference(p.reference) && p.confirmed !== true)) throw new SaleError('This transfer or wallet payment isn’t confirmed as arrived. Check the shop’s bank or wallet app and tick that the money is in, or add the customer’s name or phone so it waits for the bank.');
    if (paid >= total && op.payments.some((p) => p.method === 'wallet' && awaiting(p))) throw new SaleError('A mobile wallet payment with no reference isn’t money in yet. Add the wallet reference, or the customer’s name or phone so it can be collected.'); // (B5-5)
    if (paid >= total) throw new SaleError('A bank transfer with no reference isn’t money in yet. Add the transfer reference, or the customer’s name or phone so it can be collected.');
    throw new SaleError('A part-paid sale needs the customer’s name or phone, so the balance can be collected. Add one, or take the full amount.');
  }

  // Store credit is a customer's balance: it needs their account, enough credit, and a live check (29 Nov test, H2)
  const creditCents = op.payments.filter((p) => p.method === 'store_credit').reduce((n, p) => n + p.amountCents, 0);
  let creditAccount: { id: number; storeCreditCents: number } | null = null;
  if (creditCents > 0) {
    if (op.offline) throw new SaleError('Store credit can’t be taken offline. Take another payment.');
    if (!op.accountId) throw new SaleError('Store credit needs the customer’s account. Take another payment.');
    const [a] = await tx.select({ id: customerAccounts.id, storeCreditCents: customerAccounts.storeCreditCents, phone: customerAccounts.phone }).from(customerAccounts)
      .where(and(eq(customerAccounts.id, op.accountId), eq(customerAccounts.organisationId, ctx.organisationId))).for('update');
    // The customer's phone on the sale must be the account's: an account id alone charges nobody (29 Nov test, R2-M3).
    // One message for unknown account, no phone and wrong phone, and never the balance, so accounts can't be probed.
    const phone = op.customer?.phone ? normalisePhone(op.customer.phone) : null;
    if (!a || !a.phone || !phone || phone !== a.phone) throw new SaleError('Store credit needs the customer’s phone number as it is on their account. Take another payment.');
    if (a.storeCreditCents < creditCents) throw new SaleError('Not enough store credit on that account.');
    creditAccount = a;
  }

  // Stock: an online sale can't take more than the shelf has unless the till allows overselling (29 Nov test, H3).
  // A sale already made offline is still recorded below and flagged.
  if (!op.offline && !op.training && !ctx.till.allowOversell) {
    const want = new Map<number, { qty: number; title: string }>();
    for (const l of lines) if (l.r?.si && l.r.si.tracked) {
      const w = want.get(l.r.si.id) ?? { qty: 0, title: l.title };
      w.qty += l.quantity;
      want.set(l.r.si.id, w);
    }
    if (want.size) {
      const have = await tx.select({ id: stockLevels.stockItemId, available: stockLevels.available }).from(stockLevels)
        .where(and(eq(stockLevels.locationId, loc), inArray(stockLevels.stockItemId, [...want.keys()]))).for('update');
      const avail = new Map(have.map((h) => [h.id, Number(h.available)]));
      for (const [id, w] of want) {
        const a = avail.get(id) ?? 0;
        if (w.qty > a) throw new SaleError(`${w.title}: only ${Math.max(0, a)} in stock here.`);
      }
    }
  }
  const [taken] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.number, op.number)).limit(1);
  if (taken) throw new SaleError(`Sale number ${op.number} is already used.`);
  const at = new Date(op.at);
  const flags: string[] = (op as { postedLate?: boolean }).postedLate ? ['posted_after_close'] : [];
  // Done after an offline PIN unlock: the till's word for who sold it (29 Nov test, R2-H7)
  if (!verified) flags.push('staff_unverified');
  // A sale for nothing (price 0 or a 100% discount) is worth a look (29 Nov test, R2-L8)
  if (total === 0 && !op.training) flags.push('zero_total');
  if (nameless && !op.training) flags.push('part_paid_no_customer');
  // (Han, 3 Dec 2026: an old or early date is recorded, and flagged for a Manager to check)
  if (checkDateFlag && !op.training) flags.push('check_date');
  const [{ id: orderId }] = await tx.insert(orders).values({
    organisationId: ctx.organisationId, clientId: op.id, number: op.number, channel: 'till', locationId: loc, tillId: ctx.till.id, cashSessionId: s.id, staffId: op.staffId,
    accountId: creditAccount?.id ?? null, customerName: op.customer?.name?.trim() || null, customerPhone: op.customer?.phone?.trim() || null, status: paid >= total && !embroidered.size ? 'completed' : 'open',
    paymentStatus: captured >= total ? 'paid' : captured > 0 ? 'partially_paid' : 'unpaid', fulfilmentStatus: embroidered.size ? (embroidered.size === lines.length ? 'unfulfilled' : 'partially_fulfilled') : 'fulfilled', subtotalCents: subtotal, discountCents: discount, taxCents: tax, totalCents: total, paidCents: captured,
    training: op.training, offline: op.offline, createdAt: at, completedAt: paid >= total && !embroidered.size ? at : null,
  }).returning();
  const order = { id: orderId, number: op.number };

  // Stock: earliest-expiry lot first; a sale already made offline is recorded even if stock runs short, and flagged
  const moves = [];
  const lineRows = [];
  // Spread the cart discount over lines by value, so each line knows its own net
  // Embroidery service lines take no share of it (Han, 3 Dec 2026: no discounts on embroidery)
  let cartLeft = op.cartDiscountCents;
  const svc = embGroups.length ? serviceVariants() : null;
  const isService = (l: (typeof lines)[number]) => !!svc && l.variantId != null && (svc.logo.has(l.variantId) || svc.setup.has(l.variantId) || svc.text.has(l.variantId));
  const spreadBase = lines.filter((l) => !isService(l)).reduce((n, l) => n + l.gross - l.discountCents, 0);
  const lastSpread = lines.map((l, i) => (isService(l) ? -1 : i)).reduce((a, b) => Math.max(a, b), -1);
  for (const [i, l] of lines.entries()) {
    const share = isService(l) ? 0 : i === lastSpread ? cartLeft : Math.floor((op.cartDiscountCents * (l.gross - l.discountCents)) / Math.max(1, spreadBase));
    cartLeft -= share;
    const lineDiscount = l.discountCents + share;
    const lineTax = Math.round(((l.gross - lineDiscount) * cfg.taxPercent) / 100);
    let lotsUsed: { lotId: number; quantity: number }[] | null = null;
    if (l.r?.si && l.r.si.tracked && !op.training) {
      const picked = await pickLots(tx, ctx, l.r.si.id, l.quantity, at, { offline: op.offline, title: l.title });
      lotsUsed = picked.used;
      if (picked.expired && !flags.includes('expired_stock')) flags.push('expired_stock');
      for (const u of lotsUsed) moves.push({ stockItemId: l.r.si.id, locationId: loc, lotId: u.lotId, deltas: { available: -u.quantity } });
    }
    lineRows.push({
      organisationId: ctx.organisationId, orderId: order.id, position: i + 1, variantId: l.variantId, stockItemId: l.r?.si?.id ?? null, title: l.title, sku: l.sku, quantity: l.quantity,
      unitPriceCents: l.unitPriceCents, listPriceCents: l.list, discountCents: lineDiscount, taxCents: lineTax, totalCents: l.gross - lineDiscount + lineTax, costCents: (l.r?.si?.avgCostCents ?? 0) * l.quantity,
      custom: l.custom, lots: lotsUsed, fulfilled: embroidered.has(i) ? 0 : l.quantity, // handed over at the till; embroidered items once they're done
    });
  }
  const lineIds = (await tx.insert(orderLines).values(lineRows).returning()).map((r) => r.id);
  if (embGroups.length && !op.training) await createEmbroideryJobs(tx, { orgId: ctx.organisationId, orderId: order.id, number: op.number, locationId: loc, note: null }, embGroups, lineIds);
  if (moves.length) {
    await applyMovement(tx, { organisationId: ctx.organisationId, reason: 'sale', staffId: op.staffId, deviceId: ctx.deviceId, refType: 'order', refId: op.number, allowNegative: true }, moves);
    const short2 = await tx.select({ id: stockLevels.stockItemId }).from(stockLevels).where(and(eq(stockLevels.locationId, loc), inArray(stockLevels.stockItemId, moves.map((m) => m.stockItemId)), sql`${stockLevels.available} < 0`));
    if (short2.length) {
      flags.push(op.offline ? 'stock_conflict' : 'oversold');
      const who = await staffWithRoles(tx, ['manager', 'owner', 'logistics'], loc);
      await notify(tx, ctx.organisationId, who, { type: 'stock.negative', title: `${op.number} sold more than the system had`, body: 'Check the shelf and count these items.', href: `/staff/orders/${order.id}`, refType: 'order', refId: order.id });
    }
  }
  // One at a time, so a slip photo can be kept against its own payment
  for (const p of op.payments) {
    const [row] = await tx.insert(payments).values({
      organisationId: ctx.organisationId, orderId: order.id, method: p.method, tender: p.tender ?? null, amountCents: p.amountCents, tenderedCents: p.tenderedCents ?? null, reference: p.reference ?? null,
      status: awaiting(p) ? 'awaiting' : 'captured', cashSessionId: s.id, staffId: op.staffId, createdAt: at,
    }).returning();
    if (p.photo && p.method !== 'cash') await tx.insert(paymentPhotos).values({ organisationId: ctx.organisationId, paymentId: row.id, photo: p.photo, createdAt: at });
  }
  if (creditAccount && !op.training) await spendStoreCredit(tx, ctx.organisationId, creditAccount.id, creditCents, { type: 'order', id: op.number }, op.staffId);
  if (flags.length) await tx.update(orders).set({ flags }).where(eq(orders.id, order.id));
  if (checkDateFlag && !op.training) await checkDate(tx, ctx, op, order);
  // Who confirmed the transfer or wallet money had arrived: the cashier on the sale (Han, 3 Dec 2026)
  const confirmedPays = op.payments.filter((p) => (p.method === 'bank_transfer' || p.method === 'wallet') && !awaiting(p));
  if (confirmedPays.length) await writeAudit(tx, { organisationId: ctx.organisationId, action: 'payment.confirmed_at_till', actorStaffId: op.staffId, locationId: loc, deviceId: ctx.deviceId, entityType: 'order', entityId: order.id, after: { number: op.number, confirmedByStaffId: op.staffId, payments: confirmedPays.map((p) => ({ method: p.method, amountCents: p.amountCents, reference: p.reference })) } });
  const seq = Number(op.number.split('-').pop());
  if (!op.training) await tx.update(tills).set({ lastSaleSeq: sql`greatest(coalesce(${tills.lastSaleSeq}, 0), ${seq})` }).where(eq(tills.id, ctx.till.id));
  if (discount > 0 || needs.length) await writeAudit(tx, { organisationId: ctx.organisationId, action: 'sale.discount', actorStaffId: op.staffId, locationId: loc, deviceId: ctx.deviceId, entityType: 'order', entityId: order.id, after: { number: op.number, discountCents: discount, overrides: needs.map((n) => n.type) } });
  return { orderId: order.id, number: order.number, totalCents: total, flags };
}

/**
 * A discount approval covers the sale the Manager saw: the same items, quantities and prices. Swapping the goods
 * after approval kept the dollar amount but made a 25% discount 50% or more (QA loop 2026-12-03, TF2-5). Requests
 * that don't list every item (older tills, very long sales) are held to the percentage that was approved instead.
 */
async function requireSameSale(tx: Tx, approvalId: number, op: z.infer<typeof Sale>, subtotal: number, discount: number) {
  const [req] = await tx.select({ details: approvalRequests.details, amountCents: approvalRequests.amountCents, approvedAmountCents: approvalRequests.approvedAmountCents }).from(approvalRequests).where(eq(approvalRequests.id, approvalId));
  if (!req) return; // consumeApproval says it isn't there
  const d = (req.details ?? {}) as { items?: { variantId?: number | null; title?: string; quantity?: number; unitPriceCents?: number }[]; lines?: number; subtotalCents?: number };
  const changed = () => { throw new SaleError('The items or prices changed after the discount was approved. Ask a Manager to approve the discount again.'); };
  if (Array.isArray(d.items) && d.items.length && (d.lines == null || d.lines === d.items.length)) {
    const withId = d.items.every((i) => i.variantId !== undefined);
    // A catalogue item by its id when the request has ids, a custom item (or an older request) by its description
    const key = (i: { variantId?: number | null; title?: string; quantity?: number; unitPriceCents?: number }) => `${withId && i.variantId != null ? `v${i.variantId}` : `t:${(i.title ?? '').trim()}`}|${i.quantity}|${i.unitPriceCents}`;
    const approved = d.items.map(key).sort().join('\n');
    const now = op.lines.map((l) => key({ variantId: l.variantId, title: l.title, quantity: l.quantity, unitPriceCents: l.unitPriceCents })).sort().join('\n');
    if (approved !== now) changed();
    return;
  }
  const allowed = req.approvedAmountCents ?? req.amountCents;
  if (allowed != null && d.subtotalCents && d.subtotalCents > 0 && discount * d.subtotalCents > allowed * subtotal) changed();
}

/**
 * Earliest-expiry lot first, skipping lots already past their expiry date (29 Nov test, R2-M12). If only expired
 * stock is left, an online sale is refused; a sale already made offline takes it and is flagged. Anything still
 * short comes from the last unexpired lot (going negative, flagged on the order).
 */
async function pickLots(tx: Tx, ctx: TillContext, stockItemId: number, quantity: number, at: Date, o: { offline: boolean; title: string }) {
  const rows = await tx.select({ id: lots.id, expiresOn: lots.expiresOn, available: sql<number>`coalesce(${lotLevels.available}, 0)`.mapWith(Number) }).from(lots)
    .leftJoin(lotLevels, and(eq(lotLevels.lotId, lots.id), eq(lotLevels.locationId, ctx.till.locationId)))
    .where(eq(lots.stockItemId, stockItemId)).orderBy(sql`${lots.expiresOn} is null`, asc(lots.expiresOn), asc(lots.id));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at); // YYYY-MM-DD
  const isExpired = (r: (typeof rows)[number]) => !!r.expiresOn && String(r.expiresOn).slice(0, 10) < today;
  const fresh = rows.filter((r) => !isExpired(r));
  const used: { lotId: number; quantity: number }[] = [];
  let left = quantity;
  let expired = false;
  for (const r of fresh) {
    if (left <= 0) break;
    const take = Math.min(left, Math.max(0, r.available));
    if (take > 0) { used.push({ lotId: r.id, quantity: take }); left -= take; }
  }
  const expiredStock = rows.filter((r) => isExpired(r) && r.available > 0);
  if (left > 0 && expiredStock.length) {
    if (!o.offline) throw new SaleError(`${o.title}: the stock left here is past its expiry date. Take it off the shelf and don’t sell it.`);
    for (const r of expiredStock) {
      if (left <= 0) break;
      const take = Math.min(left, r.available);
      used.push({ lotId: r.id, quantity: take });
      left -= take;
      expired = true;
    }
  }
  if (left > 0) {
    let lotId = (fresh.at(-1) ?? rows.at(-1))?.id;
    if (!lotId) {
      // No lot yet (no opening stock): a placeholder lot, so the shortage is visible and countable
      const code = `UNCOUNTED-${dateParts(at).yymmdd}`;
      await tx.insert(lots).values({ organisationId: ctx.organisationId, stockItemId, code, note: 'Created by a sale with no stock on record' }).onConflictDoNothing();
      [{ id: lotId }] = await tx.select({ id: lots.id }).from(lots).where(and(eq(lots.stockItemId, stockItemId), eq(lots.code, code)));
    }
    const existing = used.find((u) => u.lotId === lotId);
    if (existing) existing.quantity += left; else used.push({ lotId: lotId!, quantity: left });
  }
  return { used, expired };
}

/** Void a completed sale: online only (refunds can't happen offline). Cashiers need an approval. */
async function voidSale(tx: Tx, ctx: TillContext, op: z.infer<typeof Void>) {
  const { actor } = await actorFor(tx, op.staffId);
  const [order] = await tx.select().from(orders).where(and(eq(orders.clientId, op.orderId), eq(orders.tillId, ctx.till.id))).for('update');
  if (!order) throw new SaleError('Sale not found.');
  if (order.status === 'cancelled') return { number: order.number };
  // A void gives back everything; once part of the sale has come back (or is coming back) on a return, the rest goes back the same way
  const [returned] = await tx.select({ id: returns.id }).from(returns).where(and(eq(returns.orderId, order.id), inArray(returns.status, ['requested', 'open', 'closed']))).limit(1);
  if (returned) throw new SaleError(`Part of ${order.number} is on a return, so it can't be voided. Return the rest instead.`);
  const outcome = decide(actor, 'sale.void', { locationId: ctx.till.locationId }).outcome;
  if (outcome === 'deny') throw new PermissionDenied('sale.void');
  const s = await sessionByClient(tx, ctx, op.sessionId);
  if (s.status !== 'open') throw new SaleError('Open a cash session to refund.');
  if (outcome === 'approval' && !order.training) await settleApproval(tx, ctx, actor, { type: 'void', refType: 'order', refId: order.clientId, amountCents: order.paidCents, details: { number: order.number }, cashSessionId: s.id }, op.approvalId);
  const lines = await tx.select().from(orderLines).where(eq(orderLines.orderId, order.id));
  const moves = lines.flatMap((l) => (l.stockItemId && l.lots ? l.lots.map((u) => ({ stockItemId: l.stockItemId!, locationId: order.locationId, lotId: u.lotId, deltas: { available: u.quantity } })) : []));
  if (moves.length && !order.training) await applyMovement(tx, { organisationId: ctx.organisationId, reason: 'restock', staffId: op.staffId, deviceId: ctx.deviceId, refType: 'void', refId: order.number, note: op.reason }, moves);
  // Refund each tender as taken, into the current session. A bank transfer still awaiting never came in: it is
  // cancelled (as a cancelled online order's is), not refunded, so it leaves the bank's waiting list and can't be
  // marked received later (QA loop 2026-12-03, TF2-1)
  const all = await tx.select().from(payments).where(eq(payments.orderId, order.id));
  const taken = all.filter((p) => p.status === 'captured' && p.amountCents > 0);
  const at = new Date(op.at);
  await tx.update(payments).set({ status: 'refunded' }).where(and(eq(payments.orderId, order.id), eq(payments.status, 'awaiting')));
  if (taken.length) {
    await tx.insert(payments).values(taken.map((p) => ({ organisationId: ctx.organisationId, orderId: order.id, method: p.method, tender: p.tender, amountCents: -p.amountCents, reference: p.reference, status: 'refunded', cashSessionId: s.id, staffId: op.staffId, createdAt: at })));
  }
  const refundCents = taken.reduce((n, p) => n + p.amountCents, 0);
  const credit = taken.filter((p) => p.method === 'store_credit').reduce((n, p) => n + p.amountCents, 0);
  if (credit > 0 && order.accountId && !order.training) {
    const [a] = await tx.select({ id: customerAccounts.id, storeCreditCents: customerAccounts.storeCreditCents }).from(customerAccounts).where(eq(customerAccounts.id, order.accountId)).for('update');
    if (a) {
      await tx.insert(storeCreditEntries).values({ organisationId: ctx.organisationId, accountId: a.id, amountCents: credit, reason: 'void', refType: 'order', refId: order.number, staffId: op.staffId });
      await tx.update(customerAccounts).set({ storeCreditCents: a.storeCreditCents + credit }).where(eq(customerAccounts.id, a.id));
    }
  }
  await tx.update(orders).set({ status: 'cancelled', paymentStatus: order.paidCents > 0 ? 'refunded' : order.paymentStatus, cancelledAt: at, note: `Voided: ${op.reason}` }).where(eq(orders.id, order.id));
  await writeAudit(tx, { organisationId: ctx.organisationId, action: 'sale.void', actorStaffId: op.staffId, locationId: order.locationId, deviceId: ctx.deviceId, entityType: 'order', entityId: order.id, before: { status: order.status, paidCents: order.paidCents }, after: { status: 'cancelled', reason: op.reason } });
  return { number: order.number, refundCents };
}

/** The next sale number for a till, from its own sequence (spec: S-{till}-{YY}-{6 digits}). */
export const saleNumber = (tillCode: string, seq: number, at = new Date(), training = false) => (training ? formatTillSale(tillCode, seq, at).replace(/^S-/, 'TRN-') : formatTillSale(tillCode, seq, at));
