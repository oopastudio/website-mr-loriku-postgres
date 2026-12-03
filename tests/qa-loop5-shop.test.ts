import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { embroideryPrices } from '@/lib/embroidery';
import type { LegacyEmbJob } from '@/lib/embroidery-shared';
import { withoutOrdered, type CartLine } from '@/lib/cart';
import { notifications } from '@/modules/approvals/schema';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { handOver, markReady, placeOrder, spreadDiscounts, type CheckoutInput } from '@/modules/orders/checkout';
import { EmbroideryError, TEXT_ON_LOGO, embroideryGroups } from '@/modules/orders/embroidery';
import { sendProof } from '@/modules/orders/jobs';
import { portalLocationId } from '@/modules/orders/pricing';
import { savePromotion } from '@/modules/orders/promotions';
import { completeReturn, createReturn } from '@/modules/orders/returns';
import { returnLines } from '@/modules/orders/schema';
import { ORDER_STATE } from '@/modules/orders/storefront';
import { applyForAccount, decideApplication, resolveCustomerSession, signInWithPassword, type CustomerSession } from '@/modules/portal/auth';
import { orderLines, orders } from '@/modules/sales/schema';
import { POST as uploadLogo } from '@/app/api/embroidery/upload/route';
import { ORG, seededActor, uid } from './helpers';

// Regression tests for the shop QA loop of 3 Dec 2026, iteration 5 (W5-n): promotions on the lines they cover,
// the credit limit on account orders, embroidery positions, staff placements, bank transfer refunds, the cart
// after an order placed while another tab adds, return reasons and chunked logo uploads.

let owner: Actor, manager: Actor, logistics: Actor, cashier: Actor;
let shop: number;
let polo: { v: number; si: number; price: number }, shorts: { v: number; si: number; price: number };

const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const checkout = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({ clientId: randomUUID(), lines: [], fulfilment: 'pickup', paymentMethod: 'pay_at_pickup', name: 'QA5 Test', phone: phone(), email: `qa5-${uid()}@test.invalid`, ...over });
const linesOf = (id: number) => withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, id)).orderBy(orderLines.position), ORG);

async function stockUp(stockItemId: number, qty: number) {
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId, expiresOn: null });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId, locationId: shop, lotId: lot.id, deltas: { available: qty } }]);
  }, ORG);
}

beforeAll(async () => {
  [owner, manager, logistics, cashier] = await Promise.all((['owner', 'manager', 'logistics', 'cashier'] as const).map(seededActor));
  shop = await withOrg((tx) => portalLocationId(tx), ORG);
  const rows = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(2).offset(90), ORG);
  [polo, shorts] = rows.map((r) => ({ v: r.v, si: r.si, price: r.price ?? Math.round(Number(r.dollars) * 100) }));
  await stockUp(polo.si, 40);
  await stockUp(shorts.si, 40);
});

