import { Fragment, type CSSProperties, type ReactNode } from 'react';
import type { Block, Product, ProductImage, Settings, Variant } from '@/lib/types';
import { hasPrice, imageUrl, money, PRICE_ON_REQUEST, priceText } from '@/lib/format';
import { iconHtml } from '@/components/collection/icons';
import { CardGallery, QuickAddAddButton, QuickAddChooseButton } from './ProductCard.client';
import { sizeLabel } from '@/lib/product-options';

// Shared product card: Horizon blocks/_product-card.liquid -> snippets/product-card.liquid with its
// child blocks (_product-card-gallery -> snippets/card-gallery.liquid, product-title, price, and the
// custom-liquid block that renders snippets/ml-card-meta.liquid + ml-card-price.liquid).
// Used by collection grids, search results, product rails and product lists.
//
// Server-safe (no hooks, no server-only imports), so it can be rendered from server and client
// components. Interactivity lives in ProductCard.client.tsx.
//
// Optional `card` is the template's `_product-card` block (settings + child blocks). Without it the
// card uses the collection template's configuration (square gallery, title, price, ml-card-meta).

type Style = CSSProperties & Record<`--${string}`, string | number | undefined>;

export type ProductCardProps = {
  product: Product;
  priority?: boolean;
  sizes?: string;
  /** The `_product-card` block from a JSON template (defaults to templates/collection.json's card). */
  card?: Block;
  /** Unique id for this card instance (Shopify's block id); used for the element ids. */
  cardId?: string;
  /** Section id, for the quick-add form ids. */
  sectionId?: string;
  /** First image loading: 'eager' in listing sections near the top of the page. */
  loading?: 'eager' | 'lazy';
};

/** templates/collection.json -> main -> product-card */
export const DEFAULT_CARD: Block = {
  type: '_product-card',
  settings: { product_card_gap: 6, border: 'none', border_width: 1, border_opacity: 100, border_radius: 0, 'padding-block-start': 0, 'padding-block-end': 0, 'padding-inline-start': 0, 'padding-inline-end': 0 },
  blocks: {
    'card-gallery': { type: '_product-card-gallery', settings: { image_ratio: 'square', border: 'none', border_width: 1, border_opacity: 100, border_radius: 0, 'padding-block-start': 0, 'padding-block-end': 0, 'padding-inline-start': 0, 'padding-inline-end': 0 } },
    product_title: {
      type: 'product-title',
      settings: { width: '100%', max_width: 'normal', alignment: 'left', type_preset: 'rte', font: 'var(--font-body--family)', font_size: '1rem', line_height: 'normal', letter_spacing: 'normal', case: 'none', wrap: 'pretty', background: false, 'padding-block-start': 4, 'padding-block-end': 0, 'padding-inline-start': 0, 'padding-inline-end': 0 },
    },
    price: {
      type: 'price',
      settings: { show_sale_price_first: true, type_preset: 'custom', width: '100%', alignment: 'left', font: 'var(--font-heading--family)', font_size: '1.125rem', line_height: 'normal', letter_spacing: 'normal', case: 'none', text_color: '#000000', 'padding-block-start': 0, 'padding-block-end': 0, 'padding-inline-start': 0, 'padding-inline-end': 0 },
    },
    meta_col: { type: 'custom-liquid', settings: { custom_liquid: "{% render 'ml-card-meta', p: closest.product %}" } },
  },
  block_order: ['card-gallery', 'product_title', 'price', 'meta_col'],
};

const SHOP_NAME = 'mr. loriku';
const IMAGE_WIDTHS = [240, 352, 832, 1200, 1600, 1920, 2560, 3840];
const DEFAULT_SIZES = '(min-width: 1740px) 16vw, (min-width: 1450px) 20vw, (min-width: 1160px) 25vw, (min-width: 870px) 33vw, (min-width: 750px) 50vw, 100vw';

// ---------- helpers ----------

const orderedBlocks = (b: Block) => {
  const blocks = b.blocks ?? {};
  return (b.block_order ?? Object.keys(blocks)).filter((id) => blocks[id] && !blocks[id].disabled).map((id) => ({ id, ...blocks[id] }));
};

