import type { Lang } from '@/lib/i18n';

/** "Tetun" / "English" link for the portal pages (29 Nov round 2, R2-L7). */
export function LangSwitch({ lang, back }: { lang: Lang; back: string }) {
  const to = lang === 'tet' ? 'en' : 'tet';
  return (
    <a className="ml-portal__btn" href={`/api/account/lang?${new URLSearchParams({ to, back })}`} hrefLang={to} lang={to}>
      {to === 'tet' ? 'Tetun' : 'English'}
    </a>
  );
}
