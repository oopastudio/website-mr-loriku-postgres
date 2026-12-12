import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { readLogo } from '@/app/api/embroidery/_logos';

// A logo a customer uploaded with an embroidery order. Staff who can see customisation jobs only.
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return new Response('Your role can’t see customisation jobs', { status: 403 });
  const name = (await params).name;
  const logo = await readLogo(name);
  if (!logo) return new Response('Not found', { status: 404 });
  // (Han, 11 Dec 2026) the order's name for the file (ORD-…-L1-left-chest-8cm.png), when the link carries one and it
  // is plain letters, numbers and dashes with the stored file's extension
  const as = new URL(req.url).searchParams.get('as') ?? '';
  const ext = name.split('.').pop();
  const fileName = /^[A-Za-z0-9][A-Za-z0-9+-]{0,150}\.[a-z]{3,4}$/.test(as) && as.endsWith(`.${ext}`) ? as : name;
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      'Content-Type': logo.type,
      'Content-Disposition': `inline; filename="${fileName}"`,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
    },
  });
}
