'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

// Client-side cart. Kept in localStorage until the new backend provides a cart API;
// components only use useCart(), so the storage can be swapped without touching them.

/** The embroidery order a line belongs to, if any (its quantity is fixed). */
export const embroideryGroupOf = (l: { properties?: Record<string, string> | null }) => l.properties?._Embroidery ?? null;

/** A line carrying embroidery chosen in the product page's old Customize studio, without an embroidery order:
 *  nothing charges or makes a job for it, so checkout refuses it (QA loop 2026-12-03, W4-1). */
export const studioEmbroidery = (l: { properties?: Record<string, string> | null }) => !embroideryGroupOf(l) && l.properties?.Branding === 'Embroidery';

/** A line carrying stickers chosen in the product page's Customize studio (Branding "UV DTF sticker"): stickers are
 *  priced by quote and nothing charges them here, so checkout refuses it (Han, 3 Dec 2026: stickers go to the quote form). */
export const studioSticker = (l: { properties?: Record<string, string> | null }) => !embroideryGroupOf(l) && !!l.properties?.Branding && l.properties.Branding !== 'Embroidery';

type Lineish = { productHandle: string; quantity: number; properties?: Record<string, string> | null };
/** An embroidery service line (logo, setup, text, names) rather than a garment. */
const isEmbService = (l: Lineish) => !!embroideryGroupOf(l) && l.productHandle === 'embroidery-logo';
/** Groups that embroider store products (they have garment lines of their own). */
const storeGroups = (lines: Lineish[]) => new Set(lines.filter((l) => embroideryGroupOf(l) && !isEmbService(l)).map((l) => embroideryGroupOf(l)!));

/**
 * Items in the cart (Han, 3 Dec 2026): embroidery on a store product is an add-on, so an embroidered shirt still
 * counts as one shirt. For the customer's own items the embroidery is the item: it counts once per garment
 * (the job's item count), not once per logo, setup and name line.
 */
export function cartItemCount(lines: Lineish[]): number {
  const store = storeGroups(lines);
  const own = new Set<string>();
  let n = 0;
  for (const l of lines) {
    const g = embroideryGroupOf(l);
    if (!g || !isEmbService(l)) { n += l.quantity; continue; }
    if (store.has(g) || own.has(g)) continue;
    own.add(g);
    let count = 0;
    try { count = Number(JSON.parse(lines.find((x) => embroideryGroupOf(x) === g && x.properties?._Job)?.properties?._Job ?? '{}').count) || 0; } catch {}
    n += count || Math.max(...lines.filter((x) => embroideryGroupOf(x) === g).map((x) => x.quantity));
  }
  return n;
}

/**
 * The cart's lines in display order, with the embroidery on store products marked as add-ons and placed right
 * under the last garment of their order. Own-item embroidery lines stay ordinary lines.
 */
export function arrangeLines<T extends Lineish>(lines: T[]): { line: T; addon: boolean }[] {
  const store = storeGroups(lines);
  const out: { line: T; addon: boolean }[] = [];
  lines.forEach((l, i) => {
    const g = embroideryGroupOf(l);
    if (g && store.has(g) && isEmbService(l)) return; // placed with its garments below
    out.push({ line: l, addon: false });
    if (g && store.has(g) && !lines.slice(i + 1).some((x) => embroideryGroupOf(x) === g && !isEmbService(x))) {
      for (const x of lines) if (embroideryGroupOf(x) === g && isEmbService(x)) out.push({ line: x, addon: true });
    }
  });
  return out;
}

export type CartLine = {
  key: string; // variant id + properties: the same variant with different branding is a separate line
  variantId: number;
  productHandle: string;
  productTitle: string;
  variantTitle: string | null; // null for "Default Title"
  sku: string | null;
  price: number; // unit price in dollars
  compareAtPrice: number | null;
  image: string | null;
  properties?: Record<string, string>; // line item properties, e.g. branding choices
  quantity: number;
  /** Set on lines priced for the signed-in business or reseller (special or price-list price); never stored. */
  accountPrice?: boolean;
};

