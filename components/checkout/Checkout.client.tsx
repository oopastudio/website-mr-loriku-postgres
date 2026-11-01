'use client';

import { useId, useMemo, useState, type FormEvent } from 'react';
import { useCart } from '@/lib/cart';
import { placeOrderAction } from '@/app/(public)/checkout/actions';

// Checkout: who is ordering, pickup or delivery, how they pay, a promotion code. Prices here are the
// cart's display prices; the server prices the order again (account prices, promotions, delivery fee)
// and the confirmation shows what was charged.

type Options = {
  slots: { id: number; startsAt: string; endsAt: string; left: number }[];
  zones: { id: number; name: string; areas: string[]; feeCents: number; freeFromCents: number | null }[];
  terms: boolean;
  bankDetails: string;
  addresses: { id: number; label: string; address: string; area: string | null }[];
};
type Customer = { name: string; phone: string; email: string; company: string | null; signedIn: boolean } | null;

const money = (dollars: number) => `$${dollars.toFixed(2)}`;
const slotLabel = (s: { startsAt: string; endsAt: string }) => {
  const a = new Date(s.startsAt), b = new Date(s.endsAt);
  const day = a.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', weekday: 'short', day: 'numeric', month: 'short' });
  const t = (d: Date) => d.toLocaleTimeString('en-AU', { timeZone: 'Asia/Dili', hour: 'numeric', minute: '2-digit' });
  return `${day}, ${t(a)}–${t(b)}`;
};
const namesOf = (p?: Record<string, string>) => (p?.Names ?? p?.names ?? '').split(/[,\n]/).map((n) => n.trim()).filter(Boolean);