describe('a promotion’s discount sits on the lines it covers (W5-1)', () => {
  it('spreads each promotion over its own lines only', () => {
    const lines = [{ variantId: 1, valueCents: 4 * 1990, service: false }, { variantId: 2, valueCents: 2 * 4585, service: false }, { variantId: 3, valueCents: 1150, service: true }];
    expect(spreadDiscounts(lines, [{ discountCents: 1990, variantIds: [1] }])).toEqual([1990, 0, 0]);
    // An unscoped promotion covers every goods line, by value, and never a service line
    const all = spreadDiscounts(lines, [{ discountCents: 1000, variantIds: [1, 2] }]);
    expect(all[2]).toBe(0);
    expect(all[0] + all[1]).toBe(1000);
    // Stacked offers on the same item never take a line below zero; the rest goes on the other goods
    const stacked = spreadDiscounts([{ variantId: 1, valueCents: 1000, service: false }, { variantId: 2, valueCents: 1000, service: false }], [{ discountCents: 800, variantIds: [1] }, { discountCents: 600, variantIds: [1] }]);
    expect(stacked).toEqual([1000, 400]);
  });

  it('buy 3 polos get 1 free plus 2 shorts: returning the shorts refunds their full price', async () => {
    const code = `QA5B${uid().toUpperCase()}`;
    await savePromotion(owner, { name: `QA5 buy 3 polos get 1 ${uid()}`, code, kind: 'buy_x_get_y', value: 0, buyQty: 3, getQty: 1, scope: { variantIds: [polo.v] }, channels: ['staff'] });
    const { order } = await placeOrder(null, checkout({ codes: [code], lines: [{ variantId: polo.v, quantity: 4 }, { variantId: shorts.v, quantity: 2 }] }), { staff: manager });
    expect(order.discountCents).toBe(polo.price);
    const [p, s] = await linesOf(order.id);
    expect(p.discountCents).toBe(polo.price);
    expect(p.totalCents).toBe(3 * polo.price);
    expect(s.discountCents).toBe(0);
    expect(s.totalCents).toBe(2 * shorts.price);

    await markReady(logistics, order.id);
    const [ready] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.id, order.id)), ORG);
    await handOver(cashier, order.id, { code: ready.pickupCode!, payment: { method: 'bank_transfer', amountCents: ready.totalCents - ready.paidCents, reference: `QA5${uid()}` } });

    const r = await createReturn({ staff: manager, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: s.id, quantity: 2, reason: 'wrong_size' }], refundTo: 'original' });
    expect(r.refundCents).toBe(2 * shorts.price);
    const [rl] = await withOrg((tx) => tx.select().from(returnLines).where(eq(returnLines.returnId, r.id)), ORG);
    const done = await completeReturn(manager, r.id, { dispositions: [{ returnLineId: rl.id, disposition: 'restocked' }] });
    expect(done.refund).toBe(2 * shorts.price);

    // W5-5: a bank transfer refund still has to be sent, and the Owner and Accountant are told to send it
    expect(done.refundMethod).toBe('bank_transfer');
    expect(done.number).toBe(r.number);
    const told = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.type, 'return.refund_due'), eq(notifications.refId, String(r.id)))), ORG);
    expect(told.length).toBeGreaterThan(0);
    expect(told[0].title).toContain(`${r.number}: send $${(2 * shorts.price / 100).toFixed(2)} back to`);
  });
});

describe('on-account orders count against the credit limit (W5-2)', () => {
  let company: typeof companies.$inferSelect, buyer: CustomerSession;

  beforeAll(async () => {
    const email = `qa5-buyer-${uid()}@test.invalid`;
    const app = await applyForAccount({ type: 'business', companyName: `QA5 Co ${uid()}`, contactName: 'QA5 Buyer', email, phone: phone(), password: 'correct-horse-battery', address: 'Rua QA5' });
    await decideApplication(manager, app.company.id, 'approve');
    [company] = await withOrg(async (tx) => {
      await tx.update(companies).set({ creditLimitCents: 1_000_000, paymentTermsDays: 30 }).where(eq(companies.id, app.company.id));
      return tx.select().from(companies).where(eq(companies.id, app.company.id));
    }, ORG);
    const r = await signInWithPassword(email, 'correct-horse-battery');
    if (!r.ok) throw new Error('buyer sign-in failed');
    buyer = (await resolveCustomerSession(r.token))!;
  });

  it('holds an order that open on-account orders and this one take over the limit, for the Owner or Accountant', async () => {
    const { order: first } = await placeOrder(buyer, checkout({ paymentMethod: 'terms', lines: [{ variantId: polo.v, quantity: 2 }] }));
    expect(first.approval).toBe('none');
    // Nothing is invoiced yet; the limit now leaves room for less than a second order the same size
    await withOrg((tx) => tx.update(companies).set({ creditLimitCents: first.totalCents + 100 }).where(eq(companies.id, company.id)), ORG);
    const { order: second } = await placeOrder(buyer, checkout({ paymentMethod: 'terms', lines: [{ variantId: polo.v, quantity: 2 }] }));
    expect(second.approval).toBe('staff');
    // No stock is set aside while it waits, and the Owner and Accountant are told why
    expect((await linesOf(second.id))[0].committed).toBe(0);
    const told = await withOrg((tx) => tx.select().from(notifications).where(and(eq(notifications.type, 'order.credit_hold'), eq(notifications.refId, String(second.id)))), ORG);
    expect(told[0].title).toBe(`${second.number} waits: it takes the account over its credit limit`);
    // The customer's order page says it waits for approval
    expect(ORDER_STATE(second)).toBe('Waiting for us to check your account');
    expect(readFileSync('components/portal/OrderDetail.tsx', 'utf8')).toContain("o.status === 'open' && o.approval === 'staff'");
  });

  it('an order that fits under the limit goes ahead', async () => {
    await withOrg((tx) => tx.update(companies).set({ creditLimitCents: 100_000_000 }).where(eq(companies.id, company.id)), ORG);
    const { order } = await placeOrder(buyer, checkout({ paymentMethod: 'terms', lines: [{ variantId: polo.v, quantity: 1 }] }));
    expect(order.approval).toBe('none');
  });
});

