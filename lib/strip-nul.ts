// The NUL character (U+0000) is never real input. Postgres refuses it in text ("invalid byte sequence", 22021), so a
// form or search containing it failed with a server error (Postgres test, 14 Dec 2026). It is removed on the way in.

const NUL = /\u0000/g;

/** The value with every NUL removed from its strings, keys included, at any depth. */
export function stripNul<T>(value: T): T {
  if (typeof value === 'string') return value.replace(NUL, '') as T;
  if (Array.isArray(value)) return value.map(stripNul) as T;
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k.replace(NUL, '')] = stripNul(v);
    return out as T;
  }
  return value;
}

/** req.json() without NULs; throws on a body that isn't JSON, as req.json() does. */
export async function jsonBody(req: Request): Promise<unknown> {
  return stripNul(await req.json());
}

/** A URL search string with NULs removed, or null when it had none. */
export function searchWithoutNul(search: string): string | null {
  if (!/%00/i.test(search)) return null;
  const params = new URLSearchParams(search);
  const clean = new URLSearchParams();
  for (const [k, v] of params) clean.append(k.replace(NUL, ''), v.replace(NUL, ''));
  return clean.toString();
}
