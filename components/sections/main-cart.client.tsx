'use client';

import Link from 'next/link';
import { useState, type CSSProperties, type FormEvent } from 'react';
import { LeaveConfirm } from '@/components/embroidery/LeaveConfirm.client';
import { arrangeLines, embroideryGroupOf, studioEmbroidery, studioSticker, useCart, type CartLine } from '@/lib/cart';
import { AddonRow, FixedQuantity } from '@/components/layout/CartDrawer';
import { imageUrl, money } from '@/lib/format';
import type { Settings } from '@/lib/types';
import { ContrastOverride, IconDelete, IconError, IconPlus, QuantitySelector, cssVars, resolveColor, spacingStyle } from './product-shared';

type Props = {
  sectionId: string;
  settings: Settings;
  title: Settings;
  items: Settings;
  summary: Settings;
  showNote: boolean;
  noteOpen: boolean;
  showDiscount: boolean;
};

/** Lines added from the product page can carry branding choices as line item properties. */
type Line = CartLine & { properties?: Record<string, string> };

export function MainCartClient({ sectionId, settings, title, items, summary, showNote, noteOpen, showDiscount }: Props) {
  const cart = useCart();
  const lines = cart.lines as Line[];
  const empty = lines.length === 0;
  const custom = !!settings.background_color || !!settings.text_color;
  const colorClass = custom ? ` color-custom-${sectionId}` : '';

  return (
    <cart-items-component className="cart-items-component" data-section-id={sectionId}>
      {custom && <ContrastOverride id={sectionId} />}
      <div className={`section-background${colorClass}`} />
      <div className={`section${colorClass} section--${settings.section_width || 'page-width'}`}>
        <div className={`cart-page spacing-style${empty ? ' cart-page--empty' : ''}`} style={cssVars(spacingStyle(settings))}>
          <div className="cart-page__title">
            <CartTitle s={title} empty={empty} count={cart.count} />
          </div>
          <div className="cart-page__items">
            <CartProducts s={items} lines={lines} />
          </div>
          {!empty && (
            <div className="cart-page__summary">
              <CartSummary s={summary} sectionId={sectionId} showNote={showNote} noteOpen={noteOpen} showDiscount={showDiscount} />
            </div>
          )}
          <div className="cart-page__more-blocks" />
        </div>
      </div>
    </cart-items-component>
  );
}

function CartTitle({ s, empty, count }: { s: Settings; empty: boolean; count: number }) {
  return (
    <div className={`cart-title spacing-style text-${s.alignment || 'left'}`} style={cssVars(spacingStyle(s))}>
      <h1 className={s.type_preset || 'h2'}>
        {empty ? (
          'Your cart is empty'
        ) : (
          <>
            {s.title}
            {s.show_count && (
              <div
                className="cart-bubble"
                style={{ '--cart-bubble-background-fallback': '#000000', '--cart-bubble-text-fallback': '#ffffff' } as CSSProperties}
                data-maintain-ratio={count <= 99 ? '' : undefined}
              >
                <span className="cart-bubble__background" />
                <span id="cart-bubble-text" className="cart-bubble__text">
                  <span className="cart-bubble__text-count" aria-hidden="true" data-testid="cart-bubble">
                    {count}
                  </span>
                </span>
              </div>
            )}
          </>
        )}
      </h1>
    </div>
  );
}

