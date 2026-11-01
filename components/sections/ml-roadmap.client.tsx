'use client';

// <ml-roadmap> behaviour from sections/ml-roadmap.liquid: roads stay hidden until an option is
// chosen (without JS both show); the chosen road is drawn as one continuous SVG track from the
// option box through every icon to the button, and the page follows the drawing head.

import { useEffect, useRef, type ReactNode } from 'react';

type Track = { svg: SVGSVGElement; stops: HTMLElement[]; at: number[]; probe: SVGPathElement; total: number };

function setup(root: HTMLElement) {
  const options = [...root.querySelectorAll<HTMLButtonElement>('.ml-rm__option')];
  const maps = [...root.querySelectorAll<HTMLElement>('.ml-rm__map')];
  if (!options.length) return () => {};
  root.classList.add('is-interactive');
  let raf = 0;
  let rebuild = 0;
  let onResize: (() => void) | null = null;
  const cleanups: (() => void)[] = [];

  // One continuous road laid over the whole section: it starts under the chosen option box,
  // curves through every icon and ends under the "Get a quote" button
  const buildTrack = (map: HTMLElement, index: number): Track | null => {
    const stops = [...map.querySelectorAll<HTMLElement>('.ml-rm__stop')];
    const option = options.find((b) => Number(b.dataset.map) === index);
    const cta = root.querySelector<HTMLElement>('.ml-rm__cta .ml-btn');
    if (!stops.length || !option) return null;
    const box = root.getBoundingClientRect();
    const W = root.offsetWidth;
    const H = root.offsetHeight;
    const rel = (r: DOMRect) => ({ l: r.left - box.left, t: r.top - box.top, w: r.width, h: r.height });
    const o = rel(option.getBoundingClientRect());
    const pts = stops.map((s) => {
      const r = rel(s.querySelector('.ml-rm__icon')!.getBoundingClientRect());
      return { x: r.l + r.w / 2, y: r.t + r.h / 2 };
    });
    // Start from the box's side nearest the road, so the bend never crosses the first step's text
    const seg = rel(stops[0].querySelector('.ml-rm__seg')!.getBoundingClientRect());
    const cx = seg.l + seg.w / 2;
    const sx = Math.min(Math.max(cx, o.l + 32), o.l + o.w - 32);
    const all = [{ x: sx, y: o.t + o.h - 14 }, ...pts];
    if (cta) {
      const c = rel(cta.getBoundingClientRect());
      all.push({ x: c.l + c.w / 2, y: c.t + 14 });
    }
    let d = `M ${all[0].x} ${all[0].y}`;
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1];
      const b = all[i];
      const k = (b.y - a.y) * 0.55;
      d += ` C ${a.x} ${a.y + k}, ${b.x} ${b.y - k}, ${b.x} ${b.y}`;
    }
    const id = `mlrm-${root.id || 'road'}-${index}`;
    const wide = W < 560 ? 22 : 28;
    let svg = root.querySelector<SVGSVGElement>(':scope > .ml-rm__track');
    if (!svg) {
      svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'ml-rm__track');
      svg.setAttribute('aria-hidden', 'true');
      root.prepend(svg);
    }
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('width', String(W));
    svg.setAttribute('height', String(H));
    svg.innerHTML =
      `<defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><path class="ml-rm__reveal" d="${d}" pathLength="1" stroke="#fff" stroke-width="${wide + 16}" fill="none"/></mask></defs>` +
      `<g mask="url(#${id})"><path class="ml-rm__asphalt-line" d="${d}" stroke-width="${wide}"/><path class="ml-rm__dash-line" d="${d}"/></g>`;
    // When the drawing reaches each icon, as a share of the road length
    const probe = svg.querySelector<SVGPathElement>('.ml-rm__asphalt-line')!;
    const total = probe.getTotalLength();
    const at = pts.map((p) => {
      let best = 0;
      let bestD = Infinity;
      for (let l = 0; l <= total; l += total / 500) {
        const q = probe.getPointAtLength(l);
        const dd = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
        if (dd < bestD) {
          bestD = dd;
          best = l;
        }
      }
      return total ? best / total : 0;
    });
    return { svg, stops, at, probe, total };
  };

  const choose = (index: number, follow: boolean) => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    options.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.map) === index)));
    maps.forEach((map) => {
      map.classList.toggle('is-active', Number(map.dataset.map) === index);
      map.classList.remove('is-drawn');
    });
    const map = maps.find((m) => Number(m.dataset.map) === index);
    if (!map) return;
    cancelAnimationFrame(raf);
    const track = buildTrack(map, index);
    if (!track) return;
    const duration = reduce ? 0 : (track.stops.length + 1) * 1100; // ms for the whole road
    root.style.setProperty('--road-dur', `${duration}ms`);
    track.stops.forEach((s, i) => s.style.setProperty('--d', `${Math.round(track.at[i] * duration)}ms`));
    root.classList.remove('is-drawing');
    void root.offsetHeight; // restart the drawing
    root.classList.add('is-drawing');
    map.classList.add('is-drawn');
    window.clearTimeout(rebuild);
    if (!onResize) {
      onResize = () => {
        window.clearTimeout(rebuild);
        rebuild = window.setTimeout(() => {
          const activeMap = maps.find((m) => m.classList.contains('is-active'));
          if (activeMap) buildTrack(activeMap, Number(activeMap.dataset.map));
        }, 150);
      };
      window.addEventListener('resize', onResize);
    }
    if (!follow) return;
    if (reduce) {
      map.scrollIntoView({ behavior: 'auto', block: 'start' });
      return;
    }

    // Follow the drawing head smoothly; any wheel, touch or key by the visitor hands control back
    const wrapper = document.querySelector<HTMLElement>('.page-wrapper');
    const scroller = (wrapper && wrapper.scrollHeight > wrapper.clientHeight ? wrapper : document.scrollingElement) as HTMLElement;
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    (['wheel', 'touchstart', 'keydown', 'mousedown'] as const).forEach((e) => window.addEventListener(e, stop, { once: true, passive: true }));
    const docTop = (el: Element) => el.getBoundingClientRect().top + scroller.scrollTop;
    const rootTop = docTop(root);
    const vh = window.innerHeight;
    const ctaEl = root.querySelector<HTMLElement>('.ml-rm__cta');
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const end = Math.min(maxScroll, ctaEl ? docTop(ctaEl) + ctaEl.offsetHeight - vh * 0.75 : Infinity);
    const prevBehavior = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = 'auto';
    let pos = scroller.scrollTop;
    const startPos = pos;
    const start = performance.now();
    let last = start;
    const tick = (now: number) => {
      if (stopped) {
        scroller.style.scrollBehavior = prevBehavior;
        return;
      }
      const dt = Math.min(64, now - last) / 1000;
      last = now;
      const p = duration ? Math.min(1, (now - start) / duration) : 1;
      const headY = rootTop + track.probe.getPointAtLength(p * track.total).y;
      let want = Math.max(startPos, headY - vh * 0.5);
      if (p >= 1) want = Math.max(want, end);
      want = Math.min(want, end > startPos ? Math.max(end, startPos) : maxScroll);
      pos += (want - pos) * (1 - Math.exp(-dt / 0.45));
      scroller.scrollTop = pos;
      if (p < 1 || Math.abs(want - pos) > 0.5) raf = requestAnimationFrame(tick);
      else scroller.style.scrollBehavior = prevBehavior;
    };
    raf = requestAnimationFrame(tick);
  };

  options.forEach((btn) => {
    const onClick = () => choose(Number(btn.dataset.map), true);
    btn.addEventListener('click', onClick);
    cleanups.push(() => btn.removeEventListener('click', onClick));
  });

  return () => {
    cleanups.forEach((c) => c());
    cancelAnimationFrame(raf);
    window.clearTimeout(rebuild);
    if (onResize) window.removeEventListener('resize', onResize);
  };
}

export default function RoadmapRoot({ id, children }: { id?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => (ref.current ? setup(ref.current) : undefined), []);
  return (
    <ml-roadmap id={id} className="ml-rm ml-sec" ref={ref}>
      {children}
    </ml-roadmap>
  );
}
