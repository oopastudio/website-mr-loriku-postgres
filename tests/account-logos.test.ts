import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { embroideryPrices, serviceVariants } from '@/lib/embroidery';
import type { EmbJob, LogoSource } from '@/lib/embroidery-shared';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { SAVED_GONE } from '@/modules/orders/embroidery';
import { customisationJobs } from '@/modules/orders/schema';
import { addLogo, ownerOf, savedLogos, setLogoSetUp, staffAddLogo } from '@/modules/portal/logos';
import { LOGO_PATH } from '@/app/api/embroidery/_logos';
import { portalLocationId } from '@/modules/orders/pricing';
import { requestCode, resolveCustomerSession, verifyCode, type CustomerSession } from '@/modules/portal/auth';
import { ORG, seededActor, uid } from './helpers';

// Han, 4 Dec 2026: the account page lists the logos a customer has sent with embroidery orders.

let owner: Actor;
let shop: number;
let polo: { v: number; si: number };

const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const checkout = (lines: CheckoutInput['lines']): CheckoutInput => ({ clientId: randomUUID(), lines, fulfilment: 'pickup', paymentMethod: 'pay_at_pickup', name: 'Emb Decisions', phone: phone(), email: `emb-${uid()}@test.invalid` });

/** One polo with one logo on the left chest, its logo from `source` (a new logo pays its setup fee). */
function embroidered(source: LogoSource, file: string | null = null, saved: number | null = null, withSetup = source !== 'on-file'): CheckoutInput['lines'] {
  const p = embroideryPrices();
  const sv = serviceVariants();
  const logo = p.logo[0];
  const group = `Ed${uid()}`;
  const job: EmbJob = { own: false, items: 'Polo × 1', count: 1, logos: [{ source, file, ...(saved != null ? { saved } : {}), size: logo.id, positions: ['Left chest'] }], texts: [], note: '' };
  const setup = withSetup ? sv.setupFor(logo.id) : null;
  return [
    { variantId: polo.v, quantity: 1, embroidery: { group, job: JSON.stringify(job) } },
    { variantId: logo.id, quantity: 1, embroidery: { group, logo: 0 } },
    ...(setup ? [{ variantId: setup, quantity: 1, embroidery: { group, logo: 0 } }] : []),
  ];
}

async function signedIn(): Promise<CustomerSession> {
  const email = `emb-${uid()}@test.invalid`;
  const { code } = await requestCode(email);
  const r = await verifyCode(email, code, { name: 'Emb Decisions' });
  if (!r.ok) throw new Error('sign in failed');
  return (await resolveCustomerSession(r.token))!;
}

beforeAll(async () => {
  owner = await seededActor('owner');
  shop = await withOrg((tx) => portalLocationId(tx), ORG);
  const [row] = await withOrg((tx) => tx.select({ v: variants.id, si: stockItems.id }).from(variants).innerJoin(products, eq(products.id, variants.productId)).innerJoin(stockItems, eq(stockItems.variantId, variants.id))
    .where(and(eq(products.status, 'active'), eq(variants.available, true), eq(stockItems.tracked, true), sql`coalesce(${variants.priceCents}, 0) > 500`)).limit(1).offset(120), ORG);
  polo = row;
  await withOrg(async (tx) => {
    const lot = await createLot(tx, owner, { stockItemId: polo.si, expiresOn: null });
    await applyMovement(tx, { organisationId: ORG, reason: 'opening', staffId: owner.staffId }, [{ stockItemId: polo.si, locationId: shop, lotId: lot.id, deltas: { available: 20 } }]);
  }, ORG);
});

const file = () => `${randomUUID()}.png`;

describe('logos saved on the account (Han, 4 Dec 2026)', () => {
  it('a customer saves a logo; it is not set up, and only they see it', async () => {
    const s = await signedIn();
    const other = await signedIn();
    const f = file();
    await withOrg((tx) => addLogo(tx, ORG, ownerOf(s), { name: 'Company logo', file: f, addedBy: 'customer' }), ORG);
    await withOrg((tx) => addLogo(tx, ORG, ownerOf(s), { name: 'Again', file: f, addedBy: 'customer' }), ORG); // same file: one row
    const mine = await withOrg((tx) => savedLogos(tx, ownerOf(s)), ORG);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ name: 'Company logo', file: f, setUp: false, addedBy: 'customer' });
    expect(await withOrg((tx) => savedLogos(tx, ownerOf(other)), ORG)).toEqual([]);
  });

  it('a saved logo that is not set up pays its setup fee; once staff set it up, it pays none', async () => {
    const s = await signedIn();
    const id = await withOrg((tx) => addLogo(tx, ORG, ownerOf(s), { name: 'Crest', file: file(), addedBy: 'customer' }), ORG);
    await expect(placeOrder(s, checkout(embroidered('saved', null, id, false)))).rejects.toThrow();
    const { order } = await placeOrder(s, checkout(embroidered('saved', null, id, true)));
    const [job] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, order.id)), ORG);
    expect(job.artwork).toContain(`${LOGO_PATH}`);

    await withOrg((tx) => setLogoSetUp(tx, owner, id, true), ORG);
    await expect(placeOrder(s, checkout(embroidered('saved', null, id, true)))).rejects.toThrow();
    await placeOrder(s, checkout(embroidered('saved', null, id, false)));
  });

  it('refuses another customer’s saved logo', async () => {
    const s = await signedIn();
    const other = await signedIn();
    const id = await withOrg((tx) => addLogo(tx, ORG, ownerOf(other), { name: 'Theirs', file: file(), addedBy: 'customer' }), ORG);
    await expect(placeOrder(s, checkout(embroidered('saved', null, id, true)))).rejects.toThrow(SAVED_GONE);
  });

  it('a logo uploaded with an order is saved on the account, not set up', async () => {
    const s = await signedIn();
    const f = file();
    await placeOrder(s, checkout(embroidered('upload', `${LOGO_PATH}${f}`)));
    const mine = await withOrg((tx) => savedLogos(tx, ownerOf(s)), ORG);
    expect(mine.find((l) => l.file === f)).toMatchObject({ addedBy: 'order', setUp: false });
  });

  it('staff add a logo already set up to a customer found by email', async () => {
    const s = await signedIn();
    const f = file();
    await withOrg((tx) => staffAddLogo(tx, owner, s.account.email!, { name: 'Digitised crest', file: f, setUp: true }), ORG);
    const [l] = await withOrg((tx) => savedLogos(tx, ownerOf(s)), ORG);
    expect(l).toMatchObject({ file: f, setUp: true, addedBy: 'staff' });
    await placeOrder(s, checkout(embroidered('saved', null, l.id, false)));
  });
});
