'use client';

import { useEffect, useRef } from 'react';
import { iconHtml } from './icons';

// The back-to-top button from sections/ml-breadcrumbs.liquid: shows after scrolling 80% of a screen,
// scrolls to the top and moves focus to the main content. Desktop scrolls inside .page-wrapper in the
// theme, phones scroll the window; both are watched here.

function scrollTop() {
  const wrapper = document.querySelector<HTMLElement>('.page-wrapper');
  return Math.max(window.scrollY, wrapper?.scrollTop ?? 0);
}

export function BackToTop() {
  const ref = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const button = ref.current;
    if (!button) return;
    let shown = false;
    let ticking = false;
    const update = () => {
      ticking = false;
      const show = scrollTop() > window.innerHeight * 0.8;
      if (show === shown) return;
      shown = show;
      if (show) {
        button.hidden = false;
        requestAnimationFrame(() => button.classList.add('is-visible'));
      } else {
        button.classList.remove('is-visible');
      }
    };
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    };
    const onEnd = () => {
      if (!shown) button.hidden = true;
    };
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    button.addEventListener('transitionend', onEnd);
    update();
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      button.removeEventListener('transitionend', onEnd);
    };
  }, []);

  return (
    <button
      ref={ref}
      type="button"
      className="ml-totop"
      aria-label="Back to top"
      hidden
      onClick={() => {
        const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        window.scrollTo({ top: 0, behavior });
        document.querySelector('.page-wrapper')?.scrollTo({ top: 0, behavior });
        const main = document.getElementById('MainContent') || document.querySelector('main');
        if (main) {
          if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
          main.focus({ preventScroll: true });
        }
      }}
      dangerouslySetInnerHTML={iconHtml('to-top')}
    />
  );
}
