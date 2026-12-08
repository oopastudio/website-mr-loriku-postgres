import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { readPhoto } from '@/app/api/quote/_store';

// A photo a customer attached to a quote request from the website (29 Nov test, M1). Staff with quotes only.
export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return new Response('Your role can’t see quotes', { status: 403 });
  const photo = await readPhoto((await params).name);
  if (!photo) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(photo.bytes), { headers: { 'Content-Type': photo.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
}
