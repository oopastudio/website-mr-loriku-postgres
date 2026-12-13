'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

// Sign in (email code or email and password), business account application and password reset forms.
// They validate in the browser first, then post JSON to /api/account/<action>.

type Errors = Record<string, string>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const nextPath = () => {
  const n = new URLSearchParams(window.location.search).get('next') ?? '';
  // After signing in everyone goes to the home page, unless they came from checkout, favorites or a product
  return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/account') ? n : '/';
};

function useAccountForm(action: 'login' | 'register' | 'reset', check: (data: Record<string, string>) => Errors, extra: Record<string, string> = {}) {
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const formRef = useRef<HTMLFormElement>(null);

  const focusFirst = (errs: Errors) => {
    const first = Object.keys(errs).find((k) => k !== 'form');
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = { ...Object.fromEntries([...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)])), ...extra };
    const errs = check(data);
    setErrors(errs);
    setNotice('');
    if (Object.keys(errs).length) return focusFirst(errs);
    setBusy(true);
    try {
      const res = await fetch(`/api/account/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const out = (await res.json()) as { ok: boolean; notice?: string; errors?: Errors };
      if (out.ok && out.notice) {
        setNotice(out.notice);
        formRef.current?.reset();
        // On a phone the message sat off-screen above an empty form (QA loop 2026-12-03, L1 S-9)
        requestAnimationFrame(() => document.querySelector('.ml-acct__notice')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      } else if (out.ok) window.location.assign(nextPath());
      else {
        setErrors(out.errors ?? { form: 'Something went wrong. Please try again.' });
        focusFirst(out.errors ?? {});
      }
    } catch {
      setErrors({ form: 'Could not reach the server. Check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  };

  return { errors, busy, notice, formRef, onSubmit };
}

function Field({
  name,
  label,
  type = 'text',
  autoComplete,
  error,
  hint,
  optional,
  defaultValue,
}: {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
  defaultValue?: string;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  const isPassword = type === 'password';
  return (
    <div className={`ml-acct__field${error ? ' has-error' : ''}`}>
      <label htmlFor={id}>
        {label}
        {optional ? <span className="ml-acct__opt"> (optional)</span> : null}
      </label>
      <div className="ml-acct__control">
        <input
          id={id}
          name={name}
          defaultValue={defaultValue}
          type={isPassword && show ? 'text' : type}
          autoComplete={autoComplete}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined}
        />
        {isPassword ? (
          <button type="button" className="ml-acct__show" onClick={() => setShow((v) => !v)} aria-pressed={show}>
            {show ? 'Hide' : 'Show'}
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="ml-acct__error" id={`${id}-err`}>
          {error}
        </p>
      ) : hint ? (
        <p className="ml-acct__hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function FormMessages({ errors, notice }: { errors: Errors; notice: string }) {
  if (notice) {
    return (
      <div className="ml-acct__notice" role="status">
        {notice}
      </div>
    );
  }
  if (errors.form) {
    return (
      <div className="ml-acct__alert" role="alert">
        {errors.form}
      </div>
    );
  }
  return null;
}

const checkEmail = (d: Record<string, string>, errs: Errors) => {
  const email = (d.email ?? '').trim();
  if (!email) errs.email = 'Enter your email address.';
  else if (!EMAIL.test(email)) errs.email = 'Enter an email address like name@example.com.';
};

export function RegisterForm() {
  const { errors, busy, notice, formRef, onSubmit } = useAccountForm('register', (d) => {
    const errs: Errors = {};
    if (!d.companyName?.trim()) errs.companyName = 'Enter the company or organisation name.';
    if (!d.firstName?.trim()) errs.firstName = 'Enter your first name.';
    if (!d.lastName?.trim()) errs.lastName = 'Enter your last name.';
    checkEmail(d, errs);
    if (!d.phone?.trim()) errs.phone = 'Enter a phone number like 7723 4567.';
    if ((d.password ?? '').length < 10) errs.password = 'Use at least 10 characters for your password.';
    if (!d.confirmPassword) errs.confirmPassword = 'Type your password again.';
    else if (d.confirmPassword !== d.password) errs.confirmPassword = 'The passwords don’t match.';
    return errs;
  });
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      {/* No account type question (Han, 1 Dec 2026): everyone applies as a business; staff can make it a reseller */}
      <input type="hidden" name="type" value="business" />
      <Field name="companyName" label="Company or organisation" autoComplete="organization" error={errors.companyName} />
      <div className="ml-acct__row">
        <Field name="firstName" label="First name" autoComplete="given-name" error={errors.firstName} />
        <Field name="lastName" label="Last name" autoComplete="family-name" error={errors.lastName} />
      </div>
      <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      <Field name="phone" label="Phone" type="tel" autoComplete="tel" error={errors.phone} />
      <Field name="address" label="Address" autoComplete="street-address" optional />
      <Field name="expectedVolume" label="What you expect to order" optional hint="For example: uniforms for 40 staff twice a year." />
      <div className="ml-acct__row">
        <Field name="password" label="Password" type="password" autoComplete="new-password" error={errors.password} hint="At least 10 characters." />
        <Field name="confirmPassword" label="Confirm password" type="password" autoComplete="new-password" error={errors.confirmPassword} />
      </div>
      <p className="ml-acct__sub">By applying you agree to our <a href="/pages/terms">terms</a>. See our <a href="/pages/privacy">privacy policy</a>.</p>
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Sending…' : 'Apply for an account'}
      </button>
    </form>
  );
}

/** Personal account: name and email, then the 6-digit code we email. No password, the same as signing in. */
export function PersonalRegisterForm() {
  const [step, setStep] = useState<'details' | 'code'>('details');
  const [details, setDetails] = useState({ name: '', email: '', emailOptIn: false });
  const [devCode, setDevCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const post = async (action: string, data: Record<string, unknown>) => {
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(`/api/account/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      return (await res.json()) as { ok: boolean; email?: string; devCode?: string; errors?: Errors };
    } catch {
      setErrors({ form: 'Could not reach the server. Check your connection and try again.' });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const firstName = String(f.get('firstName') ?? '').trim();
    const lastName = String(f.get('lastName') ?? '').trim();
    const d = { name: [firstName, lastName].filter(Boolean).join(' '), email: String(f.get('email') ?? '').trim(), emailOptIn: f.get('emailOptIn') === 'yes' };
    const errs: Errors = {};
    if (!firstName) errs.firstName = 'Enter your first name.';
    if (!lastName) errs.lastName = 'Enter your last name.';
    checkEmail(d as unknown as Record<string, string>, errs);
    if (Object.keys(errs).length) return setErrors(errs);
    const out = await post('code', { email: d.email });
    if (!out) return;
    if (!out.ok) return setErrors(out.errors ?? { form: 'Something went wrong. Please try again.' });
    setDetails({ ...d, email: out.email ?? d.email });
    setDevCode(out.devCode ?? '');
    setStep('code');
  };
  const verify = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim();
    if (!code) return setErrors({ code: 'Enter the code from the email.' });
    const out = await post('verify', { ...details, code });
    if (!out) return;
    if (!out.ok) return setErrors(out.errors ?? {});
    window.location.assign(nextPath());
  };
  if (step === 'details') {
    return (
      <form className="ml-acct__form" onSubmit={send} noValidate>
        <FormMessages errors={errors} notice="" />
        <div className="ml-acct__row">
          <Field name="firstName" label="First name" autoComplete="given-name" error={errors.firstName} />
          <Field name="lastName" label="Last name" autoComplete="family-name" error={errors.lastName} />
        </div>
        <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} hint="We email you a code to sign in. No password needed." />
        <label className="ml-acct__check">
          <input type="checkbox" name="emailOptIn" value="yes" />
          <span>Send me offers by email</span>
        </label>
        <p className="ml-acct__sub">By creating an account you agree to our <a href="/pages/terms">terms</a>. See our <a href="/pages/privacy">privacy policy</a>.</p>
        <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Sending…' : 'Create account'}</button>
      </form>
    );
  }
  return (
    <form className="ml-acct__form" onSubmit={verify} noValidate>
      <FormMessages errors={errors} notice="" />
      <p className="ml-acct__sub">We sent a code to {details.email}. It works for 10 minutes.</p>
      {devCode && <div className="ml-acct__notice" role="status">Development only (no email provider yet): your code is {devCode}.</div>}
      <Field name="code" label="Code" type="text" autoComplete="one-time-code" error={errors.code} />
      <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Checking…' : 'Confirm and sign in'}</button>
      <button type="button" className="ml-acct__forgot" onClick={() => { setErrors({}); setStep('details'); }}>Use a different address</button>
    </form>
  );
}

