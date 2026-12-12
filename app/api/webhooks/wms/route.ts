import { NextResponse } from 'next/server';
import { currentOrgId } from '@/lib/db/client';
import { receiveWebhook } from '@/modules/wms/webhook';

// Webhooks from the Branditall warehouse (WMS-Integrated). The body is read raw, because the signature covers the
// exact bytes; the event is stored and answered at once, then processed by the worker (modules/wms/webhook.ts).
// Register https://<site>/api/webhooks/wms in the WMS (Integrations → Webhooks) for order.received, order.cancelled,
// order.short_closed, order.shipped and replenishment.shipped (named explicitly: "*" doesn't include it).

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const raw = await request.text();
  if (raw.length > 1_000_000) return NextResponse.json({ error: 'Too large.' }, { status: 413 });
  const r = await receiveWebhook(currentOrgId(), request.headers, raw);
  return NextResponse.json(r.body, { status: r.status });
}