describe('embroidery positions are checked on the server (W5-3)', () => {
  const p = embroideryPrices();
  const logo = p.logo[0];
  const text = p.text[0];
  const store = (textPosition: string, logoPositions = ['Right chest']) => {
    const job: LegacyEmbJob = { own: false, items: 'Coast Polo: S × 2', count: 2, logos: [{ source: 'on-file', file: null, size: logo.id, positions: logoPositions }], text: 'QA5', textSize: text.id, names: [], textPosition, note: '' };
    return [
      { variantId: 999_001, quantity: 2, embroidery: { group: 'Eqa5', job: JSON.stringify(job) } },
      { variantId: logo.id, quantity: 2 * logoPositions.length, embroidery: { group: 'Eqa5', logo: 0 } },
      { variantId: text.id, quantity: 2, embroidery: { group: 'Eqa5' } },
    ];
  };
  const own = (items: string, textPosition: string) => {
    const job: LegacyEmbJob = { own: true, items, count: 2, logos: [], text: 'QA5', textSize: text.id, names: [], textPosition, note: '' };
    return [{ variantId: text.id, quantity: 2, embroidery: { group: 'Eqa5o', job: JSON.stringify(job) } }];
  };

  it('refuses text on a logo’s spot whatever the case or spacing', () => {
    expect(() => embroideryGroups(store('right chest'))).toThrow(TEXT_ON_LOGO);
    expect(() => embroideryGroups(store('  RIGHT  chest '))).toThrow(TEXT_ON_LOGO);
  });

  it('refuses a blank spot, or one the item doesn’t offer, for text and for logos', () => {
    expect(() => embroideryGroups(store(''))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(store('Forehead'))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(store('Left chest', ['Forehead']))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(own('Cap or hat × 2, your own', 'Left chest'))).toThrow(EmbroideryError);
  });

  it('takes an offered spot, written the way the wizard writes it', () => {
    const [g] = embroideryGroups(store('left CHEST', ['right chest']));
    expect(g.job.texts[0].position).toBe('Left chest');
    expect(g.job.logos[0].positions).toEqual(['Right chest']);
    expect(embroideryGroups(own('Club caps (cap or hat) × 2, your own', 'front'))[0].job.texts[0].position).toBe('Front');
  });

  // (Han, 3 Dec 2026: garment styles) one type per garment; the sleeves follow the count
  it('reads the new own-item types, with the sleeves after the count', () => {
    expect(embroideryGroups(own('Polo × 2, long sleeve, your own', 'Back of neck'))[0].job.texts[0].position).toBe('Back of neck');
    expect(embroideryGroups(own('Club tees (t-shirt) × 2, short sleeve, your own', 'left arm'))[0].job.texts[0].position).toBe('Left arm');
    expect(() => embroideryGroups(own('Hoodie × 2, your own', 'Back of neck'))).toThrow(EmbroideryError); // a jacket's spots
    expect(() => embroideryGroups(own('Jacket × 2, your own', 'Front'))).toThrow(EmbroideryError);
  });

  // Carts filled before the change still check out: the old labels keep their old positions. "Something else" is
  // no longer offered by the wizard, but a cart line made with it is accepted at its old spots (Front, Back) only.
  it('still reads the legacy own-item types in carts made before the change', () => {
    expect(embroideryGroups(own('Shirt, polo or T-shirt × 2, your own', 'Back of neck'))[0].job.texts[0].position).toBe('Back of neck');
    expect(embroideryGroups(own('Jacket or hoodie × 2, your own', 'Left arm'))[0].job.texts[0].position).toBe('Left arm');
    expect(() => embroideryGroups(own('Jacket or hoodie × 2, your own', 'Back of neck'))).toThrow(EmbroideryError);
    expect(embroideryGroups(own('Something else × 2, your own', 'front'))[0].job.texts[0].position).toBe('Front');
    expect(() => embroideryGroups(own('Something else × 2, your own', 'Left chest'))).toThrow(EmbroideryError);
  });
});

