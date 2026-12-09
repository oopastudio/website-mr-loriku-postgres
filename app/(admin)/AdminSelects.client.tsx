'use client';

import { useEffect } from 'react';

/**
 * Back office dropdowns in our own style (Han, 9 Dec 2026: the native select opened as the grey system menu on a Mac).
 * Every single-choice <select> in the back office keeps working as itself (forms post it, React's onChange still
 * fires, the closed control keeps its styling); only the open list is ours: a panel under the select (above when
 * there's no room), keyboard support like a native select, a check on the chosen item. Touch screens keep the
 * platform picker, and multi-selects are left alone.
 */
const CHECK = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

export function AdminSelects() {
  useEffect(() => {
    const fine = window.matchMedia('(pointer: fine)');
    let sel: HTMLSelectElement | null = null;
    let panel: HTMLDivElement | null = null;
    let items: { el: HTMLDivElement; index: number }[] = [];
    let active = 0;
    let typed = { text: '', at: 0 };
    let seq = 0;

    const ours = (t: EventTarget | null): t is HTMLSelectElement =>
      t instanceof HTMLSelectElement && !t.multiple && t.size <= 1 && !t.disabled && fine.matches && !!t.closest('.adm');

    const setActive = (i: number) => {
      if (!items.length) return;
      active = Math.max(0, Math.min(items.length - 1, i));
      items.forEach((it, n) => it.el.classList.toggle('is-active', n === active));
      items[active].el.scrollIntoView({ block: 'nearest' });
      sel?.setAttribute('aria-activedescendant', items[active].el.id);
    };

    const close = (refocus = false) => {
      if (!sel || !panel) return;
      panel.remove();
      sel.removeAttribute('aria-expanded');
      sel.removeAttribute('aria-controls');
      sel.removeAttribute('aria-activedescendant');
      if (refocus) sel.focus();
      sel = null; panel = null; items = [];
    };

    const pick = (i: number) => {
      const s = sel;
      const it = items[i];
      close(true);
      if (!s || !it || s.selectedIndex === it.index) return;
      s.selectedIndex = it.index;
      s.dispatchEvent(new Event('input', { bubbles: true }));
      s.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const place = () => {
      if (!sel || !panel) return;
      const r = sel.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const want = Math.min(panel.scrollHeight, 336);
      const up = below < want && above > below;
      panel.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 160) - 8))}px`;
      panel.style.minWidth = `${r.width}px`;
      panel.style.maxHeight = `${Math.max(120, Math.min(336, up ? above : below))}px`;
      panel.style.top = up ? '' : `${r.bottom + 4}px`;
      panel.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : '';
    };

    const open = (s: HTMLSelectElement) => {
      close();
      sel = s;
      const id = `adm-sel-${++seq}`;
      panel = document.createElement('div');
      panel.className = 'adm-select-panel';
      panel.id = id;
      panel.setAttribute('role', 'listbox');
      const label = s.labels?.[0]?.textContent?.trim() || s.getAttribute('aria-label');
      if (label) panel.setAttribute('aria-label', label);
      let group: HTMLOptGroupElement | null = null;
      Array.from(s.options).forEach((o, index) => {
        const g = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
        if (g && g !== group) {
          const h = document.createElement('div');
          h.className = 'adm-select-group';
          h.textContent = g.label;
          panel!.append(h);
        }
        group = g;
        if (o.hidden) return;
        const el = document.createElement('div');
        el.id = `${id}-${index}`;
        el.className = 'adm-select-option';
        el.setAttribute('role', 'option');
        el.setAttribute('aria-selected', String(index === s.selectedIndex));
        if (o.disabled || g?.disabled) el.setAttribute('aria-disabled', 'true');
        const span = document.createElement('span');
        span.textContent = o.text;
        el.append(span);
        if (index === s.selectedIndex) el.insertAdjacentHTML('beforeend', CHECK);
        if (!(o.disabled || g?.disabled)) items.push({ el, index });
        panel!.append(el);
      });
      // A modal dialog sits in the top layer, so the panel goes inside it to show above it
      (s.closest('dialog') ?? document.body).append(panel);
      s.setAttribute('aria-expanded', 'true');
      s.setAttribute('aria-controls', id);
      place();
      setActive(Math.max(0, items.findIndex((it) => it.index === s.selectedIndex)));
    };

    const onPointerDown = (e: PointerEvent) => {
      const t = e.target;
      if (panel && t instanceof Node && panel.contains(t)) {
        e.preventDefault(); // keep focus on the select
        const opt = (t as Element).closest('.adm-select-option');
        const i = items.findIndex((it) => it.el === opt);
        if (i >= 0) pick(i);
        return;
      }
      if (ours(t) && e.button === 0) {
        e.preventDefault(); // no system menu
        const was = sel === t;
        t.focus();
        if (was) close(); else open(t);
        return;
      }
      close();
    };

    // Safari and Chrome open the system menu on mousedown, which pointerdown's preventDefault doesn't always stop
    const onMouseDown = (e: MouseEvent) => { if (ours(e.target) || (panel && panel.contains(e.target as Node))) e.preventDefault(); };

    const onKeyDown = (e: KeyboardEvent) => {
      const t = e.target;
      if (!ours(t)) return;
      if (sel !== t) {
        if (e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.key === 'Enter' && !t.form)) {
          e.preventDefault();
          open(t);
        }
        return; // letters change the value natively, as before
      }
      switch (e.key) {
        case 'ArrowDown': e.preventDefault(); return setActive(active + 1);
        case 'ArrowUp': e.preventDefault(); return setActive(active - 1);
        case 'Home': case 'PageUp': e.preventDefault(); return setActive(0);
        case 'End': case 'PageDown': e.preventDefault(); return setActive(items.length - 1);
        case 'Enter': case ' ': e.preventDefault(); return pick(active);
        case 'Escape': e.preventDefault(); e.stopPropagation(); return close(true);
        case 'Tab': return close();
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const now = Date.now();
        typed = { text: (now - typed.at < 1000 ? typed.text : '') + e.key.toLowerCase(), at: now };
        const n = items.length;
        const order = items.map((_, k) => (active + (typed.text.length > 1 ? 0 : 1) + k) % n);
        const hit = order.find((k) => items[k].el.textContent!.trim().toLowerCase().startsWith(typed.text));
        if (hit != null) setActive(hit);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (!panel) return;
      const opt = (e.target as Element).closest?.('.adm-select-option');
      const i = items.findIndex((it) => it.el === opt);
      if (i >= 0 && i !== active) setActive(i);
    };
    const onScroll = (e: Event) => { if (panel && !(e.target instanceof Node && panel.contains(e.target))) close(); };
    const onResize = () => close();
    const onFocusOut = (e: FocusEvent) => { if (sel && e.target === sel) close(); };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('resize', onResize);
    return () => {
      close();
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return null;
}
