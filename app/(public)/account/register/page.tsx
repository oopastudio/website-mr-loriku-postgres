import { redirect } from 'next/navigation';
import { PersonalRegisterForm } from '@/components/account/AccountForms.client';
import { getCustomerSession } from '@/lib/auth/customer';

export const metadata = { title: 'Create an account', robots: { index: false } };

// Personal account (Han, 1 Dec 2026): name and email, then the emailed code. Business accounts apply on their own
// page, /account/register/business, so the two sign-ups never mix (security and less confusion); old
// ?type=business links go there.
export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const sp = await searchParams;
  if (sp.type === 'business' || sp.type === 'reseller') redirect('/account/register/business');
  if (await getCustomerSession()) redirect('/account');
  return (
    <div className="ml-acct ml-acct--split">
      <div className="ml-acct__split ml-acct__split--solo ml-acct__split--biz">
        <section className="ml-acct__splitform" aria-labelledby="reg-h">
          <h1 id="reg-h" className="ml-acct__title">Create an account</h1>
          <p className="ml-acct__sub">Track your orders and save favorites. You can start shopping straight away.</p>
          <PersonalRegisterForm />
          <p className="ml-acct__small ml-acct__links">
            <a href="/account/login">Sign in</a> if you already have an account, or <a href="/account/register/business">apply for a business account</a> if you’re buying for an organisation.
          </p>
        </section>
      </div>
    </div>
  );
}
