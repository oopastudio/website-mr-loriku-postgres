import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orders, payments } from '@/modules/sales/schema';
import { hasName, hasPhoneDigits, realReference, resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// QA loop 2026-12-03, iteration 3 (till and finance): server-side regressions for TF3-2 and TF3-7. The till screen
// parts (TF3-1 clock, TF3-3 refused sales, TF3-4 offline open, TF3-5 refused close, TF3-6 void wording, TF3-8 report
// wording) were checked in the browser.

let ctx: TillContext;
let seq = 0;
let sessionId = '';
let cashier = { id: 0, token: '' };
let item: { variantId: number; price: number; title: string };

type SaleOp = Extract<TillOp, { kind: 'sale' }>;
const sale = (o: Partial<SaleOp> = {}): SaleOp => ({
  kind: 'sale', id: randomUUID(), number: saleNumber(ctx.till.code, ++seq, new Date(), false), sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date().toISOString(),
  lines: [{ variantId: item.variantId, title: item.title, quantity: 1, unitPriceCents: item.price, discountCents: 0 }], cartDiscountCents: 0,
  payments: [{ method: 'cash', amountCents: item.price, tenderedCents: item.price }], training: false, offline: false, approvals: [], offlineApprovals: [], ...o,
});
const one = async (op: TillOp) => (await syncOps(ctx, [op]))[0];
const transfer = (reference?: string) => [{ method: 'bank_transfer' as const, amountCents: item.price, ...(reference ? { reference } : {}) }];

beforeAll(async () => {
  const owner = await seededActor('owner');
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'QA loop 3 till test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 500`).limit(1));
  item = { variantId: row.variantId, price: row.price!, title: 'QA3 polo' };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date(Date.now() - 600_000).toISOString(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

describe('TF3-2: a transfer reference has to be a real one', () => {
  it('needs at least four letters or digits', () => {
    expect(realReference('x')).toBe(false);
    expect(realReference('a-b-c')).toBe(false);
    expect(realReference('   ...')).toBe(false);
    expect(realReference('AB12')).toBe(true);
    expect(realReference('QA3-REF-B')).toBe(true);
  });

  it('counts a one-letter reference as no reference: refused without a customer', async () => {
    const r = await one(sale({ payments: transfer('x') }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/no reference isn’t money in yet/);
  });

  it('keeps a short-reference transfer waiting for the statement when the customer is named', async () => {
    const op = sale({ customer: { name: 'QA3 Ana' }, payments: transfer('x') });
    expect((await one(op)).ok).toBe(true);
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)));
    const [p] = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, o.id)));
    expect(p).toMatchObject({ status: 'awaiting', reference: 'x' });
    expect(o).toMatchObject({ paymentStatus: 'unpaid', paidCents: 0 });
  });

  it('still takes a real reference as received', async () => {
    const op = sale({ payments: transfer(`QA3-${uid()}`).map((p) => ({ ...p, confirmed: true })) /* (Han, 3 Dec 2026: the cashier confirms it arrived) */ });
    expect((await one(op)).ok).toBe(true);
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)));
    expect(o.paymentStatus).toBe('paid');
  });
});

describe('TF3-7: a name or phone someone can be found by', () => {
  it('needs two letters in a name, and a phone that isn’t one digit repeated', () => {
    expect(hasName('.')).toBe(false);
    expect(hasName('x')).toBe(false);
    expect(hasName('  ')).toBe(false);
    expect(hasName('Jo')).toBe(true);
    expect(hasName('Málu')).toBe(true);
    expect(hasPhoneDigits('000000')).toBe(false);
    expect(hasPhoneDigits('77 77 77')).toBe(false);
    expect(hasPhoneDigits('12345')).toBe(false);
    expect(hasPhoneDigits('+670 7712 3456')).toBe(true);
  });

  it('refuses a part-paid sale for "." with phone "000000"', async () => {
    const r = await one(sale({ customer: { name: '.', phone: '000000' }, payments: [{ method: 'cash', amountCents: 50, tenderedCents: 50 }] }));
    expect(r).toMatchObject({ ok: false, code: 'rejected' });
    expect(r.error).toMatch(/name or phone/);
    expect((await one(sale({ customer: { name: 'Jo' }, payments: [{ method: 'cash', amountCents: 50, tenderedCents: 50 }] }))).ok).toBe(true);
  });
});
