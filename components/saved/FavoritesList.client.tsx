'use client';

import { useEffect, useState } from 'react';
import { useCart } from '@/lib/cart';
import { priceText } from '@/lib/format';
import { installSavedButtons, removeSaved, useSavedItems, type SavedItem } from './saved-store';

// The favorites list: products saved with the heart buttons (kept in this browser, see saved-store.ts),
// refreshed with today's price and stock from /api/products. Products without options can be added
// to the cart here; others link to the product page to pick a size or colour.

type Live = {
  handle: string;
  title: string;
  url: string;
  image: string;
  price: number;
  priceVaries: boolean;
  compareAt: number | null;
  available: boolean;
  variant: { id: number; sku: string | null; title: string | null } | null;
};

const Heart = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z" />
  </svg>
);

export function FavoritesList({ waNumber, signedIn = false }: { waNumber: string; signedIn?: boolean }) {
  const list = useSavedItems();
  const cart = useCart();
  const [ready, setReady] = useState(false);
  const [live, setLive] = useState<Record<string, Live>>({});
  const [added, setAdded] = useState<string | null>(null);
  const [origin, setOrigin] = useState('');

  useEffect(() => {
    installSavedButtons();
    setOrigin(window.location.origin);
    setReady(true);
  }, []);

  // Fetch current details for anything not fetched yet
  const missing = list.filter((i) => !live[i.handle]).map((i) => i.handle);
  const missingKey = missing.join(',');
  useEffect(() => {
    if (!missingKey) return;
    let cancelled = false;
    fetch(`/api/products?handles=${encodeURIComponent(missingKey)}`)
      .then((r) => r.json())
      .then((d: { products: Live[] }) => {
        if (cancelled) return;
        setLive((prev) => ({ ...prev, ...Object.fromEntries(d.products.map((p) => [p.handle, p])) }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [missingKey]);

  if (!ready) return <div className="ml-fav__loading" aria-busy="true" />;

  if (!list.length) {
    return (
      <div className="ml-fav__empty">
        <span className="ml-fav__empty-icon">
          <Heart />
        </span>
        <h2>No favorites yet</h2>
        <p>Tap the heart on any product to keep it here.{signedIn ? ' Your list follows you to any device you sign in on.' : ' Sign in to keep your list on every device.'}</p>
        <a className="ml-fav__btn ml-fav__btn--solid" href="/collections/all">
          Browse products
        </a>
      </div>
    );
  }

  const msg = 'Hi Mr. Loriku, can I get a quote for these?\n' + list.map((i) => `- ${i.title}: ${origin}${i.url}`).join('\n');
  const waHref = `https://wa.me/${waNumber}?text=${encodeURIComponent(msg)}`;

  const addToCart = (i: SavedItem, p: Live) => {
    if (!p.variant) return;
    cart.add({
      variantId: p.variant.id,
      productHandle: p.handle,
      productTitle: p.title,
      variantTitle: p.variant.title,
      sku: p.variant.sku,
      price: p.price,
      compareAtPrice: p.compareAt,
      image: p.image || i.image || null,
    });
    setAdded(p.handle);
    window.setTimeout(() => setAdded((h) => (h === p.handle ? null : h)), 1800);
    cart.open();
  };

  const clearAll = () => {
    if (!window.confirm(`Remove all ${list.length} favorites?`)) return;
    list.forEach((i) => removeSaved(i.handle));
  };

  return (
    <>
      <div className="ml-fav__bar">
        <p className="ml-fav__count">
          {list.length} {list.length === 1 ? 'item' : 'items'}
        </p>
        <div className="ml-fav__actions">
          <a className="ml-fav__btn" href={waHref} target="_blank" rel="noopener" data-no-smooth="">
            Send list on WhatsApp
          </a>
          <a className="ml-fav__btn ml-fav__btn--solid" href="/pages/request-for-quote">
            Get a quote
          </a>
          <button type="button" className="ml-fav__link" onClick={clearAll}>
            Clear all
          </button>
        </div>
      </div>

      <ul className="ml-fav__grid list-unstyled" role="list">
        {list.map((i) => {
          const p = live[i.handle];
          const title = p?.title ?? i.title;
          const image = p?.image || i.image;
          return (
            <li className="ml-fav__item" key={i.handle}>
              <a className="ml-fav__media" href={i.url}>
                {image ? <img src={image} alt="" loading="lazy" width={600} height={600} /> : null}
                {p?.compareAt ? <span className="ml-fav__badge">Sale</span> : null}
              </a>
              <button type="button" className="ml-fav__remove" aria-label={`Remove ${title} from favorites`} onClick={() => removeSaved(i.handle)}>
                <Heart />
              </button>
              <a className="ml-fav__name" href={i.url}>
                {title}
              </a>
              <p className="ml-fav__price">
                {p ? (
                  <>
                    <span className={p.compareAt ? 'ml-fav__now' : undefined}>
                      {p.priceVaries && p.price > 0 ? 'From ' : ''}
                      {priceText(p.price)}
                    </span>
                    {p.compareAt && p.price > 0 ? <s>{priceText(p.compareAt)}</s> : null}
                  </>
                ) : (
                  <span>{i.price}</span>
                )}
              </p>
              {p && !p.available ? <p className="ml-fav__stock">Out of stock</p> : null}
              {p === undefined ? null : p.variant ? (
                <button type="button" className="ml-fav__btn ml-fav__btn--solid ml-fav__cta" onClick={() => addToCart(i, p)}>
                  {added === p.handle ? 'Added ✓' : 'Add to cart'}
                </button>
              ) : (
                <a className="ml-fav__btn ml-fav__cta" href={i.url}>
                  {p.available ? 'Choose options' : 'View product'}
                </a>
              )}
            </li>
          );
        })}
      </ul>
      {signedIn ? <p className="ml-fav__note">Your favorites follow you to any device you sign in on.</p> : <p className="ml-fav__note">Signed in, your favorites follow you to any device. Otherwise they stay on this one. <a href="/account/login?next=/favorites">Sign in</a></p>}
    </>
  );
}
