import { FlashMessage } from './FlashMessage';

/** The ?ok= / ?error= message an action redirects back with. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (error) return <FlashMessage tone="bad" text={error === 'not_allowed' ? 'Your role doesn’t allow that.' : error} />;
  if (ok) return <FlashMessage tone="ok" text={ok} />;
  return null;
}

export type FlashParams = Promise<{ ok?: string; error?: string }>;
