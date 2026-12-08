import { describe, expect, it } from 'vitest';
import { embroideryPrices, serviceVariants } from '@/lib/embroidery';
import { mergeLogoCards, type EmbJob, type EmbText, type LegacyEmbJob, type LogoCard } from '@/lib/embroidery-shared';
import { EmbroideryError, TEXT_ON_LOGO, TEXT_TWICE, embroideryGroups, placementOf } from '@/modules/orders/embroidery';

// (Han, 3 Dec 2026: one spot per logo or text) "If I want to add another logo, I must click add logo, not actually
// making one logo and hitting it at two spaces at once." Each wizard card goes on one spot; one logo in two places
// is a second card "the same logo as Logo 1", merged into one logo with two positions (one setup fee). Text works
// the same way: several text cards, each on its own spot.

const sv = serviceVariants();
const p = embroideryPrices();
const logo = p.logo[0];
const setup = sv.setupFor(logo.id);
const t1 = p.text[0];
const t2 = p.text[1] ?? p.text[0];
const POLO = 999_001;
const FILE = '/staff/customisation/logo/00000000-0000-4000-8000-000000000000.png';

/** Cart lines for a store group of 3 polos: the job on the garment line, then the given service lines. */
const group = (job: EmbJob | LegacyEmbJob, service: { variantId: number; quantity: number; logo?: number; text?: number }[]) => [
  { variantId: POLO, quantity: 3, embroidery: { group: 'Eone', job: JSON.stringify(job) } },
  ...service.map(({ variantId, quantity, logo: l, text }) => ({ variantId, quantity, embroidery: { group: 'Eone', logo: l ?? null, text: text ?? null } })),
];
const base = (over: Partial<EmbJob>): EmbJob => ({ own: false, items: 'Coast Polo: M × 3', count: 3, logos: [], texts: [], note: '', ...over });
const names = (n: number) => Array.from({ length: n }, (_, k) => ({ v: POLO, item: `M #${k + 1}`, name: ['Ana', 'João', 'Maria'][k] }));

describe('a "same as" logo card is merged into its logo (one setup fee, two positions)', () => {
  const cards: LogoCard[] = [
    { id: 10, source: 'upload', same: null, file: FILE, size: logo.id, position: 'Left chest' },
    { id: 11, source: 'same', same: 10, file: null, size: null, position: 'Right chest' },
  ];

  it('merges the cards into one logo with both spots', () => {
    const { logos, of } = mergeLogoCards(cards);
    expect(logos).toEqual([{ source: 'upload', file: FILE, size: logo.id, positions: ['Left chest', 'Right chest'] }]);
    expect(of).toEqual({ 10: 0, 11: 0 });
  });

  it('keeps distinct logos apart and leaves out a card without a spot or without its original', () => {
    const { logos, of } = mergeLogoCards([
      ...cards,
      { id: 12, source: 'email', same: null, file: FILE, size: logo.id, position: 'Back' },
      { id: 13, source: 'same', same: 12, file: null, size: null, position: null },
      { id: 14, source: 'same', same: 99, file: null, size: null, position: 'Left arm' },
    ]);
    expect(logos).toHaveLength(2);
    expect(logos[1]).toEqual({ source: 'email', file: null, size: logo.id, positions: ['Back'] });
    expect(of[12]).toBe(1);
    expect(of[13]).toBeUndefined();
    expect(of[14]).toBeUndefined();
  });

  it('checks out with one setup fee for both spots, and refuses a second one', () => {
    expect(setup).not.toBeNull();
    const job = base({ logos: mergeLogoCards(cards).logos });
    const [g] = embroideryGroups(group(job, [{ variantId: logo.id, quantity: 6, logo: 0 }, { variantId: setup!, quantity: 1, logo: 0 }]));
    expect(g.job.logos[0].positions).toEqual(['Left chest', 'Right chest']);
    expect(() => embroideryGroups(group(job, [{ variantId: logo.id, quantity: 6, logo: 0 }, { variantId: setup!, quantity: 2, logo: 0 }]))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(group(job, [{ variantId: logo.id, quantity: 3, logo: 0 }, { variantId: setup!, quantity: 1, logo: 0 }]))).toThrow(EmbroideryError);
  });
});

