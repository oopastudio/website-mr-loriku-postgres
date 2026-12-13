'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { pageKind } from '@/lib/format';

// Smooth page switching for the whole site. The theme's markup uses plain <a> links, so instead of
// rewriting every link this listens for clicks on internal links and:
//   - navigates in place with the Next router (header, cart and open state stay mounted, no white flash),
//   - wraps the switch in a view transition (content cross-fades, the header holds still; see app.css),
//   - shows a thin progress bar while the next page loads,
//   - prefetches a page when its link is hovered or focused,
//   - starts the new page at the top (the desktop layout scrolls inside .page-wrapper, not the window).
// People who ask for reduced motion get the same in-place navigation without the animation.

type ViewTransition = { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void>; skipTransition?: () => void };
type Doc = Document & { startViewTransition?: (cb: () => Promise<void>) => ViewTransition };

const SKIP_EXT = /\.(pdf|jpe?g|png|gif|webp|svg|zip|csv|xlsx?|docx?)$/i;

function internalUrl(a: HTMLAnchorElement): URL | null {
  if (!a.href || a.target && a.target !== '_self' || a.hasAttribute('download') || a.dataset.noSmooth != null) return null;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return null;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/staff') || url.pathname.startsWith('/till') || url.pathname.startsWith('/_next/') || SKIP_EXT.test(url.pathname)) return null;
  return url;
}

function scrollToTop() {
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  document.querySelector<HTMLElement>('.page-wrapper')?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
}

export function SmoothNav() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [loading, setLoading] = useState(false);
  const done = useRef<(() => void) | null>(null);
  const clicked = useRef(false); // set for link clicks, so back/forward keeps the browser's scroll restore
  const keepScroll = useRef(false);
  const prefetched = useRef(new Set<string>());

  // The new route has rendered: finish the transition and the progress bar.
  useEffect(() => {
    // The layout's first-paint script set these on first load only (app/(public)/layout.tsx)
    document.body.dataset.page = pageKind(pathname);
    document.body.classList.toggle('ml-focus', /^\/embroidery(\/|$)/.test(pathname));
    if (clicked.current && !keepScroll.current) scrollToTop();
    clicked.current = false;
    keepScroll.current = false;
    done.current?.();
    done.current = null;
    setLoading(false);
  }, [pathname, search]);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!(a instanceof HTMLAnchorElement)) return;
      const url = internalUrl(a);
      if (!url) return;
      const here = new URL(location.href);
      // Same page with only a #hash change: let the browser scroll to the anchor.
      if (url.pathname === here.pathname && url.search === here.search && url.hash) return;
      e.preventDefault();
      const href = url.pathname + url.search + url.hash;
      if (url.pathname === here.pathname && url.search === here.search) {
        scrollToTop();
        return;
      }
      clicked.current = true;
      keepScroll.current = !!url.hash;
      setLoading(true);
      let navigated = false;
      const go = () => {
        if (navigated) return;
        navigated = true;
        router.push(href, { scroll: false });
      };
      const doc = document as Doc;
      if (doc.startViewTransition && !reduced.matches) {
        const vt = doc.startViewTransition(
          () =>
            new Promise<void>((resolve) => {
              done.current = resolve;
              go();
              window.setTimeout(resolve, 4000); // never hold the page if the route is slow
            }),
        );
        // A skipped or interrupted transition rejects these promises; that's expected, not an error.
        const ignore = () => {};
        vt.ready.catch(ignore);
        vt.finished.catch(ignore);
        vt.updateCallbackDone.catch(ignore);
        // The transition waits for the browser to paint a frame first. A background tab may not paint,
        // so if it hasn't started shortly, skip the animation and navigate anyway.
        window.setTimeout(() => {
          if (!navigated) {
            vt.skipTransition?.();
            go();
          }
        }, 300);
      } else {
        go();
      }
    };

    const prefetch = (e: Event) => {
      const a = (e.target as Element | null)?.closest?.('a');
      if (!(a instanceof HTMLAnchorElement)) return;
      const url = internalUrl(a);
      if (!url) return;
      const href = url.pathname + url.search;
      if (prefetched.current.has(href) || href === location.pathname + location.search) return;
      prefetched.current.add(href);
      router.prefetch(href);
    };

    document.addEventListener('click', onClick);
    document.addEventListener('pointerover', prefetch, { passive: true });
    document.addEventListener('focusin', prefetch);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('pointerover', prefetch);
      document.removeEventListener('focusin', prefetch);
    };
  }, [router]);

  return <div className="ml-navbar" data-loading={loading || undefined} aria-hidden="true" />;
}
