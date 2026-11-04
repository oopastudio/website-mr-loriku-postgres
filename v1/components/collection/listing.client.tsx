'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

// Client side of the collection and search listings, replacing Horizon's facets.js, results-list.js,
// show-more, accordion-custom, theme-drawer and overflow-list, plus the ML scripts in ml-facet-cats
// (Hide filters, sticky offset) and ml-per-page. Every filter, sort, page-size and pagination change
// becomes a URL change (router.push), so the listing itself stays server-rendered.
// Rendered once inside the section; all handlers are delegated from the section element.

const OVERFLOW_CSS = `[part=list]{display:flex;flex-wrap:nowrap;align-items:center;justify-content:var(--overflow-list-alignment);column-gap:1rem;padding-block:var(--overflow-list-padding-block, 0);padding-inline:var(--overflow-list-padding-inline, 0);height:100%;overflow-x:auto;overflow-y:hidden;-ms-overflow-style:none;scrollbar-width:none}@media screen and (max-width:749px){[part=list]{justify-content:var(--overflow-list-alignment-mobile)}}[part=list]::-webkit-scrollbar{display:none}[part=list],[part=overflow-list],[part=placeholder]{margin:0;padding:0;list-style:none}slot[name=more]:not([hidden]){display:flex;height:100%;align-items:center}slot[name=more] .button{cursor:pointer;border:none;background:none;padding:0;margin:0;font-family:var(--font-paragraph-family);font-size:var(--font-paragraph-size);text-transform:var(--text-transform);color:currentcolor;text-align:start;-webkit-font-smoothing:antialiased}[part=overflow]{display:none}[part=placeholder]{visibility:hidden;width:0;height:0}:host([disabled]) slot[name=more]{display:none}`;

