'use client';

import { isLight, swatchBackground } from '@/lib/color-swatch';
import { isOwnBrand, vendorLogo } from '@/lib/brand-logos';
import type { SizeGuide } from '@/lib/size-guide';
import { SizeGuideLink } from '@/components/product/SizeGuide.client';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, Fragment } from 'react';
import { useCart, type CartLine } from '@/lib/cart';
import { hasPrice, imageUrl, money, PRICE_ON_REQUEST, priceText, srcSet } from '@/lib/format';
import type { Product, ProductImage, Settings, Variant } from '@/lib/types';
import { MlBranding, type BrandingProperties } from './ml-branding.client';
import {
  AddedBurst,
  ContrastOverride,
  IconAddToCart,
  IconClose,
  IconError,
  QuantitySelector,
  TextBlock,
  cssVars,
  gapStyle,
  resolveColor,
  spacingStyle,
} from './product-shared';

export type DetailBlock = { id: string; type: string; settings: Settings; blocks: DetailBlock[] };

export type BrandingSize = { id: number; title: string; price: number };
export type BrandingConfig = {
  blockId: string;
  canEmb: boolean;
  canStk: boolean;
  front: string;
  back: string | null;
  variantImages: Record<string, string>;
  max: number;
  notes: Record<string, string>;
  positions: Record<string, string[]>;
  sizes: Record<string, { logo: BrandingSize[]; setup: BrandingSize[]; text: BrandingSize[] }>;
  teamNote: string;
};

/** A cart line plus the branding choices (line item properties). lib/cart stores the object as-is. */
export type CartLineInput = Omit<CartLine, 'quantity' | 'key'> & { properties?: BrandingProperties };

type Props = {
  sectionId: string;
  product: Product;
  initialVariantId: number | null;
  settings: Settings;
  gallery: Settings;
  detailsSettings: Settings;
  details: DetailBlock[];
  texts: Record<string, string>;
  branding: BrandingConfig | null;
  hasDisclosures: boolean;
  sizeGuide?: SizeGuide | null;
  waHref?: string;
};

const MEDIA_SIZES = '(min-width: 95rem) calc((65rem) / 2 - 2px), (min-width: 750px) calc((100vw - 25rem) / 2 - 40px - 12px - 2px), 100vw';
const MEDIA_WIDTHS = [240, 352, 832, 1200, 1600, 1920, 2560, 3840];

// "Color", "Colour", "Lens color": shown as round swatches
const isColorOption = (name: string) => /(^|\s)colou?rs?$/i.test(name.trim());
const isDefaultOnly = (p: Product) => p.variants.length === 1 && p.variants[0].title === 'Default Title';
const optionValues = (v: Variant) => [v.option1, v.option2, v.option3].slice(0, 3);
const ratioOf = (img: ProductImage) => (img.width && img.height ? img.width / img.height : 1);

/** Liquid's selected_or_first_available_variant */
const QUOTE_URL = '/pages/request-for-quote';

function firstAvailable(p: Product): Variant {
  return p.variants.find((v) => v.available && hasPrice(v.price)) ?? p.variants.find((v) => v.available) ?? p.variants[0];
}

/** product-media-gallery-content.liquid: media order (cover first until a variant is chosen, hide other variants' photos). */
function sortMedia(p: Product, variant: Variant | null, hasSelected: boolean, hideVariants: boolean): ProductImage[] {
  const images = p.images;
  const variantSrcs = new Set(images.filter((i) => i.variant_ids?.length).map((i) => i.src));
  const selectedMedia = variant?.featured_image ? images.find((i) => i.id === variant.featured_image!.id) ?? null : null;
  const cover = images[0];
  if (!hasSelected && cover) {
    const out = [cover];
    if (selectedMedia && selectedMedia.id !== cover.id) out.push(selectedMedia);
    for (const m of images) {
      if (m.id === cover.id || m.id === selectedMedia?.id) continue;
      if (hideVariants && variantSrcs.has(m.src)) continue;
      out.push(m);
    }
    return out;
  }
  if (selectedMedia) {
    const out = [selectedMedia];
    for (const m of images) {
      if (hideVariants && variantSrcs.has(m.src)) continue;
      if (m.id !== selectedMedia.id) out.push(m);
    }
    return out;
  }
  return images;
}

