import { NextResponse } from 'next/server';
import { tooMany } from '../../quote/_store';
import { LOGO_MAX_BYTES, saveLogo } from '../_logos';

// Logo upload for the embroidery order flow: a multipart POST (field "logo") that stores the file and returns
// its path, which travels with the cart lines and becomes the job's artwork at checkout.
export async function POST(req: Request) {
  if (tooMany(req, 'embroidery-logo', 20)) return NextResponse.json({ ok: false, error: 'Too many uploads at once. Wait a few minutes and try again.' }, { status: 429 });
  let file: File | null = null;
  try {
    const value = (await req.formData()).get('logo');
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file) return NextResponse.json({ ok: false, error: 'No file received.' }, { status: 422 });
  if (file.size > LOGO_MAX_BYTES) return NextResponse.json({ ok: false, error: 'That file is over 15 MB. Choose a smaller one, or send it to us later.' }, { status: 422 });
  const url = await saveLogo(file);
  if (!url) return NextResponse.json({ ok: false, error: 'Upload a PNG, JPG or PDF. For other files, choose "I’ll send it later".' }, { status: 422 });
  return NextResponse.json({ ok: true, url });
}
