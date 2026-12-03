import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { money } from '@/lib/format';
import { variants } from '@/modules/catalogue/schema';
import { companies, customerPayments } from '@/modules/customers/schema';
import { createCompany, createCreditNote, createInvoice, recordCustomerPayment } from '@/modules/customers/service';
import { journal } from '@/modules/finance/journal';
import { bankLines } from '@/modules/finance/schema';
import { markReceived, matchLine, matchLineToSales, ReusedReference } from '@/modules/finance/service';
import { registerDevice, updateSetting } from '@/modules/identity/admin';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { returns } from '@/modules/orders/schema';
import { completeReturn, createReturn } from '@/modules/orders/returns';
import { locations } from '@/modules/platform/schema';
import { diliDay, setRate } from '@/modules/platform/fx';
import { createBill, recordSupplierPayment } from '@/modules/purchasing/payables';
import { createSupplier } from '@/modules/purchasing/service';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { resolveTill, saleNumber, syncOps, type TillContext, type TillOp } from '@/modules/sales/service';
import { signStaffToken } from '@/modules/sales/staff-token';
import { ORG, seededActor, uid } from './helpers';

// Round 2 of the 29 Nov test: finance, accounts, supplier payments, returns money, settings.

let ctx: TillContext;
let seq = 0;
let ownerId: number;
let sessionId: string;
let item: { variantId: number; price: number };
const today = diliDay();

const ok = async (ops: TillOp[]) => {
  const r = await syncOps(ctx, ops);
  for (const x of r) if (!x.ok) throw new Error(`${x.code}: ${x.error}`);
};
/** A till sale paid by a bank transfer still awaiting proof. */
async function transferSale(price = item.price) {
  const op: Extract<TillOp, { kind: 'sale' }> = {
    kind: 'sale', id: randomUUID(), number: saleNumber(ctx.till.code, 500 + ++seq), sessionId, staffId: ownerId, staffToken: signStaffToken(ctx, ownerId), at: new Date().toISOString(),
    lines: [{ variantId: item.variantId, quantity: 1, unitPriceCents: price, discountCents: 0 }], cartDiscountCents: 0,
    payments: [{ method: 'bank_transfer', amountCents: price }], training: false, offline: false, approvals: [], offlineApprovals: [],
    customer: { name: 'Transfer customer' }, // no money is in yet, so a name to collect from (QA loop 2026-12-03, TF2-6)
  };
  await ok([op]);
  const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.clientId, op.id)));
  const [p] = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, o.id)));
  return { order: o, payment: p };
}

beforeAll(async () => {
  const owner = await seededActor('owner');
  ownerId = owner.staffId;
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `R${uid().slice(0, 4).toUpperCase()}-01`, name: 'Finance round 2 shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, stockItemId: stockItems.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(stockItems.tracked, true), sql`${variants.priceCents} > 1000`)).limit(1).offset(7));
  item = { variantId: row.variantId, price: row.price! };
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: row.stockItemId, code: `R-${uid()}`, expiresOn: '2031-06-30' });
    await applyMovement(tx, { organisationId: ORG, reason: 'correction' }, [{ stockItemId: row.stockItemId, locationId, lotId: lot.id, deltas: { available: 200 } }]);
  });
  sessionId = randomUUID();
  await ok([{ kind: 'open_session', id: sessionId, staffId: ownerId, staffToken: signStaffToken(ctx, ownerId), at: new Date().toISOString(), floatCents: 5000, training: false }]);
});

