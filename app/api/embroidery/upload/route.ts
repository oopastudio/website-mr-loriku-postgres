import { NextResponse } from 'next/server';
import { tooMany } from '../../quote/_store';
import { LOGO_MAX_BYTES, saveLogo } from '../_logos';

// Logo upload for the embroidery order flow: a multipart POST (field "logo") that stores the file and returns
// its path, which travels with the cart lines and becomes the job's artwork at checkout.
export async function POST(req: Request) {
  if (tooMany(req, 'embroidery-logo', 20)) return NextResponse.json({ ok: false, error: 'Too many uploads at once. Wait a few minutes and try again.' }, { status: 429 });
  // A body over the limit is refused before it is read, so it gets the size message rather than "No file
  // received." (QA loop 2026-12-03, W4-13); the form's own fields add a little, hence the 64 KB allowance
  const TOO_BIG = 'That file is over 15 MB. Choose a smaller one, or send it to us later.';
  if (Number(req.headers.get('content-length')) > LOGO_MAX_BYTES + 64 * 1024) return NextResponse.json({ ok: false, error: TOO_BIG }, { status: 413 });
  let file: File | null = null;
  try {
    const value = (await req.formData()).get('logo');
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file) return NextResponse.json({ ok: false, error: 'No file received.' }, { status: 422 });
  if (file.size > LOGO_MAX_BYTES) return NextResponse.json({ ok: false, error: TOO_BIG }, { status: 422 });
  const url = await saveLogo(file);
  if (!url) return NextResponse.json({ ok: false, error: 'Upload a PNG, JPG or PDF. For other files, choose "I’ll send it later".' }, { status: 422 });
  return NextResponse.json({ ok: true, url });
}
