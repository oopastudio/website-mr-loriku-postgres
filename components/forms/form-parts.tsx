'use client';

// Pieces shared by the contact and quote forms: the success message, the error box and the
// "after-form" newsletter offer (snippets/ml-newsletter.liquid, variant 'after-form').

import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { LAST_EMAIL_KEY, SUBSCRIBED_KEY, storageGet, storageSet, submitJson } from './form-submit';

/** assets/icon-checkmark.svg */
const Checkmark = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" className="icon-checkmark">
    <path
      d="M4.75439 10.7485L7.68601 14.5888C7.79288 14.7288 7.84632 14.7988 7.91174 14.8242C7.96907 14.8466 8.03262 14.8469 8.09022 14.8253C8.15596 14.8007 8.21026 14.7314 8.31886 14.5927L15.2475 5.74658"
      stroke="currentColor"
      strokeWidth="var(--icon-stroke-width)"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export function FormSuccess({
  heading,
  text,
  againLabel,
  againHref,
  onAgain,
}: {
  heading: string;
  text?: string;
  againLabel?: string;
  againHref: string;
  onAgain: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const again = (e: MouseEvent) => {
    e.preventDefault();
    onAgain();
  };
  return (
    <div className="ml-form-success" role="status" tabIndex={-1} ref={ref}>
      <span className="ml-form-success__icon" aria-hidden="true">
        <Checkmark />
      </span>
      <p className="ml-form-success__title">{heading}</p>
      {text ? <div className="ml-form-success__text" dangerouslySetInnerHTML={{ __html: text }} /> : null}
      {againLabel ? (
        <a className="ml-form-success__again" href={againHref} onClick={again}>
          {againLabel}
        </a>
      ) : null}
    </div>
  );
}

export function FormErrors({ errors }: { errors: string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [errors]);
  if (!errors.length) return null;
  return (
    <div className="ml-form-error" role="alert" tabIndex={-1} ref={ref}>
      <ul>
        {errors.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * "Want sale alerts and new stock first?" shown under a sent contact or quote form, with the
 * email they just used. Hidden once this device has signed up anywhere (localStorage ml-subscribed).
 * Posts Shopify's customer-form fields (contact[email], contact[tags], contact[accepts_marketing]).
 */
export function AfterFormSignup({ formSent }: { formSent: boolean }) {
  const variant = 'after-form';
  const formId = `MlSignup-${variant}`;
  const [subscribed, setSubscribed] = useState(true);
  const [done, setDone] = useState(false);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setSubscribed(storageGet('localStorage', SUBSCRIBED_KEY) === '1');
    if (formSent) setEmail(storageGet('sessionStorage', LAST_EMAIL_KEY) || '');
  }, [formSent]);

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    // TODO(backend): the newsletter route may move to its own endpoint; app/api/contact accepts form_type "customer".
    const res = await submitJson('/api/contact', {
      form_type: 'customer',
      contact: { email: email.trim(), tags: `newsletter,${variant}`, accepts_marketing: 'true' },
    });
    setBusy(false);
    if (res.ok) {
      storageSet('localStorage', SUBSCRIBED_KEY, '1');
      storageSet('sessionStorage', 'ml-signup-source', variant);
      setDone(true);
    } else setError(res.errors[0]);
  };

  const hidden = !done && (subscribed || !formSent);
  return (
    <div className={`ml-nl ml-nl--${variant}`} data-ml-signup={variant} hidden={hidden}>
      <form id={formId} className="ml-nl__form" onSubmit={onSubmit} hidden={done}>
        <div className="ml-nl__copy">
          <p className="ml-nl__title">Want sale alerts and new stock first?</p>
          <p className="ml-nl__text">Add your email to our list. You can unsubscribe at any time.</p>
        </div>
        <div className="ml-nl__row">
          <label className="visually-hidden" htmlFor={`${formId}-email`}>
            Email address
          </label>
          <input
            id={`${formId}-email`}
            className="ml-nl__input"
            type="email"
            name="contact[email]"
            placeholder="Email address"
            autoComplete="email"
            autoCapitalize="off"
            spellCheck={false}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" className="ml-nl__button" disabled={busy}>
            Sign up
          </button>
        </div>
        {error ? <p className="ml-nl__text" role="alert">{error}</p> : null}
      </form>
      <p className="ml-nl__done" role="status" hidden={!done}>
        You&apos;re on the list. We&apos;ll email you sale alerts and new stock.
      </p>
    </div>
  );
}
