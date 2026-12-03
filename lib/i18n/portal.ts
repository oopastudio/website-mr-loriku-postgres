import 'server-only';
import type { Lang } from './index';
import { TET } from './tet';
import { portal } from './tet/portal';
import { makeTrFrom, type Tr } from './tr-core';

// The customer portal's language: /account, /checkout, /quote, /proof and the order page.
// English only for every customer; the Tetun switch is gone (Han, 4 Dec 2026). Staff screens keep Tetun.

const DICT: Record<string, string> = { ...TET, ...portal };

export async function portalLang(recordLang?: string | null): Promise<Lang> {
  void recordLang;
  return 'en';
}

/** The translator for portal pages; tr.msg() also translates the services' finished messages. */
export const portalTr = (lang: Lang): Tr => makeTrFrom(lang, DICT);

/** The language of a signed-in customer: the company's for company users, else the account's. */
export const sessionLang = (s: { account: { language: string }; company?: { language: string } | null; companyUser?: unknown } | null) =>
  s ? (s.companyUser && s.company ? s.company.language : s.account.language) : null;
