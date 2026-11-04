import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { getStaffSession } from '@/lib/auth/staff';
import { isLang, translator } from '@/lib/i18n';
import { trFor } from '@/lib/i18n/tr';
import { cookies } from 'next/headers';
import { startEnrollment } from '@/modules/identity/service';
import { signOutAction, twoFactorAction } from '../auth-actions';
import { loginLang } from '../lang';
import { AuthCard } from '../AuthCard';

export const metadata: Metadata = { title: 'Two-factor' };

export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await getStaffSession();
  if (!s) redirect('/admin/login');
  if (s.twoFactorPassed) redirect('/admin');
  const { error } = await searchParams;
  // A language picked on these screens wins; otherwise the staff member's own
  const lang = (await cookies()).has('ml_lang') ? await loginLang() : isLang(s.staff.language) ? s.staff.language : await loginLang();
  const t = translator(lang);
  const tr = trFor(lang);

  const enrolling = !s.staff.totpEnabledAt;
  const enrol = enrolling ? await startEnrollment(s) : null;
  const qr = enrol ? await QRCode.toDataURL(enrol.uri, { margin: 1, width: 400 }) : null;

  return (
    <AuthCard lang={lang} back="/admin/two-factor">
      <h1>{enrolling ? t('auth.enroll_title') : t('auth.verify_title')}</h1>
      <p className="adm-muted">{enrolling ? t('auth.enroll_help') : t('auth.verify_help')}</p>
      {qr && (
        <div className="adm-qr-box">
          <img className="adm-qr" src={qr} alt={tr('QR code for your authenticator app')} />
          <p className="adm-secret">{enrol!.secret.replace(/(.{4})/g, '$1 ').trim()}</p>
        </div>
      )}
      {error === 'invalid' && <p className="adm-msg bad">{t('auth.code_invalid')}</p>}
      <form className="adm-form" action={twoFactorAction}>
        <label>
          {t('auth.code')}
          <input className="adm-code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} placeholder="000000" required autoFocus />
        </label>
        <button className="adm-btn adm-btn-lg">{t('auth.verify')}</button>
      </form>
      <form action={signOutAction} className="adm-auth-alt">
        <button>{t('auth.use_other_account')}</button>
      </form>
    </AuthCard>
  );
}