describe('credit notes (M11, R2-L2)', () => {
  it('refuses an account that is not approved, and more than is left on the invoice', async () => {
    const owner = await seededActor('owner');
    const accountant = await seededActor('accountant');
    const applied = await createCompany(owner, { name: `Applied ${uid()}`, type: 'business', paymentTermsDays: 0, creditLimitCents: 0 });
    await withOrg((tx) => tx.update(companies).set({ status: 'applied' }).where(eq(companies.id, applied.id)));
    await expect(createCreditNote(accountant, { companyId: applied.id, amountCents: 200, reason: 'Goodwill' })).rejects.toThrow(/isn’t an approved account/);

    const c = await createCompany(owner, { name: `School ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 0 });
    const inv = await createInvoice(accountant, { companyId: c.id, lines: [{ description: 'Caps', quantity: 2, unitPriceCents: 500 }] });
    await expect(createCreditNote(accountant, { companyId: c.id, invoiceId: inv.id, amountCents: 1001, reason: 'Too much' })).rejects.toThrow(/Only \$10\.00 of INV-.* can still be credited/);
    await createCreditNote(accountant, { companyId: c.id, invoiceId: inv.id, amountCents: 1000, reason: 'Both faulty' });
    await expect(createCreditNote(accountant, { companyId: c.id, invoiceId: inv.id, amountCents: 100, reason: 'Again' })).rejects.toThrow(/credited in full/);
  });
});

describe('customer payments (R2-M6)', () => {
  it('a double-click records one payment; the same amount and reference again needs confirming', async () => {
    const owner = await seededActor('owner');
    const accountant = await seededActor('accountant');
    const c = await createCompany(owner, { name: `Buyer ${uid()}`, type: 'business', paymentTermsDays: 30, creditLimitCents: 0 });
    const key = randomUUID();
    const input = { companyId: c.id, method: 'bank_transfer', reference: `BNCTL ${uid()}`, amountCents: 2500, idempotencyKey: key };
    const [a, b] = await Promise.all([recordCustomerPayment(accountant, input), recordCustomerPayment(accountant, input)]);
    expect(a.payment.number).toBe(b.payment.number);
    expect((await withOrg((tx) => tx.select().from(customerPayments).where(eq(customerPayments.companyId, c.id)))).length).toBe(1);
    // No open invoice: it all stays on the account
    expect(a.allocated).toBe(0);
    await expect(recordCustomerPayment(accountant, { ...input, idempotencyKey: randomUUID() })).rejects.toThrow(/separate payment/);
    await recordCustomerPayment(accountant, { ...input, idempotencyKey: randomUUID(), confirmDuplicate: true });
    expect((await withOrg((tx) => tx.select().from(customerPayments).where(eq(customerPayments.companyId, c.id)))).length).toBe(2);
  });
});

describe('bank matching (R2-M7)', () => {
  it('one bank line pays two sales when the amounts add up; a reused reference needs confirming', async () => {
    const accountant = await seededActor('accountant');
    const s1 = await transferSale(), s2 = await transferSale(item.price + 100);
    const [{ id: lineId }] = await withOrg((tx) => tx.insert(bankLines).values({ organisationId: ORG, importId: 0, account: 'BNCTL', lineHash: uid() + uid(), postedOn: today, description: 'Two orders', reference: null, amountCents: item.price * 2 + 100 }).$returningId());
    await expect(matchLine(accountant, lineId, [s1.payment.id])).rejects.toThrow(/amounts differ/);
    await matchLineToSales(accountant, lineId, `${s1.order.number}, ${s2.order.number}`);
    const paid = await withOrg((tx) => tx.select().from(orders).where(sql`${orders.id} in (${s1.order.id}, ${s2.order.id})`));
    expect(paid.every((o) => o.paymentStatus === 'paid')).toBe(true);
    const [line] = await withOrg((tx) => tx.select().from(bankLines).where(eq(bankLines.id, lineId)));
    expect(line.status).toBe('matched');

    const s3 = await transferSale(), s4 = await transferSale();
    const ref = `TRF-${uid()}`;
    await markReceived(accountant, s3.payment.id, ref);
    await expect(markReceived(accountant, s4.payment.id, ` ${ref.toLowerCase()} `)).rejects.toThrow(ReusedReference);
    await markReceived(accountant, s4.payment.id, ref, { confirmReused: true });
  });
});

describe('return refunds (R2-M1)', () => {
  it('pays back what was paid by the time the return completes, and the journal posts that amount', async () => {
    const owner = await seededActor('owner');
    const accountant = await seededActor('accountant');
    const lineOf = async (orderId: number) => (await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, orderId))))[0];
    const finish = async (orderId: number) => {
      const l = await lineOf(orderId);
      const r = await createReturn({ staff: owner, source: 'back_office' }, { orderId, lines: [{ orderLineId: l.id, quantity: 1, reason: 'faulty' }], refundTo: 'original' });
      const [rl] = await withOrg((tx) => tx.execute(sql`select id from return_lines where return_id = ${r.id}`)).then((x) => (x as unknown as [{ id: number }[]])[0]);
      return { r, out: await completeReturn(owner, r.id, { dispositions: [{ returnLineId: rl.id, disposition: 'damaged' }] }) };
    };
    // Never paid: nothing goes back
    const unpaid = await transferSale();
    const a = await finish(unpaid.order.id);
    expect(a.out.refund).toBe(0);
    expect((await withOrg((tx) => tx.select().from(returns).where(eq(returns.id, a.r.id))))[0].refundCents).toBe(0);
    // Paid after the sale, before the return completes: the full amount goes back
    const later = await transferSale();
    await markReceived(accountant, later.payment.id, `LATE-${uid()}`);
    const b = await finish(later.order.id);
    expect(b.out.refund).toBe(item.price);
    const entries = (await withOrg((tx) => journal(tx, today, today))).filter((l) => l.journal === 'return');
    const refundOf = (number: string) => entries.filter((l) => l.reference === number && (l.account === 'receivables' || l.code === '1100')).reduce((n, l) => n + l.credit, 0);
    expect(refundOf(a.r.number)).toBe(0);
    expect(refundOf(b.r.number)).toBe(item.price);
  });
});

describe('supplier payment rate check (R2-M8)', () => {
  it('refuses USD far from the day’s rate unless a note says why', async () => {
    const owner = await seededActor('owner');
    const accountant = await seededActor('accountant');
    await setRate(accountant, { currency: 'AUD', rateDate: today, rate: 0.65 });
    const s = await createSupplier(owner, { name: `Supplier ${uid()}`, country: 'AU', defaultCurrency: 'AUD', termsDays: 30, leadTimeDays: 21 });
    const bill = await createBill(accountant, { supplierId: s.id, supplierRef: `INV-${uid()}`, billDate: today, lines: [{ poLineId: null as unknown as number, description: 'Thread', quantity: 2, unitCost: 200 }] });
    const pay = { supplierId: s.id, paidOn: today, currency: 'AUD', amount: 400, allocations: [{ billId: bill.id, amount: 200 }] };
    await expect(recordSupplierPayment(accountant, { ...pay, amount: 200, usdCents: 999900 })).rejects.toThrow(/rate of 4999\.5000.*0\.6500/);
    const okd = await recordSupplierPayment(accountant, { ...pay, amount: 200, usdCents: 125 });
    expect(okd.impliedRate).toBeCloseTo(0.625);
    const noted = await recordSupplierPayment(accountant, { ...pay, amount: 200, usdCents: 180, rateNote: 'Bank added a transfer fee' });
    expect(noted.impliedRate).toBeCloseTo(0.9);
  });
});

describe('settings bounds (R2-M9)', () => {
  it('refuses out-of-range, fractional and over-the-cap values', async () => {
    const owner = await seededActor('owner');
    await expect(updateSetting(owner, 'end_of_day_hour', '99')).rejects.toThrow(/from 0 to 23/);
    await expect(updateSetting(owner, 'quote_valid_days', '1.5')).rejects.toThrow(/whole number/);
    await expect(updateSetting(owner, 'machine_hourly_rate_cents', '1500.5')).rejects.toThrow(/whole number/);
    await expect(updateSetting(owner, 'discount_free_limit_percent', '100')).rejects.toThrow(/from 0 to 50/);
    await expect(updateSetting(owner, 'end_of_day_hour', '')).rejects.toThrow(/whole number/);
    await expect(updateSetting(owner, 'business_hours', '20-07')).rejects.toThrow(/opening before closing/);
  });
});

describe('formatting (R2-L6)', () => {
  it('puts the minus before the dollar sign and separates thousands', () => {
    expect(money(-9.99)).toBe('-$9.99');
    expect(money(9996.4)).toBe('$9,996.40');
  });
});
