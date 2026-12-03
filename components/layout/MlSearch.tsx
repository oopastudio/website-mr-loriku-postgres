'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { SearchSuggestion } from '@/app/api/search/route';
import { cx, PRICE_ON_REQUEST } from '@/lib/format';

// Port of snippets/ml-search.liquid (<ml-search>): the search panel that drops down from the header.
// It takes over every header search button (`search-button button, .search-action button`), lines its
// field up with the desktop header search bar, shows brands / categories / popular searches before
// typing and live suggestions from /api/search while typing. Esc, the scrim, the close button and
// clicks outside close it.

type Link = { title: string; link: string };
const EMPTY: SearchSuggestion = { queries: [], products: [], collections: [] };

/** Typed part plain, the rest bold, as in the reference */
function mark(text: string, q: string): ReactNode {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <span>{text}</span>;
  const head = text.slice(0, i + q.length);
  const tail = text.slice(i + q.length);
  return (
    <span>
      {head}
      {tail ? <b>{tail}</b> : null}
    </span>
  );
}

const fmt = (v: string) => {
  const n = parseFloat(v);
  return Number.isNaN(n) ? '' : n > 0 ? '$' + n.toFixed(2) : PRICE_ON_REQUEST;
};

export function MlSearch({ brands, categories, popular }: { brands: string[]; categories: Link[]; popular: string[] }) {
  const rootRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const prodsRef = useRef<HTMLUListElement>(null);
  const suggRef = useRef<HTMLUListElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const openRef = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ctrl = useRef<AbortController | null>(null);
  const pathname = usePathname();

  const [visible, setVisible] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [barInRoot, setBarInRoot] = useState(false);
  const [vars, setVars] = useState<Record<string, string>>({});
  const [value, setValue] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchSuggestion | null>(null);
  const [sel, setSel] = useState(-1);
  const [arrows, setArrows] = useState({ prev: true, next: true });

  // Line the field up with the header's search bar and start the panel under the header
  const place = useCallback(() => {
    const header = document.getElementById('header-component');
    const anchor = Array.from(
      document.querySelectorAll<HTMLElement>('#header-component .search-action .header-actions__action, #header-component .ml-msearch__bar'),
    ).find((b) => b.getBoundingClientRect().width > 120);
    const next: Record<string, string> = {
      '--ml-top': `${header ? Math.max(0, header.getBoundingClientRect().bottom) : 0}px`,
    };
    if (anchor) {
      const r = anchor.getBoundingClientRect();
      Object.assign(next, { '--ml-sx': `${r.left}px`, '--ml-sy': `${r.top}px`, '--ml-sw': `${r.width}px`, '--ml-sh': `${r.height}px` });
    }
    setVars(next);
    setBarInRoot(!!anchor);
  }, []);

  const open = useCallback(() => {
    clearTimeout(hideTimer.current);
    // Render it (hidden -> shown) synchronously so the input can take focus inside the tap itself,
    // or iPhones won't raise the keyboard
    flushSync(() => {
      place();
      setVisible(true);
    });
    // Someone searching shouldn't be interrupted by the newsletter popup this visit
    try {
      sessionStorage.setItem('ml-newsletter-popup-closed-visit', String(Date.now()));
    } catch {}
    if (!openRef.current) lastFocus.current = document.activeElement as HTMLElement | null;
    openRef.current = true;
    document.documentElement.style.overflow = 'hidden';
    inputRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => requestAnimationFrame(() => setIsOpen(true)));
  }, [place]);

  const close = useCallback(() => {
    if (!openRef.current) return;
    openRef.current = false;
    setIsOpen(false);
    document.documentElement.style.overflow = '';
    hideTimer.current = setTimeout(() => setVisible(false), 300);
    lastFocus.current?.focus?.();
  }, []);

  // Take over the theme's search buttons (header bar on desktop, icon / bar on phones);
  // clicking anywhere else (e.g. the header's other icons) closes it; keep it placed on resize
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest?.('search-button button, .search-action button');
      if (!b) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      open();
    };
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Element;
      if (openRef.current && !rootRef.current?.contains(t) && !t.closest?.('search-button')) close();
    };
    const onResize = () => {
      if (openRef.current) place();
    };
    window.addEventListener('click', onClick, true);
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('click', onClick, true);
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close, place]);

  useEffect(() => close(), [pathname, close]);

  // Live suggestions
  useEffect(() => {
    if (!query) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: c.signal })
      .then((r) => r.json() as Promise<SearchSuggestion>)
      .then((r) => setResults(r))
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setResults(EMPTY);
      });
    return () => c.abort();
  }, [query]);

  const updateArrows = useCallback(() => {
    const p = prodsRef.current;
    if (!p) return;
    setArrows({ prev: p.scrollLeft >= 8, next: p.scrollLeft + p.clientWidth < p.scrollWidth - 8 });
  }, []);

  useEffect(() => {
    if (prodsRef.current) prodsRef.current.scrollLeft = 0;
    setSel(-1);
    updateArrows();
  }, [results, updateArrows]);

  const q = value.trim();
  const live = q !== '';
  const r = results ?? EMPTY;
  const ql = query.toLowerCase();

  // Brands: from the list that contain the query, then brands of the products found
  const listed = brands.filter((b) => b.toLowerCase().includes(ql));
  const fromProducts = r.products.map((p) => p.vendor).filter((v) => v && brands.some((x) => x.toLowerCase() === v.toLowerCase()));
  const brandHits = [...new Set(listed.concat(fromProducts))].slice(0, 5);
  // Internal collections that only feed the home page are not shown
  const cols = r.collections.filter((c) => !/^\/collections\/home-/.test(c.url) && !/^homepage/i.test(c.title)).slice(0, 4);
  const rows = [
    ...cols.map((c) => ({ url: c.url, text: c.title, category: true })),
    ...r.queries.slice(0, 6).map((s) => ({ url: s.url, text: s.text, category: false })),
  ];
  const prods = r.products.slice(0, 10);
  const nothing = results !== null && !brandHits.length && !rows.length && !prods.length;

  // Up and down move through the suggestions; Enter on one opens it
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    const opts = Array.from(suggRef.current?.querySelectorAll<HTMLAnchorElement>('[role="option"]') ?? []);
    if (!opts.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    if (e.key === 'Enter') {
      if (sel >= 0) {
        e.preventDefault();
        opts[sel]?.click();
      }
      return;
    }
    e.preventDefault();
    const next = (sel + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
    setSel(next);
    opts[next]?.scrollIntoView({ block: 'nearest' });
  };

  const onInput = (v: string) => {
    setValue(v);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setQuery(v.trim()), 180);
  };

  const bar = (
    <form className="ml-srch__bar" action="/search" method="get" role="search">
      <input type="hidden" name="type" value="product" />
      <input type="hidden" name="options[prefix]" value="last" />
      <svg className="ml-srch__icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={inputRef}
        className="ml-srch__input"
        type="search"
        name="q"
        placeholder="Search workwear, uniforms, PPE and brands"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        aria-label="Search"
        aria-controls="ml-srch-results"
        data-input=""
        value={value}
        onChange={(e) => onInput(e.target.value)}
        onKeyDown={keys}
      />
      <button
        type="button"
        className="ml-srch__clear"
        data-clear=""
        hidden={!live}
        onClick={() => {
          onInput('');
          setQuery('');
          inputRef.current?.focus();
        }}
      >
        Clear
      </button>
      <button type="button" className="ml-srch__close" data-close="" aria-label="Close search" onClick={close}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </form>
  );

  const scrollProds = (dir: 1 | -1) => prodsRef.current?.scrollBy({ left: dir * (prodsRef.current?.clientWidth ?? 0), behavior: 'smooth' });

  return (
    <ml-search
      ref={rootRef}
      className={cx('ml-srch', isOpen && 'is-open')}
      hidden={!visible}
      style={vars as CSSProperties}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === 'Escape') close();
      }}
    >
      {barInRoot ? bar : null}
      <div className="ml-srch__scrim" data-close="" onClick={close} />
      <div className="ml-srch__panel" role="dialog" aria-modal="true" aria-label="Search">
        {barInRoot ? null : bar}

        <div className="ml-srch__body" id="ml-srch-results" aria-live="polite">
          {/* Before typing */}
          <div className="ml-srch__cols" data-idle="" hidden={live}>
            <div className="ml-srch__col">
              <h2 className="ml-srch__h">Brands</h2>
              <ul className="ml-srch__list list-unstyled" role="list">
                {brands.slice(0, 6).map((b) => (
                  <li key={b}>
                    <a className="ml-srch__row" href={`/collections/all?${new URLSearchParams({ 'filter.p.vendor': b })}`}>
                      {b}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="ml-srch__col">
              <h2 className="ml-srch__h">Categories</h2>
              <ul className="ml-srch__list list-unstyled" role="list">
                {categories.map((c) => (
                  <li key={c.link}>
                    <a className="ml-srch__row" href={c.link}>
                      {c.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="ml-srch__col ml-srch__col--wide">
              <h2 className="ml-srch__h">Popular searches</h2>
              <ul className="ml-srch__chips list-unstyled" role="list">
                {popular.map((term) => (
                  <li key={term}>
                    <a href={`/search?q=${encodeURIComponent(term).replace(/%20/g, '+')}&type=product`}>{term}</a>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* While typing */}
          <div className="ml-srch__cols" data-live="" hidden={!live}>
            <div className="ml-srch__col" data-brand-wrap="" hidden={!brandHits.length}>
              <h2 className="ml-srch__h">Brands</h2>
              <ul className="ml-srch__list list-unstyled" role="list" data-brands="">
                {brandHits.map((b) => (
                  <li key={b}>
                    <a className="ml-srch__row" href={`/collections/all?${new URLSearchParams({ 'filter.p.vendor': b })}`}>
                      {mark(b, query)}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="ml-srch__col" data-sugg-wrap="" hidden={!rows.length}>
              <h2 className="ml-srch__h">Suggestions</h2>
              <ul ref={suggRef} className="ml-srch__list list-unstyled" role="listbox" data-sugg="">
                {rows.map((row, i) => (
                  <li key={`${row.url}-${i}`}>
                    <a className="ml-srch__row" role="option" aria-selected={sel === i ? 'true' : 'false'} href={row.url}>
                      {mark(row.text, query)}
                      {row.category ? <small>Category</small> : null}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="ml-srch__col ml-srch__col--wide" data-prod-wrap="" hidden={!prods.length}>
              <h2 className="ml-srch__h">Product suggestions</h2>
              <div className="ml-srch__carousel">
                <button type="button" className="ml-srch__arrow ml-srch__arrow--prev" data-prev="" aria-label="Previous products" hidden={!arrows.prev} onClick={() => scrollProds(-1)}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <path d="M19 12H5m6-6-6 6 6 6" />
                  </svg>
                </button>
                <ul ref={prodsRef} className="ml-srch__prods list-unstyled" role="list" data-prods="" onScroll={updateArrows}>
                  {prods.map((p) => {
                    const sale = parseFloat(p.compare_at_price_max) > parseFloat(p.price);
                    return (
                      <li key={p.url}>
                        <a className="ml-srch__card" href={p.url}>
                          <span className="ml-srch__img">
                            {p.image ? <img src={`${p.image}${p.image.includes('?') ? '&' : '?'}width=400`} alt="" loading="lazy" /> : null}
                          </span>
                          {p.vendor ? <span className="ml-srch__brand">{p.vendor}</span> : null}
                          <span className="ml-srch__name">{p.title}</span>
                          <span className={cx('ml-srch__price', sale && 'is-sale')}>
                            <span>{fmt(p.price)}</span>
                            {sale ? <s>{fmt(p.compare_at_price_max)}</s> : null}
                          </span>
                        </a>
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="ml-srch__arrow ml-srch__arrow--next" data-next="" aria-label="More products" hidden={!arrows.next} onClick={() => scrollProds(1)}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                    <path d="M5 12h14m-6-6 6 6-6 6" />
                  </svg>
                </button>
              </div>
            </div>
            <p className="ml-srch__empty" data-empty="" hidden={!nothing}>
              Nothing found for “{query}”. Check the spelling, or ask us on WhatsApp.
            </p>
          </div>
          <div className="ml-srch__foot" data-foot="" hidden={!live}>
            <a className="ml-srch__all" href={`/search?q=${encodeURIComponent(q)}&type=product&options[prefix]=last`} data-all="">
              See all results for “{q}”
            </a>
          </div>
        </div>
      </div>
    </ml-search>
  );
}
