import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { auditEvents } from '@/lib/audit/schema';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { setCompanyCredit, updateCompany } from '@/modules/customers/service';
import { createStaff, resetCredentials } from '@/modules/identity/admin';
import { pinLookup } from '@/modules/identity/passwords';
import { staff } from '@/modules/identity/schema';
import { discountFor, savePromotion } from '@/modules/orders/promotions';
import { acceptQuote, createQuote, reviseQuote, sendQuote } from '@/modules/orders/quotes';
import { quoteLines } from '@/modules/orders/schema';
import { saveZone, setPriceListItem } from '@/modules/orders/setup';
import { diliDay, setRate } from '@/modules/platform/fx';
import { exchangeRates } from '@/modules/platform/schema';
import { setSupplierItem } from '@/modules/purchasing/service';
import { proposeSpecialPrice } from '@/modules/portal/special-prices';
import { customerAccounts } from '@/modules/portal/schema';
import { createTender } from '@/modules/tenders/service';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// Regression tests for the back-office QA loop of 3 Dec 2026, iteration 4 (B4-n): range checks on money and
// days, PINs a Manager could find out, quotes moved between accounts, and walk-in quotes accepted by others.

let owner: Actor, manager: Actor, accountant: Actor;

beforeAll(async () => {
  [owner, manager, accountant] = await Promise.all((['owner', 'manager', 'accountant'] as const).map(seededActor));
});

const promo = (over: Partial<Parameters<typeof savePromotion>[1]>) => ({ name: `QA4 promo ${uid()}`, kind: 'bundle' as const, value: 3000, buyQty: 2, active: false, ...over });

describe('promotions (B4-1, B4-9)', () => {
  it('never takes off more than the lines it applies to, whatever was saved', () => {
    const lines = [{ quantity: 2, unitPriceCents: 2100 }];
    expect(discountFor({ kind: 'bundle', value: -500, buyQty: 2, getQty: null }, lines)).toBe(4200);
    expect(discountFor({ kind: 'bundle', value: 0, buyQty: 2, getQty: null }, lines)).toBe(4200);
    expect(discountFor({ kind: 'bundle', value: 3000, buyQty: 2, getQty: null }, lines)).toBe(1200);
  });

  it('refuses a blank, zero or negative bundle price or amount off', async () => {
    for (const value of [NaN, 0, -500]) {
      await expect(savePromotion(owner, promo({ value }))).rejects.toThrow('Enter the bundle price, more than 0, like 30.00.');
      await expect(savePromotion(owner, promo({ kind: 'fixed', value, buyQty: null }))).rejects.toThrow('Enter the amount off, more than 0, like 5.00.');
    }
    await expect(savePromotion(owner, promo({ minSpendCents: -500 }))).rejects.toThrow(/minimum spend can’t be negative/);
  });

  it('wants a whole percent from 1 to 100, not a rounded one', async () => {
    for (const value of [12.5, 0, 101, NaN]) await expect(savePromotion(owner, promo({ kind: 'percent', value, buyQty: null }))).rejects.toThrow('Enter the percentage as a whole number from 1 to 100, like 15.');
    const p = await savePromotion(owner, promo({ kind: 'percent', value: 15, buyQty: null }));
    expect(p.value).toBe(15);
  });
});

describe('till PINs (B4-2)', () => {
  it('gives a new PIN the system picks, unused, and audits the reset without the PIN', async () => {
    const { staff: s, pin: old } = await freshStaff(owner, 'cashier');
    const { pin } = await resetCredentials(manager, s.id, { newPin: true });
    expect(pin).toMatch(/^\d{4}$/);
    expect(pin).not.toBe(old);
    const holders = await withOrg((tx) => tx.select({ id: staff.id }).from(staff).where(eq(staff.pinLookup, pinLookup(pin!, ORG))), ORG);
    expect(holders.map((h) => h.id)).toEqual([s.id]);
    const [row] = await withOrg((tx) => tx.select().from(auditEvents).where(and(eq(auditEvents.action, 'staff.reset_credentials'), eq(auditEvents.entityId, String(s.id)))).orderBy(desc(auditEvents.id)).limit(1), ORG);
    expect(row).toBeTruthy(); // the audit layer redacts the pin and password keys; the PIN itself is never there
    expect(JSON.stringify(row)).not.toContain(pin);
  });

  it('a PIN typed by a script doesn’t say whose it is', async () => {
    const { pin } = await freshStaff(owner, 'cashier');
    const err = await createStaff(owner, { name: 'QA4 dup', email: `t-${uid()}@test.invalid`, password: 'correct-horse-battery', pin, role: 'cashier', locationId: null }).catch((e: Error) => e);
    expect((err as Error).message).toBe('That PIN can’t be used. Choose another.');
  });
});

