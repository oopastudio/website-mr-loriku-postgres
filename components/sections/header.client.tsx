'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useCart } from '@/lib/cart';
import { cx } from '@/lib/format';

// Client behaviour for the header (sections/header.liquid):
// - HeaderComponent: assets/header.js (sticky state, scroll direction, --header-height) and the
//   inline setHeaderMenuStyle() script from layout/theme.liquid.
// - CatalogueNav: snippets/ml-catalogue-nav.liquid (desktop mega menu).
// - CatalogueDrawer: snippets/ml-catalogue-drawer.liquid (<ml-cdrawer> mobile drill-down).
// - CartButton: the cart trigger + bubble from snippets/header-actions.liquid / cart-bubble.liquid.

/* ------------------------------------------------------------------ header-component */

export function HeaderComponent({
  className,
  style,
  themeColor,
  bubbleStyle,
  sticky,
  children,
}: {
  className: string;
  style: CSSProperties;
  themeColor: string;
  bubbleStyle: string;
  sticky?: 'always' | 'scroll-up';
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const body = document.body;

    // setHeaderMenuStyle(): touch devices get the drawer layout
    const isTouch = 'ontouchstart' in window && navigator.maxTouchPoints > 0;
    el.dataset.menuStyle = isTouch ? 'drawer' : 'menu';

    // --header-height, --top-row-height, --header-group-height
    const group = document.getElementById('header-group');
    const measureGroup = () => {
      if (!group) return;
      let h = 0;
      for (const child of Array.from(group.children)) if (child instanceof HTMLElement) h += child.offsetHeight;
      body.style.setProperty('--header-group-height', `${Math.round(h)}px`);
    };
    const headerObserver = new ResizeObserver(([entry]) => {
      if (!entry?.borderBoxSize?.[0]) return;
      body.style.setProperty('--header-height', `${Math.round(entry.borderBoxSize[0].blockSize)}px`);
      const top = el.querySelector('.header__row--top');
      if (top) el.style.setProperty('--top-row-height', `${top.getBoundingClientRect().height}px`);
    });
    headerObserver.observe(el);
    const groupObserver = new ResizeObserver(measureGroup);
    if (group) for (const child of Array.from(group.children)) groupObserver.observe(child);
    measureGroup();

    if (!sticky) {
      return () => {
        headerObserver.disconnect();
        groupObserver.disconnect();
      };
    }

    // Sticky header: 'always' marks the active sticky state and tracks the scroll direction;
    // 'scroll-up' hides the header while scrolling down and shows it again on scroll up.
    // In the squeeze layout (>= 990px) .page-wrapper is the scroll container (assets/scroll-container.js)
    const squeeze = window.matchMedia('(min-width: 990px)');
    const pageWrapper = () => (squeeze.matches ? document.querySelector<HTMLElement>('.page-wrapper') : null);
    const scrollContainer = () => pageWrapper() ?? document.scrollingElement ?? document.documentElement;

    let offscreen = false;
    let lastScrollTop = 0;
    let raf: number | null = null;
    let io: IntersectionObserver | null = null;
    let scrollTarget: EventTarget | null = null;

    const update = () => {
      const scrollTop = scrollContainer().scrollTop;
      // Keep the last position current even while the header is on screen, so the first scroll up
      // after scrolling down is read as "up" and the header slides back in straight away.
      if (!offscreen && sticky !== 'always') {
        lastScrollTop = scrollTop;
        return;
      }
      const isScrollingUp = scrollTop < lastScrollTop;
      const isAtTop = el.getBoundingClientRect().top >= 0;
      if (sticky === 'always') {
        el.dataset.scrollDirection = isAtTop ? 'none' : isScrollingUp ? 'up' : 'down';
      } else if (isScrollingUp) {
        if (isAtTop) {
          offscreen = false;
          el.dataset.stickyState = 'inactive';
          el.dataset.scrollDirection = 'none';
        } else {
          el.dataset.stickyState = 'active';
          el.dataset.scrollDirection = 'up';
        }
      } else {
        el.dataset.scrollDirection = 'none';
        el.dataset.stickyState = 'idle';
      }
      lastScrollTop = scrollTop;
    };
    const onScroll = () => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        update();
      });
    };
    const bind = () => {
      io?.disconnect();
      scrollTarget?.removeEventListener('scroll', onScroll);
      io = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          if (sticky === 'always') el.dataset.stickyState = entry.isIntersecting ? 'inactive' : 'active';
          else offscreen = !entry.isIntersecting || el.dataset.stickyState === 'active';
        },
        { threshold: sticky === 'always' ? 1 : 0, root: pageWrapper() },
      );
      io.observe(el);
      scrollTarget = pageWrapper() ?? document;
      scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    };
    bind();
    squeeze.addEventListener('change', bind);

    return () => {
      headerObserver.disconnect();
      groupObserver.disconnect();
      io?.disconnect();
      scrollTarget?.removeEventListener('scroll', onScroll);
      squeeze.removeEventListener('change', bind);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [sticky]);

  return (
    <header-component
      ref={ref}
      id="header-component"
      className={className}
      data-theme-color={themeColor}
      data-bubble-style={bubbleStyle}
      sticky={sticky}
      data-skip-node-update=""
      data-scroll-direction="none"
      data-menu-style="menu"
      style={style}
    >
      {children}
    </header-component>
  );
}

