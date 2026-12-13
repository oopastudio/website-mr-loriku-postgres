'use client';

// Port of snippets/ml-newsletter.liquid (compact email sign-up box) plus the footer band's form
// (sections/ml-footer.liquid). The theme posted Shopify's customer form and reloaded the page;
// here the forms post to /api/newsletter and swap in the theme's thank-you / error states in place.
//
// Shared sign-up state (the theme's window.mlSignup):
// - localStorage "ml-subscribed" = "1" once someone signs up anywhere on this device; every
//   sign-up box then hides itself and the email popup never opens again.
// - sessionStorage "ml-signup-source" = which box was used (kept for parity with the theme).
// - sessionStorage "ml-last-email" = email of a sent contact/quote form, prefilled in 'after-form'.

import { useEffect, useId, useState, type FormEvent } from 'react';

const KEY = 'ml-subscribed';
export const SUBSCRIBED_EVENT = 'ml:subscribed';

function get(store: 'localStorage' | 'sessionStorage', key: string): string | null {
  try {
    return window[store].getItem(key);
  } catch {
    return null;
  }
}
function set(store: 'localStorage' | 'sessionStorage', key: string, value: string) {
  try {
    window[store].setItem(key, value);
  } catch {}
}

export const mlSignup = {
  subscribed: () => typeof window !== 'undefined' && get('localStorage', KEY) === '1',
  markSubscribed(source: string) {
    set('localStorage', KEY, '1');
    set('sessionStorage', 'ml-signup-source', source);
    window.dispatchEvent(new CustomEvent(SUBSCRIBED_EVENT, { detail: { source } }));
  },
};

type Status = { state: 'idle' | 'sending' | 'done' } | { state: 'error'; message: string };

/** Posts an email to /api/newsletter. Returns null on success or the error message. */
export async function subscribe(email: string, tags: string[]): Promise<string | null> {
  try {
    const res = await fetch('/api/newsletter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, tags }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (res.ok && data.ok) return null;
    return data.error || 'Something went wrong. Please try again.';
  } catch {
    return 'Something went wrong. Please try again.';
  }
}

function useSignupForm(source: string, tags: string[], onDone?: () => void) {
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('contact[email]') ?? '').trim();
    setStatus({ state: 'sending' });
    const error = await subscribe(email, tags);
    if (error) {
      setStatus({ state: 'error', message: error });
      return;
    }
    mlSignup.markSubscribed(source);
    setStatus({ state: 'done' });
    onDone?.();
  };
  return { status, onSubmit };
}

// ---------- Footer band form (sections/ml-footer.liquid) ----------

export function MlFooterSignup({ success }: { success: string }) {
  const { status, onSubmit } = useSignupForm('footer', ['newsletter', 'footer']);
  return (
    <form method="post" action="/api/newsletter" id="MlFooterSignup" acceptCharset="UTF-8" className="ml-foot__news-form" onSubmit={onSubmit}>
      {status.state === 'done' ? (
        <p className="ml-foot__news-done" role="status">
          {success}
        </p>
      ) : (
        <>
          <input type="hidden" name="contact[tags]" value="newsletter,footer" />
          <label className="visually-hidden" htmlFor="MlFooterSignup-email">
            Email address
          </label>
          <input
            id="MlFooterSignup-email"
            className="ml-foot__news-input"
            type="email"
            name="contact[email]"
            placeholder="Your email address"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            required
          />
          <button type="submit" className="ml-foot__news-button" disabled={status.state === 'sending'} aria-busy={status.state === 'sending' || undefined}>
            Sign up
          </button>
          {status.state === 'error' && (
            <p className="ml-foot__news-error" role="alert">
              {status.message}
            </p>
          )}
          <p className="ml-foot__news-privacy">Unsubscribe any time. See our <a href="/pages/privacy">privacy policy</a>.</p>
        </>
      )}
    </form>
  );
}

// ---------- Compact sign-up box (snippets/ml-newsletter.liquid) ----------

export type NewsletterVariant = 'newsletter-popup' | 'popup' | 'after-form';

const COPY: Record<NewsletterVariant, { title: string; text: string }> = {
  // The newsletter popup shows its own heading, so the box only has the form
  'newsletter-popup': { title: '', text: '' },
  'after-form': { title: 'Want sale alerts and new stock first?', text: 'Add your email to our list. You can unsubscribe at any time.' },
  popup: { title: 'Get sale alerts and new stock first', text: '' },
};

/**
 * @param formSent For variant 'after-form': the contact or quote form has been sent (the theme only
 *   showed the offer when `.ml-form-success` was on the page). Defaults to checking for that element.
 */
export function MlNewsletter({ variant, formSent, onDone }: { variant: NewsletterVariant; formSent?: boolean; onDone?: () => void }) {
  const formId = `MlSignup-${variant}`;
  const uid = useId();
  const { title, text } = COPY[variant];
  const { status, onSubmit } = useSignupForm(variant, ['newsletter', variant], onDone);
  // Server render: hidden (like the theme, which unhid boxes from JS on load)
  const [hidden, setHidden] = useState(true);
  const [prefill, setPrefill] = useState('');

  useEffect(() => {
    const sent =
      variant !== 'after-form' || (formSent ?? Boolean(document.querySelector('.ml-form-success')));
    setHidden(mlSignup.subscribed() || !sent);
    if (variant === 'after-form') setPrefill(get('sessionStorage', 'ml-last-email') ?? '');
  }, [variant, formSent]);

  const thanks = status.state === 'done';
  return (
    <div className={`ml-nl ml-nl--${variant}`} data-ml-signup={variant} hidden={!thanks && hidden}>
      <form method="post" action="/api/newsletter" id={formId} acceptCharset="UTF-8" className="ml-nl__form" hidden={thanks} onSubmit={onSubmit}>
        <input type="hidden" name="contact[tags]" value={`newsletter,${variant}`} />
        <input type="hidden" name="contact[accepts_marketing]" value="true" />
        {title && (
          <div className="ml-nl__copy">
            <p className="ml-nl__title">{title}</p>
            {text && <p className="ml-nl__text">{text}</p>}
          </div>
        )}
        <div className="ml-nl__row">
          <label className="visually-hidden" htmlFor={`${formId}-email`}>
            Email address
          </label>
          <input
            id={`${formId}-email`}
            key={`${uid}-${prefill}`}
            className="ml-nl__input"
            type="email"
            name="contact[email]"
            placeholder="Email address"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            defaultValue={prefill}
            required
          />
          <button type="submit" className="ml-nl__button" disabled={status.state === 'sending'} aria-busy={status.state === 'sending' || undefined}>
            Sign up
          </button>
        </div>
        {status.state === 'error' && (
          // The theme's snippet had no error line (Shopify reloaded with errors); same red as the footer's
          <p className="ml-foot__news-error" role="alert" style={{ marginTop: 6 }}>
            {status.message}
          </p>
        )}
        {/* The popup links the policy in its own note line */}
        {variant !== 'newsletter-popup' && (
          <p className="ml-nl__privacy" style={{ marginTop: 8, fontSize: '0.8125rem' }}>
            Unsubscribe any time. See our <a href="/pages/privacy">privacy policy</a>.
          </p>
        )}
      </form>
      <p className="ml-nl__done" role="status" hidden={!thanks}>
        You&apos;re on the list. We&apos;ll email you sale alerts and new stock.
      </p>
    </div>
  );
}
