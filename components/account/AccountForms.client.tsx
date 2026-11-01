'use client';

import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

// Log in, create account and reset password forms. They validate in the browser first, then post
// JSON to /api/account/<action> (see that route for what the backend still has to provide).

type Errors = Record<string, string>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function useAccountForm(action: 'login' | 'register' | 'reset', check: (data: Record<string, string>) => Errors) {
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
    const data = Object.fromEntries([...new FormData(e.currentTarget).entries()].map(([k, v]) => [k, String(v)]));
    const errs = check(data);
    setErrors(errs);
    setNotice('');
    if (Object.keys(errs).length) return focusFirst(errs);
    setBusy(true);
    try {
      const res = await fetch(`/api/account/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      const out = (await res.json()) as { ok: boolean; notReady?: boolean; errors?: Errors };
      if (out.ok) return; // TODO(backend): redirect to the account page once sessions exist
      if (out.notReady) setNotice(out.errors?.form ?? '');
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
    if (!d.firstName?.trim()) errs.firstName = 'Enter your first name.';
    if (!d.lastName?.trim()) errs.lastName = 'Enter your last name.';
    checkEmail(d, errs);
    if ((d.password ?? '').length < 8) errs.password = 'Use at least 8 characters for your password.';
    return errs;
  });
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      <div className="ml-acct__row">
        <Field name="firstName" label="First name" autoComplete="given-name" error={errors.firstName} />
        <Field name="lastName" label="Last name" autoComplete="family-name" error={errors.lastName} />
      </div>
      <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      <Field name="phone" label="Phone" type="tel" autoComplete="tel" optional />
      <Field name="company" label="Company or organisation" autoComplete="organization" optional hint="For team and business orders." />
      <Field name="password" label="Password" type="password" autoComplete="new-password" error={errors.password} hint="At least 8 characters." />
      <label className="ml-acct__check">
        <input type="checkbox" name="marketing" value="yes" />
        <span>Email me about new stock and sales</span>
      </label>
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Creating account…' : 'Create account'}
      </button>
    </form>
  );
}

export function ResetForm() {
  const { errors, busy, notice, formRef, onSubmit } = useAccountForm('reset', (d) => {
    const errs: Errors = {};
    checkEmail(d, errs);
    return errs;
  });
  return (
    <form ref={formRef} className="ml-acct__form" onSubmit={onSubmit} noValidate>
      <FormMessages errors={errors} notice={notice} />
      <Field name="email" label="Email" type="email" autoComplete="email" error={errors.email} />
      <button type="submit" className="ml-acct__submit" disabled={busy}>
        {busy ? 'Sending…' : 'Send reset link'}
      </button>
    </form>
  );
}
