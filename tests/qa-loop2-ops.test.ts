import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { serviceVariants } from '@/lib/embroidery';
import type { Actor } from '@/lib/permissions';
import { decideRequest, requestApproval } from '@/modules/approvals/service';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { stockCountLines, stockItems, stockLevels } from '@/modules/inventory/schema';
import { adjustStock, applyMovement, createCount, createLot, discardCount, setCountLine } from '@/modules/inventory/service';
import { sendProof, updateJob } from '@/modules/orders/jobs';
import { accountPrices, concession, convertQuote, createQuote, createQuoteRequest, customerNote, sendQuote } from '@/modules/orders/quotes';
import { cheapestReturnableCents, completeReturn, createReturn } from '@/modules/orders/returns';
import { customisationJobs, quoteLines, quotes, returnLines } from '@/modules/orders/schema';
import { locations, settings } from '@/modules/platform/schema';
import { proposeSpecialPrice } from '@/modules/portal/special-prices';
import { createRts } from '@/modules/purchasing/payables';
import { returnsToSupplier, transfers } from '@/modules/purchasing/schema';
import { createSupplier } from '@/modules/purchasing/service';
import { createTransfer } from '@/modules/purchasing/transfers';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// Regression tests for the ops QA loop of 3 Dec 2026, iteration 2 (O2-n), and the shopper findings for the same
// files (S2-n): proof links, logos, returns below the approved amount, awaited transfers after a return,
// double-clicks, operators, whole units, discarded counts, quote errors, special prices on quotes, staff notes.

let owner: Actor, manager: Actor, sales: Actor, logistics: Actor;
let shop: number, shop2: number, shopCode: string;
let variantA: number, itemA: number, priceA: number;
let previousPortal: unknown = undefined;

async function stockUp(stockItemId: number, locationId: number, qty: number) {
  return withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId, code: `QA2-${uid()}`, expiresOn: '2031-01-01' });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId, locationId, lotId: lot.id, deltas: { available: qty } }]);
    return lot;
  }, ORG);
}

/** An order from a sent quote (pay by bank transfer, so a transfer is awaited), with every unit handed over. */
async function handedOverOrder(qty = 3) {
  const q = await createQuote(manager, { customerName: `QA2 ${uid()}`, lines: [{ variantId: variantA, title: 'x', quantity: qty, unitPriceCents: priceA }] });
  await sendQuote(manager, q.id);
  const order = await convertQuote(manager, q.id, { fulfilment: 'pickup' });
  await withOrg((tx) => tx.update(orderLines).set({ fulfilled: qty }).where(eq(orderLines.orderId, order.id)), ORG);
  const [line] = await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, order.id)), ORG);
  return { order, line };
}

async function jobOn(orderId: number, artwork: string | null, logos = 0) {
  const [{ id }] = await withOrg((tx) => tx.insert(customisationJobs).values({ organisationId: ORG, number: `JOB-QA2-${uid()}`, orderId, service: 'embroidery', status: 'awaiting_artwork', artwork }).returning(), ORG);
  const logo = [...serviceVariants().logo][0];
  if (logos && logo) {
    await withOrg((tx) => tx.insert(orderLines).values(Array.from({ length: logos }, (_, k) => ({ organisationId: ORG, orderId, position: 100 + k, variantId: logo, title: `Embroidery – logo · Logo ${k + 1}`, quantity: 1, unitPriceCents: 0, totalCents: 0, service: 'embroidery', jobId: id }))), ORG);
  }
  return id;
}

