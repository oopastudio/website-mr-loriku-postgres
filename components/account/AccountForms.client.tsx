'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

// Sign in (WhatsApp code or email and password), business account application and password reset forms.
// They validate in the browser first, then post JSON to /api/account/<action>.

type Errors = Record<string, string>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const nextPath = () => {
  const n = new URLSearchParams(window.location.search).get('next') ?? '';
  return n.startsWith('/') && !n.startsWith('//') ? n : '/account';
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
}: {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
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

export function LoginForm() {
  const { errors, busy, notice, formRef, onSubmit } = useAccountForm('login', (d) => {
    const errs: Errors = {};
    checkEmail(d, errs);
    if (!d.password) errs.password = 'Enter your password.';
    return errs;
  });
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      <Field name="password" label="Password" type="password" autoComplete="current-password" error={errors.password} />
      <a className="ml-acct__forgot" href="/account/reset">
        Forgot your password?
      </a>
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

export function RegisterForm() {
  const { errors, busy, notice, formRef, onSubmit } = useAccountForm('register', (d) => {
    const errs: Errors = {};
    if (!d.companyName?.trim()) errs.companyName = 'Enter the company or organisation name.';
    if (!d.contactName?.trim()) errs.contactName = 'Enter your name.';
    checkEmail(d, errs);
    if (!d.phone?.trim()) errs.phone = 'Enter a phone number like 7723 4567.';
    if ((d.password ?? '').length < 10) errs.password = 'Use at least 10 characters for your password.';
    return errs;
  });
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      <fieldset className="ml-acct__choice">
        <legend>Account type</legend>
        <label className="ml-acct__check"><input type="radio" name="type" value="business" defaultChecked /><span>Business, school or government office</span></label>
        <label className="ml-acct__check"><input type="radio" name="type" value="reseller" /><span>Reseller (you sell our products on)</span></label>
      </fieldset>
      <Field name="companyName" label="Company or organisation" autoComplete="organization" error={errors.companyName} />
      <Field name="taxNumber" label="Tax number (NIF)" optional />
      <Field name="contactName" label="Your name" autoComplete="name" error={errors.contactName} />
      <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      <Field name="phone" label="Phone" type="tel" autoComplete="tel" error={errors.phone} />
      <Field name="address" label="Address" autoComplete="street-address" optional />
      <Field name="expectedVolume" label="What you expect to order" optional hint="For example: uniforms for 40 staff twice a year." />
      <Field name="password" label="Password" type="password" autoComplete="new-password" error={errors.password} hint="At least 10 characters." />
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Sending…' : 'Apply for an account'}
      </button>
    </form>
  );
}

/** Individuals: a 6-digit code by WhatsApp to their phone, no password. */
export function PhoneSignInForm() {
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [devCode, setDevCode] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const post = async (action: string, data: Record<string, unknown>) => {
    setBusy(true);
    setErrors({});
    try {
      const res = await fetch(`/api/account/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      return (await res.json()) as { ok: boolean; phone?: string; devCode?: string; errors?: Errors };
    } catch {
      setErrors({ form: 'Could not reach the server. Check your connection and try again.' });
      return null;
    } finally {
      setBusy(false);
    }
  };
  const sendCode = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const p = String(new FormData(e.currentTarget).get('phone') ?? '').trim();
    if (!p) return setErrors({ phone: 'Enter your phone number.' });
    const out = await post('code', { phone: p });
    if (!out) return;
    if (!out.ok) return setErrors(out.errors ?? {});
    setPhone(out.phone ?? p);
    setDevCode(out.devCode ?? '');
    setStep('code');
  };
  const verify = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const out = await post('verify', { phone, code: String(f.get('code') ?? ''), name: String(f.get('name') ?? ''), whatsappOptIn: f.get('whatsappOptIn') === 'yes' });
    if (!out) return;
    if (!out.ok) return setErrors(out.errors ?? {});
    window.location.assign(nextPath());
  };
  if (step === 'phone') {
    return (
      <form className="ml-acct__form" onSubmit={sendCode} noValidate>
        <FormMessages errors={errors} notice="" />
        <Field name="phone" label="Phone number" type="tel" autoComplete="tel" error={errors.phone} hint="We send a 6-digit code to this number on WhatsApp." />
        <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
      </form>
    );
  }
  return (
    <form className="ml-acct__form" onSubmit={verify} noValidate>
      <FormMessages errors={errors} notice="" />
      <p className="ml-acct__sub">We sent a code to {phone} on WhatsApp. It works for 10 minutes.</p>
      {devCode && <div className="ml-acct__notice" role="status">Development only (no WhatsApp provider yet): your code is {devCode}.</div>}
      <Field name="code" label="Code" type="text" autoComplete="one-time-code" error={errors.code} />
      <Field name="name" label="Your name" autoComplete="name" optional hint="Only needed the first time." />
      <label className="ml-acct__check">
        <input type="checkbox" name="whatsappOptIn" value="yes" />
        <span>Send me order updates and offers on WhatsApp</span>
      </label>
      <button type="submit" className="ml-acct__submit" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
      <button type="button" className="ml-acct__forgot" onClick={() => setStep('phone')}>Use a different number</button>
    </form>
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
