import { LangSwitch } from '@/components/portal/LangSwitch';
import { portalLang, portalTr } from '@/lib/i18n/portal';
import { findQuoteAction } from './actions';

export const metadata = { title: 'Find my quote', robots: { index: false } };
export const dynamic = 'force-dynamic';

/** "Find my quote" (Han, 3 Dec 2026): a customer who lost the quote email gets the link sent again. */
export default async function FindQuotePage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const sp = await searchParams;
  const tr = portalTr(await portalLang());
  return (
    <div className="ml-portal" lang={tr.lang}>
      <div className="ml-portal__head">
        <div>
          <h1 className="ml-portal__title">{tr('Find my quote')}</h1>
          <p className="ml-portal__sub">{tr('Lost the email with your quote? We’ll send the link again.')}</p>
        </div>
        <LangSwitch lang={tr.lang} back="/quote/find" />
      </div>
      {sp.ok && <p className="ml-portal__msg" role="status">{tr.msg(sp.ok)}</p>}
      {sp.error && <p className="ml-portal__msg ml-portal__msg--bad" role="alert">{tr.msg(sp.error)}</p>}
      <section className="ml-portal__card" aria-labelledby="find-h" style={{ maxWidth: 560 }}>
        <h2 id="find-h">{tr('Send me the link')}</h2>
        <form action={findQuoteAction} className="ml-portal__form ml-co">
          <label className="ml-co__field">{tr('Email address')}<input name="email" type="email" required autoComplete="email" maxLength={200} /></label>
          <label className="ml-co__field">{tr('Quote number')} <span className="ml-acct__opt">{tr('(optional)')}</span><input name="number" autoComplete="off" maxLength={20} placeholder="QT-26-00012" /></label>
          <p className="ml-co__muted">{tr('We send a new link to the email the quote was sent to. The link in an earlier email stops working.')}</p>
          <button className="ml-portal__btn ml-portal__btn--dark">{tr('Send me the link')}</button>
        </form>
        <p className="ml-co__muted" style={{ marginTop: 16 }}>{tr('Have an account? Your quotes are also in your account.')} <a href="/account">{tr('Your account')}</a></p>
      </section>
    </div>
  );
}
