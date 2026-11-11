'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

// Client-side cart. Kept in localStorage until the new backend provides a cart API;
// components only use useCart(), so the storage can be swapped without touching them.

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
};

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
};

const CartContext = createContext<CartContextValue | null>(null);
const KEY = 'ml-cart-v1';

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [note, setNote] = useState('');
  const [isOpen, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved) {
        setLines((saved.lines ?? []).map((l: CartLine) => ({ ...l, key: l.key ?? lineKey(l.variantId, l.properties) })));
        setNote(saved.note ?? '');
      }
    } catch {}
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ lines, note }));
    } catch {}
  }, [lines, note, loaded]);

  const add = useCallback<CartContextValue['add']>((line, quantity = 1) => {
    if (!(line.price > 0)) return; // $0 = price not set: quote only (lib/format.ts hasPrice)
    const key = lineKey(line.variantId, line.properties);
    setLines((prev) => {
      if (prev.some((l) => l.key === key)) return prev.map((l) => (l.key === key ? { ...l, quantity: l.quantity + quantity } : l));
      return [...prev, { ...line, key, quantity }];
    });
  }, []);

  const update = useCallback((key: string, quantity: number) => {
    setLines((prev) => (quantity <= 0 ? prev.filter((l) => l.key !== key) : prev.map((l) => (l.key === key ? { ...l, quantity } : l))));
  }, []);

  const value = useMemo<CartContextValue>(
    () => ({
      lines,
      note,
      isOpen,
      count: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal: lines.reduce((n, l) => n + l.quantity * l.price, 0),
      open: () => setOpen(true),
      close: () => setOpen(false),
      add,
      update,
      remove: (id) => update(id, 0),
      setNote,
      clear: () => setLines([]),
    }),
    [lines, note, isOpen, add, update],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartContextValue {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside <CartProvider>');
  return ctx;
}
