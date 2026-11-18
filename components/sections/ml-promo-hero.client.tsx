'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';

export type PromoSlide = {
  id: string; tab: string; tone: string; title: string; text: string; figure: string; buttonLabel: string; link: string;
  image: string; imageMobile: string; imagePosition: string; imagePositionMobile: string; ink: 'light' | 'dark'; inkMobile: 'light' | 'dark';
};

// Photos are pre-sized WebP files: <name>-1600.webp and <name>-2560.webp for desktop, <name>-1080.webp
// for the phone source. `image` is the path without the suffix, e.g. /hero/sale. All slides load up front
// (lazy images in an off-screen track would flash the tone colour as they slide in); only the first is high priority.
function SlideImage({ s, eager }: { s: PromoSlide; eager: boolean }) {
  return (
    <picture className="ml-ph__media">
      {s.imageMobile ? <source media="(max-width: 749px)" srcSet={`${s.imageMobile}-1080.webp`} /> : null}
      <img
        src={`${s.image}-1600.webp`}
        srcSet={`${s.image}-1600.webp 1600w, ${s.image}-2560.webp 2560w`}
        sizes="100vw"
        alt=""
        fetchPriority={eager ? 'high' : 'auto'}
        decoding="async"
        style={{ ...(s.imagePosition ? { '--ph-pos': s.imagePosition } : {}), ...(s.imagePositionMobile ? { '--ph-pos-m': s.imagePositionMobile } : {}) } as CSSProperties}
      />
    </picture>
  );
}

// Autoplay runs on the active tab's progress bar (a CSS animation; animationend -> next slide). It holds
// while the pointer or keyboard focus is in the banner and while the tab is hidden, the pause button
// stops it, and reduced motion turns it off (the tabs still work). Arrow keys move between tabs,
// and phones can swipe.
export default function MlPromoHeroClient({ slides, interval, firstHeadingH1, label }: { slides: PromoSlide[]; interval: number; firstHeadingH1: boolean; label: string }) {
  const count = slides.length;
  const rootRef = useRef<HTMLElement>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [holds, setHolds] = useState<Set<string>>(() => new Set());

  const hold = useCallback((reason: string, on: boolean) => {
    setHolds((prev) => {
      if (prev.has(reason) === on) return prev;
      const next = new Set(prev);
      if (on) next.add(reason);
      else next.delete(reason);
      return next;
    });
  }, []);

  const go = useCallback((i: number, focus = false) => {
    const n = ((i % count) + count) % count;
    setIndex(n);
    if (focus) tabRefs.current[n]?.focus();
  }, [count]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || count < 2) return;
    const onVisibility = () => hold('hidden', document.hidden);
    let startX: number | null = null;
    const onTouchStart = (e: TouchEvent) => { startX = e.touches[0].clientX; };
    const onTouchEnd = (e: TouchEvent) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) setIndex((i) => (i + (dx < 0 ? 1 : -1) + count) % count);
      startX = null;
    };
    document.addEventListener('visibilitychange', onVisibility);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [count, hold]);

  const Heading = firstHeadingH1 ? 'h1' : 'h2';
  return (
    <section
      ref={rootRef}
      className="ml-ph ml-sec"
      aria-roledescription="carousel"
      aria-label={label}
      data-hold={paused || holds.size > 0 ? '' : undefined}
      style={{ '--ml-ph-interval': `${interval}s` } as CSSProperties}
      onPointerEnter={() => hold('pointer', true)}
      onPointerLeave={() => hold('pointer', false)}
      onFocus={() => hold('focus', true)}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold('focus', false); }}
    >
      <div className="ml-ph__track" style={{ '--ml-ph-i': index } as CSSProperties}>
        {slides.map((s, i) => {
          const active = i === index;
          const H = i === 0 ? Heading : 'h2';
          return (
            <div
              key={s.id}
              id={`ml-ph-${s.id}`}
              className={`ml-ph__slide ml-ph__slide--${s.tone}${s.image ? ' ml-ph__slide--image' : ''}${active ? ' is-active' : ''}`}
              data-ink={s.image ? s.ink : undefined}
              data-ink-m={s.image ? s.inkMobile : undefined}
              role="tabpanel"
              aria-roledescription="slide"
              aria-label={`${i + 1} of ${count}: ${s.tab}`}
              inert={!active}
              aria-hidden={active ? undefined : 'true'}
            >
              {s.image ? <SlideImage s={s} eager={i === 0} /> : null}
              <div className="ml-ph__inner ml-wrap">
                <div className="ml-ph__copy">
                  <H className="ml-ph__title">{s.title}</H>
                  {s.text ? <p className="ml-ph__text">{s.text}</p> : null}
                  {s.buttonLabel ? <a className="ml-ph__btn" href={s.link}>{s.buttonLabel}</a> : null}
                </div>
                {s.figure && !s.image ? <p className="ml-ph__figure" aria-hidden="true">{s.figure}</p> : null}
              </div>
            </div>
          );
        })}
      </div>
      {count > 1 ? (
        <div className="ml-ph__controls ml-wrap">
          <div className="ml-ph__tabs" role="tablist" aria-label={label}>
            {slides.map((s, i) => (
              <button
                key={s.id}
                ref={(n) => { tabRefs.current[i] = n; }}
                type="button"
                role="tab"
                className={`ml-ph__tab${i === index ? ' is-active' : ''}`}
                aria-selected={i === index}
                aria-controls={`ml-ph-${s.id}`}
                tabIndex={i === index ? 0 : -1}
                onClick={() => go(i)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1, true); }
                  if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1, true); }
                }}
              >
                <span className="ml-ph__tab-label">{s.tab}</span>
                <span className="ml-ph__bar" aria-hidden="true">
                  {i === index ? <span key={index} className="ml-ph__fill" onAnimationEnd={() => go(index + 1)} /> : null}
                </span>
              </button>
            ))}
          </div>
          <button type="button" className="ml-ph__pause" onClick={() => setPaused((p) => !p)} aria-label={paused ? 'Play the banner' : 'Pause the banner'}>
            {paused ? (
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor" /></svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h3.5v16H7zM13.5 4H17v16h-3.5z" fill="currentColor" /></svg>
            )}
          </button>
        </div>
      ) : null}
    </section>
  );
}
