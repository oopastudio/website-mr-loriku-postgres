'use client';

import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';

/** The element that scrolls the page. Horizon scrolls inside .page-wrapper rather than the window. */
function findScroller(node: HTMLElement): HTMLElement | null {
  for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
  }
  return null;
}

type Pair = { link: HTMLAnchorElement; target: HTMLElement };

// React version of the <ml-subnav> custom element: hides links whose section isn't on the page,
// highlights the link of the section in view, scrolls smoothly below the sticky header + bar.
export function MlSubnavElement({ accent, label, children }: { accent?: string; label?: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const list = host.querySelector<HTMLElement>('.ml-subnav__list');
    if (!list) return;
    const pairs: Pair[] = [];
    host.querySelectorAll<HTMLAnchorElement>('a[data-target]').forEach((link) => {
      const target = document.getElementById(link.dataset.target ?? '');
      const li = link.closest('li');
      if (!target) {
        if (li) li.hidden = true;
        return;
      }
      if (li) li.hidden = false;
      pairs.push({ link, target });
    });
    if (!pairs.length) return;

    let scroller = findScroller(host);
    let active: Pair | null = null;
    let ticking = false;

    const scrollPosition = () => (scroller ? scroller.scrollTop : window.scrollY);
    const atBottom = () =>
      scroller
        ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
        : window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    /** Height covered by the sticky site header plus this bar. */
    const offset = () => {
      const header = document.querySelector('#header-component');
      const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
      return headerBottom + host.offsetHeight;
    };

    const update = () => {
      const off = offset();
      document.documentElement.style.setProperty('--ml-subnav-offset', `${Math.round(off)}px`);
      // The active section is the last one whose top has reached the bar
      let next = pairs[0];
      for (const pair of pairs) if (pair.target.getBoundingClientRect().top <= off + 24) next = pair;
      if (atBottom()) next = pairs[pairs.length - 1];
      if (next === active) return;
      active = next;
      for (const pair of pairs) {
        if (pair === active) pair.link.setAttribute('aria-current', 'true');
        else pair.link.removeAttribute('aria-current');
      }
      // Keep the active link in view when the links scroll sideways on small screens
      if (list.scrollWidth > list.clientWidth) {
        const link = active.link;
        list.scrollTo({ left: link.offsetLeft - (list.clientWidth - link.offsetWidth) / 2, behavior: 'smooth' });
      }
    };

    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        update();
      });
    };
    const onResize = () => {
      scroller = findScroller(host);
      onScroll();
    };
    const clicks = pairs.map(({ link, target }) => {
      const go = (event: MouseEvent) => {
        event.preventDefault();
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
        const top = target.getBoundingClientRect().top - scrollerTop + scrollPosition() - (offset() - scrollerTop) + 1;
        (scroller || window).scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
        history.replaceState(history.state, '', `#${link.dataset.target}`);
      };
      link.addEventListener('click', go);
      return () => link.removeEventListener('click', go);
    });

    // Desktop scrolls inside .page-wrapper, phones scroll the window, so listen to both
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onResize);
    update();
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onResize);
      clicks.forEach((off) => off());
    };
  }, []);

  return (
    <ml-subnav ref={ref} className="ml-subnav" style={{ '--ml-subnav-accent': accent } as CSSProperties}>
      <nav className="ml-wrap" aria-label={label}>
        <ul className="ml-subnav__list">{children}</ul>
      </nav>
    </ml-subnav>
  );
}
