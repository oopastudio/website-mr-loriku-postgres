'use client';

import { useCallback, useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { afterFirstInteraction, anotherModalOpen, cornerIsDark, quietPage } from './ml-promo-popup.client';
import { mlSignup, SUBSCRIBED_EVENT } from './ml-newsletter.client';

// Port of the <ml-newsletter-popup> custom element in sections/ml-newsletter-popup.liquid, made quieter
// (pre-production test 13 Dec 2026, finding 14: it came back every 15 minutes, over the quote form too):
// - Never for people who have signed up anywhere (localStorage "ml-subscribed").
// - Never again once dismissed (localStorage "ml-newsletter-popup-dismissed").
// - At most once a month (or once per `days`, when longer) after it was shown (localStorage "ml-newsletter-popup-closed").
// - Never before the visitor's first interaction, never on quiet pages (product, quote, contact, cart,
//   checkout, account), and only after the sale popup has had its turn this visit (or when it is off).
// - Opens once the visitor scrolls past `scroll`% of the page or stays `delay` seconds, whichever comes first,
//   and never while another popup or drawer is open.

const KEY = 'ml-newsletter-popup-closed';
const DISMISSED = 'ml-newsletter-popup-dismissed';
const MONTH_DAYS = 30;

type Props = { days: number; delay: number; scroll: number; sectionId: string; children: ReactNode };

export function MlNewsletterPopupClient({ days, delay, scroll, sectionId, children }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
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

  // Closing it (x, "No thanks", backdrop, Esc) is a dismissal: it doesn't come back
  const rememberClose = useCallback(() => {
    remember();
    try {
      localStorage.setItem(DISMISSED, String(Date.now()));
    } catch {}
  }, [remember]);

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
      if (mlSignup.subscribed() || quietPage()) return;
      try {
        if (localStorage.getItem(DISMISSED)) return;
        const at = Number(localStorage.getItem(KEY) || 0);
        if (at > 0 && Date.now() - at < Math.max(days, MONTH_DAYS) * 86400000) return;
      } catch {
        return; // no storage: we can't remember a dismissal, so don't show it at all
      }
      disarm.current = arm();
    };
    const waiting = afterFirstInteraction(start);

    // Signed up somewhere else on the page: stop waiting to open
    const onSubscribed = () => disarm.current();
    window.addEventListener(SUBSCRIBED_EVENT, onSubscribed);
    return () => {
      waiting();
      disarm.current();
      window.removeEventListener(SUBSCRIBED_EVENT, onSubscribed);
    };
  }, [days, delay, scroll, remember, showModal]);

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
      data-section-id={sectionId}
    >
      <dialog ref={dialogRef} className="ml-nlp" aria-labelledby={`MlNlpTitle-${sectionId}`} onClick={onDialogClick} onCancel={rememberClose}>
        {children}
      </dialog>
    </ml-newsletter-popup>
  );
}
