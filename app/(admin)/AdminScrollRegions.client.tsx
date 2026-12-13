'use client';

import { useEffect } from 'react';

/**
 * Keyboard access to the back office's scrolling boxes (pre-production test 13 Dec, #13: axe
 * scrollable-region-focusable on 28 staff pages). A wide table in `.adm-table-wrap` (and the other sideways
 * scrollers) can only be scrolled with a mouse or a finger unless it can take focus. Whenever one of them
 * actually overflows, it gets tabIndex 0 and a region role with a name taken from the table's caption or the
 * nearest heading, so arrow keys scroll it and a screen reader says what it is. When it stops overflowing the
 * attributes we added come off again, so a table that fits is not an extra tab stop.
 */
const SCROLLERS = '.adm-table-wrap, .adm-chart-scroll, .adm-board, .adm-panel, .adm-attention ul';
const MARK = 'data-adm-scroll';

const overflows = (el: HTMLElement) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
// Something inside that already takes focus is enough for axe and for keyboard users
const hasFocusable = (el: HTMLElement) => !!el.querySelector('a[href], button:not([disabled]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');

function nameFor(el: HTMLElement): string {
  const table = el.querySelector('table');
  const own = table?.getAttribute('aria-label') || table?.querySelector('caption')?.textContent;
  if (own?.trim()) return own.trim();
  // The closest heading before the box: a sibling, or one in the enclosing section or card
  for (let node: Element | null = el; node && !node.classList.contains('adm-main'); node = node.parentElement) {
    for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
      const h = prev.matches('h1, h2, h3, .adm-section-label') ? prev : prev.querySelector('h1, h2, h3, .adm-section-label');
      if (h?.textContent?.trim()) return h.textContent.trim();
    }
  }
  return table ? 'Table' : 'Scrolling content';
}

function mark(root: ParentNode) {
  root.querySelectorAll<HTMLElement>(SCROLLERS).forEach((el) => {
    const ours = el.hasAttribute(MARK);
    if (el.hasAttribute('tabindex') && !ours) return; // the page set it itself
    if (overflows(el) && !hasFocusable(el)) {
      if (ours) return;
      el.setAttribute(MARK, '');
      el.tabIndex = 0;
      if (!el.hasAttribute('role')) { el.setAttribute('role', 'region'); el.setAttribute(`${MARK}-role`, ''); }
      if (!el.hasAttribute('aria-label') && !el.hasAttribute('aria-labelledby')) { el.setAttribute('aria-label', nameFor(el)); el.setAttribute(`${MARK}-label`, ''); }
    } else if (ours) {
      el.removeAttribute(MARK);
      el.removeAttribute('tabindex');
      if (el.hasAttribute(`${MARK}-role`)) { el.removeAttribute('role'); el.removeAttribute(`${MARK}-role`); }
      if (el.hasAttribute(`${MARK}-label`)) { el.removeAttribute('aria-label'); el.removeAttribute(`${MARK}-label`); }
    }
  });
}

export function AdminScrollRegions() {
  useEffect(() => {
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => mark(document)); };
    later();
    // New page content (client navigation, streamed sections) and layout changes (resizing, the sidebar)
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', later);
    return () => { cancelAnimationFrame(frame); mo.disconnect(); window.removeEventListener('resize', later); };
  }, []);
  return null;
}