export function ProductInformationClient(props: Props) {
  const { sectionId, product, settings, gallery, detailsSettings, details, texts, branding } = props;
  const cart = useCart();
  const defaultOnly = isDefaultOnly(product);
  const optionCount = product.options.length;

  const [hasSelected, setHasSelected] = useState(props.initialVariantId !== null);
  const [selectedOptions, setSelectedOptions] = useState<(string | null)[]>(() => {
    const v = product.variants.find((x) => x.id === props.initialVariantId) ?? firstAvailable(product);
    return optionValues(v);
  });
  const variant = useMemo<Variant | null>(
    () => product.variants.find((v) => optionValues(v).every((val, i) => i >= optionCount || val === selectedOptions[i])) ?? null,
    [product, selectedOptions, optionCount],
  );

  const [quantity, setQuantity] = useState('1');
  const [added, setAdded] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [brandingProps, setBrandingProps] = useState<BrandingProperties | null>(null);
  const [liveText, setLiveText] = useState('');
  const buyButtonsRef = useRef<HTMLSpanElement>(null);
  const addedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const formId = `BuyButtons-ProductForm-${sectionId}`;
  const media = useMemo(() => sortMedia(product, variant, hasSelected, !!gallery.hide_variants), [product, variant, hasSelected, gallery.hide_variants]);
  const imageToShow = variant?.featured_image ?? product.images[0] ?? null;

  // Variant changes update the URL like Horizon's variant picker (?variant=<id>)
  const selectValue = (index: number, value: string) => {
    const next = [...selectedOptions];
    next[index] = value;
    // When the exact combination doesn't exist, pick the closest variant that has the chosen value
    const exact = product.variants.find((v) => optionValues(v).every((val, i) => i >= optionCount || val === next[i]));
    let chosen = exact;
    if (!chosen) {
      const candidates = product.variants.filter((v) => optionValues(v)[index] === value);
      chosen = candidates.find((v) => v.available) ?? candidates[0];
    }
    const values = chosen ? optionValues(chosen) : next;
    setSelectedOptions(values);
    setHasSelected(true);
    if (chosen) {
      const url = new URL(window.location.href);
      url.searchParams.set('variant', String(chosen.id));
      window.history.replaceState(window.history.state, '', url.toString());
    }
  };

  const addToCart = useCallback(() => {
    if (!variant || !variant.available || !hasPrice(variant.price)) return;
    const qty = Math.max(1, parseInt(quantity, 10) || 1);
    const line: CartLineInput = {
      variantId: variant.id,
      productHandle: product.handle,
      productTitle: product.title,
      variantTitle: variant.title === 'Default Title' ? null : variant.title,
      sku: variant.sku,
      price: parseFloat(variant.price),
      compareAtPrice: variant.compare_at_price ? parseFloat(variant.compare_at_price) : null,
      image: (variant.featured_image ?? product.images[0])?.src ?? null,
      ...(brandingProps ? { properties: brandingProps } : {}),
    };
    cart.add(line, qty);
    setLiveText('Added');
    setAdded(true);
    if (addedTimer.current) clearTimeout(addedTimer.current);
    addedTimer.current = setTimeout(() => setAdded(false), 1800);
    cart.open();
  }, [variant, quantity, product, brandingProps, cart]);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    addToCart();
  };

  // Sticky add-to-cart bar: show once the buy buttons scroll above the viewport, hide near the footer
  useEffect(() => {
    if (!settings.enable_sticky_add_to_cart) return;
    const target = buyButtonsRef.current;
    if (!target) return;
    let hiddenByBottom = false;
    let isStuck = false;
    const set = (v: boolean) => {
      isStuck = v;
      setStuck(v);
    };
    const above = () => {
      const r = target.getBoundingClientRect();
      return r.bottom < 0 || r.top < 0;
    };
    const buyObserver = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      if (!entry.isIntersecting && !isStuck) {
        if (above()) set(true);
      } else if (entry.isIntersecting && isStuck) {
        hiddenByBottom = false;
        set(false);
      }
    });
    const footer = document.querySelector('footer');
    const footerObserver = footer
      ? new IntersectionObserver(
          ([entry]) => {
            if (!entry) return;
            if (entry.isIntersecting && isStuck) {
              hiddenByBottom = true;
              set(false);
            } else if (!entry.isIntersecting && hiddenByBottom && above()) {
              hiddenByBottom = false;
              set(true);
            }
          },
          { rootMargin: '200px 0px 0px 0px' },
        )
      : null;
    buyObserver.observe(target);
    if (footer) footerObserver?.observe(footer);
    return () => {
      buyObserver.disconnect();
      footerObserver?.disconnect();
    };
  }, [settings.enable_sticky_add_to_cart]);

  useEffect(() => () => void (addedTimer.current && clearTimeout(addedTimer.current)), []);

  // A $0 price means the price isn't set yet: no add to cart, a quote link instead (lib/format.ts hasPrice).
  const onRequest = !!variant && !hasPrice(variant.price);
  const available = !!variant?.available && !onRequest;
  const buttonText = available ? 'Add to cart' : onRequest ? PRICE_ON_REQUEST : variant ? 'Sold out' : 'Unavailable';
  const hasMedia = product.images.length > 0;
  const mediaLeft = settings.desktop_media_position !== 'right';
  const gridClass = [
    'product-information__grid',
    !hasMedia ? 'product-information--media-none' : mediaLeft ? 'product-information--media-left' : 'product-information--media-right',
    settings.equal_columns && 'product-information__grid--half',
    settings.equal_columns && settings.limit_details_width && 'product-information__grid--limit-details',
  ]
    .filter(Boolean)
    .join(' ');
  const contentWidth = settings.content_width === 'content-full-width' ? 'full-width' : 'page-width';
  const custom = !!settings.background_color;
  const colorClass = custom ? ` color-custom-${sectionId}` : '';

  const ctx: DetailsCtx = {
    sectionId,
    product,
    variant,
    selectedOptions,
    selectValue,
    texts,
    formId,
    onSubmit,
    quantity,
    setQuantity,
    available,
    onRequest,
    buttonText,
    added,
    buyButtonsRef,
    branding,
    setBrandingProps,
    liveText,
    defaultOnly,
    sizeGuide: props.sizeGuide ?? null,
    waHref: props.waHref ?? '',
  };

  const mediaGallery = <MediaGallery key={media.map((m) => m.id).join('-')} sectionId={sectionId} product={product} media={media} s={gallery} />;

  return (
    <>
      {settings.enable_sticky_add_to_cart ? (
        <sticky-add-to-cart
          className="sticky-add-to-cart"
          data-variant-available={String(available)}
          data-product-id={product.id}
          data-current-variant-id={variant?.id}
          data-initial-quantity="1"
          data-default-variant-title="Default Title"
        >
          <div className="sticky-add-to-cart__bar color-custom-popover" data-stuck={String(stuck)} role="region" aria-label="Quick add to cart bar">
            {imageToShow && (
              <div className="sticky-add-to-cart__image">
                <img
                  src={imageUrl(imageToShow.src, 120)}
                  alt={imageToShow.alt || product.title}
                  width={120}
                  height={120}
                  loading="lazy"
                  className="sticky-add-to-cart__image-img"
                  data-testid="sticky-product-image"
                />
              </div>
            )}
            <div
              className="sticky-add-to-cart__info"
              data-has-image={String(!!imageToShow)}
              data-singleton={String(defaultOnly)}
              data-single-option={String(!defaultOnly && product.options.length === 1)}
            >
              <p className="sticky-add-to-cart__title" data-testid="sticky-product-title">
                {product.title}
              </p>
              <div className="sticky-add-to-cart__variant" data-testid="sticky-variant-title" style={defaultOnly ? { display: 'none' } : undefined}>
                {!defaultOnly && variant ? variant.title : null}
              </div>
            </div>
            <div className="sticky-add-to-cart__price" data-testid="sticky-price-display">
              <PriceMarkup variant={variant} product={product} saleFirst />
            </div>
            {onRequest ? (
              <a className="sticky-add-to-cart__button add-to-cart-button button" href={QUOTE_URL}>
                <span className="add-to-cart-text">
                  <span className="add-to-cart-text__content">
                    <span>Request a quote</span>
                  </span>
                </span>
              </a>
            ) : (
            <button
              type="button"
              className="sticky-add-to-cart__button add-to-cart-button button"
              onClick={addToCart}
              disabled={!available}
              data-added={added ? 'true' : undefined}
            >
              <span className="add-to-cart-text">
                {available && (
                  <span className="svg-wrapper">
                    <IconAddToCart />
                  </span>
                )}
                <span className="add-to-cart-text__content">
                  <span>{buttonText}</span>
                  <span style={{ display: 'none' }}>
                    {' ('}
                    <span>1</span>
                    {')'}
                  </span>
                </span>
              </span>
              <AddedBurst />
            </button>
            )}
          </div>
        </sticky-add-to-cart>
      ) : null}

      {custom && <ContrastOverride id={sectionId} />}
      <div className={`section-background${colorClass}`} />
      <div
        className={`product-information section section--${contentWidth} spacing-style${colorClass} relative`}
        style={cssVars(`${spacingStyle(settings)} --gap: ${settings.gap ?? 0}px;`)}
        data-testid="product-information"
      >
        {mediaLeft && hasMedia && (
          <a className="skip-to-content-link button-secondary" href={`#ProductInformation-${sectionId}`}>
            Skip to product information
          </a>
        )}
        <product-component className={gridClass} data-product-grid-content="">
          {mediaLeft && hasMedia && (
            <div className="product-information__media" data-testid="product-information-media">
              {mediaGallery}
            </div>
          )}
          <ProductDetails ctx={ctx} s={detailsSettings} blocks={details} />
          {!mediaLeft && hasMedia && (
            <div className="product-information__media" data-testid="product-information-media">
              {mediaGallery}
            </div>
          )}
        </product-component>
        {props.hasDisclosures && (
          // blocks/disclosures.liquid: product disclosure metafields aren't in the catalogue export, so it renders empty
          <div className="disclosures__container" />
        )}
      </div>
    </>
  );
}

