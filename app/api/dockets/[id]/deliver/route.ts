import { NextResponse } from 'next/server';
import { getStaffSession } from '@/lib/auth/staff';
import { PermissionDenied } from '@/lib/permissions';
import { FulfilmentError, recordDelivery, type DeliveryRecord } from '@/modules/orders/fulfilment';
import { jsonBody } from '@/lib/strip-nul';

// Proof of delivery from the driver's phone. The signing page keeps records in a queue on the device
// and posts them here when there is signal; each carries its own clientId, so a resend is harmless.

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getStaffSession();
  if (!s || !s.twoFactorPassed) return NextResponse.json({ ok: false, error: 'Sign in again to send deliveries.' }, { status: 401 });
  const id = Number((await params).id);
  let body: DeliveryRecord;
  try {
    body = (await jsonBody(req)) as DeliveryRecord;
  } catch {
    return NextResponse.json({ ok: false, error: 'Not JSON.' }, { status: 400 });
  }
  if (!Number.isSafeInteger(id) || typeof body?.clientId !== 'string' || typeof body.signature !== 'string' || typeof body.receivedByName !== 'string') return NextResponse.json({ ok: false, error: 'Incomplete delivery record.' }, { status: 400 });
  if (body.signature.length > 400_000 || (body.photos ?? []).join('').length > 6_000_000) return NextResponse.json({ ok: false, error: 'The signature or photos are too large.' }, { status: 413 });
  try {
    await recordDelivery(s.actor, id, body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof PermissionDenied) return NextResponse.json({ ok: false, error: e.message }, { status: 403 });
    // A business error will not fix itself on retry: the device drops it from the queue and shows it
    if (e instanceof FulfilmentError) return NextResponse.json({ ok: false, error: e.message, final: true }, { status: 422 });
    throw e;
  }
}