/** A catalogue item with a special price for a new business account (as in the loop 3 tests). */
async function specialAccount() {
  const [r] = await withOrg((tx) => tx.select({ p: products.id, v: variants.id, cents: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), sql`coalesce(${variants.priceCents}, ${variants.price} * 100) >= 2000`)).limit(1).offset(5), ORG);
  const shop = r.cents ?? Math.round(Number(r.dollars) * 100);
  const [{ id: companyId }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q4-${uid()}`.slice(0, 20), name: `QA4 special ${uid()}`, type: 'business', status: 'approved' }).$returningId(), ORG);
  await proposeSpecialPrice(owner, { target: { companyId }, productId: r.p, priceCents: shop - 600, reason: 'QA4 yearly order' });
  return { variantId: r.v, shop, own: shop - 600, companyId };
}
const linePrices = async (quoteId: number) => (await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)), ORG)).map((l) => l.unitPriceCents);

describe('quotes (B4-3, B4-4, B4-5)', () => {
  it('a saved line at the old account’s special price goes to the shop price when the account is removed', async () => {
    const a = await specialAccount();
    const q = await createQuote(manager, { companyId: a.companyId, lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: 0, priceFrom: 'auto' }] });
    expect(await linePrices(q.id)).toEqual([a.own]);
    const v = await reviseQuote(manager, q.id, { customerName: 'QA4 walk-in', lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.own }] });
    expect(await linePrices(v.id)).toEqual([a.shop]);
    expect(v.repriced).toHaveLength(1);
  });

  it('…and to the new account’s price when it moves to another account; a typed price stays', async () => {
    const a = await specialAccount();
    const [{ id: other }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q4-${uid()}`.slice(0, 20), name: `QA4 plain ${uid()}`, type: 'business', status: 'approved' }).$returningId(), ORG);
    const q = await createQuote(manager, { companyId: a.companyId, lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: 0, priceFrom: 'auto' }] });
    const v = await reviseQuote(manager, q.id, { companyId: other, lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.own }] });
    expect(await linePrices(v.id)).toEqual([a.shop]);
    const typed = await reviseQuote(manager, v.id, { companyId: a.companyId, lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.own - 100, priceFrom: 'typed' }] });
    expect(await linePrices(typed.id)).toEqual([a.own - 100]);
  });

  it('a walk-in quote goes on the signed-in account only when its email is theirs', async () => {
    const [acct] = await withOrg((tx) => tx.select({ id: customerAccounts.id, email: customerAccounts.email }).from(customerAccounts).where(sql`${customerAccounts.email} is not null`).limit(1), ORG);
    const sent = async (email: string) => {
      const q = await createQuote(manager, { customerName: `QA4 ${uid()}`, customerEmail: email, lines: [{ variantId: null, title: 'QA4 item', quantity: 1, unitPriceCents: 1000 }] });
      return ((await sendQuote(manager, q.id)) as { path: string }).path.split('/').pop()!;
    };
    const other = await acceptQuote(await sent(`qa4-${uid()}@test.invalid`), { name: 'QA4 Other', fulfilment: 'pickup' }, { accountId: acct.id, companyId: null });
    expect(other.accountId).toBeNull();
    const mine = await acceptQuote(await sent(acct.email!), { name: 'QA4 Mine', fulfilment: 'pickup' }, { accountId: acct.id, companyId: null });
    expect(mine.accountId).toBe(acct.id);
  });

  it('refuses a negative deposit and a free-text line with no price', async () => {
    await expect(createQuote(manager, { customerName: 'QA4', depositDueCents: -500, lines: [{ variantId: null, title: 'QA4 line', quantity: 1, unitPriceCents: 200000 }] })).rejects.toThrow('The deposit can’t be negative. Leave it blank to use the deposit rule.');
    // the form sends NaN for a blank free-text price (B4-6)
    await expect(createQuote(manager, { customerName: 'QA4', lines: [{ variantId: null, title: 'QA4 line', quantity: 1, unitPriceCents: NaN }] })).rejects.toThrow(/^QA4 line: enter the price/);
  });
});

