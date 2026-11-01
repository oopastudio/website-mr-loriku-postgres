'use client';

import { useId, useState } from 'react';
import { useCart } from '@/lib/cart';

// One school item: choose a quantity and type one name per item. Names go on the cart line as the
// "Names" property; checkout sends them to the server, which checks the school's name length again.

type Item = { variantId: number; productHandle: string; productTitle: string; variantTitle: string | null; sku: string | null; priceCents: number; nameMaxChars: number | null; image: string | null; badge: 'in_stock' | 'low' | 'back_order' };
const BADGE = { in_stock: 'In stock', low: 'Only a few left', back_order: 'Made to order: about 2 weeks' } as const;

export function SchoolItem({ item }: { item: Item }) {
  const { add, open } = useCart();
  const [qty, setQty] = useState(1);
  const [names, setNames] = useState<string[]>(['']);
  const [error, setError] = useState('');
  const id = useId();
  const max = item.nameMaxChars;

  const setQuantity = (n: number) => {
    setQty(n);
    setNames((prev) => Array.from({ length: n }, (_, i) => prev[i] ?? ''));
  };
  const submit = () => {
    const filled = names.map((n) => n.trim());
    if (max && filled.some((n) => n.length > max)) return setError(`Names can be up to ${max} characters.`);
    if (filled.some((n) => n.includes(','))) return setError('Leave commas out of names.');
    setError('');
    const chosen = filled.filter(Boolean);
    add({ variantId: item.variantId, productHandle: item.productHandle, productTitle: item.productTitle, variantTitle: item.variantTitle, sku: item.sku, price: item.priceCents / 100, compareAtPrice: null, image: item.image, properties: chosen.length ? { Names: chosen.join(', ') } : undefined }, qty);
    setQuantity(1);
    setNames(['']);
    open();
  };

  return (
    <div className="ml-school__item">
      <div className="ml-school__img">{item.image && <img src={item.image} alt="" loading="lazy" />}</div>
      <h2 className="ml-school__title">{item.productTitle}{item.variantTitle && <><br /><small>{item.variantTitle}</small></>}</h2>
      <div className="ml-school__meta"><b>${(item.priceCents / 100).toFixed(2)}</b><span>{BADGE[item.badge]}</span></div>
      <div className="ml-co">
        <label className="ml-co__field">Quantity
          <select value={qty} onChange={(e) => setQuantity(Number(e.target.value))}>{Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}</select>
        </label>
        {max != null && names.map((n, i) => (
          <label key={i} className="ml-co__field">{qty > 1 ? `Name on item ${i + 1}` : 'Name on the item'} <span className="ml-acct__opt">(optional, up to {max})</span>
            <input value={n} maxLength={max} onChange={(e) => setNames((p) => p.map((x, j) => (j === i ? e.target.value : x)))} aria-describedby={error ? `${id}-e` : undefined} />
          </label>
        ))}
        {error && <p className="ml-acct__error" id={`${id}-e`}>{error}</p>}
        <button type="button" className="ml-portal__btn ml-portal__btn--dark" onClick={submit}>Add to cart</button>
      </div>
    </div>
  );
}
