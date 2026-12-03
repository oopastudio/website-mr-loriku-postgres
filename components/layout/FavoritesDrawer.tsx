'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { removeSaved, useSavedItems } from '@/components/saved/saved-store';

// Favorites drawer (Han, 2 Dec 2026): the header heart opens the saved items in a side panel, like the
// cart drawer, with "See all favorites" going to /favorites. The heart stays a real link, so
// ctrl/cmd-click, middle-click and no-JS still open the page. On /favorites itself the link just navigates.
// Prices are the ones stored when the item was saved; the full page refreshes them.

const CloseIcon = (
  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
    <path
      d="M11.1765 12.025C11.4108 12.2594 11.7907 12.2594 12.025 12.025C12.2594 11.7907 12.2594 11.4108 12.025 11.1765L8.84931 8.00078L12.025 4.82505C12.2594 4.59073 12.2594 4.21083 12.025 3.97652C11.7907 3.7422 11.4108 3.7422 11.1765 3.97652L8.00078 7.15225L4.82505 3.97652C4.59073 3.7422 4.21083 3.7422 3.97652 3.97652C3.7422 4.21083 3.7422 4.59073 3.97652 4.82505L7.15225 8.00078L3.97652 11.1765C3.7422 11.4108 3.7422 11.7907 3.97652 12.025C4.21083 12.2594 4.59073 12.2594 4.82505 12.025L8.00078 8.84931L11.1765 12.025Z"
      fill="currentColor"
    />
  </svg>
);

export function FavoritesDrawer() {
  const list = useSavedItems();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();

  // The header heart opens the drawer (plain clicks only)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a.ml-saved-link');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (window.location.pathname === '/favorites') return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);

  // Same slide animation as the cart drawer
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const animates = () => getComputedStyle(d).animationName !== 'none';
    const finish = (cls: string, after?: () => void) => {
      const done = (e?: Event) => {
        if (e && e.target !== d) return;
        d.removeEventListener('animationend', done);
        d.classList.remove(cls);
        after?.();
      };
      if (animates()) {
        d.addEventListener('animationend', done);
        setTimeout(() => done(), 600);
      } else done();
    };
    if (open && !d.open) {
      d.classList.remove('theme-drawer__dialog--closing');
      d.classList.add('theme-drawer__dialog--opening');
      d.showModal();
      document.documentElement.style.overflow = 'hidden';
      finish('theme-drawer__dialog--opening');
    } else if (!open && d.open) {
      d.classList.remove('theme-drawer__dialog--opening');
      d.classList.add('theme-drawer__dialog--closing');
      document.documentElement.style.overflow = '';
      finish('theme-drawer__dialog--closing', () => {
        if (d.open && !d.classList.contains('theme-drawer__dialog--opening')) d.close();
      });
    }
  }, [open]);

  // Closes when the page changes
  useEffect(() => setOpen(false), [pathname]);

  const close = () => setOpen(false);

  return (
    <theme-drawer id="favorites-drawer" open={open ? '' : undefined}>
      <dialog
        ref={ref}
        className="theme-drawer__dialog color-custom-drawer ml-fav-drawer"
        aria-labelledby="favorites-drawer-heading"
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        {list.length === 0 ? (
          // Empty: the same layout as the empty cart drawer (Han, 3 Dec 2026)
          <div className="cart-drawer__inner cart-drawer--empty">
            <div className="theme-drawer__header">
              <button onClick={close} className="theme-drawer__close-button cart-drawer__close-button--empty" type="button" aria-label="Close">
                <span className="svg-wrapper">{CloseIcon}</span>
              </button>
            </div>
            <cart-items-component className="cart-items-component" data-drawer="">
              <div className="cart-drawer__content" aria-label="Favorites">
                <h2 className="theme-drawer__title h4" id="favorites-drawer-heading">
                  No favorites yet
                </h2>
                <div className="cart-drawer__items">
                  <div className="cart-items__wrapper cart-items__wrapper--drawer-empty">
                    <p>Tap the heart on any product to save it here.</p>
                    <a className="button cart-items__empty-button" href="/collections/all">
                      <span className="button-text">Continue shopping</span>
                    </a>
                  </div>
                </div>
              </div>
            </cart-items-component>
          </div>
        ) : (
          <div className="ml-fav-drawer__inner">
            <div className="theme-drawer__header">
              <h2 className="theme-drawer__title h4" id="favorites-drawer-heading">
                Favorites
                {list.length ? (
                  <span className="theme-drawer__badge" aria-hidden="true" data-maintain-ratio={list.length <= 99 ? '' : undefined}>
                    {list.length}
                  </span>
                ) : null}
              </h2>
              <button className="theme-drawer__close-button" onClick={close} type="button" aria-label="Close">
                <span className="svg-wrapper">{CloseIcon}</span>
              </button>
            </div>

            <>
              <ul className="ml-fav-drawer__list">
                {list.map((i) => (
                  <li key={i.handle} className="ml-fav-drawer__item">
                    <a href={i.url} className="ml-fav-drawer__media" tabIndex={-1} aria-hidden="true">
                      {i.image ? <img src={i.image} alt="" width={88} height={88} loading="lazy" /> : null}
                    </a>
                    <div className="ml-fav-drawer__info">
                      <a href={i.url} className="ml-fav-drawer__title">
                        {i.title}
                      </a>
                      {i.price ? <span className="ml-fav-drawer__price">{i.price}</span> : null}
                    </div>
                    <button type="button" className="ml-fav-drawer__remove" aria-label={`Remove ${i.title} from favorites`} onClick={() => removeSaved(i.handle)}>
                      <span className="svg-wrapper">{CloseIcon}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div className="ml-fav-drawer__footer">
                <a className="button ml-fav-drawer__all" href="/favorites">
                  <span className="button-text">See all favorites</span>
                </a>
              </div>
            </>
          </div>
        )}
      </dialog>
    </theme-drawer>
  );
}