// ---------- Price (snippets/price.liquid) ----------

function PriceMarkup({ variant, product, saleFirst }: { variant: Variant | null; product: Product; saleFirst: boolean }) {
  const v = variant ?? firstAvailable(product);
  const price = parseFloat(v.price);
  const compare = v.compare_at_price ? parseFloat(v.compare_at_price) : 0;
  if (price > 0 && compare > price) {
    const sale = (
      <span className="price-item__group price ml-pdp-sale" key="sale">
        <span className="visually-hidden">Sale price&nbsp;</span>
        {money(price)}
      </span>
    );
    const regular = (
      <span className="price-item__group price-item--regular compare-at-price" key="regular">
        <span className="visually-hidden">Regular price&nbsp;</span>
        {money(compare)}
      </span>
    );
    return <div className="ml-pdp-price--sale">{saleFirst ? [sale, regular] : [regular, sale]}</div>;
  }
  return (
    <div>
      <span className="price">{priceText(price)}</span>
    </div>
  );
}

// ---------- Media gallery (blocks/_product-media-gallery.liquid) ----------

function ProductMedia({ img, alt, first, sizes = MEDIA_SIZES, lazy }: { img: ProductImage; alt: string; first: boolean; sizes?: string; lazy?: boolean }) {
  const ratio = ratioOf(img);
  return (
    <div className="product-media" style={{ '--ratio': ratio } as CSSProperties} data-media-id={img.id}>
      <img
        src={imageUrl(img.src, 3840)}
        alt={img.alt || alt}
        srcSet={srcSet(img.src, MEDIA_WIDTHS)}
        width={img.width}
        height={img.height}
        sizes={sizes}
        className="product-media__image"
        {...({ data_max_resolution: imageUrl(img.src, 3840) } as Record<string, string>)}
        fetchPriority={first && !lazy ? 'high' : 'auto'}
        loading={first && !lazy ? undefined : 'lazy'}
        style={{ '--focal-point': '50.0% 50.0%' } as CSSProperties}
      />
    </div>
  );
}

