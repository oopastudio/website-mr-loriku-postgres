import { and, eq } from 'drizzle-orm';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { paymentPhotos } from '@/modules/sales/schema';

// The slip or wallet-screen photo the cashier took with a transfer or wallet payment (Han, 9 Dec 2026).
// Staff who see payments only: the bank matcher and those who see an order's money.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireStaff();
  if (!['bank.match', 'sale.create', 'order.manage', 'credit.manage', 'invoice.create'].some((p) => can(s.actor, p as Parameters<typeof can>[1]))) return new Response('Your role can’t see payments', { status: 403 });
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) return new Response('Not found', { status: 404 });
  const orgId = s.actor.organisationId;
  const [row] = await withOrg((tx) => tx.select({ photo: paymentPhotos.photo }).from(paymentPhotos)
    .where(and(eq(paymentPhotos.organisationId, orgId), eq(paymentPhotos.paymentId, id))).limit(1), orgId);
  const m = row?.photo.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(Buffer.from(m[1], 'base64')), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } });
}
