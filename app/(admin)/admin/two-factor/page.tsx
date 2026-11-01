import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { getStaffSession } from '@/lib/auth/staff';
import { isLang, translator } from '@/lib/i18n';
import { startEnrollment } from '@/modules/identity/service';
import { signOutAction, twoFactorAction } from '../auth-actions';
import { loginLang } from '../lang';

export const metadata: Metadata = { title: 'Two-factor' };

export default async function TwoFactorPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const s = await getStaffSession();
  if (!s) redirect('/admin/login');
  if (s.twoFactorPassed) redirect('/admin');
  const { error } = await searchParams;
  const t = translator(isLang(s.staff.language) ? s.staff.language : await loginLang());

  const enrolling = !s.staff.totpEnabledAt;
  const enrol = enrolling ? await startEnrollment(s) : null;
  const qr = enrol ? await QRCode.toDataURL(enrol.uri, { margin: 1, width: 400 }) : null;

  return (
    <div className="adm-auth">
      <div className="adm-card">
        <div className="adm-brand">Mr. Loriku <span>back office</span></div>
        <h1>{enrolling ? t('auth.enroll_title') : t('auth.verify_title')}</h1>
        <p className="adm-muted">{enrolling ? t('auth.enroll_help') : t('auth.verify_help')}</p>
        {qr && (
          <>
            <img className="adm-qr" src={qr} alt="QR code for your authenticator app" />
            <p className="adm-secret">{enrol!.secret.replace(/(.{4})/g, '$1 ').trim()}</p>
          </>
        )}
        {error === 'invalid' && <p className="adm-msg bad">{t('auth.code_invalid')}</p>}
        <form className="adm-form" action={twoFactorAction}>
          <label>
            {t('auth.code')}
            <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
          </label>
          <button className="adm-btn">{t('auth.verify')}</button>
        </form>
        <form action={signOutAction} style={{ marginTop: 14 }}>
          <button className="adm-btn ghost small">{t('auth.sign_out')}</button>
        </form>
      </div>
    </div>
  );
}
