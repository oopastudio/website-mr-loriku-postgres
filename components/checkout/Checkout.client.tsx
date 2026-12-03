'use client';

import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { arrangeLines, studioEmbroidery, studioSticker, useCart } from '@/lib/cart';
import { placeOrderAction, previewTotalsAction, type PreviewResult } from '@/app/(public)/checkout/actions';

const CHECKOUT_ID = 'ml-checkout-id';
import type { Lang } from '@/lib/i18n';
import { portal } from '@/lib/i18n/tet/portal';
import { makeTrFrom } from '@/lib/i18n/tr-core';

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

/** `lang`: the customer's language (29 Nov round 2, R2-L7). */
export function Checkout({ options, customer, lang = 'en' }: { options: Options; customer: Customer; lang?: Lang }) {
  const tr = useMemo(() => makeTrFrom(lang, portal), [lang]);
  const { lines, subtotal, note, removeOrdered } = useCart();
  const [fulfilment, setFulfilment] = useState<'pickup' | 'delivery'>('pickup');
  const [area, setArea] = useState('');
  const [method, setMethod] = useState<'bank_transfer' | 'pay_at_pickup' | 'terms'>(options.terms ? 'terms' : 'bank_transfer');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One order id per cart, shared by every tab with the same cart, so two tabs can't place it twice
  // (QA loop 2026-12-03, L1 S-2); a new cart gets a new id
  const cartSig = useMemo(() => JSON.stringify(lines.map((l) => [l.key, l.quantity])), [lines]);
  const clientId = useMemo(() => {
    // The cart loads after the first render: never save an id for the empty cart, or a second tab
    // overwrites the first tab's id before its own cart appears (QA loop 2026-12-03, S2-2)
    if (cartSig === '[]') return '';
    try {
      const saved = JSON.parse(localStorage.getItem(CHECKOUT_ID) || 'null');
      if (saved?.sig === cartSig && typeof saved.id === 'string') return saved.id as string;
      const fresh = { sig: cartSig, id: crypto.randomUUID() };
      localStorage.setItem(CHECKOUT_ID, JSON.stringify(fresh));
      return fresh.id;
    } catch {
      return crypto.randomUUID();
    }
  }, [cartSig]);
  const id = useId();

  // The totals with the buyer's own prices and any promotion, from the server (QA loop 2026-12-03, L1 S-5)
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<PreviewResult>(null);
  useEffect(() => {
    if (!lines.length) return;
    let live = true;
    const t = setTimeout(() => {
      previewTotalsAction({ lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })), codes: code.trim() ? [code.trim()] : [] })
        .then((r) => { if (live) setPreview(r); })
        .catch(() => {});
    }, code ? 500 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [cartSig, code]); // eslint-disable-line react-hooks/exhaustive-deps
  // Over 9,999 of one item the server prices nothing; keep the cart's own total (QA loop 2026-12-03, S2-13)
  const priced = preview && !lines.some((l) => l.quantity > 9999) ? preview : null;
  const goods = priced ? priced.subtotalCents / 100 : subtotal;
  const discount = priced ? priced.discountCents / 100 : 0;

  const areas = useMemo(() => options.zones.flatMap((z) => z.areas.map((a) => ({ area: a, zone: z }))).sort((a, b) => a.area.localeCompare(b.area)), [options.zones]);
  const zone = areas.find((a) => a.area === area)?.zone;
  const fee = fulfilment === 'delivery' && zone ? (zone.freeFromCents != null && (goods - discount) * 100 >= zone.freeFromCents ? 0 : zone.feeCents / 100) : 0;

  if (!lines.length) {
    return (
      <div className="ml-co ml-co--empty" lang={tr.lang}>
        <h1 className="ml-co__title">{tr('Your cart is empty')}</h1>
        <p><a className="ml-acct__submit ml-co__inline" href="/collections/all">{tr('Browse the shop')}</a></p>
      </div>
    );
  }

  // Stickers from the studio are refused too: they are priced by quote (Han, 3 Dec 2026: stickers go to the quote form)
  const studio = lines.find((l) => studioEmbroidery(l) || studioSticker(l));
  const studioMsg = (product: string) => studio && studioSticker(studio)
    ? tr('{product} has stickers, which are priced by quote. Remove it from your cart, then request a quote for the stickers. We’ll reply with a price.', { product })
    : tr('{product} has embroidery chosen on the product page, which we can’t take that way. Remove it from your cart, then add it again from our embroidery page.', { product });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? '').trim();
    const errs: Record<string, string> = {};
    if (!v('name')) errs.name = tr('Enter your name.');
    if (!v('phone')) errs.phone = tr('Enter a phone number like 7723 4567.');
    if (fulfilment === 'delivery' && !area) errs.area = tr('Choose your area.');
    if (fulfilment === 'delivery' && !v('deliveryAddress')) errs.deliveryAddress = tr('Enter the delivery address.');
    // (Han, 3 Dec 2026: a full address, as the server asks)
    else if (fulfilment === 'delivery' && v('deliveryAddress').length < 8) errs.deliveryAddress = tr('Enter the full delivery address: street or landmark, and the building.');
    // A line with embroidery from the product page's old Customize studio: nothing would charge it or make a job,
    // so it is refused until the customer adds the embroidery from the embroidery page (QA loop 2026-12-03, W4-1)
    if (studio) errs.form = studioMsg(studio.productTitle);
    setErrors(errs);
    if (errs.form) return window.scrollTo({ top: 0, behavior: 'smooth' });
    if (Object.keys(errs).length) return document.querySelector<HTMLElement>(`[name="${Object.keys(errs)[0]}"]`)?.focus();
    setBusy(true);
    // What this order sends, so only these lines come off the cart afterwards (QA loop 2026-12-03, W5-6)
    const sent = lines.map((l) => ({ key: l.key, quantity: l.quantity }));
    try {
      const r = await placeOrderAction({
        clientId, fulfilment, paymentMethod: method, name: v('name'), phone: v('phone'), email: v('email') || null,
        pickupSlotId: fulfilment === 'pickup' && v('slot') ? Number(v('slot')) : null, deliveryAddress: v('deliveryAddress') || null, area: area || null,
        addressId: v('addressId') ? Number(v('addressId')) : null, codes: v('code') ? [v('code')] : [], clientPo: v('clientPo') || null, note: [note, v('note')].filter(Boolean).join('\n') || null,
        lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, names: namesOf(l.properties), embroidery: l.properties?._Embroidery ? { group: l.properties._Embroidery, job: l.properties._Job ?? null, logo: l.properties._Logo != null ? Number(l.properties._Logo) : null, text: l.properties._Text != null ? Number(l.properties._Text) : null } : null })), // _Text: (Han, 3 Dec 2026: one spot per logo or text)
      });
      if (r.ok) {
        try { localStorage.removeItem(CHECKOUT_ID); } catch {}
        removeOrdered(sent, note); // not clear(): another tab may have added something meanwhile (W5-6)
        window.location.assign(r.href);
        return;
      }
      setErrors({ [r.field ?? 'form']: r.error });
      if (r.field) document.querySelector<HTMLElement>(`[name="${r.field === 'codes' ? 'code' : r.field === 'pickupSlotId' ? 'slot' : r.field}"]`)?.focus();
    } catch {
      setErrors({ form: tr('Could not reach the server. Check your connection and try again.') });
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => (errors[k] ? <p className="ml-acct__error" id={`${id}-${k}`}>{errors[k]}</p> : null);
  const aria = (k: string) => (errors[k] ? { 'aria-invalid': true as const, 'aria-describedby': `${id}-${k}` } : {});

  return (
    <div className="ml-co" lang={tr.lang}>
      <h1 className="ml-co__title">{tr('Checkout')}</h1>
      <form className="ml-co__grid" onSubmit={submit} noValidate>
        <div className="ml-co__main">
          {errors.form ? <div className="ml-acct__alert" role="alert">{errors.form}</div> : studio && <div className="ml-acct__alert" role="alert">{studioMsg(studio.productTitle)} <a href="/cart">{tr('Back to cart')}</a></div>}

          <section className="ml-co__step" aria-labelledby={`${id}-who`}>
            <h2 id={`${id}-who`} className="ml-co__h">{tr('Your details')}</h2>
            {customer?.company && <p className="ml-co__muted">{tr('Ordering for {company}', { company: customer.company })}</p>}
            {!customer && <p className="ml-co__muted">{tr('Have an account?')} <a href="/account/login?next=/checkout">{tr('Sign in')}</a> {tr('for your prices and order history.')}</p>}
            <div className="ml-co__row">
              <label className="ml-co__field">{tr('Name')}<input name="name" autoComplete="name" defaultValue={customer?.name} {...aria('name')} />{err('name')}</label>
              <label className="ml-co__field">{tr('Phone')}<input name="phone" type="tel" autoComplete="tel" defaultValue={customer?.phone} {...aria('phone')} />{err('phone')}</label>
            </div>
            <label className="ml-co__field">{tr('Email')}<input name="email" type="email" autoComplete="email" defaultValue={customer?.email} {...aria('email')} />{err('email')}</label>
          </section>

          <section className="ml-co__step" aria-labelledby={`${id}-how`}>
            <h2 id={`${id}-how`} className="ml-co__h">{tr('Pickup or delivery')}</h2>
            <div className="ml-co__options" role="radiogroup" aria-labelledby={`${id}-how`}>
              <label className="ml-co__option"><input type="radio" name="fulfilment" checked={fulfilment === 'pickup'} onChange={() => setFulfilment('pickup')} /><span><b>{tr('Collect from the shop')}</b><small>{tr('Free. We message you when it’s ready.')}</small></span></label>
              <label className="ml-co__option"><input type="radio" name="fulfilment" checked={fulfilment === 'delivery'} onChange={() => setFulfilment('delivery')} disabled={!areas.length} /><span><b>{tr('Delivery')}</b><small>{areas.length ? tr('Fee depends on your area.') : tr('Not available yet.')}</small></span></label>
            </div>
            {fulfilment === 'pickup' ? (
              <label className="ml-co__field">{tr('Pickup time')} <span className="ml-acct__opt">{tr('(optional)')}</span>
                <select name="slot" defaultValue="" {...aria('pickupSlotId')}>
                  <option value="">{tr('Any time after we message you')}</option>
                  {options.slots.map((s) => <option key={s.id} value={s.id}>{slotLabel(s)}{s.left <= 2 ? ` ${tr('({n} left)', { n: s.left })}` : ''}</option>)}
                </select>{err('pickupSlotId')}
              </label>
            ) : (
              <>
                {options.addresses.length > 0 && (
                  <label className="ml-co__field">{tr('Saved address')}
                    <select name="addressId" defaultValue="" onChange={(e) => { const a = options.addresses.find((x) => String(x.id) === e.target.value); if (a?.area) setArea(a.area); const t = document.querySelector<HTMLTextAreaElement>('[name="deliveryAddress"]'); if (t && a) t.value = a.address; }}>
                      <option value="">{tr('Type a new address')}</option>
                      {options.addresses.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                    </select>
                  </label>
                )}
                <label className="ml-co__field">{tr('Area')}
                  <select name="area" value={area} onChange={(e) => setArea(e.target.value)} {...aria('area')}>
                    <option value="">{tr('Choose your area')}</option>
                    {areas.map((a) => <option key={a.area} value={a.area}>{a.area}</option>)}
                  </select>{err('area')}
                </label>
                <label className="ml-co__field">{tr('Delivery address')}<textarea name="deliveryAddress" rows={3} autoComplete="street-address" placeholder={tr('Street, landmark, building')} {...aria('deliveryAddress')} />{err('deliveryAddress')}</label>
              </>
            )}
          </section>

          <section className="ml-co__step" aria-labelledby={`${id}-pay`}>
            <h2 id={`${id}-pay`} className="ml-co__h">{tr('Payment')}</h2>
            <div className="ml-co__options" role="radiogroup" aria-labelledby={`${id}-pay`}>
              {options.terms && <label className="ml-co__option"><input type="radio" name="method" checked={method === 'terms'} onChange={() => setMethod('terms')} /><span><b>{tr('On account')}</b><small>{tr('We invoice your company on its payment terms.')}</small></span></label>}
              <label className="ml-co__option"><input type="radio" name="method" checked={method === 'bank_transfer'} onChange={() => setMethod('bank_transfer')} /><span><b>{tr('Bank transfer')}</b><small>{tr.msg(options.bankDetails)}</small></span></label>
              <label className="ml-co__option"><input type="radio" name="method" checked={method === 'pay_at_pickup'} onChange={() => setMethod('pay_at_pickup')} disabled={fulfilment === 'delivery'} /><span><b>{tr('Pay when you collect')}</b><small>{tr('Cash or mobile wallet at the shop.')}</small></span></label>
            </div>
            {err('paymentMethod')}
            {method === 'terms' && <label className="ml-co__field">{tr('Your purchase order number')} <span className="ml-acct__opt">{tr('(optional)')}</span><input name="clientPo" /></label>}
          </section>

          <section className="ml-co__step">
            <label className="ml-co__field">{tr('Promotion code')} <span className="ml-acct__opt">{tr('(optional)')}</span><input name="code" autoCapitalize="characters" value={code} onChange={(e) => setCode(e.target.value)} {...aria('codes')} />{err('codes')}{!errors.codes && code.trim() && preview?.errors[0] && <p className="ml-acct__error">{preview.errors[0]}</p>}</label>
            <label className="ml-co__field">{tr('Note for us')} <span className="ml-acct__opt">{tr('(optional)')}</span><textarea name="note" rows={2} /></label>
          </section>
        </div>

        <aside className="ml-co__summary" aria-label={tr('Order summary')}>
          <h2 className="ml-co__h">{tr('Your order')}</h2>
          <ul className="ml-co__lines">
            {arrangeLines(lines).map(({ line: l, addon }) => addon ? (
              <li key={l.key} className="ml-co__addon">
                <span className="ml-co__qty" />
                <span className="ml-co__name"><span className="ml-addon__tag">{tr('Add-on')}</span> {l.productTitle}{l.variantTitle && <small>{l.variantTitle}</small>}<small>{l.quantity} × {money(l.price)}</small></span>
                <span className="ml-co__amt">{money(l.price * l.quantity)}</span>
              </li>
            ) : (
              <li key={l.key}>
                <span className="ml-co__qty">{l.quantity}×</span>
                <span className="ml-co__name">{l.productTitle}{l.variantTitle && <small>{l.variantTitle}</small>}{namesOf(l.properties).length > 0 && <small>{tr('Names: {names}', { names: namesOf(l.properties).join(', ') })}</small>}{l.properties?.Embroidery && <small>{l.properties.Embroidery}</small>}{l.properties?.Logo && <small>{l.properties.Logo}</small>}{l.properties?.For && <small>{l.properties.For}</small>}{l.properties?.['Crew names'] && <small>{tr('Names: {names}', { names: l.properties['Crew names'] })}</small>}</span>
                <span className="ml-co__amt">
                  {money(l.price * l.quantity)}
                  {l.accountPrice && l.compareAtPrice != null && <s className="ml-co__was"><span className="visually-hidden">{tr('Shop price')} </span>{money(l.compareAtPrice * l.quantity)}</s>}
                </span>
              </li>
            ))}
          </ul>
          <dl className="ml-co__totals">
            <div><dt>{tr('Subtotal')}</dt><dd>{money(goods)}</dd></div>
            {discount > 0 && <div><dt>{tr('Discount')}{preview?.promotions.length ? ` (${preview.promotions.join(', ')})` : ''}</dt><dd>−{money(discount)}</dd></div>}
            {fulfilment === 'delivery' && <div><dt>{tr('Delivery')}</dt><dd>{zone ? (fee ? money(fee) : tr('Free')) : '—'}</dd></div>}
            <div className="ml-co__total"><dt>{tr('Total')}</dt><dd>{money(goods - discount + fee)}</dd></div>
          </dl>
          <p className="ml-co__muted">{tr('Your account prices and any promotion are applied when you place the order.')}</p>
          <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? tr('Placing your order…') : tr('Place order')}</button>
          <p className="ml-co__muted"><a href="/cart">{tr('Back to cart')}</a></p>
        </aside>
      </form>
    </div>
  );
}
