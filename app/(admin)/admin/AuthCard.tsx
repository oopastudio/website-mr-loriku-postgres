import { translator, type Lang } from '@/lib/i18n';

/** The frame shared by the sign-in and two-factor screens: logo band, content, link back to the site. English only, no language switch (Han, 4 Dec 2026). */
export function AuthCard({ lang, children }: { lang: Lang; back?: string; children: React.ReactNode }) {
  const t = translator(lang);
  return (
    <main className="adm-auth">
      <div className="adm-auth-card">
        <div className="adm-auth-logo">
          <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" width={1200} height={305} />
        </div>
        <div className="adm-auth-body">{children}</div>
        <div className="adm-auth-foot">
          <a href="/">{t('auth.back_to_site')}</a>
        </div>
      </div>
      <p className="adm-auth-note">{t('auth.staff_only')}</p>
    </main>
  );
}
