import { redirect } from 'next/navigation';
import { LoginForm, PhoneSignInForm } from '@/components/account/AccountForms.client';
import { getCustomerSession } from '@/lib/auth/customer';

export const metadata = { title: 'Sign in', robots: { index: false } };

export default async function LoginPage() {
  if (await getCustomerSession()) redirect('/account');
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap ml-acct__wrap--split">
        <section className="ml-acct__panel" aria-labelledby="phone-h">
          <h1 id="phone-h" className="ml-acct__title">Sign in with your phone</h1>
          <p className="ml-acct__sub">For your own orders and your school&apos;s uniform shop. No password: we send a code on WhatsApp.</p>
          <PhoneSignInForm />
        </section>
        <section className="ml-acct__panel ml-acct__panel--tint" aria-labelledby="biz-h">
          <h2 id="biz-h" className="ml-acct__title">Business account</h2>
          <p className="ml-acct__sub">For companies, resellers and government offices: your prices, payment terms and team orders.</p>
          <LoginForm />
          <p className="ml-acct__small">
            No business account yet? <a href="/account/register">Apply for one</a>.
          </p>
        </section>
      </div>
    </div>
  );
}
