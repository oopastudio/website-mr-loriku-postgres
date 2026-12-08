import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getStaffSession } from '@/lib/auth/staff';
import { translator } from '@/lib/i18n';
import { AuthCard } from '../AuthCard';
import { PasswordInput } from '../PasswordInput';
import { loginLang } from '../lang';
import { signInAction } from '../auth-actions';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await getStaffSession();
  if (s?.twoFactorPassed) redirect('/staff');
  const { error } = await searchParams;
  const lang = await loginLang();
  const t = translator(lang);
  return (
    <AuthCard lang={lang} back="/staff/login">
      <h1>{t('auth.sign_in')}</h1>
      <p className="adm-muted">{t('auth.sign_in_help')}</p>
      {error === 'invalid' && <p className="adm-msg bad">{t('auth.invalid')}</p>}
      {error === 'locked' && <p className="adm-msg bad">{t('auth.locked')}</p>}
      <form className="adm-form" action={signInAction}>
        <label>
          {t('auth.email')}
          <input name="email" type="email" autoComplete="username" required autoFocus />
        </label>
        <label>
          {t('auth.password')}
          <PasswordInput showLabel={t('auth.show')} hideLabel={t('auth.hide')} />
        </label>
        <button className="adm-btn adm-btn-lg">{t('auth.sign_in')}</button>
      </form>
    </AuthCard>
  );
}
