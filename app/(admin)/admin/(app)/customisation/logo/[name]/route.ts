import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { readLogo } from '@/app/api/embroidery/_logos';

// A logo a customer uploaded with an embroidery order. Staff who can see customisation jobs only.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return new Response('Your role can’t see customisation jobs', { status: 403 });
  const name = (await params).name;
  const logo = await readLogo(name);
  if (!logo) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      'Content-Type': logo.type,
      'Content-Disposition': `inline; filename="${name}"`,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:",
    },
  });
}
