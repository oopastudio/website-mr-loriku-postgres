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
import { customerLogos, logosInArtwork } from '@/modules/orders/embroidery';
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
function embroidered(source: LogoSource, file: string | null = null): CheckoutInput['lines'] {
  const p = embroideryPrices();
  const sv = serviceVariants();
  const logo = p.logo[0];
  const group = `Ed${uid()}`;
  const job: EmbJob = { own: false, items: 'Polo × 1', count: 1, logos: [{ source, file, size: logo.id, positions: ['Left chest'] }], texts: [], note: '' };
  const setup = source === 'on-file' ? null : sv.setupFor(logo.id);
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

describe('the account lists its logos (Han, 4 Dec 2026)', () => {
  it('reads the logo files out of a job\'s artwork lines', () => {
    const a = `${LOGO_PATH}${randomUUID()}.png`;
    const b = `${LOGO_PATH}${randomUUID()}.pdf`;
    expect(logosInArtwork(a)).toEqual([{ file: a.slice(LOGO_PATH.length), spots: null }]);
    expect(logosInArtwork(`Logo 1 (Left chest): ${a}\nLogo 2 (Back, Right sleeve): ${b}\nLogo 3 (Cap front): Customer will send the logo`))
      .toEqual([{ file: a.slice(LOGO_PATH.length), spots: 'Left chest' }, { file: b.slice(LOGO_PATH.length), spots: 'Back, Right sleeve' }]);
    expect(logosInArtwork(null)).toEqual([]);
    expect(logosInArtwork('/admin/customisation/logo/../../etc/passwd')).toEqual([]);
  });

  it('shows a customer the logo they uploaded, once, and not to anyone else', async () => {
    const s = await signedIn();
    const other = await signedIn();
    const file = `${randomUUID()}.png`;
    await placeOrder(s, checkout(embroidered('upload', `${LOGO_PATH}${file}`)));
    await placeOrder(s, checkout(embroidered('upload', `${LOGO_PATH}${file}`)));
    const mine = await withOrg((tx) => customerLogos(tx, { accountId: s.account.id, companyId: null }), ORG);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ file, spots: 'Left chest' });
    expect(await withOrg((tx) => customerLogos(tx, { accountId: other.account.id, companyId: null }), ORG)).toEqual([]);
  });
});