describe('two texts on two spots', () => {
  const texts: EmbText[] = [
    { text: 'MR LORIKU', names: [], size: t1.id, position: 'Back' },
    { text: '', names: names(3), size: t2.id, position: 'Left arm' },
  ];
  const job = base({ logos: [{ source: 'on-file', file: null, size: logo.id, positions: ['Left chest'] }], texts });
  const lines = (a = 3, b = 3) => group(job, [
    { variantId: logo.id, quantity: 3, logo: 0 },
    { variantId: t1.id, quantity: a, text: 0 },
    { variantId: t2.id, quantity: b, text: 1 },
  ]);

  it('prices each text: one per item, and one per name', () => {
    const [g] = embroideryGroups(lines());
    expect(g.job.texts.map((t) => t.position)).toEqual(['Back', 'Left arm']);
    // each text line knows its text, for its order line title
    expect(Object.values(g.textOf).filter((k) => k != null).sort()).toEqual([0, 1]);
  });

  it('refuses text lines that don’t add up', () => {
    expect(() => embroideryGroups(lines(3, 2))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(lines(1, 3))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(group(job, [{ variantId: logo.id, quantity: 3, logo: 0 }, { variantId: t1.id, quantity: 3, text: 0 }]))).toThrow(EmbroideryError);
  });

  it('refuses two texts on one spot', () => {
    const twice = base({ texts: [texts[0], { ...texts[1], position: 'back' }] });
    expect(() => embroideryGroups(group(twice, [{ variantId: t1.id, quantity: 3 }, { variantId: t2.id, quantity: 3 }]))).toThrow(TEXT_TWICE);
  });

  it('refuses text on a logo’s spot', () => {
    const onLogo = base({ logos: job.logos, texts: [texts[0], { ...texts[1], position: 'Left chest' }] });
    expect(() => embroideryGroups(group(onLogo, [{ variantId: logo.id, quantity: 3 }, { variantId: t1.id, quantity: 3 }, { variantId: t2.id, quantity: 3 }]))).toThrow(TEXT_ON_LOGO);
  });

  it('refuses a spot the item doesn’t offer, an empty text, and names on two texts', () => {
    const at = (position: string) => base({ texts: [{ ...texts[0], position }] });
    expect(() => embroideryGroups(group(at('Forehead'), [{ variantId: t1.id, quantity: 3 }]))).toThrow(EmbroideryError);
    expect(() => embroideryGroups(group(base({ texts: [{ text: '', names: [], size: t1.id, position: 'Back' }] }), [{ variantId: t1.id, quantity: 3 }]))).toThrow(EmbroideryError);
    const twoNamed = base({ texts: [{ ...texts[1], position: 'Back' }, texts[1]] });
    expect(() => embroideryGroups(group(twoNamed, [{ variantId: t2.id, quantity: 6 }]))).toThrow(EmbroideryError);
  });

  it('lists every text with its spot for staff', () => {
    const { placement, jobPlacement } = placementOf(job);
    expect(placement).toBe('Logo: Left chest · Text: MR LORIKU (Back) · 3 names (Left arm)');
    expect(jobPlacement).toBe(placement);
  });
});

describe('carts filled before several texts still check out', () => {
  const legacy = (over: Partial<LegacyEmbJob>): LegacyEmbJob => ({ own: false, items: 'Coast Polo: M × 3', count: 3, logos: [], text: '', textSize: null, names: [], textPosition: '', note: '', ...over });

  it('reads one text from the old fields', () => {
    const [g] = embroideryGroups(group(legacy({ text: 'ACME', textSize: t1.id, textPosition: 'right chest' }), [{ variantId: t1.id, quantity: 3 }]));
    expect(g.job.texts).toEqual([{ text: 'ACME', names: [], size: t1.id, position: 'Right chest' }]);
    expect(Object.values(g.textOf)).toEqual([0, 0]);
  });

  it('reads the old names per item', () => {
    const [g] = embroideryGroups(group(legacy({ names: names(2), textSize: t1.id, textPosition: 'Back' }), [{ variantId: t1.id, quantity: 2 }]));
    expect(g.job.texts).toHaveLength(1);
    expect(g.job.texts[0].names.map((n) => n.name)).toEqual(['Ana', 'João']);
    expect(g.job.texts[0].text).toBe('');
  });

  it('reads a logo-only cart as having no text', () => {
    const [g] = embroideryGroups(group(legacy({ logos: [{ source: 'on-file', file: null, size: logo.id, positions: ['Left chest'] }] }), [{ variantId: logo.id, quantity: 3 }]));
    expect(g.job.texts).toEqual([]);
  });

  it('still refuses an old cart’s text on a logo spot', () => {
    const j = legacy({ logos: [{ source: 'on-file', file: null, size: logo.id, positions: ['Left chest'] }], text: 'ACME', textSize: t1.id, textPosition: 'Left chest' });
    expect(() => embroideryGroups(group(j, [{ variantId: logo.id, quantity: 3 }, { variantId: t1.id, quantity: 3 }]))).toThrow(TEXT_ON_LOGO);
  });
});