/** True while a business or reseller account is signed in (the readable hint cookie lib/auth/customer.ts sets). */
const businessSignedIn = () => typeof document !== 'undefined' && /(?:^|;\s*)ml_biz=1/.test(document.cookie);

const lineKey = (variantId: number, properties?: Record<string, string>) =>
  properties && Object.keys(properties).length ? `${variantId}:${JSON.stringify(properties)}` : String(variantId);

type CartContextValue = {
  lines: CartLine[];
  count: number;
  subtotal: number;
  note: string;
  isOpen: boolean;
  open: () => void;
  close: () => void;
  add: (line: Omit<CartLine, 'quantity' | 'key'>, quantity?: number) => void;
  update: (key: string, quantity: number) => void;
  remove: (key: string) => void;
  setNote: (note: string) => void;
  clear: () => void;
  /** Takes the lines of a placed order off the cart, leaving anything added since (W5-6). */
  removeOrdered: (ordered: { key: string; quantity: number }[], sentNote?: string) => void;
  /** The lines and subtotal at shop prices, used when the business account has signed out since the last check. */
  shop: { lines: CartLine[]; subtotal: number };
};

const CartContext = createContext<CartContextValue | null>(null);
const KEY = 'ml-cart-v1';

export type StoredCart = { lines: CartLine[]; note: string };

/** The cart as stored, or null when there is none (or it can't be read). */
function stored(raw: string | null): StoredCart | null {
  try {
    const saved = JSON.parse(raw || 'null');
    if (!saved) return null;
    return { lines: (saved.lines ?? []).map((l: CartLine) => ({ ...l, key: l.key ?? lineKey(l.variantId, l.properties) })), note: saved.note ?? '' };
  } catch {
    return null;
  }
}

/** Applies a change to the cart as it is stored now (another tab may have changed it since this tab read it),
 *  writes the result back and returns it; `fallback` is this tab's cart, used when nothing can be read
 *  (QA loop 2026-12-03, W4-6). */
export function changeStored(storage: Pick<Storage, 'getItem' | 'setItem'> | null, fallback: StoredCart, change: (prev: StoredCart) => StoredCart): StoredCart {
  let base = fallback;
  try {
    base = stored(storage?.getItem(KEY) ?? null) ?? fallback;
  } catch {}
  const next = change(base);
  try {
    storage?.setItem(KEY, JSON.stringify(next));
  } catch {}
  return next;
}

/** The cart once an order is placed: the ordered lines come off by key and quantity, so a line another tab added
 *  (or more of the same item) while the order was being placed stays in the cart; the note goes if it was the
 *  one sent (QA loop 2026-12-03, W5-6). */