/* ------------------------------------------------------------------ shared data shapes */

export type NavImage = { src: string; srcSet?: string; width: number; height: number };
export type NavGroup = { title: string; code: string; link: string; links: { title: string; link: string }[] };
export type NavTop = { title: string; code: string; link: string; card: NavImage | null; groups: NavGroup[] };
export type NavIndustry = { title: string; url: string; image: NavImage | null };
type Link = { title: string; link: string };

/* ------------------------------------------------------------------ desktop mega menu */

export function CatalogueNav({
  tops,
  merch,
  industries,
  path,
}: {
  tops: NavTop[];
  merch: Link[];
  industries: NavIndustry[];
  path: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  // Panels whose photos may load: a panel's pictures are only put in the page once it's about to open (hover
  // or tap), so the hidden menu doesn't download them on every page (12.7 MB before, pre-production test #4).
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const warm = (id: string) => setSeen((s) => (s.has(id) ? s : new Set(s).add(id)));
  const openRef = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pathname = usePathname();

  const setOpen = (id: string | null) => {
    openRef.current = id;
    setOpenId(id);
  };
  const close = () => setOpen(null);
  const open = (id: string) => {
    warm(id);
    if (openRef.current === id) return;
    // Already showing another panel: swap instantly instead of dropping again
    const isSwitching = openRef.current !== null;
    setSwitching(isSwitching);
    setOpen(id);
    if (isSwitching) requestAnimationFrame(() => requestAnimationFrame(() => setSwitching(false)));
  };

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const onDocClick = (e: MouseEvent) => {
      if (!nav.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const id = openRef.current;
      close();
      if (id) nav.querySelector<HTMLElement>(`[aria-controls="${id}"]`)?.focus();
    };
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKey);
      clearTimeout(timer.current);
    };
  }, []);

  // Client-side navigation keeps the header mounted: close the menu on route change
  useEffect(() => close(), [pathname]);

  const here = pathname || path;
  const trigger = (id: string, href: string, title: string, current = false) => (
    <a
      className={cx('ml-cnav__top', current && 'is-current')}
      href={href}
      aria-expanded={openId === id ? 'true' : 'false'}
      aria-controls={id}
      data-mlc-trigger=""
      data-label={title}
      onMouseEnter={() => {
        warm(id); // start the photos during the hover delay
        clearTimeout(timer.current);
        timer.current = setTimeout(() => open(id), 120);
      }}
      onFocus={() => warm(id)}
      onClick={(e) => {
        // First tap or Enter opens the panel; the category link itself is the panel's first quick link
        if (openRef.current !== id) {
          e.preventDefault();
          open(id);
        } else if (href === '#') {
          e.preventDefault();
          close();
        }
      }}
    >
      {title}
    </a>
  );

  return (
    <nav
      ref={navRef}
      className={cx('header-menu ml-cnav', switching && 'is-switching')}
      aria-label="Categories"
      data-ready="1"
      onMouseLeave={() => {
        clearTimeout(timer.current);
        timer.current = setTimeout(close, 200);
      }}
      onMouseEnter={() => clearTimeout(timer.current)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) close();
      }}
    >
      <ul className="ml-cnav__row list-unstyled" role="list">
        {tops.map((t) => (
          <li className="ml-cnav__item" key={t.code}>
            {trigger(`mlc-p-${t.code.toLowerCase()}`, t.link, t.title, here.includes(t.link))}
          </li>
        ))}
        <li className="ml-cnav__item">{trigger('mlc-p-industries', '#', 'Industries')}</li>
      </ul>

      {tops.map((t) => {
        const id = `mlc-p-${t.code.toLowerCase()}`;
        const isOpen = openId === id;
        return (
          <div className={cx('ml-cnav__panel', isOpen && 'is-open')} id={id} key={id} inert={!isOpen}>
            <div className="ml-wrap ml-cnav__inner">
              <ul className="ml-cnav__quick list-unstyled" role="list">
                <li>
                  <a href={t.link}>Shop all {t.title}</a>
                </li>
                {merch.map((m) => (
                  <li key={m.title}>
                    <a href={m.link}>{m.title}</a>
                  </li>
                ))}
              </ul>
              <div className="ml-cnav__groups">
                <div className="ml-cnav__cols">
                  <ul className="list-unstyled" role="list">
                    {t.groups.map((g, gi) => (
                      <li className="ml-cnav__group" key={gi}>
                        <a className="ml-cnav__gtitle" href={g.link}>
                          {g.title}
                        </a>
                        <ul className="list-unstyled" role="list">
                          {g.links.map((l, li) => (
                            <li key={li}>
                              <a className="ml-cnav__link" href={l.link}>
                                {l.title}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              <a className="ml-cnav__card" href={t.link}>
                <span className="ml-cnav__card-img">
                  {t.card && seen.has(id) ? (
                    <img
                      src={t.card.src}
                      alt=""
                      srcSet={t.card.srcSet}
                      width={t.card.width}
                      height={t.card.height}
                      decoding="async"
                      sizes="260px"
                    />
                  ) : null}
                </span>
                <span className="ml-cnav__card-title">{t.title}</span>
                <span className="ml-cnav__card-cta">Shop all</span>
              </a>
            </div>
          </div>
        );
      })}

      <div
        className={cx('ml-cnav__panel', openId === 'mlc-p-industries' && 'is-open')}
        id="mlc-p-industries"
        inert={openId !== 'mlc-p-industries'}
      >
        <div className="ml-wrap ml-cnav__inner ml-cnav__inner--industries">
          <ul className="ml-cnav__quick list-unstyled" role="list">
            <li>
              <a href="/pages/request-for-quote">Business accounts</a>
            </li>
            <li>
              <a href="/pages/about#how-to-order">How to order</a>
            </li>
          </ul>
          <ul className="ml-cnav__industries list-unstyled" role="list">
            {industries.map((ind) => (
              <li key={ind.title}>
                <a className="ml-cnav__ind" href={ind.url}>
                  <span className="ml-cnav__ind-img">
                    {ind.image && seen.has('mlc-p-industries') ? (
                      <img
                        src={ind.image.src}
                        alt=""
                        srcSet={ind.image.srcSet}
                        width={ind.image.width}
                        height={ind.image.height}
                        decoding="async"
                        sizes="200px"
                      />
                    ) : null}
                  </span>
                  <span className="ml-cnav__ind-title">{ind.title}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </nav>
  );
}

/* ------------------------------------------------------------------ mobile drill-down drawer */

type Panel = { id: string; parent?: string; label: string };

export function CatalogueDrawer({
  tops,
  merch,
  industries,
  whatsapp,
}: {
  tops: NavTop[];
  merch: Link[];
  industries: NavIndustry[];
  whatsapp: string;
}) {
  const rootRef = useRef<HTMLElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState('root');
  const focusPending = useRef(false);
  const pathname = usePathname();

  const panels: Panel[] = [{ id: 'root', label: 'Menu' }];
  for (const t of tops) panels.push({ id: `c-${t.code.toLowerCase()}`, parent: 'root', label: t.title });
  for (const t of tops)
    for (const g of t.groups)
      if (g.links.length) panels.push({ id: `g-${g.code.toLowerCase()}`, parent: `c-${t.code.toLowerCase()}`, label: g.title });
  panels.push({ id: 'industries', parent: 'root', label: 'Industries' });
  const currentPanel = panels.find((p) => p.id === current);

  const show = (id: string) => {
    focusPending.current = true;
    setCurrent(id);
  };

  useEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    rootRef.current
      ?.querySelector<HTMLElement>(`[data-panel="${current}"]`)
      ?.querySelector<HTMLElement>('a, button')
      ?.focus({ preventScroll: true });
  }, [current]);

  useEffect(() => {
    if (dialogRef.current?.open) dialogRef.current.close();
  }, [pathname]);

  const panelProps = (id: string) => {
    const p = panels.find((x) => x.id === id)!;
    return {
      className: 'ml-cdrawer__panel',
      'data-panel': id,
      'data-parent': p.parent,
      'data-label': p.label,
      hidden: current !== id,
    };
  };
  const arrow = <span aria-hidden="true">›</span>;

  return (
    <ml-cdrawer ref={rootRef} className="ml-cdrawer">
      <button
        type="button"
        className="ml-cdrawer__open"
        aria-label="Menu"
        aria-haspopup="dialog"
        data-open=""
        onClick={() => {
          show('root');
          dialogRef.current?.showModal();
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M3 6h18M3 12h18M3 18h18" />
        </svg>
      </button>

      <dialog ref={dialogRef} className="ml-cdrawer__dialog" aria-label="Menu">
        <div className="ml-cdrawer__bar">
          <button
            type="button"
            className="ml-cdrawer__back"
            data-back=""
            hidden={current === 'root'}
            aria-label="Back"
            onClick={() => show(currentPanel?.parent || 'root')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="m15 6-6 6 6 6" />
            </svg>
          </button>
          <p className="ml-cdrawer__title" data-title="">
            {currentPanel?.label || 'Menu'}
          </p>
          <button type="button" className="ml-cdrawer__close" data-close="" aria-label="Close menu" onClick={() => dialogRef.current?.close()}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div {...panelProps('root')}>
          <ul className="ml-cdrawer__list list-unstyled" role="list">
            {tops.map((t) => (
              <li key={t.code}>
                <button type="button" className="ml-cdrawer__row" data-go={`c-${t.code.toLowerCase()}`} onClick={() => show(`c-${t.code.toLowerCase()}`)}>
                  {t.title}
                  {arrow}
                </button>
              </li>
            ))}
            <li>
              <button type="button" className="ml-cdrawer__row" data-go="industries" onClick={() => show('industries')}>
                Industries{arrow}
              </button>
            </li>
          </ul>
          <ul className="ml-cdrawer__minor list-unstyled" role="list">
            {merch.map((m) => (
              <li key={m.title}>
                <a href={m.link}>{m.title}</a>
              </li>
            ))}
          </ul>
          <ul className="ml-cdrawer__minor ml-cdrawer__minor--util list-unstyled" role="list">
            <li>
              <a href="/pages/contact">Store location</a>
            </li>
            <li>
              <a href="/pages/about#how-to-order">Delivery and pickup</a>
            </li>
            <li>
              <a href="/pages/request-for-quote">Business accounts</a>
            </li>
            <li>
              <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener">
                WhatsApp us
              </a>
            </li>
          </ul>
        </div>

        {tops.map((t) => (
          <div key={t.code} {...panelProps(`c-${t.code.toLowerCase()}`)}>
            <ul className="ml-cdrawer__list list-unstyled" role="list">
              <li>
                <a className="ml-cdrawer__row ml-cdrawer__row--all" href={t.link}>
                  Shop all {t.title}
                </a>
              </li>
              {t.groups.map((g, gi) => (
                <li key={gi}>
                  {g.links.length ? (
                    <button type="button" className="ml-cdrawer__row" data-go={`g-${g.code.toLowerCase()}`} onClick={() => show(`g-${g.code.toLowerCase()}`)}>
                      {g.title}
                      {arrow}
                    </button>
                  ) : (
                    <a className="ml-cdrawer__row" href={g.link}>
                      {g.title}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}

        {tops.flatMap((t) =>
          t.groups
            .filter((g) => g.links.length)
            .map((g) => (
              <div key={`${t.code}-${g.code}`} {...panelProps(`g-${g.code.toLowerCase()}`)}>
                <ul className="ml-cdrawer__list list-unstyled" role="list">
                  <li>
                    <a className="ml-cdrawer__row ml-cdrawer__row--all" href={g.link}>
                      Shop all {g.title}
                    </a>
                  </li>
                  {g.links.map((l, li) => (
                    <li key={li}>
                      <a className="ml-cdrawer__row" href={l.link}>
                        {l.title}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )),
        )}

        <div {...panelProps('industries')}>
          <ul className="ml-cdrawer__list list-unstyled" role="list">
            {industries.map((ind) => (
              <li key={ind.title}>
                <a className="ml-cdrawer__row" href={ind.url}>
                  {ind.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </dialog>
    </ml-cdrawer>
  );
}

/* ------------------------------------------------------------------ cart trigger + bubble */

const CART_ICON = (
  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="none">
    <path
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="var(--icon-stroke-width)"
      d="M3.392 6.875h13.216v8.016c0 .567-.224 1.112-.624 1.513-.4.402-.941.627-1.506.627H5.522a2.13 2.13 0 0 1-1.506-.627 2.15 2.15 0 0 1-.624-1.513zM8.818 2.969h2.333c.618 0 1.211.247 1.649.686a2.35 2.35 0 0 1 .683 1.658v1.562H6.486V5.313c0-.622.246-1.218.683-1.658a2.33 2.33 0 0 1 1.65-.686"
    />
  </svg>
);

function CartIcon({ count }: { count: number }) {
  return (
    <cart-icon className={cx('header-actions__cart-icon', count > 0 && 'header-actions__cart-icon--has-cart')} data-testid="cart-icon">
      <span className="hidden">Cart</span>
      <span className="svg-wrapper " aria-hidden="true">
        {CART_ICON}
      </span>
      <div
        className={cx('cart-bubble', count === 0 && 'visually-hidden')}
        style={{ '--cart-bubble-background-fallback': '#000000', '--cart-bubble-text-fallback': '#ffffff' } as CSSProperties}
        data-maintain-ratio={count <= 99 ? '' : undefined}
      >
        <span className="cart-bubble__background" />
        <span id="cart-bubble-text" className="cart-bubble__text">
          <span className={cx('cart-bubble__text-count', count === 0 && 'hidden')} aria-hidden="true" data-testid="cart-bubble">
            {count < 100 ? count : ''}
          </span>
        </span>
      </div>
    </cart-icon>
  );
}

/** Opens the cart drawer; on the cart page itself it is a plain link (cart_type 'drawer' and template != cart). */
export function CartButton({ asLink: forceLink }: { asLink?: boolean }) {
  const { count, isOpen, open, close } = useCart();
  // On the cart page the icon is a plain link (no drawer there). Read the live path so it stays right
  // after in-place navigation, when the server-rendered header isn't re-rendered.
  const pathname = usePathname();
  const asLink = forceLink || pathname === '/cart';
  const [announce, setAnnounce] = useState('');
  const prev = useRef<number | null>(null);

  useEffect(() => {
    if (prev.current !== null && prev.current !== count) setAnnounce(`Total items in cart: ${count}`);
    prev.current = count;
  }, [count]);

  return (
    <>
      {asLink ? (
        <a href="/cart" className="header-actions__action action__cart" aria-label="Cart" aria-describedby="cart-bubble-text">
          <CartIcon count={count} />
        </a>
      ) : (
        <button
          className="header-actions__action button-unstyled"
          type="button"
          onClick={() => (isOpen ? close() : open())}
          aria-haspopup="dialog"
          aria-expanded={isOpen}
          aria-controls="cart-drawer"
          aria-label="Cart"
          aria-describedby="cart-bubble-text"
          data-testid="cart-drawer-trigger"
        >
          <CartIcon count={count} />
        </button>
      )}
      <span className="visually-hidden" role="status" data-testid="cart-count-live-region">
        {announce}
      </span>
    </>
  );
}
