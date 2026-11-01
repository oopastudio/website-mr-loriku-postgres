import { createHmac, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied, type Actor } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { companies, invoices } from '@/modules/customers/schema';
import { stockItems, stockLevels } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { messages } from '@/modules/messaging/schema';
import { openConversation, parsePayload, receiveWebhook, reply, verifySignature } from '@/modules/messaging/service';
import { allocateBackorders, buyerDecision, cancelOrder, handOver, markReady, placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { createDocket, dispatchDocket, recordDelivery } from '@/modules/orders/fulfilment';
import { decideProof, jobByProofToken, sendProof, updateJob } from '@/modules/orders/jobs';
import { discountFor, savePromotion } from '@/modules/orders/promotions';
import { acceptQuote, createQuote, quoteByToken, reviseQuote, sendQuote } from '@/modules/orders/quotes';
import { completeReturn, createReturn } from '@/modules/orders/returns';
import { customisationJobs, deliveryZones, docketLines, quotes, returnLines, returns } from '@/modules/orders/schema';
import { locations, settings } from '@/modules/platform/schema';
import { applyForAccount, decideApplication, joinSchool, normalisePhone, requestCode, resolveCustomerSession, setCompanyUser, signInWithPassword, verifyCode, type CustomerSession } from '@/modules/portal/auth';
import { companyUsers, customerAccounts, schoolItems } from '@/modules/portal/schema';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { createTender, runTenderAlerts, setTenderDocument, updateTender } from '@/modules/tenders/service';
import { ORG, seededActor, uid } from './helpers';

// M6 acceptance (brief): end-to-end tests for checkout, quote to order, school order with names, and a
// delivery docket signed offline. Plus the rules around them: back orders, promotions, buyer approval,
// returns, customer sign-in, the WhatsApp webhook and tender alerts.

let owner: Actor, manager: Actor, sales: Actor, logistics: Actor, cashier: Actor;
let shop: number, shopCode: string;
let variantA: number, itemA: number, priceA: number;
let variantB: number, itemB: number;

const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const level = (stockItemId: number) => withOrg(async (tx) => (await tx.select().from(stockLevels).where(and(eq(stockLevels.stockItemId, stockItemId), eq(stockLevels.locationId, shop))))[0], ORG);
const orderRow = (id: number) => withOrg(async (tx) => (await tx.select().from(orders).where(eq(orders.id, id)))[0], ORG);
const linesOf = (id: number) => withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, id)).orderBy(orderLines.position), ORG);
const checkout = (over: Partial<CheckoutInput> = {}): CheckoutInput => ({ clientId: randomUUID(), lines: [{ variantId: variantA, quantity: 1 }], fulfilment: 'pickup', paymentMethod: 'bank_transfer', name: 'Test Customer', phone: phone(), ...over });

async function stockUp(stockItemId: number, qty: number, expiresOn: string | null = null) {
  return withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId, expiresOn });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId, locationId: shop, lotId: lot.id, deltas: { available: qty } }]);
    return lot;
  }, ORG);
}

async function signedInIndividual(): Promise<CustomerSession> {
  const p = phone();
  const { code } = await requestCode(p);
  const r = await verifyCode(p, code, { name: 'Parent Test' });
  if (!r.ok) throw new Error('sign in failed');
  return (await resolveCustomerSession(r.token))!;
}

beforeAll(async () => {
  [owner, manager, sales, logistics, cashier] = await Promise.all((['owner', 'manager', 'sales_staff', 'logistics', 'cashier'] as const).map(seededActor));
  shopCode = `O${uid().slice(0, 4).toUpperCase()}-01`;
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: shopCode, name: 'Orders test shop', type: 'shop' }).returning({ id: locations.id }), ORG);
  await withOrg((tx) => tx.insert(settings).values({ organisationId: ORG, key: 'portal_location_code', value: shopCode }).onConflictDoUpdate({ target: [settings.organisationId, settings.key], set: { value: shopCode } }), ORG);
  const rows = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id, price: variants.priceCents, dollars: variants.price }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(2).offset(60), ORG);
  [{ v: variantA, si: itemA }, { v: variantB, si: itemB }] = rows;
  priceA = rows[0].price ?? Math.round(Number(rows[0].dollars) * 100);
  await stockUp(itemA, 50, '2027-12-31');
  await stockUp(itemB, 5);
});

