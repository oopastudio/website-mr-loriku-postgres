import { redirect } from 'next/navigation';
import { LangSwitch } from '@/components/portal/LangSwitch';
import { requireCustomer } from '@/lib/auth/customer';
import { portalLang, portalTr, sessionLang } from '@/lib/i18n/portal';
import { buyerOf } from '@/modules/orders/checkout';
import { mySpecialPrices } from '@/modules/portal/special-prices';

export const metadata = { title: 'My special prices', robots: { index: false } };
export const dynamic = 'force-dynamic';

const money = (c: number) => `$${(c / 100).toFixed(2)}`;

/** "My special prices" (Han, 3 Dec 2026): every product a business or reseller account pays less for: special
 *  prices and price-list prices, with the shop price and a link to the product. */
export default async function MyPricesPage() {
  const s = await requireCustomer('/account/prices');
  const buyer = buyerOf(s);
  if (buyer.accountType !== 'business' && buyer.accountType !== 'reseller') redirect('/account');
  const tr = portalTr(await portalLang(sessionLang(s)));
  const rows = await mySpecialPrices(buyer);
  const link = (r: (typeof rows)[number]) => `/products/${r.handle}${r.variantId ? `?variant=${r.variantId}` : ''}`;
  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{tr('My special prices')}</h1>
          <p className="ml-portal__sub">{s.company?.name ?? s.account.name} · <a href="/account">{tr('Back to your account')}</a></p>
        </div>
        <LangSwitch lang={tr.lang} back="/account/prices" />
      </div>
      {rows.length ? (
        <section className="ml-portal__card" aria-label={tr('My special prices')}>
          <p className="ml-co__muted" style={{ marginBottom: 16 }}>{tr('Your price for one item. Bigger orders can cost less: ask us for a quote.')}</p>
          <ul className="ml-myprices">
            {rows.map((r) => (
              <li key={`${r.productId}-${r.variantId ?? 'all'}`} className="ml-myprices__row">
                <a href={link(r)} className="ml-myprices__img" tabIndex={-1} aria-hidden="true">
                  {r.image ? <img src={r.image} alt="" width={64} height={64} loading="lazy" /> : <span />}
                </a>
                <div className="ml-myprices__name">
                  <a href={link(r)}>{r.product}</a>
                  <small>{r.variant ?? tr('All sizes and colours')}</small>
                </div>
                <dl className="ml-myprices__prices">
                  <div><dt>{tr('Your price')}</dt><dd><b>{r.from ? tr('from {price}', { price: money(r.cents) }) : money(r.cents)}</b></dd></div>
                  <div><dt>{tr('Shop price')}</dt><dd><s>{r.shopFrom ? tr('from {price}', { price: money(r.shopCents) }) : money(r.shopCents)}</s></dd></div>
                </dl>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="ml-portal__card">
          <p>{tr('You don’t have special prices yet. Ask us for a quote.')}</p>
          <p><a className="ml-portal__btn ml-portal__btn--dark" href="/pages/request-for-quote">{tr('Ask us for a quote')}</a></p>
        </section>
      )}
    </div>
  );
}