function CartProducts({ s, lines }: { s: Settings; lines: Line[] }) {
  const cart = useCart();
  const ratio = s.image_ratio === 'portrait' ? 0.8 : s.image_ratio === 'square' ? 1 : 1;

  if (lines.length === 0) {
    return (
      <div className="cart-items__wrapper">
        <Link className="button cart-items__empty-button" href="/collections/all">
          <span className="button-text">Continue shopping</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="cart-items__wrapper">
      <span className="visually-hidden" aria-hidden="true">
        {cart.count}
      </span>
      <form action="/cart" className="cart-form" id="cart-form" method="post" onSubmit={(e) => e.preventDefault()}>
        <div
          className={`cart-items spacing-style${s.dividers ? ' cart-items--dividers' : ''}`}
          style={cssVars(`${spacingStyle(s)} --cart-items-gap:${s.gap ?? 24}px;`)}
        >
          <table className="cart-items__table" role="table">
            <caption className="visually-hidden" role="caption">
              Cart total <span>{money(cart.subtotal)} USD</span>
            </caption>
            <thead className="visually-hidden" role="rowgroup">
              <tr role="row" className="cart-items__table-row">
                <th id="productImage" scope="col" role="columnheader">
                  Product image
                </th>
                <th id="productInformation" scope="col" role="columnheader">
                  Product information
                </th>
                <th id="quantity" scope="col" role="columnheader">
                  Quantity
                </th>
                <th id="productTotal" scope="col" role="columnheader">
                  Product total
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {arrangeLines(lines).map(({ line, addon }, index) =>
                addon ? <AddonRow key={line.key} line={line} /> : <CartRow key={line.key} line={line} index={index} ratio={s.image_ratio === 'adapt' ? 1 : ratio} vendor={false} />,
              )}
            </tbody>
          </table>
        </div>
      </form>
    </div>
  );
}

function CartRow({ line, index, ratio }: { line: Line; index: number; ratio: number; vendor: boolean }) {
  const cart = useCart();
  const [asking, setAsking] = useState(false); // removing an embroidery order asks first
  const [qty, setQty] = useState(String(line.quantity));
  const [prevQty, setPrevQty] = useState(line.quantity);
  if (prevQty !== line.quantity) {
    // Keep the input in sync when the cart changes elsewhere (drawer, another tab)
    setPrevQty(line.quantity);
    setQty(String(line.quantity));
  }
  const url = `/products/${line.productHandle}?variant=${line.variantId}`;
  const variantParts = line.variantTitle ? line.variantTitle.split(' / ') : [];
  // Embroidery from the old Customize studio is never charged: no price shown, and a way out (QA loop 2026-12-03, W4-1)
  const studio = studioEmbroidery(line);
  // Sticker lines saved before the label was fixed still read "Embroidery 1": show them as stickers (QA loop 2026-12-03, W5-8)
  const sticker = studioSticker(line);
  // Stickers are priced by quote: no "Branding price" (Han, 3 Dec 2026)
  const props = Object.entries(line.properties ?? {}).filter(([k, v]) => v && !k.startsWith('_') && !((studio || sticker) && k === 'Branding price'))
    .map(([k, v]) => [sticker ? k.replace(/^Embroidery (\d+)/, 'Sticker $1') : k, v] as [string, string]);
  const onSale = line.compareAtPrice !== null && line.compareAtPrice > line.price;
  const total = money(line.price * line.quantity);

  return (
    <tr id={`CartItem-${line.variantId}`} role="row" className="cart-items__table-row" data-key={line.key}>
      <td className="cart-items__media" role="cell" headers="productImage">
        {line.image && (
          <a href={url} className="cart-items__media-container" style={{ '--ratio': ratio } as CSSProperties}>
            <img
              src={imageUrl(line.image, 250)}
              alt={line.productTitle}
              width={250}
              height={Math.round(250 / ratio)}
              loading="lazy"
              className="cart-items__media-image border-style"
              style={cssVars('--border-width: 1px; --border-style: none; --border-color: rgb(var(--color-border-rgb) / 0.5); --border-radius: 0px;')}
            />
          </a>
        )}
      </td>
      <td className="cart-items__details cart-primary-typography" role="cell" headers="productInformation">
        <div className="cart-items__product-info">
          <div className="cart-items__title-row">
            <a href={url} className="cart-items__title">
              {line.productTitle}
            </a>
          </div>
        </div>
        <div className="cart-items__variants-wrapper">
          {variantParts.length > 0 && (
            <dl className="cart-items__variants">
              {variantParts.map((value, i) => (
                <div className="cart-items__variant" key={i}>
                  <dt className="visually-hidden">Option:</dt>
                  <dd>
                    {value}
                    {i < variantParts.length - 1 ? ', ' : ''}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {props.length > 0 && (
            <dl className="cart-items__properties">
              {props.map(([k, v]) => (
                <div className="cart-items__property" key={k}>
                  <dt>{k}:</dt>{' '}
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          {sticker && (
            <p className="ml-acct__error" role="alert">
              {/* (Han, 3 Dec 2026: stickers go to the quote form) */}
              Stickers are priced by quote. We’ll reply with a price. Remove this item, then{' '}
              <a href="/pages/request-for-quote">request a quote for the stickers</a>.
            </p>
          )}
          {studio && (
            <p className="ml-acct__error" role="alert">
              We can’t take embroidery chosen this way. Remove this item, then{' '}
              <a href={`/embroidery?product=${encodeURIComponent(line.productHandle)}&variant=${line.variantId}&qty=${line.quantity}`}>add it again with embroidery</a>.
            </p>
          )}
        </div>
        <div className="cart-items__unit-price-wrapper">
          <div>
            <span className="visually-hidden">{line.accountPrice ? 'Your price' : onSale ? 'Sale price' : 'Price'}</span>
            <span>{money(line.price)}</span>
            {onSale && (
              <>
                <span className="visually-hidden">{line.accountPrice ? 'Shop price' : 'Regular price'}</span>
                <s className="compare-at-price">{money(line.compareAtPrice)}</s>
              </>
            )}
          </div>
        </div>
      </td>
      <td className="cart-items__quantity" role="cell" headers="quantity">
        <div className="cart-items__quantity-controls">
          {embroideryGroupOf(line) ? <FixedQuantity n={line.quantity} /> : <QuantitySelector
            tag="cart-quantity-selector-component"
            className="cart-primary-typography"
            value={qty}
            onChange={setQty}
            onCommit={(n) => {
              setQty(String(n));
              if (n !== line.quantity) cart.update(line.key, n);
            }}
            min={0}
            variantId={line.variantId}
            inputName="updates[]"
            cartLine={index + 1}
          />}
          <button className="button cart-items__remove" type="button" aria-label={embroideryGroupOf(line) ? 'Remove the whole embroidery order' : `Remove ${line.productTitle}`} onClick={() => (embroideryGroupOf(line) ? setAsking(true) : cart.remove(line.key))}>
            <IconDelete />
            <span className="visually-hidden">Remove</span>
          </button>
        <LeaveConfirm open={asking} title="Remove this embroidery order?" text="All its lines come out of your cart together: the items, logos, setup and names." stayLabel="Keep it" leaveLabel="Remove" onStay={() => setAsking(false)} onLeave={() => { setAsking(false); cart.remove(line.key); }} />

        </div>
      </td>
      <td className="cart-items__error hidden" role="cell" headers="quantity">
        <div className="cart-item__error" role="alert">
          <span className="svg-wrapper">
            <IconError />
          </span>
          <small className="cart-item__error-text cart-primary-typography" />
        </div>
      </td>
      <td className="cart-items__price cart-secondary-typography" role="cell" headers="productTotal">
        <text-component value={total}>{total}</text-component>
      </td>
    </tr>
  );
}

function CartSummary({ s, showNote, noteOpen, showDiscount }: { s: Settings; sectionId: string; showNote: boolean; noteOpen: boolean; showDiscount: boolean }) {
  const cart = useCart();
  const custom = !!s.background_color || !!s.text_color;
  const id = 'cart-page-summary';
  const extend = s.extend_summary !== false;
  const colorCls = custom ? ` color-custom-${id} inherit-parent-scheme--mobile` : '';
  const total = money(cart.subtotal);
  const [discountError, setDiscountError] = useState(false);

  const applyDiscount = (e: FormEvent) => {
    e.preventDefault();
    // TODO(backend): validate and apply discount codes once the new backend has a cart API
    setDiscountError(true);
  };

  return (
    <>
      {custom && <SummaryColors id={id} background={resolveColor(s.background_color)} />}
      {extend && <div className={`section-background${colorCls}`} />}
      <div
        className={`cart-summary border-style${extend ? ` cart-summary--extend${colorCls}` : ''}${s.border_radius > 0 ? ' has-border-radius' : ''}`}
        style={cssVars(
          `--border-width: ${s.border_width ?? 1}px; --border-style: ${s.border || 'none'}; --border-color: rgb(var(--color-border-rgb) / ${(Number(s.border_opacity ?? 100) / 100).toFixed(
            1,
          )}); --border-radius: ${s.border_radius ?? 0}px;`,
        )}
      >
        <div className={`cart-summary__inner${!extend && custom ? ` color-custom-${id} inherit-parent-scheme--mobile` : ''}`}>
          <div className="cart-totals">
            <div className="cart-totals__original-container cart-primary-typography" />
            {(showNote || showDiscount) && (
              <div className="cart-actions">
                {showNote && (
                  <cart-note style={{ display: 'flex' }}>
                    <accordion-custom className="cart-note" open-by-default-on-desktop={noteOpen ? '' : undefined} open-by-default-on-mobile={noteOpen ? '' : undefined}>
                      <details open={noteOpen || !!cart.note || undefined}>
                        <summary className="cart-note__summary">
                          <span className="cart-note__label cart-primary-typography">Special instructions</span>
                          <span className="cart-totals__icon">
                            <IconPlus />
                          </span>
                        </summary>
                        <div className="details-content cart-note__inner">
                          <label htmlFor="cart-note" className="visually-hidden">
                            Special instructions
                          </label>
                          <textarea form="cart-form" id="cart-note" className="cart-note__instructions" name="note" value={cart.note} onChange={(e) => cart.setNote(e.target.value)} />
                        </div>
                      </details>
                    </accordion-custom>
                  </cart-note>
                )}
                {showNote && showDiscount && <div className="cart-actions__divider" />}
                {showDiscount && (
                  <accordion-custom className="cart-discount">
                    <details>
                      <summary className="cart-discount__summary">
                        <span className="cart-discount__label cart-primary-typography">Discount</span>
                        <span className="cart-totals__icon">
                          <IconPlus />
                        </span>
                      </summary>
                      <div className="details-content">
                        <div id="cart-discount-disclosure">
                          <cart-discount-component>
                            <div className="cart-discount__content">
                              <form onSubmit={applyDiscount} className="cart-discount__form">
                                <label htmlFor="cart-discount" className="visually-hidden">
                                  Apply a discount code
                                </label>
                                <input id="cart-discount" className="cart-discount__input" type="text" name="discount" size={8} placeholder="Discount code" required onInput={() => setDiscountError(false)} />
                                <button type="submit" className="button cart-discount__button">
                                  Apply
                                </button>
                              </form>
                            </div>
                            <div className={`cart-discount__error${discountError ? '' : ' hidden'}`} role="alert">
                              <span className="svg-wrapper">
                                <IconError />
                              </span>
                              <small className={`cart-discount__error-text cart-primary-typography${discountError ? '' : ' hidden'}`}>
                                Discount code cannot be applied to your cart
                              </small>
                            </div>
                            <ul className="cart-discount__codes" />
                          </cart-discount-component>
                        </div>
                      </div>
                    </details>
                  </accordion-custom>
                )}
              </div>
            )}
            <div className="cart-totals__container">
              <span className="cart-totals__item cart-totals__total" role="status">
                <span className="cart-totals__total-label cart-primary-typography">Estimated total</span>
                <text-component value={total} className="cart-totals__total-value cart-secondary-typography" data-testid="cart-total-value" data-cart-subtotal="">
                  {total}
                </text-component>
              </span>
              <div className="cart-totals__item cart-totals__tax-note cart-primary-typography">
                <small>{showDiscount ? 'Taxes and shipping calculated at checkout.' : 'Taxes, discounts and shipping calculated at checkout.'}</small>
              </div>
            </div>
          </div>
          <div className="cart__ctas">
            {/* TODO(backend): real checkout. /checkout is a placeholder until the new backend exists. */}
            <a href="/checkout" id="checkout" className="cart__checkout-button button">
              <span className="button-text">Check out</span>
            </a>
          </div>
        </div>
      </div>
    </>
  );
}

/** contrast-override for the summary's own background (settings.color_palette.color2 by default). */
function SummaryColors({ id, background }: { id: string; background: string }) {
  const c = `.color-custom-${id}`;
  const hex = background.replace('#', '');
  const rgb = hex.length === 6 ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ') : '255 255 255';
  const css = `${c},${c} .text-block{--color-background:${background};--color-background-rgb:${rgb};--opacity-5-15:0.05;--opacity-10-25:0.1;--opacity-35-55:0.35;--opacity-40-60:0.4;--opacity-30-60:0.3;--opacity-60:0.6;--color:#000000;--color-rgb:0 0 0;--color-foreground:#000000;--color-foreground-rgb:0 0 0;--color-foreground-muted:rgb(0 0 0 / var(--opacity-muted-text));--color-foreground-subdued:rgb(0 0 0 / var(--opacity-subdued-text));--color-border:var(--palette-darkest);--color-border-rgb:var(--palette-darkest-rgb)}${c}{color:var(--color, var(--color-foreground));background-color:var(--color-background)}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}