describe('a staff placement over 100 characters gets a message, not a crash (W5-4)', () => {
  it('says how long it can be', async () => {
    await expect(sendProof(manager, 0, { proof: 'https://example.test/p.png', placement: 'x'.repeat(101) })).rejects.toThrow('Placement can be up to 100 characters. Shorten it and send the proof again.');
    await expect(sendProof(manager, 0, { proof: 'https://example.test/p.png', colours: 'x'.repeat(201) })).rejects.toThrow('Colours can be up to 200 characters. Shorten them and send the proof again.');
    const page = readFileSync('app/(admin)/admin/(app)/customisation/[id]/page.tsx', 'utf8');
    expect(page).toContain('name="placement" maxLength={100}');
  });
});

describe('placing an order takes only its own lines off the cart (W5-6)', () => {
  const line = (variantId: number, quantity: number): CartLine => ({ key: String(variantId), variantId, productHandle: 'coast-polo', productTitle: 'Coast Polo', variantTitle: null, sku: null, price: 21, compareAtPrice: null, image: null, quantity });

  it('keeps what another tab added while the order was being placed', () => {
    // Tab A sent 1 × M; meanwhile tab B added an L and one more M
    const now = { lines: [line(1, 2), line(2, 1)], note: 'gift wrap' };
    const after = withoutOrdered(now, [{ key: '1', quantity: 1 }], 'gift wrap');
    expect(after.lines.map((l) => [l.variantId, l.quantity])).toEqual([[1, 1], [2, 1]]);
    expect(after.note).toBe('');
    expect(withoutOrdered(now, [{ key: '1', quantity: 2 }], 'other').note).toBe('gift wrap');
  });

  it('the checkout uses it instead of emptying the cart', () => {
    const src = readFileSync('components/checkout/Checkout.client.tsx', 'utf8');
    expect(src).toContain('removeOrdered(sent, note)');
    expect(src).not.toContain('clear();');
  });
});

describe('small storefront fixes (W5-8, W5-10, W5-11)', () => {
  it('a sticker line isn’t labelled as embroidery', () => {
    expect(readFileSync('components/sections/ml-branding.client.tsx', 'utf8')).toContain("const word = method === 'Embroidery' ? 'Embroidery' : 'Sticker';");
  });

  it('the return form has no reason chosen, and a return without one is refused', async () => {
    const page = readFileSync('app/(public)/account/orders/[id]/page.tsx', 'utf8');
    expect(page).not.toContain('defaultValue="wrong_size"');
    await expect(createReturn({ customer: {} as CustomerSession }, { orderId: 0, lines: [{ orderLineId: 1, quantity: 1, reason: '' as never }], refundTo: 'original' })).rejects.toThrow('Give a reason for each item.');
  });

  it('the account list and the order page say “Waiting for stock” alike', () => {
    const o = { status: 'open', approval: 'none', fulfilmentStatus: 'unfulfilled', paymentStatus: 'unpaid', paymentMethod: 'terms', depositDueCents: 0, paidCents: 0, totalCents: 100 };
    expect(ORDER_STATE(o, true)).toBe('Waiting for stock');
    expect(ORDER_STATE(o)).toBe('Being prepared');
    expect(readFileSync('app/(public)/account/page.tsx', 'utf8')).toContain('ORDER_STATE(o, backordered.has(o.id))');
  });
});

describe('a chunked logo upload stops at the limit (W5-15)', () => {
  it('stops reading and gives the size message', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        if (pulled > 40) c.close();
        else c.enqueue(chunk);
      },
    });
    const r = await uploadLogo(new Request('http://localhost/api/embroidery/upload', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x', 'x-forwarded-for': '203.0.113.55' }, body, duplex: 'half' } as RequestInit));
    expect(r.status).toBe(413);
    expect((await r.json()).error).toBe('That file is over 15 MB. Choose a smaller one, or send it to us later.');
    expect(pulled).toBeLessThan(25); // not the whole 40 MB
  });
});
