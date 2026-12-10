import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { serviceVariants } from '@/lib/embroidery';
import { moneyCents, moneyCentsOrNull } from '@/lib/money-input';
import type { Actor } from '@/lib/permissions';
import { approvalRequests } from '@/modules/approvals/schema';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { LOGO_ON_FILE, sendProof } from '@/modules/orders/jobs';
import { acceptQuote, convertQuote, createQuote, orderFromQuoteLink, quoteByToken, requestQuoteApproval, reviseQuote, sendQuote } from '@/modules/orders/quotes';
import { customisationJobs, quoteLines, quotes } from '@/modules/orders/schema';
import { locations, settings } from '@/modules/platform/schema';
import { proposeSpecialPrice } from '@/modules/portal/special-prices';
import { customerAccounts } from '@/modules/portal/schema';
import { orderLines, orders } from '@/modules/sales/schema';
import { POST as quoteRequest } from '@/app/api/quote/route';
import { ORG, seededActor, uid } from './helpers';

// Regression tests for the shop and ops QA loop of 3 Dec 2026, iteration 3 (SO3-n): money typed with a decimal
// comma, double-clicked approval requests, website request colours, quotes accepted while signed in, typed
// prices on special-price accounts, quote errors and proof links.

let owner: Actor, manager: Actor, sales: Actor, logistics: Actor;
let shopCode: string;
let previousPortal: unknown = undefined;

beforeAll(async () => {
  [owner, manager, sales, logistics] = await Promise.all((['owner', 'manager', 'sales_staff', 'logistics'] as const).map(seededActor));
  shopCode = `S${uid().slice(0, 4).toUpperCase()}-01`;
  await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: shopCode, name: 'QA loop 3 shop', type: 'shop' }), ORG);
  previousPortal = (await withOrg((tx) => tx.select().from(settings).where(eq(settings.key, 'portal_location_code')), ORG))[0]?.value;
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shopCode }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: shopCode } }), ORG);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: (previousPortal as string) ?? '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('money typed in the back office (SO3-1)', () => {
  it('reads a decimal comma as the decimal point', () => {
    expect(moneyCents('12,50')).toBe(1250);
    expect(moneyCents('12,5')).toBe(1250);
    expect(moneyCents('8,50')).toBe(850);
    expect(moneyCents('0,99')).toBe(99);
  });

  it('reads commas before groups of three digits as thousands', () => {
    expect(moneyCents('1,250')).toBe(125000);
    expect(moneyCents('1,250.00')).toBe(125000);
    expect(moneyCents('12,500')).toBe(1250000);
    expect(moneyCents('123,456.78')).toBe(12345678);
    expect(moneyCents('1,000,000.00')).toBe(100000000);
    expect(moneyCents('1,234,567.89')).toBeNaN(); // above the $1,000,000.00 cap (QA loop 2026-12-03, B5-2)
  });

  it('reads plain amounts, dollar signs, spaces and a minus', () => {
    expect(moneyCents('12.50')).toBe(1250);
    expect(moneyCents('$ 12.50')).toBe(1250);
    expect(moneyCents('12')).toBe(1200);
    expect(moneyCents('-3.00')).toBe(-300);
    expect(moneyCents('')).toBe(0);
    expect(moneyCentsOrNull('')).toBeNull();
    expect(moneyCentsOrNull(' 4,5 ')).toBe(450);
  });

  it('refuses anything it can’t read for certain', () => {
    for (const bad of ['1.250,00', '12.505', '1,25,0', '12,', ',50', '1,2345', 'abc', '12.5.0', '1 2,3,4']) expect(moneyCents(bad), bad).toBeNaN();
  });

  it('a quote line typed as "12,50" is saved at $12.50', async () => {
    const q = await createQuote(manager, { customerName: `QA3 ${uid()}`, lines: [{ variantId: null, title: 'QA3 setup', quantity: 1, unitPriceCents: moneyCents('12,50') }] });
    const [l] = await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)), ORG);
    expect(l.unitPriceCents).toBe(1250);
  });
});