afterAll(async () => {
  await withOrg((tx) => tx.update(settings).set({ value: '' }).where(eq(settings.key, 'portal_location_code')), ORG);
});

describe('pure rules', () => {
  it('works out each kind of promotion', () => {
    const lines = [{ quantity: 2, unitPriceCents: 1000 }, { quantity: 1, unitPriceCents: 500 }];
    expect(discountFor({ kind: 'percent', value: 10, buyQty: null, getQty: null }, lines)).toBe(250);
    expect(discountFor({ kind: 'fixed', value: 9999, buyQty: null, getQty: null }, lines)).toBe(2500); // never more than the lines
    expect(discountFor({ kind: 'buy_x_get_y', value: 0, buyQty: 2, getQty: 1 }, lines)).toBe(500); // the cheapest of 3 is free
    expect(discountFor({ kind: 'bundle', value: 1800, buyQty: 2, getQty: null }, lines)).toBe(200); // 2 for $18
  });
  it('normalises Timor-Leste phone numbers', () => {
    expect(normalisePhone('7723 4567')).toBe('+67077234567');
    expect(normalisePhone('+670 7723-4567')).toBe('+67077234567');
    expect(normalisePhone('00670 7723 4567')).toBe('+67077234567');
    expect(normalisePhone('12')).toBeNull();
  });
  it('checks webhook signatures', () => {
    const body = '{"a":1}';
    const sig = `sha256=${createHmac('sha256', 's3cret').update(body).digest('hex')}`;
    expect(verifySignature(body, sig, 's3cret')).toBe(true);
    expect(verifySignature(body + ' ', sig, 's3cret')).toBe(false);
    expect(verifySignature(body, sig, undefined)).toBe(false);
    expect(verifySignature(body, null, 's3cret')).toBe(false);
  });
});

