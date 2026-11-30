import { RegisterForm } from '@/components/account/AccountForms.client';

export const metadata = { title: 'Apply for a business account', robots: { index: false } };

export default function RegisterPage() {
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap">
        <section className="ml-acct__panel" aria-labelledby="reg-h">
          <h1 id="reg-h" className="ml-acct__title">Apply for a business account</h1>
          <p className="ml-acct__sub">
            We check each application, usually within one working day. Shopping for yourself? <a href="/account/login">Sign in with your email</a> instead.
          </p>
          <RegisterForm />
        </section>
      </div>
    </div>
  );
}
