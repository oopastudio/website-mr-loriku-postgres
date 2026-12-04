import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import { embroideryPrices, serviceVariants } from '@/lib/embroidery';
import type { EmbJob, LogoSource } from '@/lib/embroidery-shared';
import { studioEmbroidery, studioSticker } from '@/lib/cart';
import { products, variants } from '@/modules/catalogue/schema';
import { stockItems } from '@/modules/inventory/schema';
import { applyMovement, createLot } from '@/modules/inventory/service';
import { placeOrder, type CheckoutInput } from '@/modules/orders/checkout';
import { ON_FILE_GUEST, ON_FILE_NONE, hasEarlierEmbroidery } from '@/modules/orders/embroidery';
import { portalLocationId } from '@/modules/orders/pricing';
import { customisationJobs } from '@/modules/orders/schema';
import { requestCode, resolveCustomerSession, verifyCode, type CustomerSession } from '@/modules/portal/auth';
import { ORG, seededActor, uid } from './helpers';

// Han's decisions of 3 Dec 2026: a logo "from an earlier order" (no setup fee) only for a signed-in customer who
// has had an embroidery job, checked at checkout; stickers from the product page's studio go to the quote form,
// and old cart lines carrying them are refused at checkout.

let owner: Actor;
let shop: number;
let polo: { v: number; si: number };

const phone = () => `+6707${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const checkout = (lines: CheckoutInput['lines']): CheckoutInput => ({ clientId: randomUUID(), lines, fulfilment: 'pickup', paymentMethod: 'pay_at_pickup', name: 'Emb Decisions', phone: phone(), email: `emb-${uid()}@test.invalid` });

/** One polo with one logo on the left chest, its logo from `source` (a new logo pays its setup fee). */
function embroidered(source: LogoSource): CheckoutInput['lines'] {
  const p = embroideryPrices();
  const sv = serviceVariants();
  const logo = p.logo[0];
  const group = `Ed${uid()}`;
  const job: EmbJob = { own: false, items: 'Polo × 1', count: 1, logos: [{ source, file: null, size: logo.id, positions: ['Left chest'] }], texts: [], note: '' };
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

describe('a logo from an earlier order needs an earlier embroidery job (Han, 3 Dec 2026)', () => {
  it('is refused for a guest', async () => {
    await expect(placeOrder(null, checkout(embroidered('on-file')))).rejects.toThrow(ON_FILE_GUEST);
  });

  it('is refused for a signed-in customer with no earlier embroidery job', async () => {
    const s = await signedIn();
    expect(await withOrg((tx) => hasEarlierEmbroidery(tx, s.account.id), ORG)).toBe(false);
    await expect(placeOrder(s, checkout(embroidered('on-file')))).rejects.toThrow(ON_FILE_NONE);
  });

  it('is allowed for a customer who has had an embroidery job, with no setup fee', async () => {
    const s = await signedIn();
    // The first order sends the logo (and pays its setup fee), which makes an embroidery job on their account
    const { order: first } = await placeOrder(s, checkout(embroidered('email')));
    const [job] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, first.id)), ORG);
    expect(job.service).toBe('embroidery');
    expect(await withOrg((tx) => hasEarlierEmbroidery(tx, s.account.id), ORG)).toBe(true);

    const { order } = await placeOrder(s, checkout(embroidered('on-file')));
    const jobs = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.orderId, order.id)), ORG);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].artwork).toMatch(/earlier order|on file/i);
  });

  it('a cancelled job does not count, and another customer’s job never does', async () => {
    const s = await signedIn();
    const { order } = await placeOrder(s, checkout(embroidered('email')));
    await withOrg((tx) => tx.update(customisationJobs).set({ status: 'cancelled' }).where(eq(customisationJobs.orderId, order.id)), ORG);
    expect(await withOrg((tx) => hasEarlierEmbroidery(tx, s.account.id), ORG)).toBe(false);
    const other = await signedIn();
    expect(await withOrg((tx) => hasEarlierEmbroidery(tx, other.account.id), ORG)).toBe(false);
  });

  // (Han, 4 Dec 2026) the wizard now offers the customer's saved logos instead of "from an earlier order"
  it('the wizard asks the server for saved logos and explains why the option is off', () => {
    const wizard = readFileSync('components/embroidery/EmbroideryWizard.client.tsx', 'utf8');
    expect(wizard).toContain("fetch('/api/embroidery/logo-on-file')");
    expect(wizard).toContain('One of your saved logos');
    expect(wizard).toContain('No logos saved on your account yet');
  });
});

describe('stickers go to the quote form (Han, 3 Dec 2026)', () => {
  const sticker = { Branding: 'UV DTF sticker', 'Sticker 1': 'Front · Logo (logo.png) · Large', 'Branding price': '$8.00 per item' };

  it('marks a sticker line from the studio, and not embroidery or plain lines', () => {
    expect(studioSticker({ properties: sticker })).toBe(true);
    // Saved before the label was fixed: still a sticker
    expect(studioSticker({ properties: { Branding: 'UV DTF sticker', 'Embroidery 1': 'Front' } })).toBe(true);
    expect(studioSticker({ properties: { Branding: 'Embroidery', 'Embroidery 1': 'Left chest' } })).toBe(false);
    expect(studioSticker({ properties: { Embroidery: 'Logo: Left chest', _Embroidery: 'Eabc' } })).toBe(false);
    expect(studioSticker({ properties: undefined })).toBe(false);
    expect(studioEmbroidery({ properties: sticker })).toBe(false);
  });

  it('a sticker branding line is refused at checkout, and the cart links to the quote form', () => {
    const checkoutPage = readFileSync('components/checkout/Checkout.client.tsx', 'utf8');
    expect(checkoutPage).toContain('const studio = lines.find((l) => studioEmbroidery(l) || studioSticker(l));');
    expect(checkoutPage).toContain('if (studio) errs.form = studioMsg(studio.productTitle);');
    expect(checkoutPage).toContain('has stickers, which are priced by quote.');
    const cart = readFileSync('components/sections/main-cart.client.tsx', 'utf8');
    expect(cart).toContain('href="/pages/request-for-quote"');
  });

  it('the studio sends stickers to the quote form instead of the cart, without a price', () => {
    const studio = readFileSync('components/sections/ml-branding.client.tsx', 'utf8');
    expect(studio).toContain('if (quoted) return void requestQuote();');
    expect(studio).toContain('QUOTED_NOTE');
    expect(studio).toContain("if (quoted) return ''");
    const quote = readFileSync('components/sections/ml-quote.client.tsx', 'utf8');
    expect(quote).toContain('sessionStorage.getItem(QUOTE_PREFILL)');
  });
});