/** A catalogue item with a special price for a new business account. */
async function specialAccount() {
  const [r] = await withOrg((tx) => tx.select({ p: products.id, v: variants.id, cents: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), sql`coalesce(${variants.priceCents}, ${variants.price} * 100) >= 2000`)).limit(1).offset(5), ORG);
  const shop = r.cents ?? Math.round(Number(r.dollars) * 100);
  const [{ id: companyId }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q3-${uid()}`.slice(0, 20), name: `QA3 special ${uid()}`, type: 'business', status: 'approved' }).returning(), ORG);
  await proposeSpecialPrice(owner, { target: { companyId }, productId: r.p, priceCents: shop - 600, reason: 'QA3 yearly order' });
  return { variantId: r.v, shop, own: shop - 600, companyId };
}

const linePrices = async (quoteId: number) => (await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, quoteId)), ORG)).map((l) => l.unitPriceCents);

describe('typed prices on a special-price account (SO3-6)', () => {
  it('keeps a price staff typed, even the shop price', async () => {
    const a = await specialAccount();
    const q = await createQuote(manager, { companyId: a.companyId, lines: [{ variantId: a.variantId, title: 'x', quantity: 2, unitPriceCents: a.shop, priceFrom: 'typed' }] });
    expect(await linePrices(q.id)).toEqual([a.shop]);
    expect(q.repriced).toEqual([]);
  });

  it('gives a found or blank price the account’s price', async () => {
    const a = await specialAccount();
    const q = await createQuote(manager, { companyId: a.companyId, lines: [
      { variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.shop, priceFrom: 'auto' },
      { variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: 0, priceFrom: 'auto' },
    ] });
    expect(await linePrices(q.id)).toEqual([a.own, a.own]);
    // with no account a found or blank price is the shop price
    const plain = await createQuote(manager, { customerName: 'QA3', lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: 0, priceFrom: 'auto' }] });
    expect(await linePrices(plain.id)).toEqual([a.shop]);
  });

  it('names the lines it changed when it can’t tell (a saved line after the account changed)', async () => {
    const a = await specialAccount();
    const q = await createQuote(manager, { customerName: 'QA3', lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.shop, priceFrom: 'typed' }] });
    const v = await reviseQuote(manager, q.id, { companyId: a.companyId, lines: [{ variantId: a.variantId, title: 'x', quantity: 1, unitPriceCents: a.shop }] });
    expect(await linePrices(v.id)).toEqual([a.own]);
    expect(v.repriced).toHaveLength(1);
  });
});

describe('quote errors (SO3-21)', () => {
  it('names the line and says what to do with the discount', async () => {
    await expect(createQuote(manager, { customerName: 'QA3', lines: [{ variantId: null, title: 'Logo set-up', quantity: 1, unitPriceCents: NaN }] })).rejects.toThrow(/^Logo set-up: enter the price/);
    await expect(createQuote(manager, { customerName: 'QA3', discountCents: 5000, lines: [{ variantId: null, title: 'Logo set-up', quantity: 1, unitPriceCents: 3000 }] })).rejects.toThrow('The discount can’t be more than the quote’s subtotal of $30.00. Enter a smaller discount.');
  });
});

describe('approval requests (SO3-2)', () => {
  it('a double-click with the form’s key asks once', async () => {
    const q = await createQuote(sales, { customerName: `QA3 ${uid()}`, lines: [{ variantId: null, title: 'QA3 free text', quantity: 1, unitPriceCents: 2000 }] });
    const key = `qa3-${uid()}`;
    const [a, b] = await Promise.all([1, 2].map(() => requestQuoteApproval(sales, q.id, { reason: 'Price match', note: 'QA3' }, { idempotencyKey: key }).catch((e: Error) => e)));
    const ids = [a, b].flatMap((x) => (x instanceof Error ? [] : [x.id]));
    expect(ids.length).toBeGreaterThan(0);
    const rows = await withOrg((tx) => tx.select().from(approvalRequests).where(and(eq(approvalRequests.refType, 'quote'), eq(approvalRequests.refId, String(q.id)))), ORG);
    expect(rows).toHaveLength(1);
    const again = await requestQuoteApproval(sales, q.id, { reason: 'Price match', note: 'QA3' }, { idempotencyKey: key });
    expect(again.id).toBe(rows[0].id);
  });
});

describe('website quote request (SO3-3)', () => {
  it('keeps the colour the customer picked', async () => {
    const email = `qa3-web-${uid()}@test.invalid`;
    const res = await quoteRequest(new Request('http://localhost/api/quote', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.3.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
      body: JSON.stringify({ form_type: 'contact', contact: { Form: 'Quote request', body: 'Polo x 3', name: 'QA3 Web', email }, items: [{ type: 'product', title: 'Men’s Coast Polo', sku: 'P608MS', options: { Color: 'Midnight Blue' }, quantities: { M: 2, L: 1 }, total: 3 }] }),
    }));
    expect(res.status).toBe(200);
    const [q] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.customerEmail, email)), ORG);
    const [l] = await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)), ORG);
    expect(l.title).toBe('Men’s Coast Polo · Midnight Blue');
  });
});

describe('accepting a quote (SO3-4, SO3-22, SO3-26)', () => {
  async function sentQuote(companyId: number | null = null) {
    const q = await createQuote(manager, { companyId, customerName: companyId ? undefined : `QA3 ${uid()}`, lines: [{ variantId: null, title: 'QA3 item', quantity: 1, unitPriceCents: 1000 }] });
    const { path } = await sendQuote(manager, q.id) as { path: string };
    return { q, token: path.split('/').pop()! };
  }

  it('puts the order on the signed-in customer’s account, and a second click goes to the same order', async () => {
    // Since B4-4 (loop 4) a quote with no account is linked only when its email or phone is the customer's
    const [acct] = await withOrg((tx) => tx.select({ id: customerAccounts.id, email: customerAccounts.email }).from(customerAccounts).where(sql`${customerAccounts.email} is not null`).limit(1), ORG);
    const q0 = await createQuote(manager, { customerName: `QA3 ${uid()}`, customerEmail: acct.email!, lines: [{ variantId: null, title: 'QA3 item', quantity: 1, unitPriceCents: 1000 }] });
    const token = ((await sendQuote(manager, q0.id)) as { path: string }).path.split('/').pop()!;
    const input = { name: 'QA3 Retail', fulfilment: 'pickup' as const };
    const order = await acceptQuote(token, input, { accountId: acct.id, companyId: null });
    expect(order.accountId).toBe(acct.id);
    await expect(acceptQuote(token, input, { accountId: acct.id, companyId: null })).rejects.toThrow(/converted/);
    expect(await orderFromQuoteLink(token)).toEqual({ number: order.number });
  });

  it('doesn’t put a company’s quote on the account of someone outside the company', async () => {
    const [acct] = await withOrg((tx) => tx.select({ id: customerAccounts.id }).from(customerAccounts).limit(1), ORG);
    const [{ id: companyId }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q3-${uid()}`.slice(0, 20), name: `QA3 Lda ${uid()}`, type: 'business', status: 'approved' }).returning(), ORG);
    const { token } = await sentQuote(companyId);
    const page = await quoteByToken(token);
    expect(page?.companyName).toMatch(/^QA3 Lda/);
    const order = await acceptQuote(token, { name: 'QA3 Other', fulfilment: 'pickup' }, { accountId: acct.id, companyId: null });
    expect(order.accountId).toBeNull();
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, order.id)), ORG);
    expect(o.companyId).toBe(companyId);
  });
});