export function Checkout({ options, customer }: { options: Options; customer: Customer }) {
  const { lines, subtotal, note, clear } = useCart();
  const [fulfilment, setFulfilment] = useState<'pickup' | 'delivery'>('pickup');
  const [area, setArea] = useState('');
  const [method, setMethod] = useState<'bank_transfer' | 'pay_at_pickup' | 'terms'>(options.terms ? 'terms' : 'bank_transfer');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [clientId] = useState(() => crypto.randomUUID());
  const id = useId();

  const areas = useMemo(() => options.zones.flatMap((z) => z.areas.map((a) => ({ area: a, zone: z }))).sort((a, b) => a.area.localeCompare(b.area)), [options.zones]);
  const zone = areas.find((a) => a.area === area)?.zone;
  const fee = fulfilment === 'delivery' && zone ? (zone.freeFromCents != null && subtotal * 100 >= zone.freeFromCents ? 0 : zone.feeCents / 100) : 0;

  if (!lines.length) {
    return (
      <div className="ml-co ml-co--empty">
        <h1 className="ml-co__title">Your cart is empty</h1>
        <p><a className="ml-acct__submit ml-co__inline" href="/collections/all">Browse the shop</a></p>
      </div>
    );
  }

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const errs: Record<string, string> = {};
    if (!v('name')) errs.name = 'Enter your name.';
    if (!v('phone')) errs.phone = 'Enter a phone number like 7723 4567.';
    if (fulfilment === 'delivery' && !area) errs.area = 'Choose your area.';
    if (fulfilment === 'delivery' && !v('deliveryAddress')) errs.deliveryAddress = 'Enter the delivery address.';
    setErrors(errs);
    if (Object.keys(errs).length) return document.querySelector<HTMLElement>(`[name="${Object.keys(errs)[0]}"]`)?.focus();
    setBusy(true);
    try {
      const r = await placeOrderAction({
        clientId, fulfilment, paymentMethod: method, name: v('name'), phone: v('phone'), email: v('email') || null,
        pickupSlotId: fulfilment === 'pickup' && v('slot') ? Number(v('slot')) : null, deliveryAddress: v('deliveryAddress') || null, area: area || null,
        addressId: v('addressId') ? Number(v('addressId')) : null, codes: v('code') ? [v('code')] : [], clientPo: v('clientPo') || null, note: [note, v('note')].filter(Boolean).join('\n') || null,
        lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, names: namesOf(l.properties) })),
      });
      if (r.ok) {
        clear();
        window.location.assign(r.href);
        return;
      }
      setErrors({ [r.field ?? 'form']: r.error });
      if (r.field) document.querySelector<HTMLElement>(`[name="${r.field === 'codes' ? 'code' : r.field === 'pickupSlotId' ? 'slot' : r.field}"]`)?.focus();
    } catch {
      setErrors({ form: 'Could not reach the server. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => (errors[k] ? <p className="ml-acct__error" id={`${id}-${k}`}>{errors[k]}</p> : null);
  const aria = (k: string) => (errors[k] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${k}` } : {});

  return (
    <div className="ml-co">
      <h1 className="ml-co__title">Checkout</h1>
      <form className="ml-co__grid" onSubmit={submit} noValidate>
        <div className="ml-co__main">
          {errors.form && <div className="ml-acct__alert" role="alert">{errors.form}</div>}

          <section className="ml-co__step" aria-labelledby={`${id}-who`}>
            <h2 id={`${id}-who`} className="ml-co__h">Your details</h2>
            {customer?.company && <p className="ml-co__muted">Ordering for {customer.company}</p>}
            {!customer && <p className="ml-co__muted">Have an account? <a href="/account/login?next=/checkout">Sign in</a> for your prices and order history.</p>}
            <div className="ml-co__row">
              <label className="ml-co__field">Name<input name="name" autoComplete="name" defaultValue={customer?.name} {...aria('name')} />{err('name')}</label>
              <label className="ml-co__field">Phone (WhatsApp)<input name="phone" type="tel" autoComplete="tel" defaultValue={customer?.phone} {...aria('phone')} />{err('phone')}</label>
            </div>
            <label className="ml-co__field">Email <span className="ml-acct__opt">(optional)</span><input name="email" type="email" autoComplete="email" defaultValue={customer?.email} {...aria('email')} />{err('email')}</label>
          </section>

          <section className="ml-co__step" aria-labelledby={`${id}-how`}>
            <h2 id={`${id}-how`} className="ml-co__h">Pickup or delivery</h2>
            <div className="ml-co__options" role="radiogroup" aria-labelledby={`${id}-how`}>
              <label className="ml-co__option"><input type="radio" name="fulfilment" checked={fulfilment === 'pickup'} onChange={() => setFulfilment('pickup')} /><span><b>Collect from the shop</b><small>Free. We message you when it’s ready.</small></span></label>
              <label className="ml-co__option"><input type="radio" name="fulfilment" checked={fulfilment === 'delivery'} onChange={() => setFulfilment('delivery')} disabled={!areas.length} /><span><b>Delivery</b><small>{areas.length ? 'Fee depends on your area.' : 'Not available yet.'}</small></span></label>
            </div>
            {fulfilment === 'pickup' ? (
              <label className="ml-co__field">Pickup time <span className="ml-acct__opt">(optional)</span>
                <select name="slot" defaultValue="" {...aria('pickupSlotId')}>
                  <option value="">Any time after we message you</option>
                  {options.slots.map((s) => <option key={s.id} value={s.id}>{slotLabel(s)}{s.left <= 2 ? ` (${s.left} left)` : ''}</option>)}
                </select>{err('pickupSlotId')}
              </label>
            ) : (
              <>
                {options.addresses.length > 0 && (
                  <label className="ml-co__field">Saved address
                    <select name="addressId" defaultValue="" onChange={(e) => { const a = options.addresses.find((x) => String(x.id) === e.target.value); if (a?.area) setArea(a.area); const t = document.querySelector<HTMLTextAreaElement>('[name="deliveryAddress"]'); if (t && a) t.value = a.address; }}>
                      <option value="">Type a new address</option>
                      {options.addresses.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  </label>
                )}
                <label className="ml-co__field">Area
                  <select name="area" value={area} onChange={(e) => setArea(e.target.value)} {...aria('area')}>
                    <option value="">Choose your area</option>
                    {areas.map((a) => <option key={a.area} value={a.area}>{a.area}</option>)}
                  </select>{err('area')}
                </label>
                <label className="ml-co__field">Delivery address<textarea name="deliveryAddress" rows={3} autoComplete="street-address" placeholder="Street, landmark, building" {...aria('deliveryAddress')} />{err('deliveryAddress')}</label>
              </>
            )}
          </section>

          <section className="ml-co__step" aria-labelledby={`${id}-pay`}>
            <h2 id={`${id}-pay`} className="ml-co__h">Payment</h2>
            <div className="ml-co__options" role="radiogroup" aria-labelledby={`${id}-pay`}>
              {options.terms && <label className="ml-co__option"><input type="radio" name="method" checked={method === 'terms'} onChange={() => setMethod('terms')} /><span><b>On account</b><small>We invoice your company on its payment terms.</small></span></label>}
              <label className="ml-co__option"><input type="radio" name="method" checked={method === 'bank_transfer'} onChange={() => setMethod('bank_transfer')} /><span><b>Bank transfer</b><small>{options.bankDetails}</small></span></label>
              <label className="ml-co__option"><input type="radio" name="method" checked={method === 'pay_at_pickup'} onChange={() => setMethod('pay_at_pickup')} disabled={fulfilment === 'delivery'} /><span><b>Pay when you collect</b><small>Cash or mobile wallet at the shop.</small></span></label>
            </div>
            {err('paymentMethod')}
            {method === 'terms' && <label className="ml-co__field">Your purchase order number <span className="ml-acct__opt">(optional)</span><input name="clientPo" /></label>}
          </section>

          <section className="ml-co__step">
            <label className="ml-co__field">Promotion code <span className="ml-acct__opt">(optional)</span><input name="code" autoCapitalize="characters" {...aria('codes')} />{err('codes')}</label>
            <label className="ml-co__field">Note for us <span className="ml-acct__opt">(optional)</span><textarea name="note" rows={2} /></label>
          </section>
        </div>

        <aside className="ml-co__summary" aria-label="Order summary">
          <h2 className="ml-co__h">Your order</h2>
          <ul className="ml-co__lines">
            {lines.map((l) => (
              <li key={l.key}>
                <span className="ml-co__qty">{l.quantity}×</span>
                <span className="ml-co__name">{l.productTitle}{l.variantTitle && <small>{l.variantTitle}</small>}{namesOf(l.properties).length > 0 && <small>Names: {namesOf(l.properties).join(', ')}</small>}</span>
                <span className="ml-co__amt">{money(l.price * l.quantity)}</span>
              </li>
            ))}
          </ul>
          <dl className="ml-co__totals">
            <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            {fulfilment === 'delivery' && <div><dt>Delivery</dt><dd>{zone ? (fee ? money(fee) : 'Free') : '—'}</dd></div>}
            <div className="ml-co__total"><dt>Total</dt><dd>{money(subtotal + fee)}</dd></div>
          </dl>
          <p className="ml-co__muted">Your account prices and any promotion are applied when you place the order.</p>
          <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Placing your order…' : 'Place order'}</button>
          <p className="ml-co__muted"><a href="/cart">Back to cart</a></p>
        </aside>
      </form>
    </div>
  );
}
