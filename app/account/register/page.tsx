import { RegisterForm } from '@/components/account/AccountForms.client';

export const metadata = { title: 'Create account', robots: { index: false } };

export default function RegisterPage() {
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap">
        <section className="ml-acct__panel" aria-labelledby="reg-h">
          <h1 id="reg-h" className="ml-acct__title">
            Create an account
          </h1>
          <p className="ml-acct__sub">
            Already have one? <a href="/account/login">Log in</a>
          </p>
          <RegisterForm />
        </section>
      </div>
    </div>
  );
}
