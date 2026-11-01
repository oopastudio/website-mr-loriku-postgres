import { ResetForm } from '@/components/account/AccountForms.client';

export const metadata = { title: 'Reset your password', robots: { index: false } };

export default function ResetPage() {
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap">
        <section className="ml-acct__panel" aria-labelledby="reset-h">
          <h1 id="reset-h" className="ml-acct__title">
            Reset your password
          </h1>
          <p className="ml-acct__sub">Enter the email you signed up with and we&apos;ll send you a link to set a new password.</p>
          <ResetForm />
          <p className="ml-acct__small">
            <a href="/account/login">Back to log in</a>
          </p>
        </section>
      </div>
    </div>
  );
}