function MediaGallery({ sectionId, product, media, s }: { sectionId: string; product: Product; media: ProductImage[]; s: Settings }) {
  const presentation = s.media_presentation || 'grid';
  const adapt = (s.aspect_ratio || 'adapt') === 'adapt';
  const fit = !adapt ? 'cover' : s.constrain_to_viewport ? s.media_fit || 'cover' : 'contain';
  const containerClass = `product-media-container${s.constrain_to_viewport ? ' constrain-height' : ''} media-fit-${fit}`;
  const zoom = !!s.zoom;
  const dialogId = `zoom-dialog-${sectionId}__media-gallery`;

  let tallest = 0;
  if (adapt) {
    let lowest = 50;
    media.forEach((m, i) => {
      if (ratioOf(m) < lowest) {
        lowest = ratioOf(m);
        tallest = i;
      }
    });
  }

  // Mobile slideshow controls: desktop and mobile styles differ, so only the mobile ones render (dots or counter)
  const desktopStyle = s.slideshow_controls_style || 'dots';
  const mobileStyle = s.slideshow_mobile_controls_style || 'dots';
  const renderDesktopControls = presentation === 'carousel' || desktopStyle === mobileStyle;
  const renderMobileControls = desktopStyle !== mobileStyle && mobileStyle !== 'hint';

  const scroller = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const zoomList = useRef<HTMLUListElement>(null);
  const thumbs = useRef<HTMLElement>(null);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [closing, setClosing] = useState(false);

  const onSlidesScroll = () => {
    const el = scroller.current;
    if (!el || !el.clientWidth) return;
    setCurrent(Math.round(el.scrollLeft / el.clientWidth));
  };
  const goTo = (i: number) => {
    const el = scroller.current;
    const slide = el?.children[i] as HTMLElement | undefined;
    if (el && slide) el.scrollTo({ left: slide.offsetLeft - el.offsetLeft, behavior: 'smooth' });
  };

  const scrollZoomTo = (i: number, behavior: ScrollBehavior) => {
    setZoomIndex(i);
    (zoomList.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior });
    (thumbs.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ behavior, block: 'nearest', inline: 'center' });
  };
  const openZoom = (i: number) => {
    const d = dialogRef.current;
    if (!d) return;
    d.showModal();
    scrollZoomTo(i, 'instant');
  };
  const closeZoom = () => {
    setClosing(true);
    setTimeout(() => {
      dialogRef.current?.close();
      setClosing(false);
    }, 200);
  };
  const onZoomScroll = () => {
    const items = Array.from(zoomList.current?.children ?? []) as HTMLElement[];
    let best = 0;
    let bestArea = -1;
    items.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const visible = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
      if (visible > bestArea) {
        bestArea = visible;
        best = i;
      }
    });
    setZoomIndex(best);
  };

  const galleryClass = [
    'spacing-style sticky-content',
    presentation === 'grid' && `media-gallery--${s.media_columns || 'one'}-column`,
    presentation === 'grid' && s.media_columns === 'two' && s.large_first_image && 'media-gallery--large-first-image',
    `media-gallery--${presentation}`,
    mobileStyle === 'hint' && 'media-gallery--hint',
    s.extend_media && 'media-gallery--extend',
  ]
    .filter(Boolean)
    .join(' ');

  const css = buildGalleryCss(s, fit, adapt);

  const controls = (cls: string | undefined, style: string) =>
    media.length > 1 ? (
      <slideshow-controls
        pagination-position="center"
        scroll-mode="horizontal"
        controls-on-media=""
        className={cls}
        style={{ '--thumbnail-radius': `${s.thumbnail_radius ?? 0}px` } as CSSProperties}
      >
        {style === 'counter' ? (
          <div className="slideshow-controls__counter">
            <span className="slideshow-controls__counter-current">{current + 1}</span>
            <span className="slideshow-controls__counter-separator">/</span>
            <span className="slideshow-controls__counter-total">{media.length}</span>
          </div>
        ) : (
          <ol className="slideshow-controls__dots">
            {media.map((m, i) => (
              <li key={m.id}>
                <button
                  className="slideshow-control button button-unstyled"
                  style={{ animationTimeline: `--slide-${i}` } as CSSProperties}
                  aria-label={`Slide ${i + 1} of ${media.length}`}
                  aria-selected={i === current ? 'true' : undefined}
                  onClick={() => goTo(i)}
                  type="button"
                >
                  {i + 1}
                </button>
              </li>
            ))}
          </ol>
        )}
      </slideshow-controls>
    ) : null;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <media-gallery
        className={galleryClass}
        style={cssVars(
          `${spacingStyle(s)} --thumbnail-width: ${s.thumbnail_width ?? 64}px; --media-radius: ${s.media_radius ?? 0}px;${
            String(s.icons_style ?? '').includes('large') ? ' --slideshow-icon-padding: 0px;' : ''
          }--image-gap: ${s.image_gap ?? 0}px;${adapt ? '' : ` --gallery-aspect-ratio: ${s.aspect_ratio};`}`,
        )}
        data-presentation={presentation}
      >
        <slideshow-component
          className={media.length <= 1 ? 'product-media-gallery__slideshow--single-media slideshow--single-media' : undefined}
          style={cssVars(`--slideshow-timeline: ${media.map((_, i) => `--slide-${i}`).join(', ')};--slide-min-height: auto;--slide-min-height-desktop: auto;`)}
          initial-slide="0"
          infinite=""
          // Horizon's slideshow JS sets in-viewport; its CSS only lets the slides scroll when it's present
          in-viewport=""
        >
          <slideshow-container animate-arrows={presentation === 'carousel' ? undefined : ''}>
            <slideshow-slides tabIndex={-1} ref={scroller} onScroll={onSlidesScroll}>
              {media.map((m, i) => (
                <slideshow-slide
                  key={m.id}
                  aria-hidden={i !== current}
                  style={cssVars(
                    `--slideshow-timeline: --slide-${i}; --product-media-fit: ${fit}; --grid-template-rows: 50dvh 1fr; --grid-template-rows-desktop: 70dvh 1fr;${
                      adapt ? ` --media-preview-ratio: ${ratioOf(m)};` : ''
                    }`,
                  )}
                  className={`${containerClass} product-media-container--image${zoom ? ' product-media-container--zoomable' : ''}${
                    adapt && i === tallest ? ' product-media-container--tallest' : ''
                  }`}
                  onClick={zoom ? () => openZoom(i) : undefined}
                  data-view-transition-type={i === 0 ? 'product-image-transition' : undefined}
                >
                  <ProductMedia img={m} alt={product.title} first={i === 0} />
                </slideshow-slide>
              ))}
            </slideshow-slides>
          </slideshow-container>
          {renderDesktopControls && controls(renderMobileControls ? 'mobile:hidden' : undefined, desktopStyle)}
          {renderMobileControls && controls('desktop:hidden media-gallery__mobile-controls', mobileStyle)}
        </slideshow-component>

        {presentation === 'grid' && (
          <ul className="media-gallery__grid list-unstyled" data-testid="media-gallery-grid">
            {media.map((m, i) => (
              <li
                key={m.id}
                className={`${containerClass} product-media-container--image ${adapt ? '' : 'product-media-container--force-aspect'}`}
                style={cssVars(`${adapt ? ` --media-preview-ratio: ${ratioOf(m)};` : ''} --media-radius: ${s.media_radius ?? 0}px;`)}
                data-view-transition-type={i === 0 ? 'product-image-transition' : undefined}
                data-focal-point="50.0% 50.0%"
              >
                {zoom && (
                  <button type="button" className="button button-unstyled product-media-container__zoom-button" aria-label={`Zoom media ${i + 1}`} onClick={() => openZoom(i)} />
                )}
                <ProductMedia img={m} alt={product.title} first={i === 0} />
              </li>
            ))}
          </ul>
        )}

        {zoom && (
          <zoom-dialog id={dialogId}>
            <dialog
              className={`dialog-zoomed-gallery__dialog${closing ? ' dialog--closed' : ''}`}
              ref={dialogRef}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closeZoom();
                }
              }}
              onScroll={onZoomScroll}
              scroll-lock=""
            >
              <button type="button" className="button button-unstyled close-button dialog-zoomed-gallery__close-button" aria-label="Close" onClick={closeZoom}>
                <span className="visually-hidden">Close</span>
                <IconClose />
              </button>
              <div className="dialog-thumbnails-list-container">
                <scroll-hint className="dialog-thumbnails-list list-unstyled" ref={thumbs}>
                  {media.length > 1 &&
                    media.map((m, i) => (
                      <button
                        key={m.id}
                        type="button"
                        className="button button-unstyled dialog-thumbnails-list__thumbnail"
                        aria-label={`Scroll to ${m.alt || product.title}`}
                        onClick={() => scrollZoomTo(i, 'smooth')}
                        style={cssVars(`--aspect-ratio: ${adapt ? ratioOf(m) : s.aspect_ratio}; --gallery-aspect-ratio: ${adapt ? ratioOf(m) : s.aspect_ratio};`)}
                        aria-selected={String(i === zoomIndex) as 'true' | 'false'}
                      >
                        <img
                          src={imageUrl(m.src, 1024)}
                          alt={m.alt || product.title}
                          srcSet={srcSet(m.src, [240, 352, 832, 1200])}
                          sizes="auto, 110, (min-width: 750px) 160"
                          width={m.width}
                          height={m.height}
                          loading="lazy"
                        />
                      </button>
                    ))}
                </scroll-hint>
              </div>
              <ul className="dialog-zoomed-gallery list-unstyled" ref={zoomList}>
                {media.map((m, i) => (
                  <li
                    key={m.id}
                    id={`product-${m.id}-${i + 1}`}
                    className={`${containerClass.replace(' media-fit-cover', '')} product-media-container--image product-media-container--zoomable`}
                    style={adapt ? cssVars(`--media-preview-ratio: ${ratioOf(m)};`) : undefined}
                    onClick={closeZoom}
                  >
                    <drag-zoom-wrapper className="product-media__drag-zoom-wrapper">
                      <ProductMedia img={m} alt={product.title} first={i === 0} sizes="100vw" lazy />
                    </drag-zoom-wrapper>
                  </li>
                ))}
              </ul>
            </dialog>
          </zoom-dialog>
        )}
      </media-gallery>
    </>
  );
}

