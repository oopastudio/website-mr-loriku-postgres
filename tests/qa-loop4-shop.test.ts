import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { embroideryPrices, serviceVariants } from '@/lib/embroidery';
import type { EmbJob, LegacyEmbJob } from '@/lib/embroidery-shared';
import { changeStored, studioEmbroidery, type CartLine } from '@/lib/cart';
import { EmbroideryError, TEXT_ON_LOGO, embroideryGroups, placementOf } from '@/modules/orders/embroidery';
import { POST as uploadLogo } from '@/app/api/embroidery/upload/route';

// Regression tests for the shop QA loop of 3 Dec 2026, iteration 4 (W4-n): embroidery from the product page's
// Customize studio, text on a logo's spot, the job's placement, two tabs sharing one cart, oversized logos.

const line = (variantId: number, properties?: Record<string, string>): CartLine => ({
  key: `${variantId}:${JSON.stringify(properties ?? {})}`, variantId, productHandle: 'coast-polo', productTitle: 'Coast Polo', variantTitle: 'M', sku: null, price: 21, compareAtPrice: null, image: null, properties, quantity: 1,
});

describe('embroidery from the Customize studio is never kept without being charged (W4-1)', () => {
  it('marks a studio embroidery line that has no embroidery order, so checkout refuses it', () => {
    const studio = { Branding: 'Embroidery', 'Embroidery 1': 'Left chest · Logo (logo.png)', '_Decoration 1 logo variant': '1', 'Branding price': '$11.50 per item + $20.00 one-off setup' };
    expect(studioEmbroidery({ properties: studio })).toBe(true);
    // A wizard line (it has an embroidery order) and a plain line are fine
    expect(studioEmbroidery({ properties: { Embroidery: 'Logo: Left chest', _Embroidery: 'Eabc' } })).toBe(false);
    expect(studioEmbroidery({ properties: undefined })).toBe(false);
    expect(studioEmbroidery({ properties: { Branding: 'UV DTF sticker', 'Embroidery 1': 'Front' } })).toBe(false);
  });

  it('the product page no longer offers embroidery in the studio, and checkout refuses old studio lines', () => {
    const page = readFileSync('components/sections/product-information.client.tsx', 'utf8');
    expect(page).toMatch(/ctx\.branding\?\.canStk && \(\s*<MlBranding\s+config=\{\{ \.\.\.ctx\.branding, canEmb: false \}\}/);
    const checkout = readFileSync('components/checkout/Checkout.client.tsx', 'utf8');
    expect(checkout).toContain('if (studio) errs.form = studioMsg(studio.productTitle);');
  });
});

describe('text never shares a spot with a logo (W4-2)', () => {
  const sv = serviceVariants();
  const p = embroideryPrices();
  const logo = p.logo[0];
  const setup = sv.setupFor(logo.id)!;
  const text = p.text[0];
  const lines = (textPosition: string) => {
    const job: LegacyEmbJob = { own: false, items: 'Coast Polo: S × 2', count: 2, logos: [{ source: 'on-file', file: null, size: logo.id, positions: ['Right chest'] }], text: 'QA4', textSize: text.id, names: [], textPosition, note: '' };
    return [
      { variantId: 999_001, quantity: 2, embroidery: { group: 'Eqa4', job: JSON.stringify(job) } },
      { variantId: logo.id, quantity: 2, embroidery: { group: 'Eqa4', logo: 0 } },
      { variantId: text.id, quantity: 2, embroidery: { group: 'Eqa4' } },
    ];
  };

  it('refuses text on the same spot as a logo', () => {
    expect(setup).not.toBeNull(); // the catalogue has setup fees, though a logo on file has none
    expect(() => embroideryGroups(lines('Right chest'))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(lines('Right chest'))).toThrow(TEXT_ON_LOGO);
  });

  it('takes text on a spot of its own', () => {
    const [g] = embroideryGroups(lines('Left chest'));
    expect(g.job.texts[0].position).toBe('Left chest');
  });
});

describe('the job placement is never cut (W4-4)', () => {
  const job = (over: Partial<EmbJob>): EmbJob => ({ own: false, items: 'Coast Polo', count: 4, logos: [], texts: [], note: '', ...over });

  it('keeps every position, and leaves the long text to the text line instead of cutting it', () => {
    const j = job({
      logos: [{ source: 'upload', file: '/staff/x.png', size: 1, positions: ['Back'] }, { source: 'on-file', file: null, size: 1, positions: ['Right chest', 'Left chest'] }],
      texts: [{ text: 'MR LORIKU 🧵 DILI TIMOR-LESTE TEAM 2026', names: [], size: 1, position: 'Left arm' }],
    });
    const { placement, jobPlacement } = placementOf(j);
    expect(placement).toContain('MR LORIKU 🧵 DILI TIMOR-LESTE TEAM 2026 (Left arm)'); // the order note keeps it all
    expect(jobPlacement).toBe('Logo 1: Back · Logo 2: Right chest, Left chest · Text (Left arm)');
    expect(jobPlacement!.length).toBeLessThanOrEqual(100);
  });

  it('keeps the full wording when it fits', () => {
    expect(placementOf(job({ logos: [{ source: 'email', file: null, size: 1, positions: ['Left chest'] }], texts: [{ text: 'ACME', names: [], size: 1, position: 'Back' }] })).jobPlacement).toBe('Logo: Left chest · Text: ACME (Back)');
  });

  it('drops the logo numbers before ever cutting a position', () => {
    const many = ['Left chest', 'Right chest', 'Left arm', 'Right arm'].map((p) => ({ source: 'on-file' as const, file: null, size: 1, positions: [p] }));
    const { jobPlacement } = placementOf(job({ logos: many, texts: [{ text: '', names: [{ v: null, item: '1', name: 'Ana' }], size: 1, position: 'Back of neck' }] }));
    expect(jobPlacement!.length).toBeLessThanOrEqual(100);
    for (const p of ['Left chest', 'Right chest', 'Left arm', 'Right arm', 'Back of neck']) expect(jobPlacement).toContain(p);
  });
});

describe('two tabs share one cart (W4-6)', () => {
  const fakeStorage = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  const add = (l: CartLine) => (c: { lines: CartLine[]; note: string }) => ({ ...c, lines: [...c.lines, l] });

  it('adding in one tab keeps what the other tab added', () => {
    const storage = fakeStorage();
    const tabA = { lines: [] as CartLine[], note: '' }; // both tabs loaded an empty cart
    const tabB = { lines: [] as CartLine[], note: '' };
    const a = changeStored(storage, tabA, add(line(1, { _Embroidery: 'EA' })));
    expect(a.lines).toHaveLength(1);
    // Tab B hasn't seen tab A's change yet: its add still keeps it
    const b = changeStored(storage, tabB, add(line(2, { _Embroidery: 'EB' })));
    expect(b.lines.map((l) => l.variantId)).toEqual([1, 2]);
    expect(JSON.parse(storage.getItem('ml-cart-v1')!).lines).toHaveLength(2);
  });

  it('falls back to the tab’s own cart when storage can’t be used', () => {
    const r = changeStored(null, { lines: [line(3)], note: 'hi' }, add(line(4)));
    expect(r.lines.map((l) => l.variantId)).toEqual([3, 4]);
    expect(r.note).toBe('hi');
  });

  it('the other tab follows through the storage event', () => {
    expect(readFileSync('lib/cart.tsx', 'utf8')).toContain("window.addEventListener('storage', onStorage)");
  });
});

describe('a logo over 15 MB gets the size message (W4-13)', () => {
  it('refuses the body before reading it', async () => {
    const r = await uploadLogo(new Request('http://localhost/api/embroidery/upload', { method: 'POST', headers: { 'content-length': String(16 * 1024 * 1024), 'x-forwarded-for': '203.0.113.44' }, body: 'x' }));
    const d = await r.json();
    expect(r.status).toBe(413);
    expect(d.error).toBe('That file is over 15 MB. Choose a smaller one, or send it to us later.');
  });

  it('the middleware doesn’t cut the upload body at 10 MB', () => {
    expect(readFileSync('middleware.ts', 'utf8')).toContain('api/embroidery/upload');
  });
});

describe('customer quote page (W4-5, W4-14)', () => {
  it('leaves the staff-only photo path out of the line note', () => {
    const page = readFileSync('app/(public)/quote/[token]/page.tsx', 'utf8');
    expect(page).toContain("filter((p) => !/^Photo: \\/(admin|staff)\\//.test(p))"); // the back office moved to /staff; old /admin notes are still hidden
    expect(page).toContain("overflowWrap: 'anywhere'");
  });
});
