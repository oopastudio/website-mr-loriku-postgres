'use client';

import { useCallback, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { anotherModalOpen, cornerIsDark } from './ml-promo-popup.client';
import { mlSignup, SUBSCRIBED_EVENT } from './ml-newsletter.client';

// Port of the <ml-newsletter-popup> custom element in sections/ml-newsletter-popup.liquid.
// - Never for people who have signed up anywhere (localStorage "ml-subscribed").
// - Not again for `days` days after it has been shown/closed (localStorage "ml-newsletter-popup-closed").
// - While they stay on the site, it comes back `repeat` minutes after each close
//   (sessionStorage "ml-newsletter-popup-closed-visit").
// - Only after the sale popup has had its turn this visit (or when the sale popup is off).
// - Opens once the visitor scrolls past `scroll`% of the page or stays `delay` seconds, whichever
//   comes first, and never while another popup or drawer is open.

const KEY = 'ml-newsletter-popup-closed';
const VISIT_KEY = 'ml-newsletter-popup-closed-visit';
// Never over sign in, sign up, checkout or an order, quote or proof link (same pages as the sale popup);
// it waits and opens on the next page they visit instead.
// cart and embroidery added: popups blocked the embroidery steps (QA loop 2026-12-03, L1 S-11 / O-32)
const quietPage = () => /^\/(checkout|cart|embroidery|account|order|quote|proof)(\/|$)/.test(window.location.pathname);

type Props = { days: number; delay: number; scroll: number; repeat: number; sectionId: string; children: ReactNode };

export function MlNewsletterPopupClient({ days, delay, scroll, repeat, sectionId, children }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const repeatTimer = useRef<number | undefined>(undefined);
  const disarm = useRef<() => void>(() => {});

  const remember = useCallback(() => {
    try {
      localStorage.setItem(KEY, String(Date.now()));
    } catch {}
  }, []);

  const showModal = useCallback(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // Wait until no other popup, drawer or dialog is open, then show
  const showWhenFree = useCallback(() => {
    if (mlSignup.subscribed()) return;
    if (anotherModalOpen(dialogRef.current) || document.hidden || quietPage()) {
      repeatTimer.current = window.setTimeout(showWhenFree, 4000);
      return;
    }
    showModal();
  }, [showModal]);

  // Show again N minutes after the last close, for as long as the visitor stays on the site
  const scheduleRepeat = useCallback(
    (closedAt: number) => {
      if (!repeat) return;
      const wait = Math.max(5000, closedAt + repeat * 60000 - Date.now());
      window.clearTimeout(repeatTimer.current);
      repeatTimer.current = window.setTimeout(showWhenFree, wait);
    },
    [repeat, showWhenFree],
  );

  // Closing (not the first automatic opening) starts the repeat timer for this visit
  const rememberClose = useCallback(() => {
    const now = Date.now();
    remember();
    try {
      sessionStorage.setItem(VISIT_KEY, String(now));
    } catch {}
    if (!mlSignup.subscribed()) scheduleRepeat(now);
  }, [remember, scheduleRepeat]);

  const close = useCallback(() => {
    rememberClose();
    dialogRef.current?.close();
  }, [rememberClose]);

  // The close × has no background: black over a light image corner (or the white body), white over a dark one.
  useEffect(() => {
    const dialog = dialogRef.current;
    const img = dialog?.querySelector<HTMLImageElement>('.ml-nlp__media img');
    const button = dialog?.querySelector<HTMLElement>('.ml-nlp__close');
    if (!img || !button) return;
    let live = true;
    cornerIsDark(img.currentSrc || img.src).then((dark) => {
      if (live) button.dataset.tone = dark ? 'light' : 'dark';
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    // The sale popup goes first: wait until it has shown this visit (or it is switched off)
    const saleDone = () => {
      const sale = document.querySelector<HTMLElement>('ml-promo-popup');
      if (!sale) return true;
      try {
        const key = sale.dataset.key ?? '';
        if (sessionStorage.getItem(key) || localStorage.getItem(key)) return !sale.querySelector('dialog')?.open;
      } catch {
        return true;
      }
      return false;
    };

    const arm = () => {
      let fired = false;
      let waited = 0;
      const tryOpen = () => {
        if (fired) return;
        if (mlSignup.subscribed()) return cleanup();
        if (!saleDone() || anotherModalOpen(dialogRef.current) || quietPage()) return;
        fired = true;
        cleanup();
        showModal();
        remember();
      };
      const onScroll = () => {
        const scroller = document.querySelector('.page-wrapper');
        const el = scroller && scroller.scrollHeight > scroller.clientHeight ? scroller : document.documentElement;
        const seen = (el.scrollTop + el.clientHeight) / el.scrollHeight;
        if (seen * 100 >= (scroll || 50)) tryOpen();
      };
      const timer = window.setInterval(() => {
        waited += 1;
        if (waited >= (delay || 20)) tryOpen();
      }, 1000);
      const cleanup = () => {
        window.clearInterval(timer);
        window.removeEventListener('scroll', onScroll, true);
      };
      window.addEventListener('scroll', onScroll, { passive: true, capture: true });
      return cleanup;
    };

    const start = () => {
      if (mlSignup.subscribed()) return;
      // Closed earlier in this visit: offer it again every few minutes while they stay
      let closedThisVisit = 0;
      try {
        closedThisVisit = Number(sessionStorage.getItem(VISIT_KEY) || 0);
      } catch {}
      if (closedThisVisit) return scheduleRepeat(closedThisVisit);
      try {
        const at = Number(localStorage.getItem(KEY) || 0);
        if (at > 0 && Date.now() - at < (days || 14) * 86400000) return;
      } catch {}
      disarm.current = arm();
    };
    start();

    // Signed up somewhere else on the page: stop waiting to open
    const onSubscribed = () => {
      disarm.current();
      window.clearTimeout(repeatTimer.current);
    };
    window.addEventListener(SUBSCRIBED_EVENT, onSubscribed);
    return () => {
      disarm.current();
      window.clearTimeout(repeatTimer.current);
      window.removeEventListener(SUBSCRIBED_EVENT, onSubscribed);
    };
  }, [days, delay, scroll, remember, scheduleRepeat, showModal]);

  const onDialogClick = (event: MouseEvent<HTMLDialogElement>) => {
    const target = event.target as Element;
    if (target === dialogRef.current || target.closest('[data-close]')) close();
  };

  return (
    <ml-newsletter-popup
      className="ml-sec"
      data-days={String(days)}
      data-delay={String(delay)}
      data-scroll={String(scroll)}
      data-repeat={String(repeat)}
      data-section-id={sectionId}
    >
      <dialog ref={dialogRef} className="ml-nlp" aria-labelledby={`MlNlpTitle-${sectionId}`} onClick={onDialogClick} onCancel={rememberClose}>
        {children}
      </dialog>
    </ml-newsletter-popup>
  );
}
