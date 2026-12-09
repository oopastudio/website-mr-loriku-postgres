import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { registerDevice } from '@/modules/identity/admin';
import { stockItems } from '@/modules/inventory/schema';
import { variants } from '@/modules/catalogue/schema';
import { locations } from '@/modules/platform/schema';
import { orders, paymentPhotos, payments } from '@/modules/sales/schema';
import { resolveTill, saleNumber, syncOps, unlockWithPin, type TillContext, type TillOp } from '@/modules/sales/service';
import { freshStaff, ORG, seededActor, uid } from './helpers';

// Slip photos on transfer and wallet payments (Han, 9 Dec 2026): saved against their payment, refused when not a JPEG.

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
  const [{ id: locationId }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `Q${uid().slice(0, 4).toUpperCase()}-01`, name: 'Slip photo test shop' }).$returningId());
  const { token } = await registerDevice(owner, { name: `Till ${uid()}`, type: 'till', locationId });
  ctx = (await resolveTill(token))!;
  ctx.till.allowOversell = true;
  const [row] = await withOrg((tx) => tx.select({ variantId: variants.id, price: variants.priceCents }).from(variants).innerJoin(stockItems, eq(stockItems.variantId, variants.id)).where(sql`${variants.priceCents} > 500`).limit(1));
  item = { variantId: row.variantId, price: row.price!, title: 'Slip photo polo' };
  const fresh = await freshStaff(owner, 'cashier');
  const unlocked = await unlockWithPin(ctx, fresh.pin);
  expect(unlocked.ok).toBe(true);
  cashier = { id: fresh.staff.id, token: unlocked.ok ? unlocked.token : '' };
  sessionId = randomUUID();
  const [r] = await syncOps(ctx, [{ kind: 'open_session', id: sessionId, staffId: cashier.id, staffToken: cashier.token, at: new Date(Date.now() - 600_000).toISOString(), floatCents: 10000 }]);
  expect(r.ok).toBe(true);
});

const JPEG = 'data:image/jpeg;base64,' + Buffer.from('fake jpeg bytes for the test').toString('base64');

describe('slip photos', () => {
  it('keeps the photo against its transfer payment', async () => {
    const op = sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, reference: `SLIP-${uid()}`, confirmed: true, photo: JPEG }] });
    expect(await one(op)).toMatchObject({ ok: true });
    const rows = await withOrg((tx) => tx.select({ id: payments.id, photo: paymentPhotos.photo }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .leftJoin(paymentPhotos, eq(paymentPhotos.paymentId, payments.id)).where(eq(orders.number, op.number)));
    expect(rows).toHaveLength(1);
    expect(rows[0].photo).toBe(JPEG);
  });

  it('keeps no photo for cash, and each split payment keeps its own', async () => {
    const half = Math.floor(item.price / 2);
    const op = sale({ payments: [
      { method: 'cash', amountCents: half, tenderedCents: half, photo: JPEG },
      { method: 'wallet', amountCents: item.price - half, reference: `WAL-${uid()}`, confirmed: true, photo: JPEG },
    ] });
    expect(await one(op)).toMatchObject({ ok: true });
    const rows = await withOrg((tx) => tx.select({ method: payments.method, photo: paymentPhotos.id }).from(payments).innerJoin(orders, eq(orders.id, payments.orderId))
      .leftJoin(paymentPhotos, eq(paymentPhotos.paymentId, payments.id)).where(eq(orders.number, op.number)));
    expect(rows.find((r) => r.method === 'cash')?.photo).toBeNull();
    expect(rows.find((r) => r.method === 'wallet')?.photo).toBeTruthy();
  });

  it('refuses something that isn’t a JPEG photo', async () => {
    const r = await one(sale({ payments: [{ method: 'bank_transfer', amountCents: item.price, reference: `SLIP-${uid()}`, confirmed: true, photo: 'data:text/html;base64,PGgxPg==' }] }));
    expect(r.ok).toBe(false);
  });
});
