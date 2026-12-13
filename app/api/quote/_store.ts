import 'server-only';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { requestIp } from '@/lib/client-ip';

// Photos customers attach to a quote request (29 Nov test, M1). There is no object storage yet, so they are
// kept on the server's disk outside public/ (QUOTE_PHOTO_DIR, default storage/quote-photos) and shown to
// staff only, at /admin/quotes/photo/<name>. The file type is taken from its first bytes, not the browser.

const DIR = process.env.QUOTE_PHOTO_DIR || join(process.cwd(), 'storage', 'quote-photos');
const NAME = /^[0-9a-f-]{36}\.(jpg|png|webp|gif|heic)$/;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic' } as const;
export const PHOTO_PATH = '/staff/quotes/photo/';

function kind(b: Uint8Array): keyof typeof TYPES | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 4) === 'GIF8') return 'gif';
  if (ascii(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(ascii(8, 12))) return 'heic';
  return null;
}

/** Saves the photo; returns its staff-only path, or null when the bytes aren't an image we accept. */
export async function savePhoto(file: File): Promise<string | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = kind(bytes);
  if (!ext) return null;
  const name = `${randomUUID()}.${ext}`;
  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, name), bytes, { flag: 'wx' });
  return `${PHOTO_PATH}${name}`;
}

/** A photo by name, for the staff route. */
export async function readPhoto(name: string): Promise<{ bytes: Buffer; type: string } | null> {
  const m = NAME.exec(name);
  if (!m) return null;
  try {
    return { bytes: await readFile(join(DIR, name)), type: TYPES[m[1] as keyof typeof TYPES] };
  } catch {
    return null;
  }
}

/** Whether a value the browser sent back is one of our photo paths. */
export const isPhotoPath = (v: string) => v.startsWith(PHOTO_PATH) && NAME.test(v.slice(PHOTO_PATH.length));

// A small per-address limit on requests and uploads (in memory, per server process).
const hits = new Map<string, number[]>();
export function tooMany(req: Request, bucket: string, max: number, windowMs = 10 * 60_000) {
  const ip = requestIp(req) || 'unknown'; // never the client-set leftmost X-Forwarded-For hop (finding 7)
  const key = `${bucket}:${ip}`;
  const now = Date.now();
  // Site-wide backstop (20x the per-address limit) that holds even if the proxy doesn't pass the real address
  const all = (hits.get(`${bucket}:*`) ?? []).filter((t) => now - t < windowMs);
  if (all.length >= max * 20) { hits.set(`${bucket}:*`, all); return true; }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { hits.set(key, recent); return true; }
  recent.push(now);
  hits.set(key, recent);
  all.push(now);
  hits.set(`${bucket}:*`, all);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return false;
}
