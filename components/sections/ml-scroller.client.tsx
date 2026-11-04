'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

// Horizontal row with previous/next arrows (Amazon product rows, Myer category carousel).
// The list itself scrolls natively (touch, trackpad, keyboard); arrows page by the visible width.
export function Scroller({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const track = useRef<HTMLUListElement>(null);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const update = () => {
      setAtStart(el.scrollLeft <= 2);
      setAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  const page = (dir: 1 | -1) => {
    const el = track.current;
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: 'smooth' });
  };

  return (
    <div className="ml-scroll">
      <ul ref={track} className={`ml-scroll__track list-unstyled${className ? ` ${className}` : ''}`} role="list" aria-label={label}>
        {children}
      </ul>
      <button type="button" className="ml-scroll__arrow ml-scroll__arrow--prev" aria-label="Previous" hidden={atStart} onClick={() => page(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      <button type="button" className="ml-scroll__arrow ml-scroll__arrow--next" aria-label="Next" hidden={atEnd} onClick={() => page(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
    </div>
  );
}
