import 'server-only';
import { allCollections, getProduct } from '@/lib/catalog';
import { blocksOf, loadTemplate } from '@/lib/theme';
import type { Block, Product, Settings } from '@/lib/types';
import { hasNoDrawing, type EmbPrices, type EmbSize } from './embroidery-shared';

// Server side of the embroidery order flow: which store products can be embroidered and what it costs.
// The rules are the ml-branding block's settings in templates/product.json (the same ones the product page's
// Customize studio uses), so the theme editor stays the one place to change them.

export function findBlock(b: Block, type: string): (Block & { id: string }) | null {
  for (const child of blocksOf(b)) {
    if (child.type === type) return child;
    const nested = findBlock(child, type);
    if (nested) return nested;
  }
  return null;
}

/** The ml-branding block of the product template. */
export function brandingSettings(): (Block & { id: string }) | null {
  // Static blocks (product-details) aren't in block_order, so walk every child block
  const walk = (b: Block): (Block & { id: string }) | null => {
    for (const [id, child] of Object.entries(b.blocks ?? {})) {
      if (child.type === 'ml-branding') return { ...child, id };
      const hit = walk(child);
      if (hit) return hit;
    }
    return null;
  };
  for (const s of Object.values(loadTemplate('product').template.sections)) {
    const b = walk(s as Block);
    if (b) return b;
  }
  return null;
}

/** Which decoration methods a product takes: collections first, then the tags override them. */
export function brandingMethods(bs: Settings, product: Product) {
  const handles = new Set(allCollections().filter((c) => c.product_handles.includes(product.handle)).map((c) => c.handle));
  const inAny = (list: unknown) => Array.isArray(list) && list.some((h) => handles.has(String(h)));
  let canEmb = inAny(bs.embroidery_collections);
  let canStk = inAny(bs.sticker_collections);
  // Hard goods (helmets, kits) can sit in clothing collections too; stickers win there
  if (canStk) canEmb = false;
  if (inAny(bs.exclude_collections)) canEmb = canStk = false;
  if (product.tags.includes('branding-embroidery')) canEmb = true;
  if (product.tags.includes('branding-sticker')) canStk = true;
  if (product.tags.includes('no-branding')) canEmb = canStk = false;
  // (Han, 11 Dec 2026) embroidery only on items the order flow can draw: no pants, coveralls, dresses or non-clothing
  if (hasNoDrawing(product.title, product.product_type ?? '')) canEmb = false;
  return { canEmb, canStk };
}

export function canEmbroider(product: Product): boolean {
  const b = brandingSettings();
  return !!b && brandingMethods(b.settings ?? {}, product).canEmb && product.variants.some((v) => v.available);
}

/** Where store items can be embroidered (the block's embroidery_positions setting). */
export function storePositions(): string[] {
  const bs = brandingSettings()?.settings ?? {};
  return String(bs.embroidery_positions ?? 'Left chest, Right chest, Left arm, Right arm, Back').split(',').map((p) => p.trim()).filter(Boolean);
}

const cents = (p: string) => Math.round(parseFloat(p) * 100);

// Plain names for the variant titles customers see (the Shopify titles are staff shorthand)
const LOGO_LABELS: [RegExp, string][] = [[/detailed/i, 'Large, detailed logo'], [/large/i, 'Large logo'], [/small/i, 'Small logo']];
const label = (title: string, list: [RegExp, string][]) => list.find(([re]) => re.test(title))?.[1] ?? title;

/** Logo sizes, their setup fees and text sizes, from the embroidery service products. */
export function embroideryPrices(): EmbPrices {
  const bs = brandingSettings()?.settings ?? {};
  const logoProduct = getProduct(String(bs.logo_product || 'embroidery-logo'));
  const textProduct = getProduct(String(bs.text_product || 'embroidery-name-plain-text'));
  const size = (v: Product['variants'][number], l: string): EmbSize => ({ id: v.id, title: v.title, label: l, price: cents(v.price) });
  const live = (p?: Product) => (p?.variants ?? []).filter((v) => v.available && cents(v.price) > 0);

  const logos = live(logoProduct).filter((v) => !/setup|plain text/i.test(v.title));
  const setups = live(logoProduct).filter((v) => /setup/i.test(v.title));
  const logo = logos.map((v) => size(v, label(v.title, LOGO_LABELS))).sort((a, b) => a.price - b.price);
  // Each logo size has its own setup fee: small → (Small), large → (Big), large detailed → (Big and Detailed)
  const setupFor = (title: string) =>
    /detailed/i.test(title) ? setups.find((s) => /detailed/i.test(s.title))
    : /large/i.test(title) ? setups.find((s) => /big/i.test(s.title) && !/detailed/i.test(s.title))
    : setups.find((s) => /small/i.test(s.title));
  const setup: EmbPrices['setup'] = {};
  for (const l of logo) {
    const s = setupFor(l.title);
    if (s) setup[l.id] = size(s, 'One-off setup for a new logo');
  }
  const text = live(textProduct)
    .map((v) => size(v, /company/i.test(v.title) ? 'Company name' : 'Name or short text'))
    .sort((a, b) => a.price - b.price);
  return { logo, setup, text };
}

/** Every embroidery service variant id, by kind (checkout uses this to recognise the service lines). */
export function serviceVariants() {
  const p = embroideryPrices();
  return {
    logo: new Set(p.logo.map((s) => s.id)),
    setup: new Set(Object.values(p.setup).map((s) => s.id)),
    text: new Set(p.text.map((s) => s.id)),
    setupFor: (logoId: number) => p.setup[logoId]?.id ?? null,
  };
}
