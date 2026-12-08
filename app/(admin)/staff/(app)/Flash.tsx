import { headers } from 'next/headers';
import { staffTr } from '@/lib/i18n/server';
import { FlashMessage } from './FlashMessage';

/** The ?ok= / ?error= message an action redirects back with, in the reader's language. */
export async function Flash({ ok, error }: { ok?: string; error?: string }) {
  // A link from another site can't put its own words ("Payment approved") on a back-office page: an action's
  // redirect is always same-origin (QA loop 2026-12-03, L1 F-19)
  if ((ok || error) && (await headers()).get('sec-fetch-site') === 'cross-site') return null;
  const tr = await staffTr();
  if (error) return <FlashMessage tone="bad" text={error === 'not_allowed' ? tr('Your role doesn’t allow that.') : tr.msg(error)} />;
  if (ok) return <FlashMessage tone="ok" text={tr.msg(ok)} />;
  return null;
}

export type FlashParams = Promise<{ ok?: string; error?: string }>;