describe('checkout (acceptance)', () => {
  it('places a guest order: prices, commits stock, waits for the transfer, and replays safely', async () => {
    const before = await level(itemA);
    const input = checkout({ lines: [{ variantId: variantA, quantity: 3 }] });
    const { order, duplicate } = await placeOrder(null, input);
    expect(duplicate).toBe(false);
    expect(order.number).toMatch(/^ORD-\d{2}-\d{5}$/);
    expect(order.totalCents).toBe(3 * priceA);
    expect(order.locationId).toBe(shop);
    const after = await level(itemA);
    expect(after.available).toBe(before.available - 3);
    expect(after.committed).toBe(before.committed + 3);
    const [l] = await linesOf(order.id);
    expect(l.committed).toBe(3);
    expect(l.backordered).toBe(0);
    const pays = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, order.id)), ORG);
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ status: 'awaiting', amountCents: order.totalCents, staffId: null });
    // The same checkout sent twice (double tap, retry) makes one order
    const again = await placeOrder(null, input);
    expect(again.duplicate).toBe(true);
    expect(again.order.id).toBe(order.id);
    expect((await level(itemA)).committed).toBe(after.committed);
  });

  it('back-orders what isn’t in stock and fills it when stock arrives', async () => {
    const lv = await level(itemB);
    const { order } = await placeOrder(null, checkout({ lines: [{ variantId: variantB, quantity: lv.available + 2 }] }));
    const [l] = await linesOf(order.id);
    expect(l.committed).toBe(lv.available);
    expect(l.backordered).toBe(2);
    await expect(markReady(logistics, order.id)).rejects.toThrow(/back order/);
    // Stock arrives (a receipt calls allocateBackorders)
    await withOrg(async (tx) => {
      const lot = await createLot(tx, owner, { stockItemId: itemB });
      await applyMovement(tx, { organisationId: ORG, reason: 'received', staffId: owner.staffId }, [{ stockItemId: itemB, locationId: shop, lotId: lot.id, deltas: { available: 5 } }]);
      await allocateBackorders(tx, ORG, itemB, shop);
    }, ORG);
    const [l2] = await linesOf(order.id);
    expect(l2.backordered).toBe(0);
    expect(l2.committed).toBe(lv.available + 2);
    expect((await level(itemB)).available).toBe(3);
  });

  it('applies a promotion code and enforces its per-customer limit', async () => {
    const code = `T${uid().toUpperCase()}`;
    await savePromotion(owner, { name: 'Test 10%', code, kind: 'percent', value: 10, perCustomerLimit: 1 });
    const p = phone();
    const { order } = await placeOrder(null, checkout({ phone: p, codes: [code.toLowerCase()], lines: [{ variantId: variantA, quantity: 2 }] }));
    expect(order.discountCents).toBe(Math.floor((2 * priceA) / 10));
    expect(order.totalCents).toBe(2 * priceA - order.discountCents);
    expect(order.promotionCodes).toEqual([code]);
    await expect(placeOrder(null, checkout({ phone: p, codes: [code] }))).rejects.toThrow(/already been used/);
    await expect(placeOrder(null, checkout({ codes: ['NOPE-NOT-REAL'] }))).rejects.toThrow(/isn’t valid/);
    await expect(savePromotion(sales, { name: 'x', kind: 'fixed', value: 100 })).rejects.toThrow(PermissionDenied);
  });

  it('hands a pickup order over only with the right code and full payment, and cancels give stock back', async () => {
    const { order } = await placeOrder(null, checkout({ paymentMethod: 'pay_at_pickup', lines: [{ variantId: variantA, quantity: 2 }] }));
    await markReady(logistics, order.id);
    const ready = await orderRow(order.id);
    expect(ready.fulfilmentStatus).toBe('ready');
    await expect(handOver(cashier, order.id, { code: '000000' === ready.pickupCode ? '111111' : '000000' })).rejects.toThrow(/code/);
    await expect(handOver(cashier, order.id, { code: ready.pickupCode! })).rejects.toThrow(/still owed/);
    const committedBefore = (await level(itemA)).committed;
    await handOver(cashier, order.id, { code: ready.pickupCode!, payment: { method: 'cash', amountCents: order.totalCents } });
    const done = await orderRow(order.id);
    expect(done).toMatchObject({ status: 'completed', paymentStatus: 'paid', fulfilmentStatus: 'fulfilled' });
    expect((await level(itemA)).committed).toBe(committedBefore - 2);

    const { order: o2 } = await placeOrder(null, checkout({ lines: [{ variantId: variantA, quantity: 4 }] }));
    const mid = await level(itemA);
    await cancelOrder({ staff: sales }, o2.id, 'Customer asked');
    const end = await level(itemA);
    expect(end.available).toBe(mid.available + 4);
    expect((await orderRow(o2.id)).status).toBe('cancelled');
  });
});

