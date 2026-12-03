import 'server-only';
import { cookies } from 'next/headers';
import { isLang, type Lang } from './index';
import { TET } from './tet';
import { portal } from './tet/portal';
import { makeTrFrom, type Tr } from './tr-core';

// The customer portal's language (29 Nov round 2, R2-L7): /account, /checkout, /quote, /proof and the order
// page. English for every account, like the rest of the public site; a customer can switch to Tetun with
// the language link (cookie ml_lang).

export const PORTAL_LANG_COOKIE = 'ml_lang';
const DICT: Record<string, string> = { ...TET, ...portal };

export async function portalLang(recordLang?: string | null): Promise<Lang> {
  const chosen = (await cookies()).get(PORTAL_LANG_COOKIE)?.value;
  if (isLang(chosen)) return chosen;
  void recordLang; // English for everyone unless they pick Tetun with the language link (Han, 30 Nov)
  return 'en';
}

/** The translator for portal pages; tr.msg() also translates the services' finished messages. */
export const portalTr = (lang: Lang): Tr => makeTrFrom(lang, DICT);

/** The language of a signed-in customer: the company's for company users, else the account's. */
export const sessionLang = (s: { account: { language: string }; company?: { language: string } | null; companyUser?: unknown } | null) =>
  s ? (s.companyUser && s.company ? s.company.language : s.account.language) : null;
