'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';

// Port of the <ml-promo-popup> custom element in sections/ml-promo-popup.liquid.
// - Opens `delay` seconds after the visitor's first interaction (click, tap, key, wheel), at most once per
//   `days` days and never more than once a week (localStorage, keyed by campaign "ml-promo-<campaign>").
// - Never on quiet pages: product, quote, contact, cart, checkout, account (pre-production test 13 Dec 2026,
//   finding 14: it opened on every visit after 2 s).
// - Closing (x, "No thanks", backdrop, Esc) or following a link remembers it.
// - Never opens on top of another open modal dialog (cart, search, menu).
// - Each time it opens: 2 men's + 2 women's sale products picked at random.

export type PromoItem = {
  id: number;
  gender: 'men' | 'women' | '';
  url: string;
  title: string;
  price: string;
  compare: string;
  image: { src: string; srcSet?: string; width: number; height?: number; alt: string } | null;
};

type Props = {
  sectionId: string;
  storageKey: string;
  delay: number;
  days: number;
  eyebrow?: string;
  heading?: string;
  text?: string;
  buttonLabel?: string;
  buttonLink: string;
  dismissLabel?: string;
  items: PromoItem[];
  fallbackImage: { src: string; width: number; height?: number } | null;
};

/** Server order: first 2 men's and first 2 women's (everything without "women" counts as men's). */
function initialChoice(items: PromoItem[]): number[] {
  let men = 0;
  let women = 0;
  const chosen: number[] = [];
  for (const item of items) {
    const g = item.gender === 'women' ? 'women' : 'men';
    if (g === 'men' && men < 2) {
      men++;
      chosen.push(item.id);
    } else if (g === 'women' && women < 2) {
      women++;
      chosen.push(item.id);
    }
  }
  return chosen;
}

function shuffled<T>(list: T[]): T[] {
  const group = [...list];
  for (let i = group.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [group[i], group[j]] = [group[j], group[i]];
  }
  return group;
}

/** Pages where no popup opens: buying, asking, signing in, and reading the policies (finding 14). */
export const QUIET_PAGES = /^\/(checkout|cart|embroidery|account|order|quote|proof|products|pages\/(contact|request-for-quote|privacy|terms))(\/|$)/;
export const quietPage = () => QUIET_PAGES.test(window.location.pathname);

const INTERACTED = 'ml-interacted';
const INTERACTIONS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** Runs `fn` once the visitor has interacted with the site this visit (now, if they already have).
 *  Returns a cleanup. Popups never open before that (finding 14). */
export function afterFirstInteraction(fn: () => void): () => void {
  try {
    if (sessionStorage.getItem(INTERACTED)) {
      fn();
      return () => {};
    }
  } catch {}
  const on = () => {
    off();
    try {
      sessionStorage.setItem(INTERACTED, '1');
    } catch {}
    fn();
  };
  const off = () => INTERACTIONS.forEach((t) => window.removeEventListener(t, on, true));
  INTERACTIONS.forEach((t) => window.addEventListener(t, on, { capture: true, passive: true }));
  return off;
}

const WEEK_DAYS = 7;

export function anotherModalOpen(except?: HTMLDialogElement | null): boolean {
  try {
    return [...document.querySelectorAll('dialog:modal')].some((d) => d !== except);
  } catch {
    return false;
  }
}