describe('quote to order (acceptance)', () => {
  it('versions a quote, sends a link, and turns the accepted version into an order at the quoted price', async () => {
    const q1 = await createQuote(sales, { customerName: 'Ministry test', customerPhone: '7712 3456', lines: [{ variantId: variantA, title: 'Uniform shirt', quantity: 10, unitPriceCents: 1500 }], depositDueCents: 5000 });
    expect(q1.number).toMatch(/^QT-\d{2}-\d{5}$/);
    const { path: link1 } = await sendQuote(sales, q1.id);
    const q2 = await reviseQuote(sales, q1.id, { customerName: 'Ministry test', customerPhone: '7712 3456', lines: [{ variantId: variantA, title: 'Uniform shirt', quantity: 12, unitPriceCents: 1400 }], depositDueCents: 5000 });
    expect(q2.number).toBe(q1.number);
    expect(q2.version).toBe(2);
    expect((await quoteByToken(link1.split('/').pop()!))?.superseded).toBe(true);
    const { path } = await sendQuote(sales, q2.id);
    const token = path.split('/').pop()!;
    const view = await quoteByToken(token);
    expect(view?.acceptable).toBe(true);
    await expect(acceptQuote(link1.split('/').pop()!, { name: 'Ana', fulfilment: 'pickup' })).rejects.toThrow(/newer version/);
    const before = await level(itemA);
    const order = await acceptQuote(token, { name: 'Ana', fulfilment: 'pickup' });
    expect(order.totalCents).toBe(12 * 1400);
    expect(order.depositDueCents).toBe(5000);
    expect(order.quoteId).toBe(q2.id);
    expect((await level(itemA)).committed).toBe(before.committed + 12);
    const [q] = await withOrg((tx) => tx.select().from(quotes).where(eq(quotes.id, q2.id)), ORG);
    expect(q).toMatchObject({ status: 'converted', orderId: order.id });
    const [p] = await withOrg((tx) => tx.select().from(payments).where(eq(payments.orderId, order.id)), ORG);
    expect(p).toMatchObject({ kind: 'deposit', amountCents: 5000, status: 'awaiting' });
    await expect(acceptQuote(token, { name: 'Ana', fulfilment: 'pickup' })).rejects.toThrow(/converted/);
  });
});

describe('school order with names (acceptance)', () => {
  it('a parent joins with the school code, pays the school price, and the names make a customisation job', async () => {
    const joinCode = `SC${uid().toUpperCase()}`;
    const [school] = await withOrg((tx) => tx.insert(companies).values({ organisationId: ORG, code: `SCH-${uid()}`, name: 'Escola Test', type: 'school', status: 'approved', joinCode }).returning(), ORG);
    await withOrg((tx) => tx.insert(schoolItems).values({ organisationId: ORG, companyId: school.id, variantId: variantA, priceCents: 1200, nameMaxChars: 12, service: 'embroidery' }), ORG);
    const parent = await signedInIndividual();
    await joinSchool(parent.account.id, joinCode.toLowerCase());
    const session = (await withOrg(async (tx) => (await tx.select().from(customerAccounts).where(eq(customerAccounts.id, parent.account.id)))[0], ORG));
    const s: CustomerSession = { ...parent, account: session };
    await expect(placeOrder(s, checkout({ lines: [{ variantId: variantA, quantity: 2, names: ['Maria', 'A name far too long'] }] }))).rejects.toThrow(/up to 12/);
    await expect(placeOrder(s, checkout({ lines: [{ variantId: variantA, quantity: 1, names: ['Maria', 'João'] }] }))).rejects.toThrow(/one name per item/);
    const { order } = await placeOrder(s, checkout({ lines: [{ variantId: variantA, quantity: 2, names: ['Maria', 'João'] }] }));
    expect(order.totalCents).toBe(2400);
    expect(order.companyId).toBe(school.id);
    const [l] = await linesOf(order.id);
    expect(l.names).toEqual(['Maria', 'João']);
    expect(l.committed).toBe(2);
    const [job] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, order.id)), ORG);
    expect(job).toMatchObject({ service: 'embroidery', status: 'approved' });
    expect(l.jobId).toBe(job.id);
    // Not ready until the job is done
    await expect(markReady(logistics, order.id)).rejects.toThrow(/customisation/);
    await updateJob(logistics, job.id, { status: 'scheduled', scheduledOn: '2026-11-03', machine: 'Tajima 1' });
    await expect(updateJob(logistics, job.id, { status: 'done' })).rejects.toThrow(/can’t go to/);
    await updateJob(logistics, job.id, { status: 'in_production', machineMinutes: 30 });
    await updateJob(logistics, job.id, { status: 'quality_check' });
    await updateJob(logistics, job.id, { status: 'done' });
    await markReady(logistics, order.id);
    // A personalised item comes back only if faulty
    await handOver(cashier, order.id, { code: (await orderRow(order.id)).pickupCode!, payment: { method: 'cash', amountCents: 2400 - (await orderRow(order.id)).paidCents } });
    await expect(createReturn({ staff: manager, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 1, reason: 'change_of_mind' }], refundTo: 'original' })).rejects.toThrow(/personalised/);
  });

  it('a logo job needs the customer to approve the proof', async () => {
    const { order } = await placeOrder(null, checkout());
    const [job] = await withOrg((tx) => tx.insert(customisationJobs).values({ organisationId: ORG, number: `JOB-T-${uid()}`, orderId: order.id, service: 'printing' }).returning(), ORG);
    const { path } = await sendProof(logistics, job.id, { proof: 'proofs/logo-v1.png', placement: 'Left chest' });
    const token = path.split('/').pop()!;
    expect((await jobByProofToken(token))?.open).toBe(true);
    await expect(decideProof(token, 'rejected')).rejects.toThrow(/what to change/);
    await decideProof(token, 'rejected', 'Make the logo bigger');
    const [j1] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.id, job.id)), ORG);
    expect(j1.status).toBe('awaiting_artwork');
    const { path: p2 } = await sendProof(logistics, job.id, { proof: 'proofs/logo-v2.png' });
    await decideProof(p2.split('/').pop()!, 'approved');
    const [j2] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.id, job.id)), ORG);
    expect(j2).toMatchObject({ status: 'approved', proofDecision: 'approved' });
  });
});

