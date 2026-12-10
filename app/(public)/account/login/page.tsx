import Image from 'next/image';
import { redirect } from 'next/navigation';
import { SignInForm } from '@/components/account/AccountForms.client';
import { getCustomerSession } from '@/lib/auth/customer';

export const metadata = { title: 'Sign in', robots: { index: false } };

// Same split layout as Create an account (Han, 1 Dec 2026): form left, photo right, photo hidden on phones.
export default async function LoginPage() {
  if (await getCustomerSession()) redirect('/account');
  return (
    <div className="ml-acct ml-acct--split">
      <div className="ml-acct__split ml-acct__split--left">
        <section className="ml-acct__splitform" aria-labelledby="signin-h">
          <h1 id="signin-h" className="ml-acct__title">Welcome back</h1>
          <p className="ml-acct__sub">Sign in to your personal or business account.</p>
          <SignInForm />
          <p className="ml-acct__small ml-acct__center">
            New here? <a href="/account/register">Create a personal account</a> or <a href="/account/register/business">apply for a business account</a>.
          </p>
          {/* (Han, 3 Dec 2026: recover a quote link by email) */}
          <p className="ml-acct__small ml-acct__center">Lost the email with your quote? <a href="/quote/find">Find my quote</a>.</p>
        </section>
        <div className="ml-acct__photo">
          <Image src="/assets/ml-newsletter-supervisor-square.jpg" alt="" fill sizes="(max-width: 899px) 0px, 560px" priority />
        </div>
      </div>
    </div>
  );
}
