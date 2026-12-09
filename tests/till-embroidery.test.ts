import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orderLines, orders } from '@/modules/sales/schema';
import { customisationJobs } from '@/modules/orders/schema';
import { embroideryPrices } from '@/lib/embroidery';
import { customerAccounts } from '@/modules/portal/schema';
import { addLogo } from '@/modules/portal/logos';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// Embroidery on a store item sold at the till (Han, 9 Dec 2026): checked like a website cart, opens a job, items stay.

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
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'Till embroidery test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 500`).limit(1));
  item = { variantId: row.variantId, price: row.price!, title: 'Embroidery polo' };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date(Date.now() - 600_000).toISOString(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

function embSale(o: { setup?: boolean; customer?: boolean; cartDiscount?: number; saved?: number; owner?: string } = {}) {
  const p = embroideryPrices();
  const logo = p.logo[0];
  const setup = p.setup[logo.id];
  const text = p.text[0];
  const group = randomUUID();
  const job = JSON.stringify({ own: false, items: `Embroidery polo × 2`, count: 2, logos: [o.saved ? { source: 'saved', file: null, saved: o.saved, size: logo.id, positions: ['Left chest'] } : { source: 'email', file: null, size: logo.id, positions: ['Left chest'] }], texts: [{ text: 'ACME', names: [], size: text.id, position: 'Back' }], note: '' });
  const lines = [
    { variantId: item.variantId, title: item.title, quantity: 2, unitPriceCents: item.price, discountCents: 0, embroidery: { group, job } },
    { variantId: logo.id, title: 'logo', quantity: 2, unitPriceCents: logo.price, discountCents: 0, embroidery: { group, logo: 0 } },
    ...(o.setup === false ? [] : [{ variantId: setup.id, title: 'setup', quantity: 1, unitPriceCents: setup.price, discountCents: 0, embroidery: { group, logo: 0 } }]),
    { variantId: text.id, title: 'text', quantity: 2, unitPriceCents: text.price, discountCents: 0, embroidery: { group, text: 0 } },
  ];
  const total = lines.reduce((n, l) => n + l.quantity * l.unitPriceCents, 0) - (o.cartDiscount ?? 0);
  return sale({ ...(o.owner ? { logoOwner: o.owner } : {}), lines, cartDiscountCents: o.cartDiscount ?? 0, customer: o.customer === false ? {} : { name: 'Emb Customer', phone: '+670 7700 0000' }, payments: [{ method: 'cash', amountCents: total, tenderedCents: total }] });
}

describe('embroidery at the till', () => {
  it('opens a customisation job and keeps the items at the shop', async () => {
    const op = embSale();
    expect(await one(op)).toMatchObject({ ok: true });
    const [o] = await withOrg((tx) => tx.select().from(orders).where(eq(orders.number, op.number)));
    expect(o.status).toBe('open');
    expect(o.fulfilmentStatus).toBe('unfulfilled');
    const lines = await withOrg((tx) => tx.select().from(orderLines).where(eq(orderLines.orderId, o.id)));
    expect(lines).toHaveLength(4);
    expect(lines.every((l) => l.fulfilled === 0 && l.jobId != null)).toBe(true);
    const jobs = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, o.id)));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].placement).toContain('Left chest');
  });

  it('refuses embroidery without its setup fee', async () => {
    expect(await one(embSale({ setup: false }))).toMatchObject({ ok: false });
  });

  it('needs the customer’s name or phone', async () => {
    expect(await one(embSale({ customer: false }))).toMatchObject({ ok: false });
  });

  it('gives a cart discount only to the items, not the embroidery', async () => {
    // A Manager gives discounts without asking
    const m = await freshStaff(await seededActor('owner'), 'manager');
    const u = await unlockWithPin(ctx, m.pin);
    const op = { ...embSale({ cartDiscount: 100 }), staffId: m.staff.id, staffToken: u.ok ? u.token : '' };
    expect(await one(op)).toMatchObject({ ok: true });
    const lines = await withOrg((tx) => tx.select({ v: orderLines.variantId, d: orderLines.discountCents }).from(orderLines).innerJoin(orders, eq(orders.id, orderLines.orderId)).where(eq(orders.number, op.number)));
    expect(lines.find((l) => l.v === item.variantId)?.d).toBe(100);
    expect(lines.filter((l) => l.v !== item.variantId).every((l) => l.d === 0)).toBe(true);
  });
});

describe('saved logos at the till', () => {
  let phone = '';
  let setUpLogo = 0;
  let newLogo = 0;
  beforeAll(async () => {
    phone = `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const [{ id: accountId }] = await withOrg((tx) => tx.insert(customerAccounts).values({ organisationId: ORG, code: `T-${uid()}`, name: 'Logo customer', phone }).$returningId());
    setUpLogo = await withOrg((tx) => addLogo(tx, ORG, { accountId, companyId: null }, { name: 'Ready logo', file: `${randomUUID()}.png`, addedBy: 'staff', setUp: true }));
    newLogo = await withOrg((tx) => addLogo(tx, ORG, { accountId, companyId: null }, { name: 'New logo', file: `${randomUUID()}.png`, addedBy: 'customer' }));
  });

  it('takes a set-up saved logo with no setup fee, and puts its file on the job', async () => {
    const op = embSale({ setup: false, saved: setUpLogo, owner: phone });
    expect(await one(op)).toMatchObject({ ok: true });
    const [job] = await withOrg((tx) => tx.select({ artwork: customisationJobs.artwork }).from(customisationJobs).innerJoin(orders, eq(orders.id, customisationJobs.orderId)).where(eq(orders.number, op.number)));
    expect(job.artwork).toMatch(/\/staff\/customisation\/logo\/.+\.png/);
  });

  it('still charges setup for a saved logo that isn’t set up', async () => {
    expect(await one(embSale({ setup: false, saved: newLogo, owner: phone }))).toMatchObject({ ok: false });
    expect(await one(embSale({ setup: true, saved: newLogo, owner: phone }))).toMatchObject({ ok: true });
  });

  it('refuses a saved logo from another customer', async () => {
    expect(await one(embSale({ setup: false, saved: setUpLogo, owner: '+670 7999 9999' }))).toMatchObject({ ok: false });
  });
});
