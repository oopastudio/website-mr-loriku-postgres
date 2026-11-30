import { NextResponse } from 'next/server';
import { savePhoto, tooMany } from '../_store';

// Photo upload for "items we don't stock" in the quote builder: a multipart POST (field "photo") that stores
// the file and returns its path for the quote request (29 Nov test, M1: it used to return a placeholder).
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(req: Request) {
  if (tooMany(req, 'quote-photo', 20)) return NextResponse.json({ ok: false, errors: ['Too many photos at once. Wait a few minutes and try again.'] }, { status: 429 });
  let file: File | null = null;
  try {
    const form = await req.formData();
    const value = form.get('photo');
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file) return NextResponse.json({ ok: false, errors: ['No photo received.'] }, { status: 422 });
  if (!file.type.startsWith('image/')) return NextResponse.json({ ok: false, errors: ['Choose an image file, such as a JPG or PNG.'] }, { status: 422 });
  if (file.size > MAX_BYTES) return NextResponse.json({ ok: false, errors: ['That photo is over 10 MB. Choose a smaller one.'] }, { status: 422 });
  const url = await savePhoto(file);
  if (!url) return NextResponse.json({ ok: false, errors: ['Choose an image file, such as a JPG or PNG.'] }, { status: 422 });
  return NextResponse.json({ ok: true, url });
}
