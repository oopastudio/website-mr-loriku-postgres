'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { BrandingConfig, BrandingSize } from './product-information.client';
import { Outline, type View } from '@/components/embroidery/GarmentViews.client';
import { LeaveConfirm } from '@/components/embroidery/LeaveConfirm.client';
import { QUOTE_PAGE, QUOTE_PREFILL, QUOTED_NOTE, type QuotePrefill } from '@/lib/sticker-quote';

// Port of blocks/ml-branding.liquid (the <ml-branding> "Customize" studio), reworked so every part of a
// decoration is optional: each decoration has a position, a logo and a text, and the customer fills in any
// combination of them (only a position, only a logo, only a text, logo + text, all three...). A decoration
// needs at least one of the three. Anything left open is settled with the customer on the proof.
// Saved choices become cart line properties (passed up through onChange and attached on add to cart).
// TODO(backend): logo files can't be stored in the localStorage cart; only the file name is kept.
// The "_Decoration n ... variant" properties carry the decoration product variant ids for the backend to charge.

export type BrandingProperties = Record<string, string>;

type Method = 'Embroidery' | 'UV DTF sticker' | '';
type Part = 'logo' | 'text';
type LogoSource = 'upload' | 'on-file' | 'email';
type Card = {
  n: number;
  pos: string; // '' = not chosen; we suggest one on the proof
  logo: boolean;
  logoSize: number;
  src: LogoSource;
  file: File | null;
  text: boolean;
  words: string;
  textSize: number;
};

// Approximate marker spots (% of the product photo). Left chest is the wearer's left, so the viewer's right.
// Arms sit on the left and right side views (Han, 3 Dec 2026), drawn as outlines since products have no side photos.
const SPOTS: Record<string, { view: View; x: number; y: number; w: number }> = {
  'Left chest': { view: 'front', x: 62, y: 35, w: 12 },
  'Right chest': { view: 'front', x: 38, y: 35, w: 12 },
  'Left arm': { view: 'left', x: 54, y: 27.3, w: 15 },
  'Right arm': { view: 'right', x: 46, y: 27.3, w: 15 },
  Back: { view: 'back', x: 50, y: 32, w: 28 },
  Front: { view: 'front', x: 50, y: 42, w: 24 },
  Side: { view: 'front', x: 30, y: 45, w: 16 },
};
// The same spots on the polo drawing (GarmentViews' 200 × 220 outline), used for garments taking embroidery
const DRAWN: Record<string, { x: number; y: number; w: number }> = {
  'Left chest': { x: 62, y: 35.5, w: 12 },
  'Right chest': { x: 38, y: 35.5, w: 12 },
  Back: { x: 50, y: 47.7, w: 26 },
  Front: { x: 50, y: 50, w: 22 },
  Side: { x: 32, y: 55, w: 12 },
};
const NOT_A_TOP = /\b(cap|hat|beanie|bag|apron)s?\b/i;
const SRC: Record<LogoSource, string> = { upload: 'uploaded', 'on-file': 'already with Mr. Loriku', email: 'customer will email it' };
const NO_POSITION = 'Position to be advised';
const money = (cents: number) => '$' + (cents / 100).toFixed(2);
const img1200 = (src: string | null | undefined) => {
  if (!src) return '';
  try {
    const u = new URL(src.startsWith('//') ? `https:${src}` : src);
    u.searchParams.set('width', '1200');
    return u.toString();
  } catch {
    return src;
  }
};

type Item = Card & {
  logoSizes: BrandingSize[];
  textSizes: BrandingSize[];
  logoSizeObj: BrandingSize | null; // only when the logo is included
  textSizeObj: BrandingSize | null; // only when the text is included
};

