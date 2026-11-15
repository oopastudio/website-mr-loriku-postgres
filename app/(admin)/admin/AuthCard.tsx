import { LANGS, translator, type Lang } from '@/lib/i18n';
import { trFor } from '@/lib/i18n/tr';
import { setLoginLanguage } from './auth-actions';

// Each language is named in itself, so it can be found whichever is showing
const LANG_LABEL: Record<Lang, string> = { tet: 'Tetun', en: 'English' };

/** The frame shared by the sign-in and two-factor screens: logo band, content, language switch. */
export function AuthCard({ lang, back, children }: { lang: Lang; back: string; children: React.ReactNode }) {
  const t = translator(lang);
  const tr = trFor(lang);
  return (
    <main className="adm-auth">
      <div className="adm-auth-card">
        <div className="adm-auth-logo">
          <img src="/assets/ml-logo-wide-dark.png" alt="Mr. Loriku" width={1200} height={305} />
        </div>
        <div className="adm-auth-body">{children}</div>
        <form action={setLoginLanguage} className="adm-auth-foot">
          <input type="hidden" name="back" value={back} />
          <div className="adm-lang" role="group" aria-label={tr('Language')}>
            {LANGS.map((l) => (
              <button key={l} name="lang" value={l} aria-pressed={l === lang}>
                {LANG_LABEL[l]}
              </button>
            ))}
          </div>
          <a href="/">{t('auth.back_to_site')}</a>
        </form>
      </div>
      <p className="adm-auth-note">{t('auth.staff_only')}</p>
    </main>
  );
}
