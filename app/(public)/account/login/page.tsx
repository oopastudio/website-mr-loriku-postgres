import { LoginForm } from '@/components/account/AccountForms.client';

export const metadata = { title: 'Log in', robots: { index: false } };

export default function LoginPage() {
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap ml-acct__wrap--split">
        <section className="ml-acct__panel" aria-labelledby="login-h">
          <h1 id="login-h" className="ml-acct__title">
            Log in
          </h1>
          <p className="ml-acct__sub">Welcome back. Sign in with your email and password.</p>
          <LoginForm />
        </section>
        <section className="ml-acct__panel ml-acct__panel--tint" aria-labelledby="new-h">
          <h2 id="new-h" className="ml-acct__title">
            New to Mr. Loriku?
          </h2>
          <p className="ml-acct__sub">Create an account to:</p>
          <ul className="ml-acct__perks">
            <li>Check out faster next time</li>
            <li>See your orders and quotes in one place</li>
            <li>Keep your favorites on every device</li>
            <li>Order for your whole team under one login</li>
          </ul>
          <a className="ml-acct__submit ml-acct__submit--outline" href="/account/register">
            Create an account
          </a>
          <p className="ml-acct__small">
            Just browsing? You can shop and <a href="/pages/request-for-quote">request a quote</a> without an account.
          </p>
        </section>
      </div>
    </div>
  );
}