/** Resolves the theme colour tokens the card settings use. */
const themeColor = (v: unknown) => (typeof v === 'string' && v.includes('color_palette.foreground') ? '#000000' : typeof v === 'string' && v.includes('color_palette.background') ? '#ffffff' : (v as string | undefined));

const hexRgb = (hex?: string) => {
  const m = hex?.match(/^#([0-9a-f]{6})$/i);
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

/** snippets/border-override.liquid */
function borderStyle(s: Settings): Style {
  return {
    '--border-width': `${s.border_width ?? 1}px`,
    '--border-style': s.border ?? 'none',
    '--border-color': `rgb(var(--color-border-rgb) / ${((s.border_opacity ?? 100) / 100).toFixed(1)})`,
    '--border-radius': `${s.border_radius ?? 0}px`,
  };
}

/** snippets/spacing-style.liquid (px values; cards never use more than 20px) */
function spacing(s: Settings): Style {
  const out: Style = {};
  for (const k of ['padding-block-start', 'padding-block-end', 'padding-inline-start', 'padding-inline-end']) {
    const n = Number(s[k] ?? 0);
    out[`--${k}`] = n > 20 ? `max(20px, calc(var(--spacing-scale) * ${n}px))` : `${n}px`;
  }
  return out;
}

/** snippets/typography-style.liquid for the 'custom' preset */
function typography(s: Settings): Style {
  if (s.type_preset !== 'custom') return {};
  const size = parseFloat(String(s.font_size ?? '')) || 0;
  const type = size > 4.5 ? 'display' : size > 3.5 ? 'heading' : 'body';
  const out: Style = {};
  if (s.font_size) out['--font-size'] = s.font_size;
  out['--font-weight'] = s.weight || String(s.font ?? '').replace('family', 'weight');
  out['--font-family'] = s.font;
  out['--text-transform'] = s.case;
  out['--text-wrap'] = s.wrap || 'pretty';
  out['--line-height'] = `var(--line-height--${type}-${s.line_height})`;
  out['--letter-spacing'] = `var(--letter-spacing--${type}-${s.letter_spacing})`;
  return out;
}

const ratioText = (r: number) => (Number.isInteger(r) ? r.toFixed(1) : String(Math.round(r * 1e4) / 1e4));

function selectedVariant(p: Product): Variant {
  return p.variants.find((v) => v.available && hasPrice(v.price)) ?? p.variants.find((v) => v.available) ?? p.variants[0];
}

const isAvailable = (p: Product) => p.variants.some((v) => v.available);
const priceMin = (p: Product) => Math.min(...p.variants.map((v) => parseFloat(v.price)).filter((n) => n > 0));
const compareMin = (p: Product) => {
  const c = p.variants.map((v) => parseFloat(v.compare_at_price ?? '')).filter((x) => x > 0);
  return c.length ? Math.min(...c) : 0;
};

// ---------- ml-card-meta ----------

// Specific names first, so "royal blue" matches royal before blue
const COLOUR_MAP: [string, string][] = 'lightblue:#9cc7e8,skyblue:#8ec5e8,royal:#2549b8,navy:#1f2a44,bottlegreen:#1e4d2b,forest:#1e4d2b,ranger:#4b5a3a,olive:#6b6b3a,lime:#a4d03c,green:#2e7d32,charcoal:#3a3a3c,black:#111111,white:#ffffff,grey:#8e8e93,gray:#8e8e93,silver:#c7c7cc,orange:#ff6a13,yellow:#e6e21e,red:#c62828,maroon:#6b1e2e,burgundy:#6b1e2e,pink:#e889a8,purple:#6a3d9a,blue:#1e5aa8,teal:#1f8a8a,khaki:#b8a47a,stone:#c9bfae,bone:#e3dac9,cream:#f1e8d4,beige:#d9cbb0,wheat:#c9a66b,sand:#d6c29a,tan:#c8a27a,cedar:#8a5a3c,brown:#6d4c41,chocolate:#4e342e'
  .split(',')
  .map((pair) => pair.split(':') as [string, string]);

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function dotBackground(value: string): string {
  const hexes = value
    .toLowerCase()
    .split('/')
    .slice(0, 2)
    .map((part) => {
      const key = part.replace(/[ .-]/g, '');
      return COLOUR_MAP.find(([k]) => key.includes(k))?.[1] ?? '#d1d1d6';
    });
  return hexes.length > 1 ? `linear-gradient(135deg, ${hexes[0]} 50%, ${hexes[1]} 50%)` : hexes[0];
}

function CardPrice({ p }: { p: Product }) {
  const v = selectedVariant(p);
  const price = parseFloat(v.price);
  const compare = parseFloat(v.compare_at_price ?? '0') || 0;
  if (!hasPrice(price)) {
    return (
      <div className="ml-price ml-price--request">
        <span className="ml-price__now">{PRICE_ON_REQUEST}</span>
      </div>
    );
  }
  if (compare > price) {
    const pct = Math.round(((compare - price) * 100) / compare);
    return (
      <div className="ml-price ml-price--sale">
        <span className="visually-hidden">Sale price</span>
        <span className="ml-price__now">{money(price)}</span>
        <span className="visually-hidden">Regular price</span>
        <s className="ml-price__was">{money(compare)}</s>
        {pct >= 1 && <span className="ml-price__save">Save {pct}%</span>}
      </div>
    );
  }
  return (
    <div className="ml-price">
      <span className="ml-price__now">{money(price)}</span>
    </div>
  );
}

function CardMeta({ p }: { p: Product }) {
  let sizeOpt: Product['options'][number] | undefined;
  let colourOpt: Product['options'][number] | undefined;
  for (const o of p.options) {
    const n = o.name.trim().toLowerCase();
    if (n.includes('size')) sizeOpt = o;
    else if (n.includes('colo')) colourOpt = o;
  }

  // No colour option: pick up a colour word from the title, e.g. "Men's Tradie Boot (Black)"
  let titleColour = '';
  let titleHex = '';
  if (!colourOpt) {
    const words = p.title.toLowerCase().replace(/[()\-,/]/g, ' ').split(' ');
    for (const w of words) {
      const hit = COLOUR_MAP.find(([k]) => k === w);
      if (hit) {
        titleColour = capitalize(w);
        titleHex = hit[1];
        break;
      }
    }
  }

  const vendor = p.vendor.trim();
  const v = selectedVariant(p);
  const sku = (v?.sku ?? '').trim() || (p.variants[0]?.sku ?? '').trim();
  // TODO(backend): the theme's badge uses inventory (In stock > 10, Low stock 1-10, Back order 0);
  // the catalogue export only has `available`, so tracked-but-empty variants show as In stock here.
  const stock = isAvailable(p) ? 'In stock' : 'Back order';
  const featured = p.images[0];

  const cTotal = colourOpt?.values.length ?? 0;
  const cLim = cTotal > 6 ? 5 : 6;
  // Sizes fit on one line: up to 5 chips, fewer when they're long ("5×5 cm"), the rest as "+N".
  // Cleaned labels (XXL → 2XL, OSFA → One size, 97R and 97S → 97), each once; values that aren't sizes stay as they are.
  const sizes = [...new Set((sizeOpt?.values ?? []).map((v) => sizeLabel(v) ?? v))];
  const sTotal = sizes.length;
  let sLim = 0;
  for (let chars = 0; sLim < Math.min(sTotal, 5); sLim++) {
    chars += Math.max(2, sizes[sLim].length) + 2;
    if (chars > 30) break;
  }
  if (sLim < sTotal && sLim === 5) sLim = 4;
  sLim = Math.max(1, sLim);

  return (
    <>
      {/* Vendor and SKU lines are always there (empty when the product has none), so price, sizes and stock
          sit at the same height on every card in a row. */}
      {vendor && vendor.toLowerCase() !== SHOP_NAME ? <p className="ml-vendor">{vendor}</p> : <p className="ml-vendor ml-line--empty" aria-hidden="true">&nbsp;</p>}
      {sku ? <p className="ml-sku">SKU: {sku}</p> : <p className="ml-sku ml-line--empty" aria-hidden="true">&nbsp;</p>}
      <CardPrice p={p} />
      <p className={`ml-stock ml-stock--${stock.toLowerCase().replace(/\s+/g, '-')}`}>{stock}</p>
      {/* Filled for signed-in business and reseller accounts only (components/layout/YourPrices.tsx) */}
      <p className="ml-yourprice" data-ml-your-price={p.id} hidden />
      <button
        type="button"
        className="ml-save"
        data-ml-save=""
        data-handle={p.handle}
        data-title={p.title}
        data-url={`/products/${p.handle}`}
        data-image={featured ? imageUrl(featured.src, 600) : ''}
        data-price={priceText(priceMin(p))}
        aria-pressed="false"
        aria-label="Add to favorites"
        dangerouslySetInnerHTML={iconHtml('heart')}
      />
      <div className="ml-card-meta">
        {colourOpt ? (
          <div className="ml-dots" aria-label={`Colours: ${colourOpt.values.join(', ')}`}>
            {colourOpt.values.slice(0, cLim).map((val) => (
              <span key={val} className="ml-dot" style={{ background: dotBackground(val) }} title={val} aria-hidden="true" />
            ))}
            {cTotal > cLim && (
              <span className="ml-dots__more" aria-hidden="true">
                +{cTotal - cLim}
              </span>
            )}
          </div>
        ) : titleHex ? (
          <div className="ml-dots" aria-label={`Colour: ${titleColour}`}>
            <span className="ml-dot" style={{ background: titleHex }} title={titleColour} aria-hidden="true" />
          </div>
        ) : (
          <div className="ml-dots" aria-hidden="true" />
        )}
        {sizeOpt ? (
          <div className="ml-chips" aria-label={`Sizes: ${sizes.join(', ')}`}>
            {sizes.slice(0, sLim).map((val) => (
              <span key={val} className="ml-chip" aria-hidden="true">
                {val}
              </span>
            ))}
            {sTotal > sLim && (
              <span className="ml-chip ml-chip--more" aria-hidden="true">
                +{sTotal - sLim}
              </span>
            )}
          </div>
        ) : (
          <div className="ml-chips">
            <span className="ml-chip">One size</span>
          </div>
        )}
      </div>
    </>
  );
}

// ---------- blocks ----------

function MediaImage({ image, alt, sizes, loading }: { image: ProductImage; alt: string; sizes: string; loading: 'eager' | 'lazy' }) {
  const ratio = image.width && image.height ? image.width / image.height : 1;
  const w = 3840;
  const h = Math.round(w / ratio);
  return (
    <div className="product-media" style={{ '--ratio': ratioText(ratio) } as Style} data-media-id={image.id}>
      <img
        src={imageUrl(image.src, 3840)}
        alt={image.alt || alt}
        srcSet={IMAGE_WIDTHS.map((x) => `${imageUrl(image.src, x)} ${x}w`).join(', ')}
        width={w}
        height={h}
        loading={loading}
        sizes={sizes}
        className="product-media__image"
        fetchPriority="auto"
        style={{ '--focal-point': '50.0% 50.0%' } as Style}
      />
    </div>
  );
}

function Gallery({ p, block, sizes, loading, sectionId, cardId }: { p: Product; block: Block & { id: string }; sizes: string; loading: 'eager' | 'lazy'; sectionId: string; cardId: string }) {
  const s = block.settings ?? {};
  const media = p.images;
  const featured = media[0];
  const ratio =
    s.image_ratio === 'landscape' ? '16 / 9' : s.image_ratio === 'portrait' ? '4 / 5' : s.image_ratio === 'adapt' && featured ? ratioText(featured.width / featured.height) : '1';
  const available = isAvailable(p);
  const onSale = compareMin(p) > priceMin(p);
  const hasBadges = !available || onSale;
  const href = `/products/${p.handle}`;
  const lazySizes = `auto, ${sizes}`;

  let gallery: ReactNode = null;
  if (media.length === 1) {
    gallery = (
      <div className="product-media-container media-fit product-media-container--image" style={{ '--product-media-fit': 'cover' } as Style}>
        <MediaImage image={featured} alt={p.title} sizes={loading === 'eager' ? sizes : lazySizes} loading={loading} />
      </div>
    );
  } else if (media.length > 1) {
    const variantImages = new Set(media.filter((m) => m.variant_ids.length > 0).map((m) => m.id));
    const generic = media.length - variantImages.size;
    const showArrows = media.length > 2 && generic > 0;
    let visible = 0;
    const slides: ReactNode[] = [];
    media.forEach((m, i) => {
      const isVariant = variantImages.has(m.id);
      const hidden = isVariant && i > 0;
      if (!hidden) visible++;
      if (!hidden && visible > 5) return;
      slides.push(
        <slideshow-slide
          key={m.id}
          aria-hidden={i === 0 ? 'false' : 'true'}
          style={{ '--slideshow-timeline': `--slide-${i}`, '--product-media-fit': 'cover', '--grid-template-rows': '50dvh 1fr', '--grid-template-rows-desktop': '70dvh 1fr' } as Style}
          className="product-media-container media-fit product-media-container--image"
          {...(isVariant ? { 'variant-image': '' } : {})}
          slide-id={String(m.id)}
          {...(hidden ? { hidden: true } : {})}
        >
          <MediaImage image={m} alt={p.title} sizes={i === 0 ? (loading === 'eager' ? sizes : lazySizes) : lazySizes} loading={i === 0 ? loading : 'lazy'} />
        </slideshow-slide>,
      );
    });
    gallery = (
      <slideshow-component
        style={{ '--slideshow-timeline': media.map((_, i) => `--slide-${i}`).join(', '), '--slide-min-height': 'auto', '--slide-min-height-desktop': 'auto' } as Style}
        initial-slide="0"
        infinite=""
        data-generic-media-size={generic}
      >
        <slideshow-container animate-arrows="">
          {showArrows && (
            <slideshow-arrows position="center">
              <button className="slideshow-control slideshow-control--previous slideshow-control--style-arrow button button-unstyled button-unstyled--transparent flip-x" aria-label="Previous slide">
                <span className="svg-wrapper icon-arrow" dangerouslySetInnerHTML={iconHtml('arrow')} />
              </button>
              <button className="slideshow-control slideshow-control--next slideshow-control--style-arrow button button-unstyled button-unstyled--transparent" aria-label="Next slide">
                <span className="svg-wrapper icon-arrow" dangerouslySetInnerHTML={iconHtml('arrow')} />
              </button>
            </slideshow-arrows>
          )}
          <slideshow-slides tabIndex={-1}>{slides}</slideshow-slides>
        </slideshow-container>
      </slideshow-component>
    );
  }

  // Quick add (snippets/quick-add.liquid): rendered for available products
  let quickAdd: ReactNode = null;
  if (available) {
    const v = selectedVariant(p);
    const single = p.variants.length === 1;
    const variantImage = v.featured_image ?? featured;
    quickAdd = (
      <quick-add-component
        className="quick-add custom-color-quick-add"
        data-product-title={p.title}
        data-product-id={p.id}
        data-quick-add-button={single ? 'add' : 'choose'}
        data-product-options-count={p.options.length}
        data-uses-selling-plans="false"
        data-renders-both-buttons=""
      >
        {single ? (
          <product-form-component data-section-id={sectionId} data-product-id={p.id} className="quick-add__product-form-component">
            <div className="visually-hidden" aria-live="assertive" role="status" aria-atomic="true" />
            <form method="post" action="/cart/add" id={`QuickAdd-ProductForm-${p.id}-${cardId}`} className="shopify-product-form" noValidate data-type="add-to-cart-form">
              <input type="hidden" name="id" value={v.id} />
              <input type="hidden" name="quantity" value="1" />
              <add-to-cart-component data-product-variant-media={variantImage ? imageUrl(variantImage.src, 100) : ''} data-add-to-cart-animation="true">
                <QuickAddAddButton
                  line={{
                    variantId: v.id,
                    productHandle: p.handle,
                    productTitle: p.title,
                    variantTitle: v.title === 'Default Title' ? null : v.title,
                    sku: v.sku,
                    price: parseFloat(v.price),
                    compareAtPrice: v.compare_at_price ? parseFloat(v.compare_at_price) : null,
                    image: variantImage?.src ?? null,
                  }}
                >
                  <span aria-hidden="true" className="svg-wrapper add-to-cart-icon" dangerouslySetInnerHTML={iconHtml('add-to-cart')} />
                  Add
                  <span className="add-to-cart__added">
                    <span className="svg-wrapper add-to-cart__added-icon" dangerouslySetInnerHTML={iconHtml('checkmark')} />
                  </span>
                </QuickAddAddButton>
              </add-to-cart-component>
            </form>
          </product-form-component>
        ) : (
          <QuickAddChooseButton href={href}>
            <span aria-hidden="true" className="svg-wrapper add-to-cart-icon" dangerouslySetInnerHTML={iconHtml('add-to-cart')} />
            Choose
          </QuickAddChooseButton>
        )}
      </quick-add-component>
    );
  }

  return (
    <CardGallery
      className={`card-gallery card-gallery-${cardId} spacing-style border-style${hasBadges ? ' card-gallery--badge-top-right' : ''}`}
      style={{ ...borderStyle(s), ...spacing(s), '--gallery-aspect-ratio': ratio } as Style}
      productId={p.id}
      imageRatio={s.image_ratio ?? 'square'}
      hoverPreview={media.length > 1}
    >
      {media.length > 0 ? (
        <a className="contents" href={href} aria-label={p.title}>
          {gallery}
        </a>
      ) : (
        <div className="product-card-gallery__title-placeholder">
          <a className="contents" href={href}>
            <span className="title-text">{p.title}</span>
          </a>
        </div>
      )}
      {hasBadges && (
        <div
          className="product-badges product-badges--top-right"
          style={{ '--badge-border-radius': '100px', '--badge-font-family': 'var(--font-body--family)', '--badge-font-weight': 'var(--font-body--weight)', '--badge-text-transform': 'none' } as Style}
        >
          <div className={`product-badges__badge product-badges__badge--rectangle ${!available ? 'color-custom-badge-sold-out' : 'color-custom-badge-sale'}`}>
            {!available ? 'Sold out' : 'Sale'}
          </div>
        </div>
      )}
      {quickAdd}
    </CardGallery>
  );
}

function Title({ p, block, cardId }: { p: Product; block: Block & { id: string }; cardId: string }) {
  const s = block.settings ?? {};
  const isRte = s.type_preset === 'rte' || s.type_preset === 'paragraph';
  const classes = ['spacing-style', 'text-block', `text-block--${cardId}__${block.id}`, s.type_preset];
  if (s.width === '100%') classes.push(`text-block--align-${s.alignment}`);
  if (s.background) classes.push('text-block--background');
  if (isRte) classes.push('rte');
  const style: Style = {
    '--padding-block-start': `${s['padding-block-start'] ?? 0}px`,
    '--padding-block-end': `${s['padding-block-end'] ?? 0}px`,
    '--padding-inline-start': `${s['padding-inline-start'] ?? 0}px`,
    '--padding-inline-end': `${s['padding-inline-end'] ?? 0}px`,
    '--width': s.width,
    '--max-width': `var(--max-width--body-${s.max_width ?? 'normal'})`,
  };
  if (s.width === '100%') style['--text-align'] = s.alignment;
  return (
    <a className="contents user-select-text" href={`/products/${p.handle}`}>
      <div className={classes.filter(Boolean).join(' ')} style={style}>
        <p role="heading" aria-level={3}>
          {p.title}
        </p>
      </div>
    </a>
  );
}

function Price({ p, block, cardId }: { p: Product; block: Block & { id: string }; cardId: string }) {
  const s = block.settings ?? {};
  const isRte = s.type_preset === 'rte' || s.type_preset === 'paragraph';
  const classes: string[] = [];
  if (s.width === '100%') {
    classes.push(`text-block--align-${s.alignment}`);
    if (s.max_width === 'none') classes.push('text-block--full-width');
  }
  if (s.type_preset === 'custom') {
    classes.push('custom-typography');
    if (s.font_size !== '') classes.push('custom-font-size');
    if (s.color !== '') classes.push('custom-color');
  }
  if (s.background) classes.push('text-block--background');
  if (isRte) classes.push('rte');
  const color = themeColor(s.text_color);
  const style: Style = { ...typography(s), ...spacing(s), '--width': s.width };
  if (color) {
    style['--color'] = color;
    style['--color-rgb'] = hexRgb(color);
  }
  const v = selectedVariant(p);
  const price = parseFloat(v.price);
  const compare = parseFloat(v.compare_at_price ?? '0') || 0;
  return (
    <product-price
      className={`text-block ${classes.join(' ')} text-${s.alignment ?? 'left'} ${s.type_preset || 'paragraph'} spacing-style`}
      data-block-id={`${cardId}__${block.id}`}
      data-product-id={p.id}
      style={style}
    >
      <div>
        {price > 0 && compare > price ? (
          s.show_sale_price_first !== false ? (
            <>
              <span className="price-item__group price">
                <span className="visually-hidden">Sale price&nbsp;</span>
                {money(price)}
              </span>
              <span className="price-item__group price-item--regular compare-at-price">
                <span className="visually-hidden">Regular price&nbsp;</span>
                {money(compare)}
              </span>
            </>
          ) : (
            <>
              <span className="price-item__group price-item--regular compare-at-price">
                <span className="visually-hidden">Regular price&nbsp;</span>
                {money(compare)}
              </span>
              <span className="price-item__group price">
                <span className="visually-hidden">Sale price&nbsp;</span>
                {money(price)}
              </span>
            </>
          )
        ) : (
          <span className="price">{priceText(price)}</span>
        )}
      </div>
    </product-price>
  );
}

// ---------- card ----------

export function ProductCard({ product: p, priority, sizes, card = DEFAULT_CARD, cardId, sectionId = '', loading }: ProductCardProps) {
  const s = card.settings ?? {};
  const id = cardId ?? `product-card-${p.id}`;
  const available = isAvailable(p);
  const v = selectedVariant(p);
  const featuredForTransition = v?.featured_image ?? p.images[0];
  const firstLoading = loading ?? (priority ? 'eager' : 'lazy');

  return (
    <product-card
      className="product-card size-style"
      style={{ '--size-style-width': '', '--size-style-height': '' } as Style}
      data-product-id={p.id}
      id={`product-card-${id}`}
      data-product-transition="true"
      data-featured-media-url={featuredForTransition ? imageUrl(featuredForTransition.src, 500) : ''}
    >
      <a href={`/products/${p.handle}`} className="product-card__link" aria-label={p.title} />
      <div
        className="product-card__content layout-panel-flex layout-panel-flex--column product-grid__card spacing-style border-style gap-style"
        style={
          {
            ...borderStyle(s),
            '--flex-direction': 'column',
            '--flex-wrap': 'nowrap',
            '--flex-wrap-mobile': 'wrap',
            ...spacing(s),
            '--product-card-gap': `${s.product_card_gap ?? 6}px`,
            '--quick-add-display': available ? 'flex' : 'none',
            '--quick-add-mobile-display': available ? 'flex' : 'none',
            '--quick-add-mobile-opacity': available ? 1 : 0,
          } as Style
        }
      >
        {orderedBlocks(card).map((b) => {
          switch (b.type) {
            case '_product-card-gallery':
              return (
                <Fragment key={b.id}>
                  <Gallery p={p} block={b} sizes={sizes ?? DEFAULT_SIZES} loading={firstLoading} sectionId={sectionId} cardId={id} />
                  <h3 className="product-grid-view-zoom-out--details">{p.title}</h3>
                </Fragment>
              );
            case 'product-title':
              return <Title key={b.id} p={p} block={b} cardId={id} />;
            case 'price':
              return <Price key={b.id} p={p} block={b} cardId={id} />;
            case 'custom-liquid':
              return String(b.settings?.custom_liquid ?? '').includes('ml-card-meta') ? (
                <div key={b.id}>
                  <CardMeta p={p} />
                </div>
              ) : null;
            default:
              // swatches: hidden on cards by ml-card-meta's CSS (dots replace them)
              return null;
          }
        })}
      </div>
    </product-card>
  );
}
