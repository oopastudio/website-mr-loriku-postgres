import { and, eq, isNull } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { readLogo } from '@/app/api/embroidery/_logos';
import { customerLogos } from '@/modules/portal/schema';
import { tillFromRequest } from '../../auth';

// A saved logo's picture for the till's embroidery window (Han, 9 Dec 2026). Registered tills only.
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await tillFromRequest(req);
  if (ctx instanceof Response) return ctx;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return new Response('Not found', { status: 404 });
  const [row] = await withOrg((tx) => tx.select({ file: customerLogos.file }).from(customerLogos)
    .where(and(eq(customerLogos.id, id), eq(customerLogos.organisationId, ctx.organisationId), isNull(customerLogos.removedAt))).limit(1), ctx.organisationId);
  const logo = row ? await readLogo(row.file) : null;
  if (!logo) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(logo.bytes), { headers: { 'Content-Type': logo.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
}