/** overflow-list: items that don't fit move to the drawer ("More" opens it). */
function setupOverflowList(el: HTMLElement, openDrawer: () => void) {
  if (!el.shadowRoot) {
    const root = el.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${OVERFLOW_CSS}</style><ul part="list"><slot></slot><slot name="more" part="more" hidden><li part="more"><button class="button" type="button" tabindex="0" aria-haspopup="dialog">More</button></li></slot><li part="placeholder" hidden></li></ul><div part="overflow"><ul part="overflow-list"><slot name="overflow"></slot></ul></div>`;
    root.querySelector('slot[name=more] button')?.addEventListener('click', openDrawer);
  }
  const root = el.shadowRoot!;
  const list = root.querySelector<HTMLElement>('[part=list]')!;
  const more = root.querySelector<HTMLElement>('slot[name=more]')!;
  const minimum = parseInt(el.getAttribute('minimum-items') || '0', 10);
  const items = Array.from(el.children) as HTMLElement[];
  items.forEach((i) => i.removeAttribute('slot'));
  more.hidden = true;
  if (window.matchMedia('(max-width: 749px)').matches) return;
  let visible = items.length;
  while (list.scrollWidth > list.clientWidth + 1 && visible > minimum) {
    visible--;
    items[visible].setAttribute('slot', 'overflow');
    more.hidden = false;
  }
}

export function ListingController({ sectionId }: { sectionId: string }) {
  const router = useRouter();
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = (anchor.current?.closest('.shopify-section') as HTMLElement | null) ?? document.getElementById(`shopify-section-${sectionId}`);
    if (!root) return;

    const go = (url: string, replace = false) => {
      const u = new URL(url, window.location.href);
      u.searchParams.delete('section_id');
      const target = u.pathname + (u.search ? u.search : '');
      if (replace) router.replace(target, { scroll: false });
      else router.push(target, { scroll: false });
    };

    const drawer = () => root.querySelector<HTMLDialogElement>('#filters-drawer dialog');
    const openDrawer = () => {
      const d = drawer();
      if (!d || d.open) return;
      d.showModal();
      d.classList.add('theme-drawer__dialog--opening');
      window.setTimeout(() => d.classList.remove('theme-drawer__dialog--opening'), 300);
    };
    const closeDrawer = () => {
      const d = drawer();
      if (!d || !d.open) return;
      d.classList.add('theme-drawer__dialog--closing');
      window.setTimeout(() => {
        d.classList.remove('theme-drawer__dialog--closing');
        d.close();
      }, 200);
    };

    /** URL for a facets form: the current params with this form's filters (and sort) swapped in. */
    const urlFromForm = (form: HTMLFormElement, sort?: string) => {
      const current = new URL(window.location.href);
      const params = new URLSearchParams(current.search);
      for (const key of [...new Set(params.keys())]) if (key.startsWith('filter.') || key === 'page' || key === 'view') params.delete(key);
      const fd = new FormData(form);
      fd.forEach((value, key) => {
        if (key === 'sort_by' || typeof value !== 'string' || value.trim() === '') return;
        params.append(key, value.trim());
      });
      if (sort) params.set('sort_by', sort);
      const q = params.toString();
      return current.pathname + (q ? `?${q}` : '');
    };

    // ---------- changes ----------
    const onChange = (e: Event) => {
      const t = e.target as HTMLInputElement | HTMLSelectElement;
      if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;
      if (t.dataset.mlGrid) {
        const grid = root.querySelector<HTMLElement>('.product-grid');
        grid?.setAttribute('product-grid-view', t.value);
        try {
          sessionStorage.setItem(`product-grid-view-${t.dataset.mlGrid}`, t.value);
        } catch {}
        return;
      }
      const form = t.form ?? (t.closest('form') as HTMLFormElement | null);
      if (t.hasAttribute('data-ml-sort')) {
        const d = t.closest('details');
        if (d) d.open = false;
        const f = form ?? root.querySelector<HTMLFormElement>('form.facets__form');
        if (f) go(urlFromForm(f, t.value));
        else {
          const u = new URL(window.location.href);
          u.searchParams.set('sort_by', t.value);
          u.searchParams.delete('page');
          go(u.toString());
        }
        return;
      }
      if (!form || !form.classList.contains('facets__form')) return;
      if (t.hasAttribute('data-ml-price-input')) {
        root.querySelectorAll('.ml-price-range').forEach((b) => b.setAttribute('aria-checked', 'false'));
      }
      go(urlFromForm(form));
    };

    // Price fields apply on Enter as well as on change (blur)
    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === 'Enter' && t instanceof HTMLInputElement && t.hasAttribute('data-ml-price-input')) {
        e.preventDefault();
        t.blur();
      }
      if (e.key === 'Escape') {
        root.querySelectorAll<HTMLDetailsElement>('details[data-auto-close-details][open]').forEach((d) => (d.open = false));
      }
      if ((e.key === 'Enter' || e.key === ' ') && t.matches('facet-remove-component[data-ml-remove]')) {
        e.preventDefault();
        go(t.getAttribute('data-ml-remove')!);
      }
    };

    // ---------- clicks ----------
    const onClick = (e: MouseEvent) => {
      const t = e.target as Element;

      // Auto-close open dropdowns (sort, horizontal filters) when clicking elsewhere
      root.querySelectorAll<HTMLDetailsElement>('details[data-auto-close-details][open]').forEach((d) => {
        if (!d.contains(t)) d.open = false;
      });

      const remove = t.closest<HTMLElement>('[data-ml-remove]');
      if (remove) {
        e.preventDefault();
        closeDrawer();
        go(remove.getAttribute('data-ml-remove')!);
        return;
      }
      const clear = t.closest<HTMLElement>('[data-ml-clear-param]');
      if (clear) {
        e.preventDefault();
        const u = new URL(window.location.href);
        const param = clear.getAttribute('data-ml-clear-param')!;
        for (const key of [...new Set(u.searchParams.keys())]) if (key === param || key.startsWith(`${param}.`)) u.searchParams.delete(key);
        u.searchParams.delete('page');
        go(u.toString());
        return;
      }
      const range = t.closest<HTMLElement>('[data-ml-price-range]');
      if (range) {
        e.preventDefault();
        const comp = range.closest('price-facet-component');
        const form = range.closest('form');
        if (!comp || !form) return;
        const on = range.getAttribute('aria-checked') === 'true';
        const min = comp.querySelector<HTMLInputElement>('input[name="filter.v.price.gte"]');
        const max = comp.querySelector<HTMLInputElement>('input[name="filter.v.price.lte"]');
        if (min) min.value = on ? '' : range.dataset.lo ?? '';
        if (max) max.value = on ? '' : range.dataset.hi ?? '';
        comp.querySelectorAll('.ml-price-range').forEach((b) => b.setAttribute('aria-checked', String(b === range && !on)));
        go(urlFromForm(form as HTMLFormElement));
        return;
      }
      const showMore = t.closest<HTMLElement>('[data-ml-show-more]');
      if (showMore) {
        e.preventDefault();
        const comp = showMore.closest<HTMLElement>('show-more-component');
        if (!comp) return;
        const expand = comp.dataset.expanded !== 'true';
        comp.dataset.expanded = String(expand);
        showMore.setAttribute('aria-expanded', String(expand));
        comp.querySelectorAll<HTMLElement>('[data-show-more-item]').forEach((li) => {
          const cls = li.dataset.showMoreItem!;
          li.classList.toggle(cls, !expand);
        });
        return;
      }
      if (t.closest('[data-ml-drawer-open]')) {
        e.preventDefault();
        openDrawer();
        return;
      }
      if (t.closest('[data-ml-drawer-close]')) {
        e.preventDefault();
        closeDrawer();
        return;
      }
      const d = drawer();
      if (d && t === d) {
        closeDrawer(); // backdrop click
        return;
      }
      const perPage = t.closest<HTMLAnchorElement>('a[data-ml-perpage]');
      if (perPage && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        const u = new URL(window.location.href);
        const size = perPage.dataset.mlPerpage;
        if (size === '20') u.searchParams.delete('view');
        else u.searchParams.set('view', size!);
        u.searchParams.delete('page');
        go(u.toString());
        return;
      }
      const pageLink = t.closest<HTMLAnchorElement>('a[data-ml-page-link]');
      if (pageLink && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        e.preventDefault();
        router.push(pageLink.getAttribute('href')!);
        root.querySelector('#ResultsList')?.scrollIntoView({ block: 'start' });
      }
    };

    // Summary toggles inside details[data-auto-close-details]: only one open at a time
    const onToggle = (e: Event) => {
      const d = e.target as HTMLDetailsElement;
      if (!(d instanceof HTMLDetailsElement) || !d.open || !d.hasAttribute('data-auto-close-details')) return;
      root.querySelectorAll<HTMLDetailsElement>('details[data-auto-close-details][open]').forEach((o) => {
        if (o !== d) o.open = false;
      });
    };

    root.addEventListener('change', onChange);
    root.addEventListener('keydown', onKeyDown);
    root.addEventListener('click', onClick);
    root.addEventListener('toggle', onToggle, true);

    // Grid density saved in sessionStorage (results-list.js)
    try {
      const grid = root.querySelector<HTMLElement>('.product-grid');
      const mobile = sessionStorage.getItem('product-grid-view-mobile') || 'default';
      const desktop = sessionStorage.getItem('product-grid-view-desktop') || 'default';
      const layout = window.innerWidth >= 750 ? desktop : mobile;
      if (grid && layout !== 'default') {
        grid.setAttribute('product-grid-view', layout);
        root.querySelectorAll<HTMLInputElement>('input[name="grid"], input[name="grid-mobile"]').forEach((o) => (o.checked = o.value === layout));
      }
    } catch {}

    // Overflow list (horizontal filters)
    const lists = Array.from(root.querySelectorAll<HTMLElement>('overflow-list'));
    const layoutLists = () => lists.forEach((l) => setupOverflowList(l, openDrawer));
    layoutLists();
    const ro = new ResizeObserver(layoutLists);
    lists.forEach((l) => ro.observe(l));

    // Infinite scroll (search): load the next page when the end of the grid comes into view
    let io: IntersectionObserver | null = null;
    const sentinel = root.querySelector<HTMLElement>('[data-ml-view-more-next]');
    if (sentinel?.dataset.mlViewMoreNext) {
      io = new IntersectionObserver(
        (entries) => {
          if (entries.some((x) => x.isIntersecting)) {
            io?.disconnect();
            go(sentinel.dataset.mlViewMoreNext!, true);
          }
        },
        { rootMargin: '600px 0px' },
      );
      io.observe(sentinel);
    }

    return () => {
      root.removeEventListener('change', onChange);
      root.removeEventListener('keydown', onKeyDown);
      root.removeEventListener('click', onClick);
      root.removeEventListener('toggle', onToggle, true);
      ro.disconnect();
      io?.disconnect();
    };
  });

  // ml-facet-cats: Hide filters toggle (remembered in localStorage) and the header offset for the sticky sidebar
  useEffect(() => {
    const html = document.documentElement;
    try {
      if (localStorage.getItem('ml-filters') === 'hidden') html.dataset.mlFilters = 'hidden';
    } catch {}
    const sync = () => {
      const hidden = html.dataset.mlFilters === 'hidden';
      document.querySelectorAll('[data-ml-filters-toggle]').forEach((b) => b.setAttribute('aria-expanded', String(!hidden)));
    };
    sync();
    const hdr = () => {
      const h = document.querySelector('#header-component');
      if (h) html.style.setProperty('--ml-hdr', `${Math.max(0, Math.round(h.getBoundingClientRect().bottom))}px`);
    };
    hdr();
    const onClick = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('[data-ml-filters-toggle]')) return;
      const hide = html.dataset.mlFilters !== 'hidden';
      if (hide) html.dataset.mlFilters = 'hidden';
      else delete html.dataset.mlFilters;
      sync();
      try {
        localStorage.setItem('ml-filters', hide ? 'hidden' : 'shown');
      } catch {}
    };
    window.addEventListener('resize', hdr);
    document.addEventListener('scroll', hdr, { passive: true, capture: true });
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('resize', hdr);
      document.removeEventListener('scroll', hdr, { capture: true });
      document.removeEventListener('click', onClick);
    };
  }, []);

  return <span ref={anchor} hidden data-ml-listing-controller={sectionId} />;
}