export function withoutOrdered(cart: StoredCart, ordered: { key: string; quantity: number }[], sentNote?: string): StoredCart {
  const lines = cart.lines
    .map((l) => {
      const q = ordered.filter((o) => o.key === l.key).reduce((n, o) => n + o.quantity, 0);
      return q ? { ...l, quantity: l.quantity - q } : l;
    })
    .filter((l) => l.quantity > 0);
  return { lines, note: sentNote != null && cart.note === sentNote ? '' : cart.note };
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');
  const [isOpen, setOpen] = useState(false);

  // Two tabs share one cart (QA loop 2026-12-03, W4-6): every change re-reads what is stored, applies itself to
  // that and writes it back, so a change in one tab never wipes what another tab added; the other tab follows
  // through the storage event
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const noteRef = useRef(note);
  noteRef.current = note;
  useEffect(() => {
    const apply = (raw: string | null) => {
      const saved = stored(raw);
      setLines(saved?.lines ?? []);
      setNote(saved?.note ?? '');
    };
    try {
      const saved = stored(localStorage.getItem(KEY));
      if (saved) {
        setLines(saved.lines);
        setNote(saved.note);
      }
    } catch {}
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) apply(e.key === null ? null : e.newValue);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const commit = useCallback((change: (prev: StoredCart) => StoredCart) => {
    let storage: Storage | null = null;
    try {
      storage = localStorage;
    } catch {}
    const next = changeStored(storage, { lines: linesRef.current, note: noteRef.current }, change);
    linesRef.current = next.lines;
    noteRef.current = next.note;
    setLines(next.lines);
    setNote(next.note);
  }, []);
  const changeLines = useCallback((fn: (prev: CartLine[]) => CartLine[]) => commit((c) => ({ ...c, lines: fn(c.lines) })), [commit]);

  // A signed-in business or reseller sees their own price (special price, or their price list's single-unit
  // price) on every line, with the shop price struck through. Rechecked when the cart's items change and when
  // the tab comes back into view (they may have signed in or out elsewhere). The server prices the order
  // again when it is placed, so this is display only.
  const [own, setOwn] = useState<Record<number, number | null>>({});
  const ids = useMemo(() => [...new Set(lines.map((l) => l.variantId))].sort((a, b) => a - b).join(','), [lines]);
  useEffect(() => {
    let live = true;
    const load = async () => {
      if (!ids || !businessSignedIn()) return setOwn((o) => (Object.keys(o).length ? {} : o));
      try {
        const r = await fetch(`/api/account/your-prices?v=${ids}`, { cache: 'no-store' });
        const d = (await r.json()) as { show: boolean; variants?: Record<number, number | null> };
        if (live) setOwn(d.show ? d.variants ?? {} : {});
      } catch {}
    };
    void load();
    const onShow = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [ids]);
  const shown = useMemo(
    () => lines.map((l) => {
      const c = own[l.variantId];
      if (c == null || c / 100 >= l.price) return l;
      return { ...l, price: c / 100, compareAtPrice: Math.max(l.compareAtPrice ?? 0, l.price), accountPrice: true };
    }),
    [lines, own],
  );

  const add = useCallback<CartContextValue['add']>((line, quantity = 1) => {
    if (!(line.price > 0)) return; // $0 = price not set: quote only (lib/format.ts hasPrice)
    const key = lineKey(line.variantId, line.properties);
    changeLines((prev) => {
      if (prev.some((l) => l.key === key)) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + quantity } : l));
      return [...prev, { ...line, key, quantity }];
    });
  }, [changeLines]);

  // Lines of an embroidery order (the "_Embroidery" group id) keep the quantities the order was priced with
  // (Han, 3 Dec 2026): their quantity can't change, and removing one removes the whole order
  const update = useCallback((key: string, quantity: number) => {
    changeLines((prev) => {
      const group = prev.find((l) => l.key === key)?.properties?._Embroidery;
      if (group) return quantity <= 0 ? prev.filter((l) => l.properties?._Embroidery !== group) : prev;
      return quantity <= 0 ? prev.filter((l) => l.key !== key) : prev.map((l) => (l.key === key ? { ...l, quantity } : l));
    });
  }, [changeLines]);
  const saveNote = useCallback((n: string) => commit((c) => ({ ...c, note: n })), [commit]);

  const value = useMemo<CartContextValue>(
    () => ({
      lines: shown,
      shop: { lines, subtotal: lines.reduce((n, l) => n + l.quantity * l.price, 0) },
      note,
      isOpen,
      count: cartItemCount(shown),
      subtotal: shown.reduce((n, l) => n + l.quantity * l.price, 0),
      open: () => setOpen(true),
      close: () => setOpen(false),
      add,
      update,
      remove: (id) => update(id, 0),
      setNote: saveNote,
      clear: () => changeLines(() => []),
      removeOrdered: (ordered, sentNote) => commit((c) => withoutOrdered(c, ordered, sentNote)),
    }),
    [shown, lines, note, isOpen, add, update, saveNote, changeLines, commit],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  // Signed out since the prices were fetched: show shop prices straight away
  if (ctx.lines.some((l) => l.accountPrice) && !businessSignedIn()) return { ...ctx, ...ctx.shop };
  return ctx;
}
