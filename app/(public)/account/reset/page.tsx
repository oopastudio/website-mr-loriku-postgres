import { ResetForm } from '@/components/account/AccountForms.client';

export const metadata = { title: 'Reset your password', robots: { index: false } };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <div className="ml-acct">
      <div className="ml-acct__wrap">
        <section className="ml-acct__panel" aria-labelledby="reset-h">
          <h1 id="reset-h" className="ml-acct__title">{token ? 'Choose a new password' : 'Reset your password'}</h1>
          <p className="ml-acct__sub">{token ? 'Signing in again on every device afterwards.' : 'Enter the email of your business account and we’ll send you a link to set a new password.'}</p>
          <ResetForm token={token} />
          <p className="ml-acct__small"><a href="/account/login">Back to sign in</a></p>
        </section>
      </div>
    </div>
  );
}