export function MlBranding({
  config,
  productTitle,
  productHandle,
  quantity,
  variantId,
  onChange,
}: {
  config: BrandingConfig;
  productTitle: string;
  productHandle: string;
  quantity: number;
  variantId: number | null;
  onChange: (p: BrandingProperties | null) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [method, setMethod] = useState<Method>('');
  const [cards, setCards] = useState<Card[]>([]);
  const [notes, setNotes] = useState('');
  const [tab, setTab] = useState<'method' | 'decorate' | 'review'>('method');
  const [view, setView] = useState<View>('front');
  const [front, setFront] = useState(img1200(config.front));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [box, setBox] = useState({ w: 0, h: 0, r: 1 });
  const seq = useRef(0);
  const back = config.back ? img1200(config.back) : null;
  const [sending, setSending] = useState(false);
  // Stickers have no price here: they are quoted (Han, 3 Dec 2026)
  const quoted = method === 'UV DTF sticker';

  const positions = method ? config.positions[method] ?? [] : [];
  const sizesFor = (part: Part) => (method ? [...(config.sizes[method]?.[part] ?? [])].sort((a, b) => a.price - b.price) : []);
  const items: Item[] = cards.map((c) => {
    const logoSizes = sizesFor('logo');
    const textSizes = sizesFor('text');
    return {
      ...c,
      logoSizes,
      textSizes,
      logoSizeObj: c.logo ? logoSizes[c.logoSize] ?? null : null,
      textSizeObj: c.text ? textSizes[c.textSize] ?? null : null,
    };
  });

  // New logos pay a one-off setup fee matched to their size; logos already on file don't
  const setupFor = (i: Item) => {
    if (!i.logo || i.src === 'on-file' || !i.logoSizeObj || !method) return null;
    const fees = config.sizes[method]?.setup ?? [];
    const t = i.logoSizeObj.title;
    if (/detail/i.test(t)) return fees.find((f) => /detail/i.test(f.title)) ?? null;
    if (/small/i.test(t)) return fees.find((f) => /small/i.test(f.title)) ?? null;
    return fees.find((f) => /big\)/i.test(f.title)) ?? null;
  };
  const isEmpty = (c: Card) => !c.pos && !c.logo && !c.text;
  const describe = (i: Item) => {
    const parts = [i.pos || NO_POSITION];
    if (i.logo) parts.push(`Logo (${i.src === 'upload' && i.file ? i.file.name : SRC[i.src]})${i.logoSizeObj ? ` · ${i.logoSizeObj.title}` : ''}`);
    if (i.text) parts.push(`Text "${i.words.trim()}"${i.textSizeObj ? ` · ${i.textSizeObj.title}` : ''}`);
    if (!i.logo && !i.text) parts.push('Logo or text to be advised');
    return parts.join(' · ');
  };
  const itemPrice = (i: Item) => (i.logoSizeObj?.price || 0) + (i.textSizeObj?.price || 0);
  const totals = () => {
    let each = 0;
    let setup = 0;
    items.forEach((i) => {
      each += itemPrice(i);
      setup += setupFor(i)?.price || 0;
    });
    return { each, setup };
  };
  // Decorations with only a position have nothing to price yet: they're quoted on the proof
  const toQuote = items.filter((i) => i.pos && !i.logo && !i.text).length;
  const priceText = () => {
    if (quoted) return ''; // (Han, 3 Dec 2026: stickers are quoted, no "Branding price")
    const { each, setup } = totals();
    const parts: string[] = [];
    if (each || setup) parts.push(`${money(each)} per item${setup ? ` + ${money(setup)} one-off setup` : ''}`);
    if (toQuote) parts.push(`${toQuote} embroidery spot${toQuote > 1 ? 's' : ''} priced on the proof`);
    return parts.join(' · ');
  };
  const summary = () => {
    const n = items.length;
    return [method === 'Embroidery' ? '' : method, n ? `${n} spot${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  };
  const validate = () => {
    if (!method) return 'Choose a method first.';
    if (!items.length) return 'Add at least one embroidery.';
    for (const i of items) {
      if (isEmpty(i)) return 'Each embroidery needs at least a position, a logo or a text. Fill one in, or remove the empty one.';
      if (i.logo && i.logoSizes.length && !i.logoSizeObj) return 'Choose a size for each logo.';
      if (i.text && i.textSizes.length && !i.textSizeObj) return 'Choose a size for each text.';
      if (i.logo && i.src === 'upload' && !i.file) return 'Upload each logo, or pick "Already sent" or "I\'ll email it".';
      if (i.text && !i.words.trim()) return 'Type the text you want, or untick Text.';
    }
    return '';
  };
  const properties = (): BrandingProperties | null => {
    if (validate()) return null;
    const p: BrandingProperties = { Branding: method };
    // A sticker is labelled as one, not "Embroidery 1" (QA loop 2026-12-03, W5-8)
    const word = method === 'Embroidery' ? 'Embroidery' : 'Sticker';
    items.forEach((i, idx) => {
      const n = idx + 1;
      p[`${word} ${n}`] = describe(i);
      if (i.logoSizeObj) p[`_Decoration ${n} logo variant`] = String(i.logoSizeObj.id);
      if (i.textSizeObj) p[`_Decoration ${n} text variant`] = String(i.textSizeObj.id);
      const fee = setupFor(i);
      if (fee) p[`_Decoration ${n} setup variant`] = String(fee.id);
      if (i.logo && i.src === 'upload' && i.file) p[`${word} ${n} file`] = i.file.name; // TODO(backend): upload the file
    });
    if (notes.trim()) p['Branding notes'] = notes.trim();
    const price = priceText();
    if (price) p['Branding price'] = price;
    return p;
  };

  const reset = () => {
    setSaved(false);
    setMethod('');
    setCards([]);
    setNotes('');
    setError('');
    onChange(null);
  };

  const goto = (t: typeof tab) => setTab(t !== 'method' && !method ? 'method' : t);
  // Garments taking embroidery are shown on the polo drawing in every view (Han, 3 Dec 2026); stickers and
  // caps or bags keep the product photo
  const drawn = !!config.canEmb && method !== 'UV DTF sticker' && !NOT_A_TOP.test(productTitle);
  const hasBack = drawn || !!back;
  const showView = (v: View) => setView(v === 'back' && !hasBack ? 'front' : v);
  const sideView = view === 'left' || view === 'right';
  const outline = sideView || drawn;
  // Side views only when the chosen method offers an arm position
  const arms = (method ? config.positions[method] ?? [] : []).some((p) => SPOTS[p]?.view === 'left' || SPOTS[p]?.view === 'right');

  const open = () => {
    setFront(img1200((variantId && config.variantImages[variantId]) || config.front));
    setTab(saved ? 'review' : 'method');
    dialog.current?.showModal();
  };
  // Closing an unsaved studio with decorations in it asks first (Han, 3 Dec 2026)
  const [asking, setAsking] = useState(false);
  const requestClose = () => (!saved && cards.some((c) => !isEmpty(c)) ? setAsking(true) : close());
  const close = () => {
    setAsking(false);
    dialog.current?.close();
    // Never saved: drop the draft. Saved: keep what's valid as the cart-bound properties.
    if (!saved) reset();
    else {
      const p = properties();
      if (p) onChange(p);
    }
  };
  // (Han, 3 Dec 2026: stickers go to the quote form.) Uploads image artwork the quote form can carry, then opens
  // the quote form with the product, quantity and the sticker choices filled in. Nothing goes in the cart.
  const requestQuote = async () => {
    const msg = validate();
    setError(msg);
    if (msg) return;
    setSending(true);
    const art: string[] = [];
    for (const [idx, i] of items.entries()) {
      if (!i.logo || i.src !== 'upload' || !i.file) continue;
      let url = '';
      if (i.file.type.startsWith('image/') && !/svg/.test(i.file.type) && i.file.size <= 10 * 1024 * 1024) {
        try {
          const body = new FormData();
          body.append('photo', i.file, i.file.name);
          const r = await fetch('/api/quote/upload', { method: 'POST', body, headers: { Accept: 'application/json' } });
          url = r.ok ? ((await r.json())?.url ?? '') : '';
        } catch {}
      }
      art.push(url ? `Sticker ${idx + 1} artwork: ${window.location.origin}${url}` : `Sticker ${idx + 1} artwork: ${i.file.name} (I’ll email it)`);
    }
    const text = ['UV DTF stickers:', ...items.map((i, idx) => `${idx + 1}. ${describe(i)}`), ...(notes.trim() ? [`Notes: ${notes.trim()}`] : []), ...art].join('\n');
    const prefill: QuotePrefill = { handle: productHandle, title: productTitle, variantId, quantity: Math.max(1, quantity || 1), notes: text };
    try { sessionStorage.setItem(QUOTE_PREFILL, JSON.stringify(prefill)); } catch {}
    onChange(null);
    window.location.assign(`${QUOTE_PAGE}#quote`);
  };

  const save = () => {
    if (quoted) return void requestQuote();
    const msg = validate();
    setError(msg);
    if (msg) return;
    setSaved(true);
    onChange(properties());
    dialog.current?.close();
  };

  const addCard = () => {
    if (!method) return goto('method');
    if (cards.length >= config.max) return;
    const n = ++seq.current;
    setCards((cs) => [...cs, { n, pos: '', logo: false, logoSize: 0, src: 'upload', file: null, text: false, words: '', textSize: 0 }]);
    setError('');
  };
  const updateCard = (n: number, patch: Partial<Card>) => {
    setCards((cs) => cs.map((c) => (c.n === n ? { ...c, ...patch } : c)));
    setError('');
  };

  // Redraw markers whenever the preview changes size (dialog opening, rotation)
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox((b) => ({ ...b, w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Object URLs for uploaded logo previews
  const urls = useMemo(() => {
    const m = new Map<number, string>();
    cards.forEach((c) => {
      if (c.logo && c.file && /^image\/(png|jpe?g|svg\+xml|webp)$/.test(c.file.type)) m.set(c.n, URL.createObjectURL(c.file));
    });
    return m;
  }, [cards]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  // Markers on the photo for decorations with a position; items sharing a spot stack downwards
  const ratio = outline ? 200 / 220 : box.r; // the outline drawing is 200 × 220
  const iw = Math.min(box.w, box.h * ratio);
  const ih = iw / ratio;
  const ox = (box.w - iw) / 2;
  const oy = (box.h - ih) / 2;
  const stack: Record<string, number> = {};
  const marks = items.flatMap((i) => {
    const spot = SPOTS[i.pos] && { ...SPOTS[i.pos], ...(drawn ? DRAWN[i.pos] : null) };
    if (!spot || spot.view !== view || !iw) return [];
    const k = (stack[i.pos] = (stack[i.pos] || 0) + 1);
    const sizes = i.logo ? i.logoSizes : i.textSizes;
    const sizeObj = i.logo ? i.logoSizeObj : i.textSizeObj;
    const rank = sizeObj && sizes.length > 1 ? sizes.indexOf(sizeObj) / (sizes.length - 1) : 0.5;
    const w = ((iw * spot.w) / 100) * (0.75 + rank * 0.5);
    const y = oy + (ih * spot.y) / 100 + (k - 1) * w * 0.7;
    const url = urls.get(i.n);
    const label = !i.logo && !i.text ? '?' : [i.logo && !url ? 'LOGO' : '', i.text ? i.words.trim() || 'TEXT' : ''].filter(Boolean).join(' + ');
    const kind = i.logo ? 'logo' : i.text ? 'text' : 'spot';
    return [
      <div
        key={i.n}
        className={`ml-studio__mark ml-studio__mark--${kind}`}
        style={{ left: ox + (iw * spot.x) / 100 + 'px', top: y + 'px', ...(i.logo ? { width: w + 'px' } : { maxWidth: w * 2 + 'px', minWidth: w * 0.6 + 'px' }) }}
      >
        {url ? <img alt="" src={url} /> : null}
        {label ? <span>{label}</span> : null}
      </div>,
    ];
  });

  const price = priceText();
  const full = items.length >= config.max;

  const sizePills = (i: Item, part: Part) => {
    const sizes = part === 'logo' ? i.logoSizes : i.textSizes;
    const value = part === 'logo' ? i.logoSize : i.textSize;
    if (!sizes.length) return null;
    return (
      <div>
        <div className="ml-card__label">{part === 'logo' ? 'Logo size' : 'Text size'}</div>
        <div className="ml-card__pills">
          {sizes.map((z, idx) => (
            <label className="ml-card__pill" key={z.id}>
              <input
                type="radio"
                name={`mlb-${part}-size-${i.n}`}
                value={idx}
                checked={value === idx}
                onChange={() => updateCard(i.n, part === 'logo' ? { logoSize: idx } : { textSize: idx })}
              />
              <span>
                {quoted ? z.title : `${z.title} · ${money(z.price)}`}
              </span>
            </label>
          ))}
        </div>
      </div>
    );
  };

  const card = (i: Item, idx: number) => (
    <div className={`ml-card${isEmpty(i) ? ' ml-card--empty' : ''}`} key={i.n}>
      <div className="ml-card__head">
        <strong>Embroidery {idx + 1}</strong>
        <button type="button" className="ml-card__remove" aria-label={`Remove embroidery ${idx + 1}`} onClick={() => setCards((cs) => cs.filter((c) => c.n !== i.n))}>
          ✕
        </button>
      </div>
      <p className="ml-card__hint">Fill in any of these. Leave the rest and we&apos;ll sort it out on the proof.</p>

      <div className="ml-card__label">
        Position <span className="ml-studio__opt">(optional)</span>
      </div>
      <div className="ml-card__pills">
        {positions.map((p) => (
          <label className="ml-card__pill" key={p}>
            <input
              type="radio"
              name={`mlb-pos-${i.n}`}
              value={p}
              checked={i.pos === p}
              onChange={() => {
                updateCard(i.n, { pos: p });
                if (SPOTS[p]) showView(SPOTS[p].view);
              }}
            />
            <span>{p}</span>
          </label>
        ))}
      </div>

      <div className="ml-card__label">Include</div>
      <div className="ml-card__pills">
        <label className="ml-card__pill ml-card__pill--check">
          <input type="checkbox" checked={i.logo} onChange={(e) => updateCard(i.n, { logo: e.target.checked })} />
          <span>Logo</span>
        </label>
        <label className="ml-card__pill ml-card__pill--check">
          <input type="checkbox" checked={i.text} onChange={(e) => updateCard(i.n, { text: e.target.checked })} />
          <span>Text</span>
        </label>
      </div>

      {i.logo && (
        <div className="ml-card__part">
          <div className="ml-card__label">Logo</div>
          <div className="ml-card__pills">
            {(['upload', 'on-file', 'email'] as const).map((v) => (
              <label className="ml-card__pill" key={v}>
                <input type="radio" name={`${config.blockId}-src-${i.n}`} value={v} checked={i.src === v} onChange={() => updateCard(i.n, { src: v })} />
                <span>{v === 'upload' ? 'Upload' : v === 'on-file' ? 'Already sent to you' : "I'll email it"}</span>
              </label>
            ))}
          </div>
          <input
            className="ml-card__file"
            type="file"
            accept=".png,.jpg,.jpeg,.pdf,.svg,.ai,.eps"
            hidden={i.src !== 'upload'}
            onChange={(e) => updateCard(i.n, { file: e.target.files?.[0] ?? null })}
          />
          {sizePills(i, 'logo')}
        </div>
      )}

      {i.text && (
        <div className="ml-card__part">
          <div className="ml-card__label">Text</div>
          <input
            className="ml-card__input"
            type="text"
            maxLength={40}
            placeholder="e.g. JOSE · SUPERVISOR"
            value={i.words}
            onChange={(e) => updateCard(i.n, { words: e.target.value })}
          />
          {sizePills(i, 'text')}
        </div>
      )}
    </div>
  );

  const stageSrc = view === 'back' && back ? back : front;

  return (
    <>
      <ml-branding className="ml-brand">
        <button type="button" className="ml-brand__pill-btn" onClick={open}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 20h9" />
            <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
          <span>{saved ? 'Customized ✓' : 'Customize'}</span>
        </button>
        <div className="ml-brand__summary" hidden={!saved}>
          <span>{saved ? summary() : ''}</span>
          <button type="button" className="ml-brand__link" onClick={open}>
            Edit
          </button>
          <button type="button" className="ml-brand__link" onClick={reset}>
            Remove
          </button>
        </div>
        <dialog
          className="ml-studio"
          aria-label={`Customize ${productTitle}`}
          ref={dialog}
          onCancel={(e) => {
            e.preventDefault();
            requestClose();
          }}
        >
          <LeaveConfirm open={asking} title="Discard your customization?" onStay={() => setAsking(false)} onLeave={close} />
          <div className="ml-studio__top">
            <p className="ml-studio__title">Customize</p>
            <button type="button" className="ml-studio__close" aria-label="Close" onClick={requestClose}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="ml-studio__body">
            <div className="ml-studio__stage">
              <div className="ml-studio__canvas" ref={canvas}>
                {outline && (
                  <svg className="ml-studio__side-svg" viewBox="0 0 200 220" role="img" aria-label={`${productTitle}, ${view}${sideView ? ' side' : ''}`}>
                    <Outline shape="top" view={view} />
                  </svg>
                )}
                <img
                  alt={productTitle}
                  hidden={outline}
                  src={stageSrc}
                  onLoad={(e) => {
                    const t = e.currentTarget;
                    const el = canvas.current;
                    setBox({ w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0, r: t.naturalWidth / t.naturalHeight || 1 });
                  }}
                />
                {marks}
              </div>
              <div className="ml-studio__views">
                <button type="button" className={`ml-studio__view${view === 'front' ? ' is-active' : ''}`} onClick={() => showView('front')}>
                  Front
                </button>
                <button type="button" className={`ml-studio__view${view === 'back' ? ' is-active' : ''}`} disabled={!hasBack} onClick={() => showView('back')}>
                  Back
                </button>
                {arms && (
                  <>
                    <button type="button" className={`ml-studio__view${view === 'left' ? ' is-active' : ''}`} onClick={() => showView('left')}>
                      Left side
                    </button>
                    <button type="button" className={`ml-studio__view${view === 'right' ? ' is-active' : ''}`} onClick={() => showView('right')}>
                      Right side
                    </button>
                  </>
                )}
              </div>
              <p className="ml-studio__approx">Preview is a guide. We send a proof before production.</p>
            </div>
            <div className="ml-studio__side">
              <div className="ml-studio__tabs" role="tablist" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {(
                  [
                    ['method', 'Method', <path key="p" d="M8 3 4 6v4h3v11h10V10h3V6l-4-3c0 2-2 3-4 3S8 5 8 3Z" />],
                    [
                      'decorate',
                      'Embroidery',
                      <>
                        <rect x="3" y="6" width="18" height="14" rx="2" />
                        <circle cx="12" cy="13" r="3.5" fill="#fff" />
                        <rect x="8" y="3" width="8" height="4" rx="1" />
                      </>,
                    ],
                    ['review', 'Review', <path key="p" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4Z" />],
                  ] as const
                ).map(([key, label, icon]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    className={`ml-studio__tab${key === 'review' ? ' ml-studio__tab--done' : ''}${tab === key ? ' is-active' : ''}`}
                    onClick={() => goto(key)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      {icon}
                    </svg>
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              <div className="ml-studio__panel" hidden={tab !== 'method'}>
                <h3 className="ml-studio__h">How should we brand it?</h3>
                <p className="ml-studio__sub">Pick how we brand this item.</p>
                {config.canEmb && (
                  <label className="ml-studio__row">
                    <input
                      type="radio"
                      name={`${config.blockId}-method`}
                      value="Embroidery"
                      checked={method === 'Embroidery'}
                      onChange={() => {
                        setMethod('Embroidery');
                        setCards([]);
                        setTab('decorate');
                      }}
                    />
                    <svg className="ml-studio__ico" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M19 3 9 13l-2 6 6-2L23 7Z" />
                      <path d="M3 21c3 0 4-2 4-2" fill="none" stroke="currentColor" strokeWidth="1.6" />
                    </svg>
                    <span className="ml-studio__row-txt">
                      <strong>Embroidery</strong>
                      <small>Stitched logos and names. Durable, premium look.</small>
                    </span>
                    <span className="ml-studio__chev" aria-hidden="true">
                      ›
                    </span>
                  </label>
                )}
                {config.canStk && (
                  <label className="ml-studio__row">
                    <input
                      type="radio"
                      name={`${config.blockId}-method`}
                      value="UV DTF sticker"
                      checked={method === 'UV DTF sticker'}
                      onChange={() => {
                        setMethod('UV DTF sticker');
                        setCards([]);
                        setTab('decorate');
                      }}
                    />
                    <svg className="ml-studio__ico" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M4 4h12l4 4v12H4Z" />
                      <path d="M16 4v4h4" fill="#fff" />
                    </svg>
                    <span className="ml-studio__row-txt">
                      <strong>UV DTF sticker</strong>
                      <small>Full colour, for helmets and hard surfaces.</small>
                    </span>
                    <span className="ml-studio__chev" aria-hidden="true">
                      ›
                    </span>
                  </label>
                )}
                <p className="ml-studio__note">{method ? config.notes[method] : ''}</p>
              </div>

              <div className="ml-studio__panel" hidden={tab !== 'decorate'}>
                <h3 className="ml-studio__h">Add embroidery</h3>
                <p className="ml-studio__sub">
                  One per spot. Each can be a position, a logo, a text, or any mix of them. Only want a name? Just add text.
                </p>
                <div className="ml-studio__list">{items.map(card)}</div>
                <button type="button" className="ml-studio__row ml-studio__add" disabled={full} onClick={addCard}>
                  <span className="ml-studio__plus" aria-hidden="true">
                    +
                  </span>
                  <span className="ml-studio__row-txt">
                    <strong>{items.length ? 'Add another embroidery' : 'Add embroidery'}</strong>
                    <small>{full ? `Up to ${config.max} per item` : 'Position, logo, text: pick what you need'}</small>
                  </span>
                  <span className="ml-studio__chev" aria-hidden="true">
                    ›
                  </span>
                </button>
                <p className="ml-studio__error" hidden={!error || tab !== 'decorate'}>
                  {error}
                </p>
                <button type="button" className="ml-studio__next" onClick={() => goto('review')}>
                  Next: review
                </button>
              </div>

              <div className="ml-studio__panel" hidden={tab !== 'review'}>
                <h3 className="ml-studio__h">Review</h3>
                <p className="ml-studio__sub">{quoted ? 'Check your choices, then request a quote.' : 'Check your choices, then save.'}</p>
                <ol className="ml-studio__review">
                  {items.map((i) => {
                    const fee = setupFor(i);
                    return (
                      <li key={i.n}>
                        {describe(i)}
                        {!quoted && itemPrice(i) > 0 && (
                          <>
                            {' · '}
                            <b>{money(itemPrice(i))}</b>
                          </>
                        )}
                        {!quoted && fee && (
                          <>
                            <br />
                            <small>
                              + {fee.title} {money(fee.price)} (one-off)
                            </small>
                          </>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <label className="ml-studio__field">
                  <span>
                    Notes <span className="ml-studio__opt">(optional)</span>
                  </span>
                  <input type="text" maxLength={160} placeholder="Colours, sizes, anything else" value={notes} onChange={(e) => setNotes(e.target.value)} />
                </label>
                <p className="ml-studio__total" hidden={!price}>
                  {price ? `Branding: ${price}` : ''}
                </p>
                {quoted && <p className="ml-studio__quoted">{QUOTED_NOTE}</p>}
                <p className="ml-studio__error" hidden={!error}>
                  {error}
                </p>
                <button type="button" className="ml-studio__save" onClick={save} disabled={sending} aria-busy={sending || undefined}>
                  {quoted ? (sending ? 'Opening the quote form…' : 'Request a quote') : 'Save customization'}
                </button>
                {config.teamNote && <p className="ml-studio__team" dangerouslySetInnerHTML={{ __html: config.teamNote }} />}
              </div>
            </div>
          </div>
          <div className="ml-studio__bar">
            <span>
              <strong>Product:</strong> {productTitle}
            </span>
            <span>
              <strong>Embroidery:</strong> <span>{method ? (items.length ? summary() + (price ? ` · ${price}` : '') : method) : 'None yet'}</span>
            </span>
          </div>
        </dialog>
      </ml-branding>
      <style dangerouslySetInnerHTML={{ __html: ML_BRANDING_CSS + '\n' + ML_BRANDING_EXTRA_CSS }} />
    </>
  );
}

// The block's inline <style>, unchanged.
const ML_BRANDING_CSS = ".ml-brand { --ml-orange: #e8501f; display: flex; flex-direction: column; align-items: flex-start; gap: 10px; width: 100%; }\n.ml-brand__pill-btn { display: inline-flex; align-items: center; gap: 8px; padding: 10px 20px; border: 0; border-radius: 100px; background: var(--ml-orange); color: #fff; font: inherit; font-size: 0.9375rem; font-weight: 600; cursor: pointer; transition: filter .15s ease; }\n.ml-brand__pill-btn:hover { filter: brightness(0.94); }\n.ml-brand__summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; font-size: 0.875rem; }\n.ml-brand__summary[hidden] { display: none; }\n.ml-brand__link { padding: 0; border: 0; background: none; font: inherit; text-decoration: underline; cursor: pointer; color: inherit; }\n.ml-studio { width: min(var(--ml-emb-container, 80rem), calc(100vw - 32px)); max-width: none; height: min(720px, calc(100dvh - 32px)); max-height: none; padding: 0; border: 0; border-radius: 16px; overflow: hidden; color: #111; background: #fff; }\n.ml-studio[open] { display: flex; flex-direction: column; position: fixed; inset: auto; top: 50%; left: 50%; margin: 0; transform: translate(-50%, -50%); }\n.ml-studio::backdrop { background: rgb(0 0 0 / 0.45); }\n.ml-studio__top { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px 12px 24px; border-bottom: 1px solid #eee; }\n.ml-studio__title { margin: 0; font-weight: 700; font-size: 1rem; }\n.ml-studio__close { display: grid; place-items: center; width: 36px; height: 36px; border: 0; border-radius: 50%; background: #f2f2f2; cursor: pointer; color: #111; }\n.ml-studio__body { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1.15fr; }\n@media (min-width: 750px) { .ml-studio__stage { order: 2; } }\n.ml-studio__stage { display: grid; grid-template-rows: minmax(0, 1fr) auto auto; justify-items: center; align-content: center; gap: 12px; padding: 24px; background: #fafafa; min-height: 0; }\n.ml-studio__canvas { position: relative; height: 100%; max-height: 480px; max-width: 100%; aspect-ratio: 1; }\n.ml-studio__canvas > img { width: 100%; height: 100%; object-fit: contain; display: block; }\n.ml-studio__mark { position: absolute; display: grid; place-items: center; border: 1.5px dashed #e8501f; border-radius: 4px; background: rgb(232 80 31 / 0.08); transform: translate(-50%, -50%); transition: left .25s ease, top .25s ease, width .25s ease; overflow: hidden; }\n.ml-studio__mark--logo { aspect-ratio: 1.6; }\n.ml-studio__mark--text { padding: 2px 4px; }\n.ml-studio__mark--logo { display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 2px; }\n.ml-studio__mark--logo { aspect-ratio: auto; }\n.ml-studio__mark img { flex: none; width: 100%; aspect-ratio: 1.6; object-fit: contain; }\n.ml-studio__mark--logo span { flex: none; }\n.ml-studio__mark span { font-size: 0.625rem; font-weight: 700; letter-spacing: .06em; color: #e8501f; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }\n.ml-studio__views { display: flex; gap: 6px; }\n.ml-studio__view { padding: 6px 14px; border: 1px solid #ddd; border-radius: 100px; background: #fff; font: inherit; font-size: 0.8125rem; cursor: pointer; color: #111; }\n.ml-studio__view.is-active { background: #111; border-color: #111; color: #fff; }\n.ml-studio__view[disabled] { opacity: .4; cursor: default; }\n.ml-studio__approx { margin: 0; font-size: 0.75rem; color: #777; }\n.ml-studio__side { display: flex; flex-direction: column; min-height: 0; padding: 20px 24px; gap: 16px; overflow-y: auto; }\n.ml-studio__tabs { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #e3e3e3; border-radius: 10px; overflow: hidden; flex: none; }\n.ml-studio__tab { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 4px; border: 0; border-right: 1px solid #e3e3e3; background: #fff; font: inherit; font-size: 0.75rem; color: #333; cursor: pointer; }\n.ml-studio__tab:last-child { border-right: 0; }\n.ml-studio__tab svg { width: 22px; height: 22px; fill: currentColor; }\n.ml-studio__tab.is-active { background: #f4f4f4; color: #111; font-weight: 600; box-shadow: inset 0 -3px 0 #111; }\n.ml-studio__tab--done { background: #e8501f; color: #fff; }\n.ml-studio__tab--done.is-active { background: #c9411a; color: #fff; box-shadow: none; }\n.ml-studio__panel { display: flex; flex-direction: column; }\n.ml-studio__panel[hidden] { display: none; }\n.ml-studio__h { margin: 0 0 4px; font-size: 1.375rem; font-weight: 600; text-align: center; }\n.ml-studio__sub { margin: 0 0 12px; font-size: 0.875rem; color: #555; text-align: center; }\n.ml-studio__row { position: relative; display: flex; align-items: center; gap: 14px; width: 100%; padding: 16px 8px; border: 0; border-bottom: 1px solid #eee; background: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }\n.ml-studio__row input { position: absolute; opacity: 0; pointer-events: none; }\n.ml-studio__row:hover { background: #fafafa; }\n.ml-studio__row:has(input:checked) { background: #fff4ef; box-shadow: inset 3px 0 0 #e8501f; }\n.ml-studio__row:has(input:focus-visible) { outline: 2px solid #111; outline-offset: -2px; }\n.ml-studio__row[disabled] { opacity: .45; cursor: default; }\n.ml-studio__ico { width: 28px; height: 28px; flex: none; fill: #222; }\n.ml-studio__plus { display: grid; place-items: center; width: 28px; height: 28px; flex: none; border-radius: 50%; background: #e8501f; color: #fff; font-size: 1.25rem; line-height: 1; }\n.ml-studio__row-txt { flex: 1; display: flex; flex-direction: column; gap: 2px; }\n.ml-studio__row-txt strong { font-size: 1rem; font-weight: 600; }\n.ml-studio__row-txt small { font-size: 0.8125rem; color: #777; }\n.ml-studio__chev { font-size: 1.5rem; line-height: 1; color: #999; }\n.ml-studio__note { margin: 12px 0 0; font-size: 0.8125rem; color: #666; text-align: center; }\n.ml-studio__list { display: flex; flex-direction: column; gap: 10px; }\n.ml-studio__list:empty { display: none; }\n.ml-studio__next, .ml-studio__save { align-self: stretch; height: 46px; margin-top: 16px; border: 0; border-radius: 100px; background: #111; color: #fff; font: inherit; font-weight: 600; cursor: pointer; }\n.ml-studio__save { margin-top: 0; background: #e8501f; }\n.ml-studio__field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; font-size: 0.875rem; font-weight: 600; }\n.ml-studio__field input { height: 44px; padding: 0 12px; border: 1px solid #ccc; border-radius: 8px; font: inherit; font-weight: 400; }\n.ml-studio__opt { font-weight: 400; color: #777; }\n.ml-studio__review { margin: 0 0 16px; padding: 14px 16px 14px 34px; border-radius: 10px; background: #f7f7f7; font-size: 0.875rem; }\n.ml-studio__review li { padding: 3px 0; word-break: break-word; }\n.ml-studio__review li b { font-weight: 600; }\n.ml-studio__review:empty { display: none; }\n.ml-studio__total { margin: 0 0 12px; font-weight: 700; text-align: center; }\n.ml-studio__total[hidden] { display: none; }\n.ml-studio__review small { color: #666; }\n[data-card-size-wrap][hidden] { display: none; }\n.ml-studio__error { margin: 0 0 12px; color: #c62828; font-size: 0.875rem; text-align: center; }\n.ml-studio__error[hidden] { display: none; }\n.ml-studio__team { margin: 14px 0 0; font-size: 0.8125rem; text-align: center; }\n.ml-studio__team a { text-decoration: underline; }\n.ml-studio__bar { display: flex; flex-wrap: wrap; gap: 4px 24px; padding: 10px 24px; border-top: 1px solid #eee; background: #f7f7f7; font-size: 0.8125rem; }\n.ml-card { padding: 12px 14px 14px; border: 1px solid #e3e3e3; border-radius: 12px; }\n.ml-card.is-focus { border-color: #e8501f; box-shadow: 0 0 0 1px #e8501f; }\n.ml-card__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }\n.ml-card__remove { width: 28px; height: 28px; border: 0; border-radius: 50%; background: #f2f2f2; cursor: pointer; font-size: 0.75rem; color: #111; }\n.ml-card__label { margin: 8px 0 6px; font-size: 0.8125rem; font-weight: 600; color: #444; }\n.ml-card__pills { display: flex; flex-wrap: wrap; gap: 6px; }\n.ml-card__pill { position: relative; cursor: pointer; }\n.ml-card__pill input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }\n.ml-card__pill span { display: inline-block; padding: 6px 12px; border: 1px solid #d5d5d5; border-radius: 100px; font-size: 0.8125rem; line-height: 1.2; }\n.ml-card__pill input:checked + span { background: #111; border-color: #111; color: #fff; }\n.ml-card__pill input:focus-visible + span { outline: 2px solid #111; outline-offset: 2px; }\n.ml-card__file { margin-top: 10px; font: inherit; font-size: 0.8125rem; max-width: 100%; }\n.ml-card__file[hidden] { display: none; }\n.ml-card__file::file-selector-button { margin-right: 10px; padding: 7px 12px; border: 1px dashed #999; border-radius: 8px; background: #f5f5f7; font: inherit; font-weight: 600; cursor: pointer; }\n.ml-card__input { width: 100%; height: 42px; padding: 0 12px; border: 1px solid #ccc; border-radius: 8px; font: inherit; font-size: 0.875rem; }\n@media (max-width: 749px) {\n.ml-studio { width: 100vw; height: 100dvh; border-radius: 0; }\n.ml-studio__body { display: flex; flex-direction: column; overflow-y: auto; }\n.ml-studio__stage { position: sticky; top: 0; z-index: 1; grid-template-rows: auto auto; padding: 10px; gap: 6px; flex: none; border-bottom: 1px solid #eee; }\n.ml-studio__canvas { width: 180px; height: auto; }\n.ml-studio__approx { display: none; }\n.ml-studio__side { padding: 16px; overflow: visible; flex: none; }\n.ml-studio__tab { font-size: 0.6875rem; padding: 8px 2px; }\n.ml-studio__h { font-size: 1.125rem; }\n.ml-studio__bar { padding: 8px 16px; }\n}";

// Additions for optional position / logo / text in each decoration.
const ML_BRANDING_EXTRA_CSS = ".ml-studio__quoted { margin: 0 0 12px; font-weight: 600; text-align: center; }\n.ml-card__hint { margin: 0 0 4px; font-size: 0.75rem; color: #777; }\n.ml-card--empty { border-style: dashed; }\n.ml-card__part { margin-top: 10px; padding-top: 10px; border-top: 1px solid #eee; }\n.ml-card__pill--check span::before { content: '+ '; }\n.ml-card__pill--check input:checked + span::before { content: '\\2713  '; }\n.ml-studio__mark--spot { min-height: 22px; border-style: dotted; }";