/** The {% style %} block of product-media-gallery-content.liquid for the gallery's settings. */
function buildGalleryCss(s: Settings, fit: string, adapt: boolean): string {
  let css = '';
  if (!adapt) {
    css += `.product-media-container{--media-preview-ratio:${s.aspect_ratio}}.dialog-zoomed-gallery .product-media{--gallery-aspect-ratio:var(--ratio)}`;
  }
  const fitRule = (f: string) =>
    `.media-fit-${f}{--product-media-fit:${f}}.media-fit-${f} :is(img,video,iframe,.deferred-media__poster-image){object-fit:${f};width:100%;height:100%}.media-fit-${f} model-viewer{width:100%;height:100%}`;
  if (adapt && s.constrain_to_viewport) css += fitRule(s.media_fit || 'cover');
  else css += fitRule('cover');
  if (s.media_fit === 'contain') css += '.media-fit-contain :is(img,.deferred-media__poster-image){background-color:var(--color-background)}';
  const vt = '::view-transition-old(gallery-item-open),::view-transition-new(gallery-item-open),::view-transition-old(gallery-item-close),::view-transition-new(gallery-item-close)';
  css +=
    adapt && (!s.constrain_to_viewport || fit === 'contain')
      ? `${vt}{height:auto;width:100%;object-fit:contain;top:50%;transform:translateY(-50%)}`
      : `${vt}{height:100%;width:100%;object-fit:cover;object-position:var(--gallery-media-focal-point, center)}`;
  css += `:root{--gallery-media-border-radius:${s.media_radius ?? 0}px}`;
  return css;
}

// ---------- Details column (blocks/_product-details.liquid and its child blocks) ----------

type DetailsCtx = {
  sectionId: string;
  product: Product;
  variant: Variant | null;
  selectedOptions: (string | null)[];
  selectValue: (index: number, value: string) => void;
  texts: Record<string, string>;
  formId: string;
  onSubmit: (e: FormEvent) => void;
  quantity: string;
  setQuantity: (q: string) => void;
  available: boolean;
  onRequest: boolean;
  buttonText: string;
  added: boolean;
  buyButtonsRef: React.RefObject<HTMLSpanElement | null>;
  branding: BrandingConfig | null;
  setBrandingProps: (p: BrandingProperties | null) => void;
  liveText: string;
  defaultOnly: boolean;
  sizeGuide: SizeGuide | null;
  waHref: string;
};

function ProductDetails({ ctx, s, blocks }: { ctx: DetailsCtx; s: Settings; blocks: DetailBlock[] }) {
  const v = ctx.variant ?? firstAvailable(ctx.product);
  return (
    <div
      id={`ProductInformation-${ctx.sectionId}`}
      className={`product-details${s.sticky_details_desktop ? ' sticky-content--desktop' : ''}${s.height === 'fill' ? ' full-height--desktop' : ''}`}
      style={{ '--details-position': s.details_position } as CSSProperties}
      data-testid="product-information-details"
      data-view-transition-type="product-details"
    >
      <Group s={s} isDetails>
        <div className="view-product-title">
          <a href={`/products/${ctx.product.handle}?variant=${v.id}`}>{ctx.product.title}</a>
        </div>
        <DetailBlocks ctx={ctx} blocks={blocks} />
      </Group>
    </div>
  );
}

/** snippets/group.liquid (layout-panel-flex) for the settings used here. */
function Group({ s, children, isDetails }: { s: Settings; children: React.ReactNode; isDetails?: boolean }) {
  const width = s.width === 'custom' ? `${s.custom_width}%` : s.width === 'fill' ? '100%' : 'fit-content';
  const widthMobile = s.width_mobile === 'custom' ? `${s.custom_width_mobile}%` : s.width_mobile === 'fill' ? '100%' : 'fit-content';
  const dir = s.content_direction || 'column';
  const h = dir === 'column' ? s.horizontal_alignment_flex_direction_column : s.horizontal_alignment;
  const vAlign = dir === 'column' ? s.vertical_alignment_flex_direction_column : s.vertical_alignment;
  const borderOpacity = (Number(s.border_opacity ?? 100) / 100).toFixed(1);
  return (
    <div
      className={`group-block group-block--height-${s.height || 'fit'} group-block--width-${s.width || 'fill'} border-style spacing-style size-style`}
      style={cssVars(
        `--border-width: ${s.border_width ?? 1}px; --border-style: ${s.border || 'none'}; --border-color: rgb(var(--color-border-rgb) / ${borderOpacity}); --border-radius: ${
          s.border_radius ?? 0
        }px;${spacingStyle(s)}--size-style-width: ${width};--size-style-height: ${s.height || 'fit'};--size-style-width-mobile: ${widthMobile}; --size-style-width-mobile-min: 5rem;`,
      )}
      data-testid="group-block"
    >
      <div className="group-block__media-wrapper" />
      <div
        className={`group-block-content layout-panel-flex layout-panel-flex--${dir}${!isDetails && s.vertical_on_mobile ? ' mobile-column' : ''}`}
        style={cssVars(
          `--flex-direction: ${dir}; --flex-wrap: nowrap; --flex-wrap-mobile: wrap;${gapStyle(s.gap)}--horizontal-alignment: ${h ?? ''}; --vertical-alignment: ${
            vAlign ?? ''
          };--vertical-alignment-mobile: ${vAlign ?? ''};`,
        )}
      >
        {children}
      </div>
    </div>
  );
}

