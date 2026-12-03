import { redirect } from 'next/navigation';
import { RegisterForm } from '@/components/account/AccountForms.client';
import { getCustomerSession } from '@/lib/auth/customer';

export const metadata = { title: 'Apply for a business account', robots: { index: false } };

// Business account application (Han, 1 Dec 2026): its own page; staff approve it in the back office.
// A signed-in individual can apply too (with a different email); a business user already has one.
export default async function BusinessRegisterPage() {
  const s = await getCustomerSession();
  if (s?.company) redirect('/account');
  return (
    <div className="ml-acct ml-acct--split">
      <div className="ml-acct__split ml-acct__split--solo ml-acct__split--biz">
        <section className="ml-acct__splitform" aria-labelledby="biz-reg-h">
          <h1 id="biz-reg-h" className="ml-acct__title">Apply for a business account</h1>
          {/* No "team orders": company users were removed (QA loop 2026-12-03, W4-21) */}
          <p className="ml-acct__sub">
            For companies, schools, government offices and resellers. Business prices and invoices. We check each application, usually within one working day.
          </p>
          <RegisterForm />
          <p className="ml-acct__small ml-acct__links">
            {s ? (
              <>Shopping for yourself? <a href="/account/register">Create a personal account</a>.</>
            ) : (
              <>
                <a href="/account/login">Sign in</a> if you already have an account, or <a href="/account/register">create a personal account</a> if you’re shopping for yourself.
              </>
            )}
          </p>
        </section>
      </div>
    </div>
  );
}