describe('proof links (SO3-10)', () => {
  async function jobWithLogos(artwork: string, logos: number) {
    const q = await createQuote(manager, { customerName: `QA3 ${uid()}`, lines: [{ variantId: null, title: 'QA3 item', quantity: 1, unitPriceCents: 1000 }] });
    await sendQuote(manager, q.id);
    const { id: orderId } = await convertQuote(manager, q.id, { fulfilment: 'pickup' });
    const [{ id }] = await withOrg((tx) => tx.insert(customisationJobs).values({ organisationId: ORG, number: `JOB-QA3-${uid()}`, orderId, service: 'embroidery', status: 'awaiting_artwork', artwork }).returning(), ORG);
    const logo = [...serviceVariants().logo][0];
    if (logo) await withOrg((tx) => tx.insert(orderLines).values(Array.from({ length: logos }, (_, k) => ({ organisationId: ORG, orderId, position: 100 + k, variantId: logo, title: `Embroidery – logo · Logo ${k + 1}`, quantity: 1, unitPriceCents: 0, totalCents: 0, service: 'embroidery', jobId: id }))), ORG);
    return logo ? id : null;
  }

  it('counts the same link once, and says to replace “Logo on file”', async () => {
    const twice = await jobWithLogos('Logo 1 /qa3/x.png\nsee /qa3/x.png', 2);
    if (twice) await expect(sendProof(logistics, twice, { proof: 'https://example.com/p.png' })).rejects.toThrow(/2 logos but Artwork links to 1 different files/);
    const onFile = await jobWithLogos(LOGO_ON_FILE, 1);
    if (onFile) await expect(sendProof(logistics, onFile, { proof: 'https://example.com/p.png' })).rejects.toThrow(`Replace “${LOGO_ON_FILE}”`);
  });

  it('explains what a link on this site looks like', async () => {
    await expect(sendProof(logistics, 1, { proof: '//evil.example/x' })).rejects.toThrow(/a single \//);
  });
});