/** One sign-in for every customer: enter the email, then a password (business and reseller users)
 * or a 6-digit code by email (everyone else). Staff sign in separately at /admin. */
// Two ways in, one layout (Han, 10 Dec 2026): Email, then Code (Personal) or Password (Business), the same link
// slot under it, and one Sign in button. Personal: Sign in with no code yet emails one first. Both are the same
// customer login underneath, so a code works for any account.
export function SignInForm() {
  const [kind, setKind] = useState<'personal' | 'business'>('personal');
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [devCode, setDevCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const post = async (action: string, data: Record<string, unknown>) => {
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(`/api/account/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      return (await res.json()) as { ok: boolean; email?: string; devCode?: string; errors?: Errors };
    } catch {
      setErrors({ form: 'Could not reach the server. Check your connection and try again.' });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const readEmail = () => {
    const v = String(new FormData(formRef.current ?? undefined).get('email') ?? '').trim();
    if (!v) { setErrors({ email: 'Enter your email address.' }); return null; }
    if (!EMAIL.test(v)) { setErrors({ email: 'Enter an email address like name@example.com.' }); return null; }
    setEmail(v);
    return v;
  };
  const sendCode = async () => {
    const to = readEmail();
    if (!to) return;
    const out = await post('code', { email: to });
    if (!out) return;
    if (!out.ok) return setErrors(out.errors ?? { form: 'Something went wrong. Please try again.' });
    setSentTo(out.email ?? to);
    setDevCode(out.devCode ?? '');
    formRef.current?.querySelector<HTMLInputElement>('input[name="code"]')?.focus();
  };
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = readEmail();
    if (!to) return;
    if (kind === 'personal') {
      const code = String(f.get('code') ?? '').trim();
      if (!code || sentTo !== to) return sendCode();
      const out = await post('verify', { email: to, code });
      if (!out) return;
      if (!out.ok) return setErrors(out.errors ?? { form: 'Something went wrong. Please try again.' });
    } else {
      const password = String(f.get('password') ?? '');
      if (!password) return setErrors({ password: 'Enter your password.' });
      const out = await post('login', { email: to, password });
      if (!out) return;
      if (!out.ok) return setErrors(out.errors ?? { form: 'Something went wrong. Please try again.' });
    }
    window.location.assign(nextPath());
  };
  const pick = (k: 'personal' | 'business') => {
    const v = String(new FormData(formRef.current ?? undefined).get('email') ?? '').trim();
    if (v) setEmail(v);
    setKind(k);
    setErrors({});
  };
  const codeHint = sentTo ? `We sent a code to ${sentTo}. It works for 10 minutes.` : undefined;
  return (
    <>
      <div className="ml-acct__kind" role="tablist" aria-label="Account type">
        {(['personal', 'business'] as const).map((k) => (
          <button key={k} type="button" role="tab" id={`signin-${k}`} aria-selected={kind === k} aria-controls="signin-panel"
            className={kind === k ? 'is-on' : undefined} onClick={() => pick(k)}>
            {k === 'personal' ? 'Personal' : 'Business'}
          </button>
        ))}
      </div>
      <form key={kind} ref={formRef} id="signin-panel" role="tabpanel" aria-labelledby={`signin-${kind}`} className="ml-acct__form" onSubmit={submit} noValidate>
        <FormMessages errors={errors} notice="" />
        {kind === 'personal' && devCode && sentTo ? <div className="ml-acct__notice" role="status">Development only (no email provider yet): your code is {devCode}.</div> : null}
        <Field name="email" label="Email" type="email" autoComplete="username" error={errors.email} defaultValue={email} />
        {kind === 'personal' ? (
          <>
            <Field name="code" label="Code" type="text" autoComplete="one-time-code" error={errors.code} hint={codeHint} />
            <button type="button" className="ml-acct__forgot" onClick={sendCode} disabled={busy}>{sentTo ? 'Send a new code' : 'Email me a code'}</button>
          </>
        ) : (
          <>
            <Field name="password" label="Password" type="password" autoComplete="current-password" error={errors.password} />
            <a className="ml-acct__forgot" href="/account/reset">Forgot your password?</a>
          </>
        )}
        <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Please wait…' : 'Sign in'}</button>
      </form>
    </>
  );
}

export function ResetForm({ token }: { token?: string }) {
  const { errors, busy, notice, formRef, onSubmit } = useAccountForm('reset', (d) => {
    const errs: Errors = {};
    if (token) { if ((d.password ?? '').length < 10) errs.password = 'Use at least 10 characters for your password.'; }
    else checkEmail(d, errs);
    return errs;
  }, token ? { token } : {});
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      {token ? (
        <Field name="password" label="New password" type="password" autoComplete="new-password" error={errors.password} hint="At least 10 characters." />
      ) : (
        <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      )}
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Sending…' : token ? 'Save new password' : 'Send reset link'}
      </button>
    </form>
  );
}
