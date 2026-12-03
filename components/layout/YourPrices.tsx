'use client';

import { useEffect } from 'react';

// "Your price" for signed-in business and reseller accounts (special prices, Han 30 Nov). Product cards and the
// product page carry an empty <p data-ml-your-price="productId" hidden>; when the ml_biz hint cookie says a
// business is signed in, this asks /api/account/your-prices for those products and fills each line with
// "Your price: $65.00" (or "from $65.00" when sizes differ) or "Your price: N/A". Everyone else sees nothing.

type Price = { cents: number; from: boolean } | null;
const known = new Map<string, Price>();
const fmt = (c: number) => `$${(c / 100).toFixed(2)}`;

function paint(el: HTMLElement, p: Price) {
  const text = p ? `Your price: ${p.from ? 'from ' : ''}${fmt(p.cents)}` : 'Your price: N/A';
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle('ml-yourprice--special', !!p);
  el.hidden = false;
}

let running = false;
async function fill() {
  if (running || !/(?:^|;\s*)ml_biz=1/.test(document.cookie)) return;
  running = true;
  try {
    const els = [...document.querySelectorAll<HTMLElement>('[data-ml-your-price]')];
    const missing = [...new Set(els.map((e) => e.dataset.mlYourPrice ?? '').filter((id) => id && !known.has(id)))];
    for (let i = 0; i < missing.length; i += 100) {
      const batch = missing.slice(i, i + 100);
      const res = await fetch(`/api/account/your-prices?p=${batch.join(',')}`, { cache: 'no-store' });
      const data = (await res.json()) as { show: boolean; products?: Record<string, Price> };
      if (!data.show) return;
      for (const id of batch) known.set(id, data.products?.[id] ?? null);
    }
    for (const el of els) {
      const id = el.dataset.mlYourPrice ?? '';
      if (known.has(id)) paint(el, known.get(id) ?? null);
    }
  } catch {
    // Offline or signed out: the line just stays hidden
  } finally {
    running = false;
  }
}

export function YourPrices() {
  useEffect(() => {
    let t: number | undefined;
    const soon = () => {
      window.clearTimeout(t);
      t = window.setTimeout(fill, 200);
    };
    void fill();
    // Cards arrive later on filtered and paginated listings
    const mo = new MutationObserver((records) => {
      if (records.some((r) => [...r.addedNodes].some((n) => n instanceof HTMLElement && (n.matches('[data-ml-your-price]') || n.querySelector('[data-ml-your-price]'))))) soon();
    });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      window.clearTimeout(t);
    };
  }, []);
  return null;
}
