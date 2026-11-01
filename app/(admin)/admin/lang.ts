import 'server-only';
import { cookies } from 'next/headers';
import { DEFAULT_LANG, isLang, type Lang } from '@/lib/i18n';

/** Before sign-in: the language chosen on the sign-in screen, else Tetun. After sign-in: the staff member's own. */
export async function loginLang(): Promise<Lang> {
  const c = (await cookies()).get('ml_lang')?.value;
  return isLang(c) ? c : DEFAULT_LANG;
}
