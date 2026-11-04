import { NextResponse } from 'next/server';

// Photo upload for "items we don't stock" in the quote builder. The Shopify theme stored the file
// as a line-item property on an unlisted "Quote photo" product; here it is a plain multipart POST
// (field "photo") that returns the file's URL for the quote email.
const MAX_BYTES = 10 * 1024 * 1024;

export async function POST(req: Request) {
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

  // TODO(backend): store the file (object storage / CDN) and return its public URL. Until then the
  // URL is a placeholder that names the file, so the quote text still says a photo was attached.
  const safeName = file.name.replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'photo';
  const url = `pending-upload://${crypto.randomUUID()}/${safeName}`;
  return NextResponse.json({ ok: true, url });
}