beforeAll(async () => {
  [owner, manager, sales, logistics] = await Promise.all((['owner', 'manager', 'sales_staff', 'logistics'] as const).map(seededActor));
  shopCode = `R${uid().slice(0, 4).toUpperCase()}-01`;
  [shop, shop2] = await withOrg(async (tx) => (await tx.insert(locations).values([
    { organisationId: ORG, code: shopCode, name: 'QA loop 2 ops shop', type: 'shop' },
    { organisationId: ORG, code: `${shopCode.slice(0, 5)}-02`, name: 'QA loop 2 ops store', type: 'warehouse' },
  ]).returning()).map((r) => r.id), ORG);
  previousPortal = (await withOrg((tx) => tx.select().from(settings).where(eq(settings.key, 'portal_location_code')), ORG))[0]?.value;
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shopCode }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: shopCode } }), ORG);
  const [row] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(71), ORG);
  ({ v: variantA, si: itemA } = row);
  priceA = row.price ?? Math.round(Number(row.dollars) * 100);
  await stockUp(itemA, shop, 60);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: (previousPortal as string) ?? '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('proofs and jobs (O2-1, O2-2, O2-9)', () => {
  it('refuses //host, /\\host and http:// proofs; takes https:// and a path on this site', async () => {
    const { order } = await handedOverOrder(1);
    const id = await jobOn(order.id, '/staff/customisation/logo/x.png');
    for (const bad of ['//evil.example/x', '/\\evil.example/x', 'http://example.com/m.png']) await expect(sendProof(logistics, id, { proof: bad })).rejects.toThrow(/as a link/);
    await expect(sendProof(logistics, id, { proof: '/staff/customisation/logo/mock.png' })).resolves.toBeTruthy();
    await expect(sendProof(logistics, id, { proof: 'https://example.com/m.png' })).resolves.toBeTruthy();
  });

  it('needs a file link for every logo, whatever the placeholder line says', async () => {
    const { order } = await handedOverOrder(1);
    // Two logos; the second logo's line was deleted from Artwork
    const id = await jobOn(order.id, 'Logo 1 (Left chest): /admin/customisation/logo/a.png', 2);
    await expect(sendProof(logistics, id, { proof: 'https://example.com/m.png' })).rejects.toThrow(/2 logos but Artwork links to 1/);
    await expect(sendProof(logistics, id, { proof: 'https://example.com/m.png', artwork: 'Logo 1 (Left chest): /admin/customisation/logo/a.png\nLogo 2 (Right arm): logo coming next week' })).rejects.toThrow(/2 logos/);
    await expect(sendProof(logistics, id, { proof: 'https://example.com/m.png', artwork: 'Logo 1 (Left chest): /admin/customisation/logo/a.png\nLogo 2 (Right arm): https://example.com/b.png' })).resolves.toBeTruthy();
  });

  it('refuses an operator who isn’t an active Owner, Manager or Logistics person', async () => {
    const { order } = await handedOverOrder(1);
    const id = await jobOn(order.id, null);
    await expect(updateJob(logistics, id, { operatorId: 999999 })).rejects.toThrow(/operator from the list/);
    await expect(updateJob(logistics, id, { operatorId: logistics.staffId })).resolves.toMatchObject({ operatorId: logistics.staffId });
  });
});

describe('customer returns (O2-3, O2-4, S2-3)', () => {
  it('says how much a return needs when the approval is too small, and knows the cheapest unit', async () => {
    const { order, line } = await handedOverOrder(2);
    const unit = Math.round(line.totalCents / line.quantity);
    expect(await withOrg((tx) => cheapestReturnableCents(tx, order.id), ORG)).toBe(unit);
    const req = await withOrg((tx) => requestApproval(tx, sales, { type: 'return', refType: 'order', refId: String(order.id), amountCents: unit - 100, details: {}, reason: 'Wrong size', locationId: shop }), ORG);
    await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve' }), ORG);
    await expect(createReturn({ staff: sales, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: line.id, quantity: 1, reason: 'wrong_size' }], refundTo: 'original', approvalId: req.id }))
      .rejects.toThrow(/This return needs \$[\d.]+ but only \$[\d.]+ was approved\. Ask again for the full amount\./);
  });

  it('refuses a return of 1.5 units', async () => {
    const { order, line } = await handedOverOrder(2);
    await expect(createReturn({ staff: manager, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: line.id, quantity: 1.5, reason: 'wrong_size' }], refundTo: 'original' })).rejects.toThrow(/whole numbers/);
  });

  it('after a return on an unpaid order, the awaited bank transfer asks for what is still owed', async () => {
    const { order, line } = await handedOverOrder(4);
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, order.id)), ORG);
    // The whole order is awaited by transfer (as when no deposit rule applies)
    await withOrg((tx) => tx.update(payments).set({ amountCents: o.totalCents, kind: 'payment' }).where(and(eq(payments.orderId, o.id), eq(payments.status, 'awaiting'))), ORG);
    const r = await createReturn({ staff: manager, source: 'back_office' }, { orderId: o.id, lines: [{ orderLineId: line.id, quantity: 1, reason: 'wrong_size' }], refundTo: 'original' });
    const [rl] = await withOrg((tx) => tx.select().from(returnLines).where(eq(returnLines.returnId, r.id)), ORG);
    await completeReturn(manager, r.id, { dispositions: [{ returnLineId: rl.id, disposition: 'restocked' }] });
    const back = Math.round((line.totalCents + line.taxCents) / line.quantity);
    const [p] = await withOrg((tx) => tx.select().from(payments).where(and(eq(payments.orderId, o.id), eq(payments.status, 'awaiting'))), ORG);
    expect(p.amountCents).toBe(o.totalCents - back);
  });
});