describe('business accounts and delivery dockets (acceptance)', () => {
  let company: typeof companies.$inferSelect, admin: CustomerSession, buyer: CustomerSession;
  const area = `Area ${uid()}`;

  beforeAll(async () => {
    const email = `buyer-admin-${uid()}@test.invalid`;
    const app = await applyForAccount({ type: 'business', companyName: `Test Co ${uid()}`, contactName: 'Admin', email, phone: phone(), password: 'correct-horse-battery', address: 'Rua Test 1' });
    expect(app.company.code).toMatch(/^B-\d{4}$/);
    expect((await signInWithPassword(email, 'correct-horse-battery')).ok).toBe(false);
    expect(await signInWithPassword(email, 'correct-horse-battery')).toMatchObject({ reason: 'pending' });
    await expect(decideApplication(sales, app.company.id, 'approve')).rejects.toThrow(PermissionDenied);
    await decideApplication(manager, app.company.id, 'approve');
    [company] = await withOrg((tx) => tx.update(companies).set({ creditLimitCents: 10_000_00, paymentTermsDays: 30 }).where(eq(companies.id, app.company.id)).returning(), ORG);
    const r = await signInWithPassword(email, 'correct-horse-battery');
    if (!r.ok) throw new Error('admin sign-in failed');
    admin = (await resolveCustomerSession(r.token))!;
    const buyerEmail = `buyer-${uid()}@test.invalid`;
    await setCompanyUser(admin, { email: buyerEmail, name: 'Buyer', role: 'buyer', approvalLimitCents: priceA, password: 'another-good-password' });
    const rb = await signInWithPassword(buyerEmail, 'another-good-password');
    if (!rb.ok) throw new Error('buyer sign-in failed');
    buyer = (await resolveCustomerSession(rb.token))!;
    await withOrg((tx) => tx.insert(deliveryZones).values({ organisationId: ORG, name: 'Test zone', areas: [area], feeCents: 500, freeFromCents: 100_000 }), ORG);
  });

  it('holds an order over the buyer’s limit until the buyer admin approves it', async () => {
    const before = await level(itemA);
    const { order } = await placeOrder(buyer, checkout({ paymentMethod: 'terms', lines: [{ variantId: variantA, quantity: 2 }] }));
    expect(order.approval).toBe('buyer');
    expect((await level(itemA)).committed).toBe(before.committed);
    await expect(buyerDecision(buyer, order.id, 'approve')).rejects.toThrow(/buyer admin/);
    await buyerDecision(admin, order.id, 'approve');
    expect((await orderRow(order.id)).approval).toBe('none');
    expect((await level(itemA)).committed).toBe(before.committed + 2);
  });

  it('delivers on a docket signed offline: the resend changes nothing, and the order is invoiced', async () => {
    const { order } = await placeOrder(admin, checkout({ paymentMethod: 'terms', fulfilment: 'delivery', deliveryAddress: 'Rua Test 1, Dili', area, clientPo: 'PO-778', lines: [{ variantId: variantA, quantity: 5 }] }));
    expect(order.deliveryFeeCents).toBe(500);
    expect(order.approval).toBe('none');
    const [l] = await linesOf(order.id);
    await expect(createDocket(logistics, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 6 }] })).rejects.toThrow(/only 5/);
    const d = await createDocket(logistics, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 5 }], packages: 2 });
    expect(d.number).toMatch(/^DN-\d{2}-\d{5}$/);
    const committed = (await level(itemA)).committed;
    await dispatchDocket(logistics, d.id, { vehicle: 'Hilux 12' });
    expect((await level(itemA)).committed).toBe(committed - 5);
    const [dl] = await withOrg((tx) => tx.select().from(docketLines).where(eq(docketLines.docketId, d.id)), ORG);
    expect(dl.lots.reduce((n, u) => n + u.quantity, 0)).toBe(5);
    // Signed on the driver's phone an hour ago, synced now
    const signedAt = new Date(Date.now() - 3600_000).toISOString();
    const record = { clientId: randomUUID(), receivedByName: 'Sr. Costa', signature: 'M0 0 L10 10', deliveredAt: signedAt };
    const first = await recordDelivery(logistics, d.id, record);
    expect(first.duplicate).toBe(false);
    expect(first.docket.status).toBe('delivered');
    expect(first.docket.deliveredAt?.toISOString()).toBe(signedAt);
    const again = await recordDelivery(logistics, d.id, record);
    expect(again.duplicate).toBe(true);
    await expect(recordDelivery(logistics, d.id, { ...record, clientId: randomUUID() })).rejects.toThrow(/already signed/);
    const invs = await withOrg((tx) => tx.select().from(invoices).where(eq(invoices.orderId, order.id)), ORG);
    expect(invs).toHaveLength(1);
    expect(invs[0]).toMatchObject({ companyId: company.id, customerPo: 'PO-778', subtotalCents: 5 * priceA + 500 });
    expect((await orderRow(order.id)).status).toBe('completed');
  });

  it('opens a return and tells the Manager when goods arrive damaged', async () => {
    const { order } = await placeOrder(admin, checkout({ paymentMethod: 'terms', fulfilment: 'delivery', deliveryAddress: 'Rua Test 1', area, lines: [{ variantId: variantA, quantity: 3 }] }));
    const [l] = await linesOf(order.id);
    const d = await createDocket(logistics, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 3 }] });
    await dispatchDocket(logistics, d.id);
    const [dl] = await withOrg((tx) => tx.select().from(docketLines).where(eq(docketLines.docketId, d.id)), ORG);
    const r = await recordDelivery(logistics, d.id, { clientId: randomUUID(), receivedByName: 'Sra. Lopes', signature: 'sig', exceptions: [{ docketLineId: dl.id, type: 'damaged', quantity: 1, note: 'Torn' }] });
    expect(r.docket.status).toBe('delivered_with_exceptions');
    const [ret] = await withOrg((tx) => tx.select().from(returns).where(eq(returns.id, r.returnId!)), ORG);
    expect(ret).toMatchObject({ source: 'docket', status: 'open', docketId: d.id });
    const [rl] = await withOrg((tx) => tx.select().from(returnLines).where(eq(returnLines.returnId, ret.id)), ORG);
    expect(rl).toMatchObject({ quantity: 1, reason: 'faulty' });
    expect(rl.lotId).toBe(dl.lots[0].lotId);
    // The invoice covers what was accepted
    const [inv] = await withOrg((tx) => tx.select().from(invoices).where(eq(invoices.orderId, order.id)), ORG);
    expect(inv.subtotalCents).toBe(2 * priceA + 500);
    // Settling the return: the damaged unit goes to damaged stock and the account gets a credit note
    const damagedBefore = (await level(itemA)).damaged;
    await completeReturn(manager, ret.id, { dispositions: [{ returnLineId: rl.id, disposition: 'damaged' }] });
    expect((await level(itemA)).damaged).toBe(damagedBefore + 1);
  });

  it('a viewer can’t order', async () => {
    const email = `viewer-${uid()}@test.invalid`;
    await setCompanyUser(admin, { email, name: 'Viewer', role: 'viewer', approvalLimitCents: null, password: 'viewer-password-ok' });
    const r = await signInWithPassword(email, 'viewer-password-ok');
    if (!r.ok) throw new Error('viewer sign-in failed');
    await expect(placeOrder((await resolveCustomerSession(r.token))!, checkout())).rejects.toThrow(/view orders/);
    await expect(setCompanyUser(buyer, { email: `x-${uid()}@test.invalid`, name: 'x', role: 'buyer', approvalLimitCents: 1, password: 'whatever-long-password' })).rejects.toThrow(/buyer admin/);
    const [cu] = await withOrg((tx) => tx.select().from(companyUsers).where(eq(companyUsers.companyId, company.id)).limit(1), ORG);
    expect(cu).toBeTruthy();
  });
});

