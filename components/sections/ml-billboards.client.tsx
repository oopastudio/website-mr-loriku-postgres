'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

export type BillboardSlide = {
  id: string;
  tone: string;
  focus: number;
  label: string;
  title: string;
  text: string;
  buttonLabel: string;
  link: string;
  src1200: string;
  src2400: string;
  srcset: string;
  srcsetPhone: string;
  alt: string;
};

type Props = {
  label: string;
  interval: number;
  quoteLabel: string;
  quoteLink: string;
  firstHeadingH1: boolean;
  slides: BillboardSlide[];
};

// Replaces the <ml-billboards> custom element script:
// - autoplay runs on the invisible .ml-bb__timer CSS animation of the active slide (animationend -> next);
//   it pauses (data-hold) for keyboard focus and a hidden tab, and CSS turns it off for reduced motion
// - click the picture for the next slide, swipe on phones, arrow keys on desktop
// - only the first image loads with the page; the next ones load just before they are shown
export default function MlBillboardsClient({ label, interval, quoteLabel, quoteLink, firstHeadingH1, slides }: Props) {
  const count = slides.length;
  const rootRef = useRef<HTMLElement>(null);
  const imgRefs = useRef<(HTMLImageElement | null)[]>([]);
  const indexRef = useRef(0);
  const requestRef = useRef<object | null>(null);
  const [index, setIndex] = useState(0);
  const [loaded, setLoaded] = useState<Set<number>>(() => new Set([0]));
  const [holds, setHolds] = useState<Set<string>>(() => new Set());

  // Swap in the image for a slide: set the srcset on the DOM right away (so the browser starts fetching
  // and img.complete is meaningful), and record it in state so React renders the same attributes
  const load = useCallback(
    (i: number) => {
      const n = ((i % count) + count) % count;
      rootRef.current?.querySelectorAll<HTMLImageElement | HTMLSourceElement>(`.ml-bb__slide:nth-child(${n + 1}) [data-srcset]`).forEach((el) => {
        el.srcset = el.dataset.srcset ?? '';
        el.removeAttribute('data-srcset');
        if (el instanceof HTMLImageElement && el.dataset.src) {
          el.src = el.dataset.src;
          el.removeAttribute('data-src');
        }
      });
      setLoaded((prev) => (prev.has(n) ? prev : new Set(prev).add(n)));
    },
    [count]
  );

  const hold = useCallback((reason: string, on: boolean) => {
    setHolds((prev) => {
      if (prev.has(reason) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(reason);
      else next.delete(reason);
      return next;
    });
  }, []);

  const go = useCallback(
    async (i: number) => {
      const next = ((i % count) + count) % count;
      if (next === indexRef.current) return;
      load(next);
      load(next + 1);

      // Switch once the new image is ready (at most 1.5 s), so a slide never fades in empty
      const img = imgRefs.current[next];
      const request = {};
      requestRef.current = request;
      if (img && !img.complete) {
        await Promise.race([img.decode().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1500))]);
        if (requestRef.current !== request) return;
      }
      indexRef.current = next;
      setIndex(next);
    },
    [count, load]
  );

  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    const el = rootRef.current;
    if (!el || count < 2) return;
    load(1);

    const go = (i: number) => void goRef.current(i);
    const onAnimationEnd = (event: AnimationEvent) => {
      if ((event.target as Element).classList?.contains('ml-bb__timer')) go(indexRef.current + 1);
    };
    // Clicking the picture (not a button) moves to the next billboard
    const onClick = (event: MouseEvent) => {
      if ((event.target as Element).closest?.('a, button')) return;
      go(indexRef.current + 1);
    };
    const onFocusIn = () => hold('focus', true);
    const onFocusOut = (event: FocusEvent) => {
      if (!el.contains(event.relatedTarget as Node | null)) hold('focus', false);
    };
    const onVisibility = () => hold('hidden', document.hidden);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowRight') go(indexRef.current + 1);
      if (event.key === 'ArrowLeft') go(indexRef.current - 1);
    };
    let startX: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      startX = event.touches[0].clientX;
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (startX === null) return;
      const dx = event.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) go(indexRef.current + (dx < 0 ? 1 : -1));
      startX = null;
    };

    el.addEventListener('animationend', onAnimationEnd);
    el.addEventListener('click', onClick);
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('focusout', onFocusOut);
    el.addEventListener('keydown', onKeyDown);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd);
    document.addEventListener('visibilitychange', onVisibility);

    // The timer starts with the page's CSS; if it already ran out before hydration, move on now
    const timer = el.querySelector<HTMLElement>('.ml-bb__slide.is-active .ml-bb__timer');
    const late = timer?.getAnimations?.().some((a) => a.playState === 'finished')
      ? window.setTimeout(() => go(indexRef.current + 1))
      : undefined;

    return () => {
      window.clearTimeout(late);
      el.removeEventListener('animationend', onAnimationEnd);
      el.removeEventListener('click', onClick);
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('focusout', onFocusOut);
      el.removeEventListener('keydown', onKeyDown);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [count, hold, load]);

  return (
    <ml-billboards
      ref={rootRef}
      className="ml-bb ml-sec"
      role="region"
      aria-roledescription="carousel"
      aria-label={label}
      data-hold={holds.size > 0 ? '' : undefined}
      style={{ '--ml-bb-interval': `${interval}s` } as CSSProperties}
    >
      <div className="ml-bb__track">
        {slides.map((b, i) => {
          const first = i === 0;
          const active = i === index;
          const isLoaded = loaded.has(i);
          return (
            <div
              key={b.id}
              className={`ml-bb__slide ml-bb__slide--${b.tone}${active ? ' is-active' : ''}`}
              role="group"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${b.label || b.title}`}
              style={{ '--ml-bb-focus': `${b.focus}%` } as CSSProperties}
              inert={!active}
              aria-hidden={active ? undefined : 'true'}
            >
              <div className="ml-bb__media">
                {b.src1200 ? (
                  <picture>
                    <source media="(max-width: 749px)" srcSet={isLoaded ? b.srcsetPhone : undefined} data-srcset={isLoaded ? undefined : b.srcsetPhone} sizes="380vw" />
                    <img
                      ref={(node) => {
                        imgRefs.current[i] = node;
                      }}
                      src={isLoaded ? b.src2400 : undefined}
                      srcSet={isLoaded ? b.srcset : undefined}
                      data-srcset={isLoaded ? undefined : b.srcset}
                      data-src={isLoaded ? undefined : b.src2400}
                      sizes="100vw"
                      width={2400}
                      height={1030}
                      alt={b.alt}
                      fetchPriority={first ? 'high' : undefined}
                    />
                  </picture>
                ) : null}
              </div>
              <div className="ml-bb__content">
                {b.label ? <p className="ml-bb__label">{b.label}</p> : null}
                {b.title ? (
                  first && firstHeadingH1 ? <h1 className="ml-bb__title">{b.title}</h1> : <h2 className="ml-bb__title">{b.title}</h2>
                ) : null}
                {b.text ? <p className="ml-bb__text">{b.text}</p> : null}
              </div>
              {count > 1 ? <span className="ml-bb__timer" aria-hidden="true" /> : null}
              <div className="ml-bb__actions">
                {b.buttonLabel ? (
                  <a className="ml-bb__btn ml-bb__btn--solid" href={b.link}>
                    {b.buttonLabel}
                  </a>
                ) : null}
                {quoteLabel ? (
                  <a className="ml-bb__btn" href={quoteLink}>
                    {quoteLabel}
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </ml-billboards>
  );
}