function BrandMark({ vendor }: { vendor: string }) {
  const v = (vendor ?? '').trim();
  if (!v || isOwnBrand(v)) return null;
  const logo = vendorLogo(v);
  const href = `/collections/all?${new URLSearchParams({ 'filter.p.vendor': v })}`;
  return (
    <a className="ml-brandmark" href={href} aria-label={`More from ${logo?.name ?? v}`}>
      {/* the brand row's heights make every logo look equally big; here at 80% */}
      {logo ? <img src={logo.src} alt={logo.name} width={logo.width} height={logo.height} style={{ height: Math.round(logo.height * 0.8), width: 'auto' }} /> : <span>{v}</span>}
    </a>
  );
}

/** (Han, 11 Dec 2026) the item's code right below the title: the chosen variant's SKU, else the first one */
function ItemCode({ ctx }: { ctx: DetailsCtx }) {
  const sku = (ctx.variant?.sku || ctx.product.variants.find((v) => v.sku)?.sku || '').trim();
  if (!sku) return null;
  return <p className="ml-itemcode">SKU: <span data-testid="product-sku">{sku}</span></p>;
}

function DetailBlocks({ ctx, blocks }: { ctx: DetailsCtx; blocks: DetailBlock[] }) {
  return (
    <>
      {blocks.map((b) => {
        switch (b.type) {
          case 'group':
            return (
              <Group key={b.id} s={b.settings}>
                <DetailBlocks ctx={ctx} blocks={b.blocks} />
              </Group>
            );
          case 'text':
            return (
              <Fragment key={b.id}>
                {/* (Han, 11 Dec 2026) the item's brand above the title and its code right below */}
                {String(b.settings?.text ?? '').includes('product.title') && <BrandMark vendor={ctx.product.vendor} />}
                <TextBlock id={b.id} settings={b.settings} html={ctx.texts[b.id] ?? ''} />
                {String(b.settings?.text ?? '').includes('product.title') && <ItemCode ctx={ctx} />}
              </Fragment>
            );
          case 'price':
            return <PriceBlock key={b.id} ctx={ctx} b={b} />;
          case '_divider':
            return <Divider key={b.id} b={b} />;
          case 'variant-picker':
            return <VariantPicker key={b.id} ctx={ctx} b={b} />;
          case 'buy-buttons':
            return <BuyButtons key={b.id} ctx={ctx} b={b} />;
          case 'ml-branding':
            return (
              <div key={b.id} id={`shopify-block-${b.id}`} className="shopify-block">
                {/* Embroidery is ordered through /embroidery only: the studio's embroidery was shown with a price but
                    never charged or made into a job, so the studio keeps only UV DTF stickers (QA loop 2026-12-03, W4-1) */}
                {ctx.branding?.canStk && (
                  <MlBranding
                    config={{ ...ctx.branding, canEmb: false }}
                    productTitle={ctx.product.title}
                    productHandle={ctx.product.handle}
                    quantity={Math.max(1, Math.floor(Number(ctx.quantity)) || 1)}
                    variantId={ctx.variant?.id ?? null}
                    onChange={ctx.setBrandingProps}
                  />
                )}
                {ctx.branding?.canEmb && (
                  <a className="ml-emb-cta" href={`/embroidery?product=${encodeURIComponent(ctx.product.handle)}${ctx.variant ? `&variant=${ctx.variant.id}${Number(ctx.quantity) > 1 ? `&qty=${Math.floor(Number(ctx.quantity))}` : ''}` : ''}`}>
                    <strong>Add embroidery</strong>
                    <span>Your logo or name on several sizes and colours in one order</span>
                  </a>
                )}
              </div>
            );
          case 'sku':
            return ctx.variant?.sku ? (
              <div key={b.id} className="text-block sku spacing-style" style={cssVars(spacingStyle(b.settings))}>
                {ctx.variant.sku}
              </div>
            ) : null;
          default:
            return null;
        }
      })}
    </>
  );
}

function PriceBlock({ ctx, b }: { ctx: DetailsCtx; b: DetailBlock }) {
  const s = b.settings;
  const preset = s.type_preset || 'paragraph';
  const rte = preset === 'rte' || preset === 'paragraph';
  const cls = [
    'text-block',
    s.width === '100%' && `text-block--align-${s.alignment}`,
    s.width === '100%' && s.max_width === 'none' && 'text-block--full-width',
    rte && 'rte',
    `text-${s.alignment}`,
    preset,
    'spacing-style',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <product-price
      className={cls}
      data-block-id={b.id}
      data-product-id={ctx.product.id}
      style={cssVars(`${spacingStyle(s)}${s.text_color ? `--color: ${s.text_color};` : ''}--width: ${s.width};`)}
    >
      <PriceMarkup variant={ctx.variant} product={ctx.product} saleFirst={s.show_sale_price_first !== false} />
      {/* Business and reseller accounts: their special price or N/A (components/layout/YourPrices.tsx) */}
      <p className="ml-yourprice ml-yourprice--page" data-ml-your-price={ctx.product.id} hidden />
    </product-price>
  );
}

function Divider({ b }: { b: DetailBlock }) {
  const s = b.settings;
  return (
    <div
      className={`divider divider-${b.id} spacing-style`}
      style={cssVars(
        `--divider-justify-content: center;${s.divider_color ? `--color-border: ${resolveColor(s.divider_color)};` : ''}${spacingStyle({
          'padding-block-start': s['padding-block-start'],
          'padding-block-end': s['padding-block-end'],
        })}`,
      )}
    >
      <span
        className="divider__line"
        style={cssVars(
          `--divider-border-thickness: ${s.thickness ?? 1}px;${s.corner_radius === 'rounded' ? '--divider-border-rounded: 9999px;' : '--divider-border-rounded: 0;'}--divider-flex-basis: ${
            s.width_percent ?? 100
          }%;`,
        )}
      />
    </div>
  );
}

// ---------- Variant picker (snippets/variant-main-picker.liquid) ----------

