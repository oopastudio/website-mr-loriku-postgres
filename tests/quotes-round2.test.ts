import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { rowsOf, withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { decideRequest } from '@/modules/approvals/service';
import { notifications } from '@/modules/approvals/schema';
import { products, variants } from '@/modules/catalogue/schema';
import { applyApprovedAmount, convertQuote, createQuote, createQuoteRequest, requestQuoteApproval, reviseQuote, sendQuote } from '@/modules/orders/quotes';
import { depositRules, quoteLines, quotes } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// 29 Nov round-2 fixes for quotes: approve with changes (M5), expired quotes (R2-L3), the deposit rule on
// quotes, pickup without an address, and quote requests from the website (M1).

let manager: Actor, sales: Actor;
let variantA: number, priceA: number;

beforeAll(async () => {
  [manager, sales] = await Promise.all([seededActor('manager'), seededActor('sales_staff')]);
  const [row] = await withOrg((tx) => tx.select({ v: variants.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId))
    .where(and(eq(products.status, 'active'), sql`coalesce(${variants.priceCents}, 0) > 2000`)).limit(1).offset(10), ORG);
  variantA = row.v;
  priceA = row.price ?? Math.round(Number(row.dollars) * 100);
});

const line = (quantity = 2) => ({ variantId: variantA, title: 'Shirt', quantity, unitPriceCents: priceA });

describe('approve with changes on a quote (M5)', () => {
  it('a lower approved amount is applied to the same draft and then sends without a second approval', async () => {
    const q = await createQuote(sales, { customerName: 'M5 test', customerEmail: `m5-${uid()}@test.invalid`, lines: [line()], discountCents: 1000 });
    const req = await requestQuoteApproval(sales, q.id, { reason: 'Bulk purchase' });
    expect(req.amountCents).toBe(1000);
    await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve', approvedAmountCents: 400 }), ORG);
    await expect(sendQuote(sales, q.id)).rejects.toThrow(/Apply the approved amount/);
    // Editing the draft keeps its id, so the approval still points at it
    const edited = await reviseQuote(sales, q.id, { customerName: 'M5 test, edited', lines: [line()], discountCents: 1000 });
    expect(edited.id).toBe(q.id);
    await applyApprovedAmount(sales, q.id);
    const [after] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.id, q.id)), ORG);
    expect(after).toMatchObject({ discountCents: 400, totalCents: after.subtotalCents - 400 });
    await expect(sendQuote(sales, q.id)).resolves.toMatchObject({ path: expect.stringMatching(/^\/quote\//) });
  });

  it('an approval stops applying once the lines change', async () => {
    const q = await createQuote(sales, { customerName: 'M5 lines', lines: [line()], discountCents: 500 });
    const req = await requestQuoteApproval(sales, q.id, { reason: 'Bulk purchase' });
    await withOrg((tx) => decideRequest(tx, manager, req.id, { decision: 'approve' }), ORG);
    await reviseQuote(sales, q.id, { customerName: 'M5 lines', lines: [line(5)], discountCents: 500 });
    await expect(sendQuote(sales, q.id)).rejects.toThrow(/changed after it was approved/);
  });
});

describe('expired quotes (R2-L3)', () => {
  it('are not sent again with a new link', async () => {
    const q = await createQuote(manager, { customerName: 'Expired test', lines: [line(1)] });
    await sendQuote(manager, q.id);
    await withOrg((tx) => tx.update(quotes).set({ validUntil: '2020-01-01' }).where(eq(quotes.id, q.id)), ORG);
    await expect(sendQuote(manager, q.id)).rejects.toThrow(/expired/);
  });
});

describe('deposits on quotes', () => {
  it('the deposit rule is the default, and Sales Staff can’t go under it', async () => {
    // A rule only for very large individual orders, so other tests aren't affected
    const [{ id: ruleId }] = await withOrg((tx) => tx.insert(depositRules).values({ organisationId: ORG, position: -999, accountType: 'individual', minCents: 98_765_400, kind: 'percent', value: 40 }).$returningId(), ORG);
    try {
      const qty = Math.ceil(98_765_400 / priceA) + 1;
      const q = await createQuote(sales, { customerName: 'Deposit rule', lines: [line(qty)] });
      expect(q.depositDueCents).toBe(Math.round(q.totalCents * 0.4));
      await expect(createQuote(sales, { customerName: 'Deposit rule', lines: [line(qty)], depositDueCents: 100 })).rejects.toThrow(/deposit rule/);
      await expect(createQuote(manager, { customerName: 'Deposit rule', lines: [line(qty)], depositDueCents: 100 })).resolves.toMatchObject({ depositDueCents: 100 });
    } finally {
      await withOrg((tx) => tx.delete(depositRules).where(eq(depositRules.id, ruleId)), ORG);
    }
  });
});

describe('quote to a pickup order', () => {
  it('keeps no delivery address', async () => {
    const q = await createQuote(manager, { customerName: 'Pickup test', lines: [line(1)] });
    await sendQuote(manager, q.id);
    const o = await convertQuote(manager, q.id, { fulfilment: 'pickup', deliveryAddress: 'Rua de Colmera 1' });
    const [row] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, o.id)), ORG);
    expect(row.deliveryAddress).toBeNull();
  });
});

describe('quote requests from the website (M1)', () => {
  it('become a draft quote, notify Sales and email the shop', async () => {
    const email = `web-${uid()}@test.invalid`;
    const r = await createQuoteRequest({ name: 'Web Customer', email, phone: '7723 4567', organisation: 'Escola Teste', body: '1. Polo shirt\n   Quantity: 20', items: [{ title: 'Polo shirt · Navy', quantity: 20, note: 'M × 10, L × 10' }, { title: 'Cap with logo', quantity: 5, note: 'Photo: /admin/quotes/photo/x.jpg' }] });
    const [q] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.id, r.id)), ORG);
    expect(q).toMatchObject({ status: 'draft', customerEmail: email });
    expect(q.note).toContain('Polo shirt');
    const lines = await withOrg((tx) => tx.select().from(quoteLines).where(eq(quoteLines.quoteId, r.id)), ORG);
    expect(lines.map((l) => [l.title, l.quantity, l.unitPriceCents])).toEqual([['Polo shirt · Navy', 20, 0], ['Cap with logo', 5, 0]]);
    const notes = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.type, 'quote.requested'), eq(notifications.refId, String(r.id)))), ORG);
    expect(notes.length).toBeGreaterThan(0);
    const mail = await withOrg(async (tx) => rowsOf<{ n: number }>(await tx.execute(sql`select count(*) as n from outbox where JSON_UNQUOTE(JSON_EXTRACT(payload, '$.template')) = 'quote_request' and JSON_UNQUOTE(JSON_EXTRACT(payload, '$.params.email')) = ${email}`)), ORG);
    expect(Number(mail[0].n)).toBe(1);
  });
});