describe('range checks (B4-7, B4-8, B4-10, B4-17, B4-20)', () => {
  it('refuses a negative supplier cost', async () => {
    await expect(setSupplierItem(manager, 1, { stockItemId: 1, lastCost: -500 })).rejects.toThrow('The cost can’t be negative. Leave it blank if you don’t know it.');
  });

  it('refuses a blank fee and a "Free from" of 0 or less', async () => {
    const z = { name: `QA4 zone ${uid()}`, areas: [`QA4 ${uid()}`], days: [1], active: false };
    await expect(saveZone(owner, { ...z, feeCents: 500, freeFromCents: -500 })).rejects.toThrow(/“Free from” must be more than 0/);
    await expect(saveZone(owner, { ...z, feeCents: NaN, freeFromCents: null })).rejects.toThrow('Enter the fee, like 5.00. Enter 0 for free delivery.');
  });

  it('says a negative price-list price is negative', async () => {
    await expect(setPriceListItem(owner, 1, { variantId: 1, minQty: 1, priceCents: -500 })).rejects.toThrow('A price can’t be negative. Clear it and save to remove it.');
  });

  it('keeps terms to 0–365 whole days and the credit limit at 0 or more', async () => {
    const [c] = await withOrg((tx) => tx.select().from(companies).where(eq(companies.status, 'approved')).limit(1), ORG);
    const base = { name: c.name, type: c.type as 'business', paymentTermsDays: c.paymentTermsDays, creditLimitCents: c.creditLimitCents };
    await expect(updateCompany(owner, c.id, { ...base, creditLimitCents: -500 })).rejects.toThrow(/credit limit can’t be negative/);
    for (const d of [100000, 30.5, -5, NaN]) await expect(updateCompany(owner, c.id, { ...base, paymentTermsDays: d })).rejects.toThrow('Enter the payment terms as whole days from 0 to 365.');
  });

  it('refuses a negative tender value or bid security', async () => {
    const t = { reference: `QA4/${uid()}`, title: 'QA4 tender', salesOfficerId: manager.staffId, deadline: new Date(Date.now() + 86_400_000) };
    await expect(createTender(manager, { ...t, valueCents: -500 })).rejects.toThrow(/estimated value can’t be negative/);
    await expect(createTender(manager, { ...t, bidSecurityCents: -500 })).rejects.toThrow(/bid security can’t be negative/);
  });
});

describe('credit limit and terms (B4-11, B4-21)', () => {
  it('the Accountant sets them on their own; a Manager’s stale page says to reload', async () => {
    const [{ id }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q4-${uid()}`.slice(0, 20), name: `QA4 credit ${uid()}`, type: 'business', status: 'approved' }).$returningId(), ORG);
    const c = await setCompanyCredit(accountant, id, { paymentTermsDays: 30, creditLimitCents: 50000 });
    expect([c.paymentTermsDays, c.creditLimitCents]).toEqual([30, 50000]);
    await expect(setCompanyCredit(accountant, id, { paymentTermsDays: 400, creditLimitCents: 50000 })).rejects.toThrow(/0 to 365/);
    await expect(updateCompany(manager, id, { name: c.name, type: 'business', phone: '7712 3456', paymentTermsDays: 0, creditLimitCents: 0 })).rejects.toThrow('The terms or credit limit changed since you opened this page. Reload it and save again.');
  });
});

describe('exchange rates (B4-15)', () => {
  it('asks to confirm a rate more than 10 times off the last one', async () => {
    const today = diliDay();
    const [prev] = await withOrg((tx) => tx.select().from(exchangeRates).where(and(eq(exchangeRates.currency, 'AUD'), lt(exchangeRates.rateDate, today))).orderBy(desc(exchangeRates.rateDate)).limit(1), ORG);
    if (!prev) return; // no earlier AUD rate on this database
    // Refused before anything is written, so today's rate is untouched
    await expect(setRate(accountant, { currency: 'AUD', rateDate: today, rate: Number(prev.rateToUsd) / 10_000 })).rejects.toThrow(/more than 10 times lower than the last one/);
    await expect(setRate(accountant, { currency: 'AUD', rateDate: today, rate: Number(prev.rateToUsd) * 20 })).rejects.toThrow(/more than 10 times higher than the last one/);
  });
});