/** Shopify's option value availability: an available variant has this value plus the selected values of earlier options. */
function valueAvailable(p: Product, selected: (string | null)[], index: number, value: string) {
  return p.variants.some((v) => {
    const vals = optionValues(v);
    if (vals[index] !== value || !v.available) return false;
    for (let i = 0; i < index; i++) if (vals[i] !== selected[i]) return false;
    return true;
  });
}

function variantFor(p: Product, selected: (string | null)[], index: number, value: string) {
  const want = [...selected];
  want[index] = value;
  return p.variants.find((v) => optionValues(v).every((val, i) => i >= p.options.length || val === want[i])) ?? null;
}

function VariantPicker({ ctx, b }: { ctx: DetailsCtx; b: DetailBlock }) {
  const { product, selectedOptions } = ctx;
  if (ctx.defaultOnly) return null;
  const s = b.settings;
  const style = s.variant_style || 'buttons';
  const labelColor = s.option_label_text_color
    ? `--variant-option-label-color: ${s.option_label_text_color};--variant-option-label-color-subdued: color-mix(in srgb, ${s.option_label_text_color} 70%, transparent);`
    : '';
  let fieldsetIndex = 0;
  return (
    <variant-picker
      className={`variant-picker spacing-style variant-picker--${s.alignment || 'left'}`}
      style={cssVars(`${spacingStyle(s)}${labelColor}`)}
      data-section-id={ctx.sectionId}
      data-product-id={product.id}
      data-product-handle={product.handle}
      data-product-title={product.title}
      data-block-id={b.id}
      data-product-url={`/products/${product.handle}`}
      data-template-product-match="true"
    >
      <form className="variant-picker__form" onSubmit={(e) => e.preventDefault()}>
        {/* Colour first, like Uniqlo (Han, 2 Dec 2026); oi stays the option's real index */}
        {product.options
          .map((option, oi) => ({ option, oi }))
          .sort((x, y) => Number(isColorOption(y.option.name)) - Number(isColorOption(x.option.name)))
          .map(({ option, oi }) => {
          const selected = selectedOptions[oi];
          // One value: shown as a button like any other size (Han, 11 Dec 2026), plain text only outside the button style
          if (option.values.length === 1 && style !== 'buttons') {
            return (
              <div key={option.name} className="variant-option" data-testid="variant-option-single">
                {option.name}
                <span className="variant-option__swatch-value" data-testid="variant-option-single-value">
                  {selected}
                </span>
              </div>
            );
          }
          if (style === 'buttons' && isColorOption(option.name)) {
            // Colour swatches like Uniqlo's (Han, 2 Dec 2026): "Color: Navy" above round swatches
            const fsIndex = fieldsetIndex++;
            return (
              <fieldset key={option.name} className="variant-option ml-swatches" data-fieldset-index={fsIndex}>
                <legend>
                  {option.name}: <span className="ml-swatches__value">{selected}</span>
                </legend>
                <div className="ml-swatches__list">
                  {option.values.map((value, vi) => {
                    const avail = valueAvailable(product, selectedOptions, oi, value);
                    const target = variantFor(product, selectedOptions, oi, value);
                    const checked = value === selected;
                    const bg = swatchBackground(value) ?? '#d9d9d9';
                    return (
                      <label key={value} className="ml-swatch" title={value} data-light={isLight(bg) ? '' : undefined} data-soldout={avail ? undefined : ''}>
                        <input
                          type="radio"
                          name={`${option.name}-${b.id}-${product.id}`}
                          value={value}
                          aria-label={`${value}${avail ? '' : ' - Sold out'}`}
                          aria-disabled={avail ? undefined : 'true'}
                          data-fieldset-index={fsIndex}
                          data-input-index={vi}
                          data-input-id={`${option.position}-${vi}`}
                          data-option-name={option.name}
                          data-option-available={String(avail)}
                          data-variant-id={target?.id}
                          checked={checked}
                          onChange={() => ctx.selectValue(oi, value)}
                        />
                        <span className="ml-swatch__dot" style={{ background: bg }} aria-hidden="true" />
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          }
          if (style === 'buttons') {
            const fsIndex = fieldsetIndex++;
            const fieldsetId = handleizeId(`${ctx.sectionId}-${product.id}-${option.name}`);
            const longest = Math.max(...option.values.map((v) => v.length));
            return (
              <fieldset
                key={option.name}
                className="variant-option variant-option--buttons variant-option--equal-width-buttons"
                data-fieldset-index={fsIndex}
                data-option-id={fieldsetId}
              >
                <legend>{option.name}</legend>
                {option.values.map((value, vi) => {
                  const avail = valueAvailable(product, selectedOptions, oi, value);
                  const target = variantFor(product, selectedOptions, oi, value);
                  const checked = value === selected;
                  return (
                    <label key={value} className="variant-option__button-label">
                      <input
                        type="radio"
                        name={`${option.name}-${b.id}-${product.id}`}
                        value={value}
                        aria-label={`${value}${avail ? '' : ' - Sold out'}`}
                        aria-disabled={avail ? undefined : 'true'}
                        data-fieldset-index={fsIndex}
                        data-input-index={vi}
                        data-input-id={`${option.position}-${vi}`}
                        data-option-name={option.name}
                        data-option-available={String(avail)}
                        data-variant-id={target?.id}
                        data-current-checked={String(checked)}
                        checked={checked}
                        onChange={() => ctx.selectValue(oi, value)}
                      />
                      {avail && <span className="variant-option__button-label__pill" data-key="variant-option-pill" />}
                      <span className="variant-option__button-label__text" data-key="variant-option-text">
                        {value}
                      </span>
                      {!avail && (
                        <svg viewBox="0 0 100 46" preserveAspectRatio="xMidYMid slice" className="variant-option__strikethrough" aria-hidden="true">
                          <line x1="100" y1="0" x2="0" y2="46" vectorEffect="non-scaling-stroke" />
                          <line x1="100" y1="0" x2="0" y2="46" vectorEffect="non-scaling-stroke" />
                        </svg>
                      )}
                    </label>
                  );
                })}
                <style
                  dangerouslySetInnerHTML={{ __html: `[data-option-id="${fieldsetId}"]{--variant-ch:${Math.round(longest * 0.65 * 100) / 100}em}` }}
                />
              </fieldset>
            );
          }
          // dropdowns
          return (
            <div key={option.name} className="variant-option variant-option--dropdowns">
              <label htmlFor={`Option-${b.id}-${oi}`}>{option.name}</label>
              <div className="variant-option__select-wrapper">
                <select
                  id={`Option-${b.id}-${oi}`}
                  name={`options[${option.name}]`}
                  className="variant-option__select"
                  value={selected ?? ''}
                  onChange={(e) => ctx.selectValue(oi, e.target.value)}
                >
                  {option.values.map((value, vi) => {
                    const avail = valueAvailable(product, selectedOptions, oi, value);
                    return (
                      <option key={value} value={value} data-input-id={`${option.position}-${vi}`} data-option-name={option.name} data-variant-id={variantFor(product, selectedOptions, oi, value)?.id}>
                        {avail ? value : `${value} - Unavailable`}
                      </option>
                    );
                  })}
                </select>
                <svg aria-hidden="true" focusable="false" className="icon icon-caret" viewBox="0 0 10 6">
                  <path fillRule="evenodd" clipRule="evenodd" d="M9.354.646a.5.5 0 00-.708 0L5 4.293 1.354.646a.5.5 0 00-.708.708l4 4a.5.5 0 00.708 0l4-4a.5.5 0 000-.708z" fill="currentColor" />
                </svg>
              </div>
            </div>
          );
        })}
      </form>
      {ctx.sizeGuide && (
        <div className="ml-sizeguide__row">
          <SizeGuideLink guide={ctx.sizeGuide} waHref={ctx.waHref} />
        </div>
      )}
    </variant-picker>
  );
}

const handleizeId = (s: string) => s.toLowerCase().replace(/['"]/g, '').replace(/[^a-z0-9_]+/g, '-').replace(/^-|-$/g, '');

// ---------- Buy buttons (blocks/buy-buttons.liquid, quantity, add-to-cart) ----------

// Stock for the chosen size and colour, before the customer orders (QA loop 2026-12-03, L1 S-3)
type Badge = 'in_stock' | 'low' | 'back_order';
const STOCK_TEXT: Record<Badge, string> = {
  in_stock: 'In stock',
  low: 'Only a few left',
  back_order: 'On back order: we order it in for you and message you when it arrives.',
};
function StockLine({ product, variant }: { product: Product; variant: Variant | null }) {
  const [badges, setBadges] = useState<Record<string, Badge> | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/products/stock?v=${product.variants.map((v) => v.id).join(',')}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (live && b) setBadges(b); })
      .catch(() => {});
    return () => { live = false; };
  }, [product]);
  const badge = variant && variant.available ? badges?.[String(variant.id)] : undefined;
  if (!badge) return null;
  return <p className={`ml-stock ml-stock--${badge}`}>{STOCK_TEXT[badge]}</p>;
}

function BuyButtons({ ctx, b }: { ctx: DetailsCtx; b: DetailBlock }) {
  const s = b.settings;
  const { product, variant } = ctx;
  return (
    <span
      className={`buy-buttons-block buy-buttons-block--${b.id}`}
      ref={ctx.buyButtonsRef}
      style={s.text_color ? cssVars(`--color: ${s.text_color};`) : undefined}
    >
      {!ctx.onRequest && <StockLine product={product} variant={variant} />}
      <product-form-component
        data-section-id={ctx.sectionId}
        data-product-id={product.id}
        data-product-url={`/products/${product.handle}`}
        data-quantity-default="1"
      >
        <div className="visually-hidden" aria-live="assertive" role="status" aria-atomic="true">
          {ctx.liveText}
        </div>
        <form
          method="post"
          action="/cart/add"
          id={ctx.formId}
          acceptCharset="UTF-8"
          className="shopify-product-form"
          encType="multipart/form-data"
          data-type="add-to-cart-form"
          onSubmit={ctx.onSubmit}
        >
          <input type="hidden" name="id" value={variant?.id ?? ''} />
          <div
            className={`product-form-buttons spacing-style${s.stacking ? ' product-form-buttons--stacked' : ''}`}
            style={cssVars(spacingStyle(s))}
          >
            <span className="product-form-text__error hidden">
              <span className="svg-wrapper">
                <IconError />
              </span>
            </span>
            {!ctx.onRequest && (
              <QuantitySelector
                value={ctx.quantity}
                onChange={ctx.setQuantity}
                onCommit={(n) => ctx.setQuantity(String(n))}
                disabled={!ctx.available}
                variantId={variant?.id ?? 0}
              />
            )}
            <span style={{ '--add-to-cart-font-case': '' } as CSSProperties}>
              <add-to-cart-component
                data-product-variant-media={imageUrl((variant?.featured_image ?? product.images[0])?.src, 100)}
                data-add-to-cart-animation="true"
              >
                {ctx.onRequest ? (
                  <a className={`button add-to-cart-button button button--${b.id}__add-to-cart`} href={QUOTE_URL} data-testid="request-quote">
                    Request a quote
                  </a>
                ) : (
                <button
                  id={`BuyButtons-ProductSubmitButton-${b.id}__add-to-cart`}
                  type="submit"
                  name="add"
                  className={`button add-to-cart-button button button--${b.id}__add-to-cart`}
                  data-testid="standalone-add-to-cart"
                  data-added={ctx.added ? 'true' : undefined}
                  disabled={!ctx.available}
                >
                  {ctx.available && (
                    <span aria-hidden="true" className="svg-wrapper add-to-cart-icon">
                      <IconAddToCart />
                    </span>
                  )}
                  {ctx.buttonText}
                  <AddedBurst />
                </button>
                )}
              </add-to-cart-component>
            </span>
            {/* Favorites heart: handled by the site-wide saved-items listener (components/saved/saved-store.ts) */}
            <button
              type="button"
              className="ml-save ml-pdp-save"
              data-ml-save=""
              data-handle={product.handle}
              data-title={product.title}
              data-url={`/products/${product.handle}`}
              data-image={imageUrl(product.images[0]?.src, 600)}
              data-price={priceText(Math.min(...product.variants.map((v) => parseFloat(v.price)).filter((n) => n > 0)))}
              aria-pressed="false"
              aria-label="Add to favorites"
              title="Add to favorites"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
              </svg>
            </button>
            {/* Shopify accelerated checkout buttons (Shop Pay etc.) are intentionally not ported. */}
          </div>
          <input type="hidden" name="product-id" value={product.id} />
          <input type="hidden" name="section-id" value={ctx.sectionId} />
        </form>
      </product-form-component>
    </span>
  );
}