describe('returns', () => {
  it('restocks a returned item and refunds to store credit; cashiers need approval', async () => {
    const parent = await signedInIndividual();
    const { order } = await placeOrder(parent, checkout({ paymentMethod: 'pay_at_pickup', lines: [{ variantId: variantA, quantity: 2 }] }));
    await markReady(logistics, order.id);
    const o = await orderRow(order.id);
    await handOver(cashier, order.id, { code: o.pickupCode!, payment: { method: 'cash', amountCents: o.totalCents } });
    const [l] = await linesOf(order.id);
    await expect(createReturn({ staff: cashier, source: 'till' }, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 1, reason: 'wrong_size' }], refundTo: 'store_credit' })).rejects.toThrow(/approval/);
    await expect(createReturn({ staff: manager, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 3, reason: 'wrong_size' }], refundTo: 'store_credit' })).rejects.toThrow(/only 2/);
    const r = await createReturn({ staff: manager, source: 'back_office' }, { orderId: order.id, lines: [{ orderLineId: l.id, quantity: 1, reason: 'wrong_size' }], refundTo: 'store_credit' });
    const [rl] = await withOrg((tx) => tx.select().from(returnLines).where(eq(returnLines.returnId, r.id)), ORG);
    const avail = (await level(itemA)).available;
    const res = await completeReturn(manager, r.id, { dispositions: [{ returnLineId: rl.id, disposition: 'restocked' }] });
    expect(res.refund).toBe(priceA);
    expect((await level(itemA)).available).toBe(avail + 1);
    const [acc] = await withOrg((tx) => tx.select().from(customerAccounts).where(eq(customerAccounts.id, parent.account.id)), ORG);
    expect(acc.storeCreditCents).toBe(priceA);
    expect((await linesOf(order.id))[0].returned).toBe(1);
  });
});

