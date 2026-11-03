import { staffTr } from '@/lib/i18n/server';
import { FlashMessage } from './FlashMessage';

/** The ?ok= / ?error= message an action redirects back with, in the reader's language. */
export async function Flash({ ok, error }: { ok?: string; error?: string }) {
  const tr = await staffTr();
  if (error) return <FlashMessage tone="bad" text={error === 'not_allowed' ? tr('Your role doesn’t allow that.') : tr.msg(error)} />;
  if (ok) return <FlashMessage tone="ok" text={tr.msg(ok)} />;
  return null;
}

export type FlashParams = Promise<{ ok?: string; error?: string }>;
