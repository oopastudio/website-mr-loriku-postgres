// Page text in the staff member's language: tr('Save changes'). See tr-core.ts for how it works and
// lib/i18n/tet/README.md for the house terms. This file uses every dictionary, so it is for the server.
import { DEFAULT_LANG, isLang, type Lang } from './index';
import { TET } from './tet';
import { makeTrFrom, type Tr } from './tr-core';

export type { Tr };
export const makeTr = (lang: Lang) => makeTrFrom(lang, TET);

/** For a staff member's stored language (Tetun unless they chose English). */
export const trFor = (language?: string | null) => makeTr(isLang(language) ? language : DEFAULT_LANG);
