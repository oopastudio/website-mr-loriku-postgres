import { allCollections, getProduct } from '@/lib/catalog';
import { blocksOf } from '@/lib/theme';
import type { Block, Product, Settings } from '@/lib/types';
import type { SectionProps } from './registry';
import { ProductInformationClient, type BrandingConfig, type DetailBlock } from './product-information.client';

// Horizon sections/product-information.liquid as configured in templates/product.json:
// sticky add-to-cart bar, media gallery (grid on desktop, slideshow on mobile, zoom dialog) and the details
// column (title, price, divider, variant picker, ml-branding, buy buttons, description), then the section's
// own blocks (disclosures). Variant selection is client state (product-information.client.tsx).

export default function ProductInformation({ section, context }: SectionProps) {
  const product = context.product;
  if (!product) return null;

  const blocks = section.blocks ?? {};
  const gallery = blocks['media-gallery']?.settings ?? {};
  const detailsBlock = blocks['product-details'] ?? { type: '_product-details', settings: {} };

  // ?variant=<id> selects a variant (Liquid's product.selected_variant)
  const param = context.searchParams.variant;
  const variantParam = Number(Array.isArray(param) ? param[0] : param);
  const selected = product.variants.find((v) => v.id === variantParam) ?? null;

  // Text blocks: resolve the {{ closest.product.* }} references on the server
  const texts: Record<string, string> = {};
  const details = toDetailBlocks(detailsBlock, product, texts);

  let branding: BrandingConfig | null = null;
  const brandingBlock = findBlock(detailsBlock, 'ml-branding');
  if (brandingBlock) branding = brandingConfig(brandingBlock, product);

  const sectionBlocks = blocksOf(section);

  return (
    <ProductInformationClient
      sectionId={section.id}
      product={product}
      initialVariantId={selected?.id ?? null}
      settings={section.settings ?? {}}
      gallery={gallery}
      detailsSettings={detailsBlock.settings ?? {}}
      details={details}
      texts={texts}
      branding={branding}
      hasDisclosures={sectionBlocks.some((b) => b.type === 'disclosures')}
    />
  );
}

function toDetailBlocks(b: Block, product: Product, texts: Record<string, string>): DetailBlock[] {
  return blocksOf(b).map((child) => {
    if (child.type === 'text') {
      const description = product.body_html;
      texts[child.id] = String(child.settings?.text ?? '')
        .replace(/\{\{\s*closest\.product\.title\s*\}\}/g, escapeHtml(product.title))
        .replace(/\{\{\s*closest\.product\.description\s*\}\}/g, description);
    }
    return {
      id: child.id,
      type: child.type,
      settings: child.settings ?? {},
      blocks: child.blocks && child.type !== 'buy-buttons' ? toDetailBlocks(child, product, texts) : [],
    };
  });
}

function findBlock(b: Block, type: string): (Block & { id: string }) | null {
  for (const child of blocksOf(b)) {
    if (child.type === type) return child;
    const nested = findBlock(child, type);
    if (nested) return nested;
  }
  return null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** blocks/ml-branding.liquid: which decoration methods apply to this product, and their sizes/prices. */
function brandingConfig(block: Block & { id: string }, product: Product): BrandingConfig | null {
  const bs: Settings = block.settings ?? {};
  const handles = new Set(allCollections().filter((c) => c.product_handles.includes(product.handle)).map((c) => c.handle));
  const inAny = (list: unknown) => Array.isArray(list) && list.some((h) => handles.has(String(h)));
  let canEmb = inAny(bs.embroidery_collections);
  let canStk = inAny(bs.sticker_collections);
  const excluded = inAny(bs.exclude_collections);
  // Hard goods (helmets, kits) can sit in clothing collections too; stickers win there
  if (canStk) canEmb = false;
  if (excluded) canEmb = canStk = false;
  // Tags override the collection rules
  if (product.tags.includes('branding-embroidery')) canEmb = true;
  if (product.tags.includes('branding-sticker')) canStk = true;
  if (product.tags.includes('no-branding')) canEmb = canStk = false;
  if (!canEmb && !canStk) return null;

  const cents = (p: string) => Math.round(parseFloat(p) * 100);
  const sizes = (handle: string | undefined, filter: (title: string) => boolean = () => true) =>
    (getProduct(handle ?? '')?.variants ?? []).filter((v) => filter(v.title)).map((v) => ({ id: v.id, title: v.title, price: cents(v.price) }));
  const logoHandle = bs.logo_product || 'embroidery-logo';
  const stickerSizes = sizes(bs.sticker_product || 'sticker');

  const first = product.variants.find((v) => v.available) ?? product.variants[0];
  const front = first?.featured_image?.src ?? product.images[0]?.src ?? '';
  const variantImages: Record<string, string> = {};
  for (const v of product.variants) if (v.featured_image) variantImages[v.id] = v.featured_image.src;

  const split = (s: string | undefined, d: string) => (s ?? d).split(',').map((p) => p.trim()).filter(Boolean);

  return {
    blockId: block.id,
    canEmb,
    canStk,
    front,
    back: product.images[1]?.src ?? null,
    variantImages,
    max: Number(bs.max_decorations ?? 6),
    notes: { Embroidery: bs.embroidery_note ?? '', 'UV DTF sticker': bs.sticker_note ?? '' },
    positions: {
      Embroidery: split(bs.embroidery_positions, 'Left chest, Right chest, Left arm, Right arm, Back'),
      'UV DTF sticker': split(bs.sticker_positions, 'Front, Back, Side'),
    },
    sizes: {
      Embroidery: {
        logo: sizes(logoHandle, (t) => !t.includes('Setup') && !t.includes('Plain Text')),
        setup: sizes(logoHandle, (t) => t.includes('Setup')),
        text: sizes(bs.text_product || 'embroidery-name-plain-text'),
      },
      'UV DTF sticker': { logo: stickerSizes, setup: [], text: stickerSizes },
    },
    teamNote: bs.team_note ?? '',
  };
}
