'use client';

import { useEffect, useRef, type ReactNode } from 'react';

// React version of the <ml-cert-grid> custom element (sections/ml-cert-grid.liquid).
// The tiles (originals plus an aria-hidden copy of the set on each side) are rendered by the server;
// this keeps the row looping, wires the arrows in the section head, mouse drag, and tap-to-zoom.
export function MlCertGridElement({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    const originals = [...grid.querySelectorAll<HTMLElement>('.ml-cg__tile:not([data-copy])')];
    const tiles = [...grid.querySelectorAll<HTMLElement>('.ml-cg__tile')];
    const cleanups: (() => void)[] = [];
    const listen = (
      target: Window | HTMLElement,
      type: string,
      fn: (e: never) => void,
      opts?: AddEventListenerOptions,
    ) => {
      target.addEventListener(type, fn as EventListener, opts);
      cleanups.push(() => target.removeEventListener(type, fn as EventListener, opts));
    };

    const set = (tile: HTMLElement) => tiles.forEach((t) => t.classList.toggle('is-on', t === tile));
    const setWidth = () => {
      if (originals.length < 2) return 0;
      const last = originals[originals.length - 1];
      return last.offsetLeft + last.offsetWidth + 8 - originals[0].offsetLeft;
    };
    const home = () => {
      if (setWidth()) grid.scrollLeft = originals[0].offsetLeft;
    };
    // When the view drifts into a copy, jump back by one set without a visible change
    const wrap = () => {
      const w = setWidth();
      if (!w || grid.classList.contains('is-dragging')) return;
      const start = originals[0].offsetLeft;
      let shift = 0;
      if (grid.scrollLeft < start - w / 2) shift = w;
      else if (grid.scrollLeft > start + w / 2) shift = -w;
      if (!shift) return;
      grid.style.scrollSnapType = 'none';
      grid.scrollLeft += shift;
      requestAnimationFrame(() => (grid.style.scrollSnapType = ''));
    };

    const raf = requestAnimationFrame(home);
    cleanups.push(() => cancelAnimationFrame(raf));
    if (document.readyState !== 'complete') listen(window, 'load', home, { once: true });
    let settle: ReturnType<typeof setTimeout> | undefined;
    listen(grid, 'scroll', () => {
      clearTimeout(settle);
      settle = setTimeout(wrap, 140);
    }, { passive: true });
    cleanups.push(() => clearTimeout(settle));
    listen(window, 'resize', home);

    // Arrows (desktop) step two tiles; the row never ends
    const section = grid.closest('.ml-cg');
    const arrows = section ? [...section.querySelectorAll<HTMLButtonElement>('.ml-cg__arrow')] : [];
    const step = () => (tiles[0] ? tiles[0].getBoundingClientRect().width + 8 : 300) * 2;
    arrows.forEach((a) => {
      a.disabled = false;
      listen(a, 'click', () => {
        wrap();
        grid.scrollBy({ left: step() * Number(a.dataset.dir), behavior: 'smooth' });
      });
    });

    // Mouse drag
    let drag: { x: number; left: number; moved: boolean } | null = null;
    listen(grid, 'pointerdown', (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      drag = { x: e.clientX, left: grid.scrollLeft, moved: false };
    });
    listen(window, 'pointermove', (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 5 && !drag.moved) {
        drag.moved = true;
        grid.classList.add('is-dragging');
      }
      if (drag.moved) grid.scrollLeft = drag.left - dx;
    });
    listen(window, 'pointerup', () => {
      if (!drag) return;
      const moved = drag.moved;
      drag = null;
      grid.classList.remove('is-dragging');
      // A drag is not a click on the product link
      if (moved)
        grid.addEventListener(
          'click',
          (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          },
          { capture: true, once: true },
        );
      setTimeout(wrap, 140);
    });
    listen(grid, 'dragstart', (e: DragEvent) => e.preventDefault());

    // Touch (no hover): first tap zooms in on the proof, a second tap on the zoomed tile opens the product
    listen(grid, 'click', (event: MouseEvent) => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>('.ml-cg__tile');
      if (!tile || matchMedia('(hover: hover)').matches) return;
      if (!tile.classList.contains('is-on')) {
        event.preventDefault();
        set(tile);
      }
    });

    return () => cleanups.forEach((fn) => fn());
  }, []);

  return (
    <ml-cert-grid ref={ref} className="ml-cg__grid" tabIndex={0} aria-label={label}>
      {children}
    </ml-cert-grid>
  );
}