export function MlPromoPopupClient(props: Props) {
  const { sectionId, storageKey, delay, days, items } = props;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<number[]>(() => initialChoice(items));
  // The close × has no background: black over a light image corner (or the white body), white over a dark one.
  const [closeTone, setCloseTone] = useState<'dark' | 'light'>('dark');
  const imageSrc = props.fallbackImage?.src;
  useEffect(() => {
    if (!imageSrc) return;
    let live = true;
    cornerIsDark(imageSrc).then((dark) => live && setCloseTone(dark ? 'light' : 'dark'));
    return () => {
      live = false;
    };
  }, [imageSrc]);

  // Remembered across visits: at most once a week, or once per `days` when that is longer
  const remember = useCallback(() => {
    try {
      localStorage.setItem(storageKey, String(Date.now()));
    } catch {}
  }, [storageKey]);

  const seenRecently = useCallback(() => {
    try {
      const seen = Number(localStorage.getItem(storageKey) || 0);
      return seen > 0 && Date.now() - seen < Math.max(days, WEEK_DAYS) * 86400000;
    } catch {
      return true; // no storage: we can't remember, so don't show it at all
    }
  }, [days, storageKey]);

  // 2 men's + 2 women's at random (men first, then women); fill up to 4 if one group is short
  const shuffle = useCallback(() => {
    if (!items.length) return;
    const men = shuffled(items.filter((i) => i.gender !== 'women'));
    const women = shuffled(items.filter((i) => i.gender === 'women'));
    const next = [...men.slice(0, 2), ...women.slice(0, 2)];
    [...men.slice(2), ...women.slice(2)].forEach((i) => next.length < 4 && next.push(i));
    setChosen(next.map((i) => i.id));
  }, [items]);

  const open = useCallback(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    shuffle();
    // Don't stack on top of another open dialog (cart, search, menu)
    if (dialog.open || anotherModalOpen()) return;
    dialog.showModal();
    remember();
  }, [shuffle, remember]);

  const close = useCallback(() => {
    remember();
    dialogRef.current?.close();
  }, [remember]);

  useEffect(() => {
    // Never interrupt buying, asking or signing in (QA loop 2026-12-03, L1 S-11 / O-32; finding 14)
    if (quietPage() || seenRecently()) return;
    let timer: number | undefined;
    const off = afterFirstInteraction(() => {
      timer = window.setTimeout(() => !seenRecently() && open(), delay * 1000);
    });
    return () => {
      off();
      window.clearTimeout(timer);
    };
  }, [seenRecently, open, delay]);

  const onDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const target = event.target as Element;
    // A click on the backdrop lands on the dialog itself
    if (target === dialogRef.current || target.closest('[data-close]')) close();
  };

  const byId = new Map(items.map((i) => [i.id, i]));
  const ordered = [...items.filter((i) => !chosen.includes(i.id)), ...chosen.map((id) => byId.get(id)!).filter(Boolean)];
  const titleId = `MlPromoTitle-${sectionId}`;

  return (
    <ml-promo-popup className="ml-sec" data-key={storageKey} data-delay={String(delay)} data-days={String(days)} data-section-id={sectionId}>
      <dialog ref={dialogRef} className="ml-promo" aria-labelledby={titleId} onClick={onDialogClick} onCancel={remember}>
        <button type="button" className="ml-promo__close" data-close="" data-tone={closeTone} aria-label="Close dialog">
          <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false">
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        </button>
        {props.fallbackImage && (
          <div className="ml-promo__media">
            { }
            <img src={props.fallbackImage.src} alt="" width={props.fallbackImage.width} height={props.fallbackImage.height} loading="lazy" />
          </div>
        )}
        <div className="ml-promo__body">
          {props.eyebrow && <p className="ml-eyebrow">{props.eyebrow}</p>}
          <h2 id={titleId} className="ml-title">
            {props.heading}
          </h2>
          {props.text && <div className="ml-promo__text" dangerouslySetInnerHTML={{ __html: props.text }} />}
          {items.length > 0 && (
            <ul className="ml-promo__products" role="list">
              {ordered.map((p) => (
                <li key={p.id} data-gender={p.gender === 'women' ? 'women' : 'men'} hidden={!chosen.includes(p.id)}>
                  <a className="ml-promo__product" href={p.url} data-close-on-click="" onClick={remember}>
                    <span className="ml-promo__product-media">
                      {p.image && (
                         
                        <img
                          src={p.image.src}
                          srcSet={p.image.srcSet}
                          sizes="130px"
                          alt={p.image.alt}
                          width={p.image.width}
                          height={p.image.height}
                          loading="lazy"
                        />
                      )}
                    </span>
                    <span className="ml-promo__product-title">{p.title}</span>
                    <span className="ml-promo__product-price">
                      <span className="visually-hidden">Sale price</span>
                      <span className="ml-promo__product-sale">{p.price}</span>
                      <span className="visually-hidden">Regular price</span>
                      <s>{p.compare}</s>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className="ml-promo__actions">
            {props.buttonLabel && (
              <a className="ml-btn ml-btn--accent" href={props.buttonLink} data-close-on-click="" onClick={remember}>
                {props.buttonLabel}
              </a>
            )}
            {props.dismissLabel && (
              <button type="button" className="ml-promo__dismiss" data-close="">
                {props.dismissLabel}
              </button>
            )}
          </div>
        </div>
      </dialog>
    </ml-promo-popup>
  );
}

/** Whether the top-right corner of an image (where the close × sits) is dark. Falls back to dark (white ×)
 *  when the image can't be read (no CORS), since a photo is more often dark than white there. */
export function cornerIsDark(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = 40;
        const h = Math.max(1, Math.round((w * img.naturalHeight) / img.naturalWidth));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(true);
        ctx.drawImage(img, 0, 0, w, h);
        const box = ctx.getImageData(Math.round(w * 0.75), 0, w - Math.round(w * 0.75), Math.max(1, Math.round(h * 0.3))).data;
        let sum = 0;
        for (let i = 0; i < box.length; i += 4) sum += 0.2126 * box[i] + 0.7152 * box[i + 1] + 0.0722 * box[i + 2];
        resolve(sum / (box.length / 4) < 150);
      } catch {
        resolve(true);
      }
    };
    img.onerror = () => resolve(true);
    img.src = src;
  });
}