describe('customer sign-in', () => {
  it('limits codes per number and locks a code after wrong tries', async () => {
    const p = phone();
    const { code } = await requestCode(p);
    for (let i = 0; i < 5; i++) expect((await verifyCode(p, code === '000000' ? '111111' : '000000')).ok).toBe(false);
    await expect(verifyCode(p, code)).rejects.toThrow(/Too many wrong codes/);
    await requestCode(p);
    await requestCode(p);
    await expect(requestCode(p)).rejects.toThrow(/Too many codes/);
  });
  it('creates the account on first sign-in and signs the same account in next time', async () => {
    const p = phone();
    const a = await verifyCode(p, (await requestCode(p)).code, { name: 'Ana' });
    const b = await verifyCode(p, (await requestCode(p)).code);
    if (!a.ok || !b.ok) throw new Error('sign in failed');
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.account.id).toBe(a.account.id);
    expect(a.account.code).toMatch(/^C-\d{6}$/);
  });
});

describe('WhatsApp webhook', () => {
  const secret = 'test-secret';
  const post = (body: object) => { const raw = JSON.stringify(body); return receiveWebhook(raw, `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`, { secret }); };
  const msg = (from: string, text: string, id = `wamid.${uid()}${uid()}`, ts = Math.floor(Date.now() / 1000)) => ({ entry: [{ changes: [{ value: { contacts: [{ wa_id: from, profile: { name: 'Tester' } }], messages: [{ id, from, timestamp: String(ts), type: 'text', text: { body: text } }] } }] }] });

  it('refuses a bad signature and processes a replay once', async () => {
    await expect(receiveWebhook('{}', 'sha256=00', { secret })).rejects.toThrow(/Signature/);
    const from = `6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const body = msg(from, 'Bondia, iha uniforme?');
    expect(await post(body)).toBe(1);
    expect(await post(body)).toBe(0);
    expect(await post(msg(from, 'old', undefined, Math.floor(Date.now() / 1000) - 8 * 86400))).toBe(0);
    expect(parsePayload(body).inbound[0].text).toBe('Bondia, iha uniforme?');
  });

  it('replies inside 24 hours, and nothing is sent after STOP', async () => {
    const from = `6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    await post(msg(from, 'Hello'));
    const convId = await withOrg(async (tx) => (await tx.execute(sql`select id from conversations where phone = ${`+${from}`}`) as unknown as { id: string }[])[0].id, ORG);
    const view = await openConversation(sales, Number(convId));
    expect(view?.canFreeReply).toBe(true);
    await reply(sales, Number(convId), { body: 'Iha! Mai loja.' });
    await post(msg(from, 'STOP'));
    await expect(reply(sales, Number(convId), { body: 'One more' })).rejects.toThrow(/STOP/);
    const out = await withOrg((tx) => tx.select().from(messages).where(and(eq(messages.conversationId, Number(convId)), eq(messages.direction, 'out'))), ORG);
    expect(out).toHaveLength(1);
  });
});

