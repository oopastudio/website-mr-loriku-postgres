import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getStaffSession } from '@/lib/auth/staff';
import { loginLang } from '../lang';
import { translator } from '@/lib/i18n';
import { setLoginLanguage, signInAction } from '../auth-actions';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await getStaffSession();
  if (s?.twoFactorPassed) redirect('/admin');
  const { error } = await searchParams;
  const lang = await loginLang();
  const t = translator(lang);
  return (
    <div className="adm-auth">
      <div className="adm-card">
        <div className="adm-between">
          <div className="adm-brand">Mr. Loriku <span>back office</span></div>
          <form action={setLoginLanguage}>
            <input type="hidden" name="lang" value={lang === 'tet' ? 'en' : 'tet'} />
            <input type="hidden" name="back" value="/admin/login" />
            <button className="adm-btn ghost small">{t('lang.switch')}</button>
          </form>
        </div>
        <h1>{t('auth.sign_in')}</h1>
        {error === 'invalid' && <p className="adm-msg bad">{t('auth.invalid')}</p>}
        {error === 'locked' && <p className="adm-msg bad">{t('auth.locked')}</p>}
        <form className="adm-form" action={signInAction}>
          <label>
            {t('auth.email')}
            <input name="email" type="email" autoComplete="username" required autoFocus />
          </label>
          <label>
            {t('auth.password')}
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button className="adm-btn">{t('auth.sign_in')}</button>
        </form>
      </div>
    </div>
  );
}
