/** The ?ok= / ?error= message an action redirects back with. */
export function Flash({ ok, error }: { ok?: string; error?: string }) {
  if (error) return <p className="adm-msg bad">{error === 'not_allowed' ? 'Your role doesn’t allow that.' : error}</p>;
  if (ok) return <p className="adm-msg ok">{ok}</p>;
  return null;
}

export type FlashParams = Promise<{ ok?: string; error?: string }>;