describe('tenders', () => {
  it('blocks submission while required documents are missing, and reminds before the deadline', async () => {
    const t = await createTender(sales, { reference: `MOE/${uid()}`, title: 'School uniforms 2027', salesOfficerId: sales.staffId, backupId: manager.staffId, deadline: new Date(Date.now() + 2.5 * 86_400_000), documents: [{ name: 'Business licence' }, { name: 'Tax certificate' }] });
    expect(t.number).toMatch(/^TND-\d{2}-\d{4}$/);
    await updateTender(sales, t.id, { status: 'preparing' });
    await expect(updateTender(sales, t.id, { status: 'submitted' })).rejects.toThrow(/Still missing/);
    await expect(updateTender(sales, t.id, { status: 'won' })).rejects.toThrow(/can’t become/);
    const sent = await withOrg((tx) => runTenderAlerts(tx, ORG), ORG);
    expect(sent).toBeGreaterThanOrEqual(2); // the 3-day reminder and the missing documents warning
    expect(await withOrg((tx) => runTenderAlerts(tx, ORG), ORG)).toBe(0); // each reminder once
    await expect(createTender(logistics, { reference: 'x', title: 'x', salesOfficerId: sales.staffId, deadline: new Date() })).rejects.toThrow(PermissionDenied);
    const docs = await withOrg(async (tx) => tx.execute(sql`select id, name from tender_documents where tender_id = ${t.id} order by position`) as unknown as { id: string; name: string }[], ORG);
    for (const d of docs) await setTenderDocument(sales, t.id, { id: Number(d.id), name: d.name, file: 'docs/x.pdf' });
    const sub = await updateTender(sales, t.id, { status: 'submitted' });
    expect(sub.status).toBe('submitted');
  });
});

