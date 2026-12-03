import { NextResponse } from 'next/server';
import { tooMany } from '../../quote/_store';
import { LOGO_MAX_BYTES, saveLogo } from '../_logos';
import { PNG_ONLY, isPng } from '@/lib/embroidery-shared';

// Logo upload for the embroidery order flow: a multipart POST (field "logo") that stores the file and returns
// its path, which travels with the cart lines and becomes the job's artwork at checkout.
export async function POST(req: Request) {
  if (tooMany(req, 'embroidery-logo', 20)) return NextResponse.json({ ok: false, error: 'Too many uploads at once. Wait a few minutes and try again.' }, { status: 429 });
  // A body over the limit is refused before it is read, so it gets the size message rather than "No file
  // received." (QA loop 2026-12-03, W4-13); the form's own fields add a little, hence the 64 KB allowance
  const TOO_BIG = 'That file is over 15 MB. Choose a smaller one, or send it to us later.';
  const LIMIT = LOGO_MAX_BYTES + 64 * 1024;
  if (Number(req.headers.get('content-length')) > LIMIT) return NextResponse.json({ ok: false, error: TOO_BIG }, { status: 413 });
  // A chunked body has no length: count the bytes while reading and stop at the limit, instead of reading
  // the whole of it first (QA loop 2026-12-03, W5-15)
  const body = await readUpTo(req, LIMIT);
  if (body === 'too_big') return NextResponse.json({ ok: false, error: TOO_BIG }, { status: 413 });
  let file: File | null = null;
  try {
    const value = (await new Response(body, { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData()).get('logo');
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file) return NextResponse.json({ ok: false, error: 'No file received.' }, { status: 422 });
  if (file.size > LOGO_MAX_BYTES) return NextResponse.json({ ok: false, error: TOO_BIG }, { status: 422 });
  // (Han, 3 Dec 2026: PNG only.) The file's first bytes, not its name or the browser's type; this route only
  // takes embroidery logos (quote photos and the studio have their own)
  if (!isPng(new Uint8Array(await file.slice(0, 8).arrayBuffer()))) return NextResponse.json({ ok: false, error: PNG_ONLY }, { status: 422 });
  const url = await saveLogo(file);
  if (!url) return NextResponse.json({ ok: false, error: PNG_ONLY }, { status: 422 });
  return NextResponse.json({ ok: true, url });
}

/** The request body, read until `limit` bytes; 'too_big' (and the rest unread) past it (W5-15). */
async function readUpTo(req: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | 'too_big'> {
  if (!req.body) return new Uint8Array();
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => {});
      return 'too_big';
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}