describe('double-clicks (O2-5, O2-8)', () => {
  it('drafts one transfer for two clicks with the same form key, even at the same moment', async () => {
    const lot = await stockUp(itemA, shop2, 5);
    const key = randomUUID();
    const note = `QA2 ${uid()}`;
    const input = { originId: shop2, destinationId: shop, note, lines: [{ lotId: lot.id, quantity: 2 }] };
    const [a, b] = await Promise.all([createTransfer(logistics, input, { idempotencyKey: key }), createTransfer(logistics, input, { idempotencyKey: key })]);
    expect(a.id).toBe(b.id);
    expect(await withOrg((tx) => tx.select().from(transfers).where(eq(transfers.note, note)), ORG)).toHaveLength(1);
  });

  it('creates one return to the supplier for two clicks with the same form key', async () => {
    const lot = await stockUp(itemA, shop, 4);
    const s = await createSupplier(owner, { name: `QA2 supplier ${uid()}`, country: 'TL', defaultCurrency: 'USD', termsDays: 30, leadTimeDays: 7 });
    const key = randomUUID();
    const input = { supplierId: s.id, locationId: shop, reason: 'faulty' as const, lines: [{ lotId: lot.id, quantity: 1 }] };
    const a = await createRts(logistics, input, { idempotencyKey: key });
    const b = await createRts(logistics, input, { idempotencyKey: key });
    expect(b.id).toBe(a.id);
    expect(await withOrg((tx) => tx.select().from(returnsToSupplier).where(eq(returnsToSupplier.supplierId, s.id)), ORG)).toHaveLength(1);
  });
});

describe('stock (O2-10, O2-11)', () => {
  it('refuses 2.5 units instead of saving 2', async () => {
    const [lvl] = await withOrg((tx) => tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, itemA), eq(stockLevels.locationId, shop))), ORG);
    await expect(adjustStock(owner, { stockItemId: itemA, locationId: shop, kind: 'correction', quantity: 2.5, note: 'half', lotId: null, expectedVersion: lvl.version, idempotencyKey: randomUUID() }))
      .rejects.toThrow(/whole number of units/);
  });

  it('a discarded count keeps its counted lines and says it was discarded', async () => {
    const lot = await stockUp(itemA, shop2, 3);
    const c = await createCount(logistics, shop2, 'QA2');
    await setCountLine(logistics, c.id, { stockItemId: itemA, lotId: lot.id, counted: 2 });
    await discardCount(logistics, c.id);
    expect(await withOrg((tx) => tx.select().from(stockCountLines).where(eq(stockCountLines.countId, c.id)), ORG)).toHaveLength(1);
    await expect(setCountLine(logistics, c.id, { stockItemId: itemA, lotId: lot.id, counted: 1 })).rejects.toThrow(/was discarded/);
  });
});

describe('quotes (O2-14, S2-1, S2-5)', () => {
  it('says what is wrong with a line', async () => {
    await expect(createQuote(sales, { customerName: 'QA2', lines: [{ variantId: null, title: 'Logo set-up', quantity: 0, unitPriceCents: 3000 }] })).rejects.toThrow(/Set a quantity/);
    await expect(createQuote(sales, { customerName: 'QA2', lines: [{ variantId: null, title: 'Logo set-up', quantity: 1, unitPriceCents: -500 }] })).rejects.toThrow(/can’t be negative/);
    await expect(createQuote(sales, { customerName: 'QA2', lines: [{ variantId: null, title: 'Logo set-up', quantity: 1, unitPriceCents: NaN }] })).rejects.toThrow(/as an amount/);
  });

  it('prices a line left at the shop price at the account’s special price, which needs no approval', async () => {
    const [r] = await withOrg((tx) => tx.select({ p: products.id, v: variants.id, cents: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId))
      .where(and(eq(products.status, 'active'), eq(variants.available, true), sql`coalesce(${variants.priceCents}, ${variants.price} * 100) >= 2000`)).limit(1).offset(3), ORG);
    const shopPrice = r.cents ?? Math.round(Number(r.dollars) * 100);
    const [{ id: companyId }] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `Q2-${uid()}`.slice(0, 20), name: `QA2 special ${uid()}`, type: 'business', status: 'approved' }).returning(), ORG);
    const sp = await proposeSpecialPrice(owner, { target: { companyId }, productId: r.p, priceCents: shopPrice - 500, reason: 'QA2 yearly order' });
    expect(sp.applied).toBe(true);
    expect((await withOrg((tx) => accountPrices(tx, companyId, [{ variantId: r.v, quantity: 1 }]), ORG)).get(r.v)).toEqual({ shop: shopPrice, own: shopPrice - 500 });
    const q = await createQuote(sales, { companyId, lines: [{ variantId: r.v, title: 'x', quantity: 2, unitPriceCents: shopPrice }] });
    const [l] = await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, q.id)), ORG);
    expect(l.unitPriceCents).toBe(shopPrice - 500);
    const [row] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.id, q.id)), ORG);
    expect((await withOrg((tx) => concession(tx, row), ORG)).below).toBe(0);
  });

  it('keeps a website request’s staff instruction and text off the customer’s page', async () => {
    const r = await createQuoteRequest({ name: 'QA2 Web', email: `qa2-${uid()}@test.invalid`, body: 'Polo x 20', items: [{ title: 'Polo', quantity: 20 }] });
    const [q] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.id, r.id)), ORG);
    expect(q.note).toContain('Price the lines');
    expect(customerNote(q.note)).toBeNull();
    expect(customerNote('Request from the website. Price the lines before sending.\n\nPolo')).toBeNull();
    expect(customerNote('Delivery in two weeks.\n--- For staff only, not shown to the customer ---\nCall first')).toBe('Delivery in two weeks.');
  });
});

