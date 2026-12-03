import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { auditEvents } from '@/lib/audit/schema';
import { registerDevice } from '@/modules/identity/admin';
import { notifications } from '@/modules/approvals/schema';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orders, payments } from '@/modules/sales/schema';
import { markReceived } from '@/modules/finance/service';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import type { Actor } from '@/lib/permissions';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// Han's decisions of 3 Dec 2026: (1) a transfer or wallet payment is paid only once the cashier confirms the money
// has arrived; (2) an old offline sale within the one-year floor is recorded and flagged for a Manager.

let ctx: TillContext;
let seq = 0;
let sessionId = '';
let accountant: Actor;
let cashier = { id: 0, token: '' };
let item: { variantId: number; price: number; title: string };
// References unique to this run, so a later run's "already used" check doesn't trip
const run = uid().toUpperCase();
const ref12 = `TRX-${run}-12`, ref13 = `TRX-${run}-13`, ref14 = `TRX-${run}-14`, ref21 = `WAL-${run}-21`;
// The Dili calendar day two days ago; the session opened at noon on it
const diliDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const day = diliDay(new Date(Date.now() - 2 * 86_400_000));
const dayBefore = diliDay(new Date(Date.now() - 3 * 86_400_000));
const opened = new Date(`${day}T12:00:00+09:00`);

const num = () => saleNumber(ctx.till.code, ++seq, new Date(), false);
type SaleOp = Extract<TillOp, { kind: 'sale' }>;
const sale = (o: Partial<SaleOp> = {}): SaleOp => ({
  kind: 'sale', id: randomUUID(), number: num(), sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date().toISOString(),
  lines: [{ variantId: item.variantId, title: item.title, quantity: 1, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0,
  payments: [{ method: 'cash', amountCents: item.price, tenderedCents: item.price }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const offline = (at: Date, o: Partial<SaleOp> = {}) => sale({ at: at.toISOString(), offline: true, staffToken: undefined, ...o });
const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];
const orderOf = async (number: string) => (await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, number))))[0];
const paysOf = (orderId: number) => withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, orderId)));

beforeAll(async () => {
  const owner = await seededActor('owner');
  accountant = await seededActor('accountant');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `D${uid().slice(0, 4).toUpperCase()}-01`, name: 'Till decisions test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 1500`).limit(1));
  item = { variantId: row.variantId, price: row.price!, title: 'Decisions polo' };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  // Opened offline two days ago: past the till's offline limit, so it is accepted and flagged too
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, at: opened.toISOString(), floatCents: 10000, offline: true }]);
  expect(r.ok).toBe(true);
});

describe('decision 1: the cashier confirms a transfer or wallet payment', () => {
  it('refuses a transfer with a reference but no confirmation as paid', async () => {
    const r = await one(sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, reference: ref12 }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/isn’t confirmed as arrived/);
  });

  it('saves it as awaiting when a name is given, and Finance can mark it received', async () => {
    const op = sale({ customer: { name: 'Decisions Maria' }, payments: [{ method: 'bank_transfer', amountCents: item.price, reference: ref13 }] });
    expect((await one(op)).ok).toBe(true);
    const o = await orderOf(op.number);
    expect(o).toMatchObject({ paymentStatus: 'unpaid', paidCents: 0 });
    const [p] = await paysOf(o.id);
    expect(p).toMatchObject({ status: 'awaiting', reference: ref13 });
    await markReceived(accountant, p.id, ref13);
    const [after] = await paysOf(o.id);
    expect(after.status).toBe('captured');
  });

  it('records a confirmed transfer as paid, with the cashier as the one who confirmed it', async () => {
    const op = sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, reference: ref14, confirmed: true }] });
    expect((await one(op)).ok).toBe(true);
    const o = await orderOf(op.number);
    expect(o).toMatchObject({ paymentStatus: 'paid', paidCents: item.price });
    const [p] = await paysOf(o.id);
    expect(p).toMatchObject({ status: 'captured', staffId: cashier.id });
    const [a] = await withOrg((tx) => tx.select().from(auditEvents).where(and(eq(auditEvents.action, 'payment.confirmed_at_till'), eq(auditEvents.entityId, String(o.id)))).orderBy(desc(auditEvents.id)).limit(1), ORG);
    expect(a).toBeTruthy();
    expect(a.actorStaffId).toBe(cashier.id);
    expect(a.after).toMatchObject({ confirmedByStaffId: cashier.id, payments: [{ method: 'bank_transfer', amountCents: item.price, reference: ref14 }] });
  });

  it('records a confirmed wallet payment as paid', async () => {
    const op = sale({ payments: [{ method: 'wallet', amountCents: item.price, reference: ref21, confirmed: true }] });
    expect((await one(op)).ok).toBe(true);
    expect(await orderOf(op.number)).toMatchObject({ paymentStatus: 'paid' });
  });

  it('keeps a confirmation with no real reference waiting', async () => {
    const r = await one(sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, confirmed: true }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
  });
});

describe('decision 2: old offline sales are accepted and flagged for a Manager', () => {
  it('accepts a sale 30 hours old, flags it and tells the Managers to check its date', async () => {
    const op = offline(new Date(Date.now() - 30 * 3600_000));
    const r = await one(op);
    expect(r.ok).toBe(true);
    const o = await orderOf(op.number);
    expect(o.flags).toContain('check_date');
    const n = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.type, 'till.check_date'), eq(notifications.refType, 'order'), eq(notifications.refId, String(o.id)))));
    expect(n.length).toBeGreaterThan(0);
    expect(n[0].title).toMatch(/^Check this sale’s date: S-/);
  });

  it('accepts a sale dated before its session opened on the same day, flagged', async () => {
    const op = offline(new Date(`${day}T10:00:00+09:00`));
    expect((await one(op)).ok).toBe(true);
    expect((await orderOf(op.number)).flags).toContain('check_date');
  });

  it('still refuses a sale dated the day before its session opened', async () => {
    const r = await one(offline(new Date(`${dayBefore}T23:00:00+09:00`)));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/before its cash session opened/);
  });

  it('does not flag a sale dated now', async () => {
    const op = sale();
    expect((await one(op)).ok).toBe(true);
    expect((await orderOf(op.number)).flags).not.toContain('check_date');
  });

  it('still refuses future dates', async () => {
    const r = await one(offline(new Date(Date.now() + 3600_000)));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/in the future/);
  });

  it('still refuses dates older than 366 days', async () => {
    const r = await one(offline(new Date(Date.now() - 367 * 86_400_000)));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/too far in the past/);
  });

  it('still refuses an old date on work sent online', async () => {
    const r = await one(sale({ at: new Date(Date.now() - 30 * 3600_000).toISOString() }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/too far in the past/);
  });
});
