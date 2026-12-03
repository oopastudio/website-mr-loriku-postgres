'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { LeaveConfirm } from '@/components/embroidery/LeaveConfirm.client';
import { arrangeLines, embroideryGroupOf, useCart, type CartLine } from '@/lib/cart';
import { cx, imageUrl, money } from '@/lib/format';

// Port of snippets/cart-drawer.liquid (+ theme-drawer-header, cart-products 'drawer', cart-summary,
// quantity-selector). <theme-drawer>'s open/close (assets/theme-drawer.js) is done with the native
// modal dialog and the theme's --opening / --closing animation classes. State comes from useCart().

const CloseIcon = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M11.1765 12.025C11.4108 12.2594 11.7907 12.2594 12.025 12.025C12.2594 11.7907 12.2594 11.4108 12.025 11.1765L8.84931 8.00078L12.025 4.82505C12.2594 4.59073 12.2594 4.21083 12.025 3.97652C11.7907 3.7422 11.4108 3.7422 11.1765 3.97652L8.00078 7.15225L4.82505 3.97652C4.59073 3.7422 4.21083 3.7422 3.97652 3.97652C3.7422 4.21083 3.7422 4.59073 3.97652 4.82505L7.15225 8.00078L3.97652 11.1765C3.7422 11.4108 3.7422 11.7907 3.97652 12.025C4.21083 12.2594 4.59073 12.2594 4.82505 12.025L8.00078 8.84931L11.1765 12.025Z"
      fill="currentColor"
    />
  </svg>
);
const MinusIcon = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M2.75 7H11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
  </svg>
);
const PlusIcon = (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path className="vertical" d="M2.75 7H11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
    <path className="horizontal" d="M7 2.75L7 11.25" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" />
  </svg>
);
const DeleteIcon = (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      className="remove-icon-bottom"
      d="M11.5 9v4.25M8.5 9v4.25M5.75 12.2V6h8.5c0 2.421 0 3.779 0 6.2 0 .853 0 1.447-.038 1.91-.037.453-.106.714-.207.911a2.498 2.498 0 0 1-.983 1.017c-.197.1-.458.17-.911.207-.463.037-1.057.038-1.91.038h-.4c-.853 0-1.447 0-1.91-.038-.453-.037-.714-.106-.911-.207a2.498 2.498 0 0 1-.984-1.017c-.1-.197-.17-.458-.207-.911C5.75 13.647 5.75 13.053 5.75 12.2z"
      stroke="currentColor"
      strokeWidth="var(--icon-stroke-width)"
      strokeLinecap="round"
    />
    <path className="remove-icon-top" d="M4.25 6h11.5M8 5.25a2 2 0 1 1 4 0" stroke="currentColor" strokeWidth="var(--icon-stroke-width)" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function EmptyContent() {
  return (
    <div className="cart-drawer__content" aria-label="Cart">
      <h2 className="theme-drawer__title h4" id="cart-drawer-heading">
        Your cart is empty
      </h2>
      <div className="cart-drawer__items">
        <div className="cart-items__wrapper cart-items__wrapper--drawer-empty" data-cart-drawer-empty="">
          <p>
            Have an account? <a href="/account">Log in</a> to check out faster.
          </p>
          <a className="button cart-items__empty-button" href="/collections/all">
            <span className="button-text">Continue shopping</span>
          </a>
        </div>
      </div>
    </div>
  );
}

// Embroidery order lines: the quantity is part of the priced order, so it's shown, not edited
export function FixedQuantity({ n }: { n: number }) {
  return (
    <span className="ml-fixed-qty" title="Part of an embroidery order. To change it, remove the order and add it again.">
      <span className="visually-hidden">Quantity </span>× {n}
      <small>Embroidery order</small>
    </span>
  );
}

function QuantitySelector({ line }: { line: CartLine }) {
  const { update } = useCart();
  const [draft, setDraft] = useState(String(line.quantity));
  useEffect(() => setDraft(String(line.quantity)), [line.quantity]);
  const commit = () => {
    const n = parseInt(draft, 10);
    if (!Number.isFinite(n) || n < 0) setDraft(String(line.quantity));
    // Online orders take up to 9,999 of one item, same as checkout (QA loop 2026-12-03, L1 S-13)
    else if (n !== line.quantity) { update(line.key, Math.min(9999, n)); if (n > 9999) setDraft('9999'); }
  };
  return (
    <div className="quantity-selector-wrapper">
      <cart-quantity-selector-component className="quantity-selector cart-primary-typography" data-variant-id={line.variantId}>
        <button
          className="button quantity-minus button-unstyled"
          type="button"
          name="minus"
          disabled={line.quantity <= 1}
          onClick={() => update(line.key, Math.max(1, line.quantity - 1))}
        >
          <span className="visually-hidden">Decrease quantity</span>
          <span className="svg-wrapper icon-plus">{MinusIcon}</span>
        </button>
        <input
          type="number"
          name="updates[]"
          value={draft}
          min={1}
          step={1}
          aria-live="polite"
          aria-label="Quantity"
          onChange={(e) => setDraft(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
        <button className="button quantity-plus button-unstyled" type="button" name="plus" onClick={() => update(line.key, line.quantity + 1)}>
          <span className="visually-hidden">Increase quantity</span>
          <span className="svg-wrapper icon-plus">{PlusIcon}</span>
        </button>
      </cart-quantity-selector-component>
    </div>
  );
}

/** Embroidery on a store product, shown as an add-on under its garment (it doesn't count as an item of its own).
 *  Removing the garment removes the whole embroidery order, so the add-on has no controls of its own. */
export function AddonRow({ line }: { line: CartLine }) {
  const total = money(line.price * line.quantity);
  const name = line.productTitle.replace(/^Embroidery\s*[–-]\s*/, '');
  return (
    <tr role="row" className="cart-items__table-row cart-items__table-row--addon" data-key={line.key}>
      <td className="cart-items__media" role="cell" headers="productImage" />
      <td className="cart-items__details cart-primary-typography" role="cell" headers="productInformation">
        <p className="ml-addon">
          <span className="ml-addon__tag">Add-on</span>
          <span className="ml-addon__name">Embroidery: {name.charAt(0).toUpperCase() + name.slice(1)}</span>
          {line.variantTitle && <span className="ml-addon__detail">{line.variantTitle}</span>}
          <span className="ml-addon__detail">{line.quantity} × {money(line.price)}</span>
        </p>
      </td>
      <td className="cart-items__quantity" role="cell" headers="quantity" />
      <td className="cart-items__price cart-secondary-typography" role="cell" headers="productTotal">
        <text-component value={total}>{total}</text-component>
      </td>
    </tr>
  );
}

function LineRow({ line }: { line: CartLine }) {
  const { remove } = useCart();
  const [asking, setAsking] = useState(false); // removing an embroidery order asks first
  const url = `/products/${line.productHandle}`;
  const onSale = line.compareAtPrice != null && line.compareAtPrice > line.price;
  const options = line.variantTitle ? line.variantTitle.split(' / ') : [];
  const total = money(line.price * line.quantity);
  return (
    <tr id={`CartItem-${line.variantId}`} role="row" className="cart-items__table-row cart-items__table-row--full-width-variants" data-key={line.key}>
      <td className="cart-items__media" role="cell" headers="productImage">
        {line.image ? (
          <a href={url} className="cart-items__media-container" style={{ '--ratio': 1 } as CSSProperties}>
            <img src={imageUrl(line.image, 250)} alt="" width={250} height={250} loading="lazy" className="cart-items__media-image border-style" />
          </a>
        ) : null}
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
          {options.length ? (
            <dl className="cart-items__variants">
              {options.map((v, i) => (
                <div className="cart-items__variant" key={i}>
                  <dt className="visually-hidden">Option:</dt>
                  <dd>
                    {v}
                    {i < options.length - 1 ? ', ' : null}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
        <div className="cart-items__unit-price-wrapper">
          <div>
            <span className="visually-hidden">{line.accountPrice ? 'Your price' : onSale ? 'Sale price' : 'Price'}</span>
            <span>{money(line.price)}</span>
            {onSale ? (
              <>
                <span className="visually-hidden">{line.accountPrice ? 'Shop price' : 'Regular price'}</span>
                <s className="compare-at-price">{money(line.compareAtPrice)}</s>
              </>
            ) : null}
          </div>
        </div>
      </td>
      <td className="cart-items__quantity" role="cell" headers="quantity">
        <div className="cart-items__quantity-controls">
          {embroideryGroupOf(line) ? <FixedQuantity n={line.quantity} /> : <QuantitySelector line={line} />}
          <button className="button cart-items__remove" type="button" aria-label={embroideryGroupOf(line) ? 'Remove the whole embroidery order' : `Remove ${line.productTitle}`} onClick={() => (embroideryGroupOf(line) ? setAsking(true) : remove(line.key))}>
            {DeleteIcon}
            <span className="visually-hidden">Remove</span>
          </button>
        <LeaveConfirm open={asking} title="Remove this embroidery order?" text="All its lines come out of your cart together: the items, logos, setup and names." stayLabel="Keep it" leaveLabel="Remove" onStay={() => setAsking(false)} onLeave={() => { setAsking(false); remove(line.key); }} />

        </div>
      </td>
      <td className="cart-items__price cart-secondary-typography" role="cell" headers="productTotal">
        <text-component value={total}>{total}</text-component>
      </td>
    </tr>
  );
}

function Summary() {
  const { subtotal } = useCart();
  const [code, setCode] = useState('');
  const total = money(subtotal);
  return (
    <div className="cart-drawer__summary">
      <div className="cart-totals">
        <div className="cart-totals__original-container cart-primary-typography" />
        <div className="cart-actions">
          <accordion-custom className="cart-discount">
            <details>
              <summary className="cart-discount__summary">
                <span className="cart-discount__label cart-primary-typography">Discount</span>
                <span className="cart-totals__icon">{PlusIcon}</span>
              </summary>
              <div className="details-content">
                <div id="cart-discount-disclosure">
                  <cart-discount-component data-section-id="cart-drawer-section">
                    <div className="cart-discount__content">
                      {/* TODO(backend): discount codes are applied by the new cart/checkout API */}
                      <form className="cart-discount__form" onSubmit={(e) => e.preventDefault()}>
                        <label htmlFor="cart-discount" className="visually-hidden">
                          Discount code
                        </label>
                        <input
                          id="cart-discount"
                          className="cart-discount__input"
                          type="text"
                          name="discount"
                          size={8}
                          placeholder="Discount code"
                          required
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                        />
                        <button type="submit" className="button cart-discount__button">
                          Apply
                        </button>
                      </form>
                    </div>
                  </cart-discount-component>
                </div>
              </div>
            </details>
          </accordion-custom>
        </div>
        <div className="cart-totals__container">
          <span className="cart-totals__item cart-totals__total" role="status">
            <span className="cart-totals__total-label cart-primary-typography">Estimated total</span>
            <text-component value={total} className="cart-totals__total-value cart-secondary-typography" data-testid="cart-total-value" data-cart-subtotal="">
              {total}
            </text-component>
          </span>
          <div className="cart-totals__item cart-totals__tax-note cart-primary-typography">
            <small>Taxes and shipping calculated at checkout.</small>
          </div>
        </div>
      </div>
      <div className="cart__ctas">
        <button type="submit" id="checkout" className="cart__checkout-button button" name="checkout" form="cart-form">
          <span className="button-text">Check out</span>
        </button>
      </div>
    </div>
  );
}

export function CartDrawer() {
  const cart = useCart();
  const { isOpen, close, lines, count } = cart;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const pathname = usePathname();

  // Open/close the modal with the theme's slide animation
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    const animates = () => getComputedStyle(d).animationName !== 'none';
    if (isOpen && !d.open) {
      d.classList.remove('theme-drawer__dialog--closing');
      d.classList.add('theme-drawer__dialog--opening');
      d.showModal();
      document.documentElement.style.overflow = 'hidden';
      const done = (e?: Event) => {
        if (e && e.target !== d) return;
        d.classList.remove('theme-drawer__dialog--opening');
        d.removeEventListener('animationend', done);
      };
      if (animates()) {
        d.addEventListener('animationend', done);
        setTimeout(() => done(), 600); // fallback when the animation doesn't run (hidden tab)
      } else done();
    } else if (!isOpen && d.open) {
      d.classList.remove('theme-drawer__dialog--opening');
      d.classList.add('theme-drawer__dialog--closing');
      document.documentElement.style.overflow = '';
      const done = (e?: Event) => {
        if (e && e.target !== d) return;
        d.removeEventListener('animationend', done);
        d.classList.remove('theme-drawer__dialog--closing');
        if (d.open && !d.classList.contains('theme-drawer__dialog--opening')) d.close();
      };
      if (animates()) {
        d.addEventListener('animationend', done);
        setTimeout(() => done(), 600); // fallback when the animation doesn't run (hidden tab)
      } else done();
    }
  }, [isOpen]);

  // The drawer closes when the page changes
  useEffect(() => {
    close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // No drawer on the cart page itself (the header cart icon is a link there).
  if (pathname === '/cart') return null;

  return (
    <div id="shopify-section-cart-drawer-section" className="shopify-section">
      <theme-drawer id="cart-drawer" data-skip-node-update="" open={isOpen ? '' : undefined}>
        <dialog
          ref={dialogRef}
          className="theme-drawer__dialog color-custom-drawer"
          aria-labelledby="cart-drawer-heading"
          cart-summary-sticky="true"
          onCancel={(e) => {
            // Esc: animate out instead of closing instantly
            e.preventDefault();
            close();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) close();
          }}
        >
          <cart-drawer-component>
            <div className={cx('cart-drawer__inner', lines.length === 0 && 'cart-drawer--empty')}>
              {lines.length === 0 ? (
                <div className="theme-drawer__header">
                  <button onClick={close} className="theme-drawer__close-button cart-drawer__close-button--empty" type="button" aria-label="Close">
                    <span className="svg-wrapper">{CloseIcon}</span>
                  </button>
                </div>
              ) : (
                <div className="theme-drawer__header">
                  <h2 className="theme-drawer__title h4" id="cart-drawer-heading">
                    Cart
                    <span className="theme-drawer__badge" aria-hidden="true" data-maintain-ratio={count <= 99 ? '' : undefined}>
                      {count}
                    </span>
                    <span className="visually-hidden">Total items in cart: {count}</span>
                  </h2>
                  <button className="theme-drawer__close-button" onClick={close} type="button" aria-label="Close">
                    <span className="svg-wrapper">{CloseIcon}</span>
                  </button>
                </div>
              )}
              <cart-items-component className="cart-items-component" data-drawer="" data-section-id="cart-drawer-section">
                {lines.length === 0 ? (
                  <EmptyContent />
                ) : (
                  <scroll-hint className="cart-drawer__content" aria-label="Cart">
                    <scroll-hint className="cart-drawer__items">
                      <div className="cart-items__wrapper">
                        <span className="visually-hidden" aria-hidden="true">
                          {count}
                        </span>
                        <form
                          action="/cart"
                          className="cart-form"
                          id="cart-form"
                          method="post"
                          onSubmit={(e) => {
                            // TODO(backend): checkout. Until the new backend exists, continue on the cart page.
                            e.preventDefault();
                            close();
                            router.push('/cart');
                          }}
                        >
                          <div className="cart-items spacing-style">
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
                                {arrangeLines(lines).map(({ line: l, addon }) => (addon ? <AddonRow key={l.key} line={l} /> : <LineRow key={l.key} line={l} />))}
                              </tbody>
                            </table>
                          </div>
                        </form>
                      </div>
                    </scroll-hint>
                    <Summary />
                  </scroll-hint>
                )}
              </cart-items-component>
            </div>
          </cart-drawer-component>
        </dialog>
      </theme-drawer>
    </div>
  );
}
