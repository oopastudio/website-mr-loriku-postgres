// The WMS's webhooks (phase 2). Every delivery is a signed POST of { id, type, version, createdAt, aggregate,
// correlationId, data } with X-WMS-Event-Id (deduplicate on this) and
// X-WMS-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")> (WMS-Integrated README;
// reference: src/lib/integration/signature.ts). Timestamps more than 5 minutes away are refused.
//
//   receiveWebhook  the route's work: check the signature, store the event once (wms_inbox, unique event id) and queue
//                   wms.inbox.process in the same transaction, so the WMS gets its 2xx at once
//   processInbox    the worker's handler: applies the event to the purchase order

import { createHmac, timingSafeEqual } from 'node:crypto';
import { eq, or } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { enqueue, type OutboxMessage } from '@/lib/outbox';
import { applyCancelled, applyShipped, WmsOrderError, type ShippedEvent } from './orders';
import { wmsInbox, wmsOrders } from './schema';

export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const INBOX_TOPIC = 'wms.inbox.process';

/** The WMS's signature check, in constant time. */
export function verifySignature(secret: string, header: string | null | undefined, body: string, nowSeconds = Math.floor(Date.now() / 1000), tolerance = SIGNATURE_TOLERANCE_SECONDS): boolean {
  if (!header || !secret) return false;
  const parts = new Map<string, string[]>();
  for (const piece of header.split(',')) {
    const i = piece.indexOf('=');
    if (i <= 0) continue;
    const key = piece.slice(0, i).trim();
    parts.set(key, [...(parts.get(key) ?? []), piece.slice(i + 1).trim()]);
  }
  const t = Number(parts.get('t')?.[0]);
  if (!Number.isInteger(t) || Math.abs(nowSeconds - t) > tolerance) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  return (parts.get('v1') ?? []).some((v) => {
    if (!/^[0-9a-f]{64}$/i.test(v)) return false;
    const given = Buffer.from(v, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Signs like the WMS does (for the tests and a manual check). */
export const signWebhook = (secret: string, t: number, body: string) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

export type WebhookResult = { status: number; body: { received?: boolean; duplicate?: boolean; error?: string } };

/** Checks, stores and queues one delivery. The answer is for the WMS: 401 for a bad signature, 2xx once stored. */
export async function receiveWebhook(organisationId: number, headers: Headers, raw: string, opts: { secret?: string | null; now?: number } = {}): Promise<WebhookResult> {
  const secret = opts.secret === undefined ? process.env.WMS_WEBHOOK_SECRET?.trim() : opts.secret;
  if (!secret) return { status: 503, body: { error: 'Webhooks are not set up (WMS_WEBHOOK_SECRET).' } };
  if (!verifySignature(secret, headers.get('x-wms-signature'), raw, opts.now)) return { status: 401, body: { error: 'Invalid signature.' } };
  let event: { id?: string; type?: string; data?: unknown };
  try {
    event = JSON.parse(raw);
  } catch {
    return { status: 400, body: { error: 'Body is not JSON.' } };
  }
  // Id and type come from the signed body only: the X-WMS-Event(-Id) headers aren't signed, so a replay with changed
  // headers could otherwise pass as another event. Headers that disagree with the body are refused.
  const eventId = String(event?.id ?? '').trim();
  const type = String(event?.type ?? '').trim();
  if (!eventId || !type || eventId.length > 100 || type.length > 60) return { status: 400, body: { error: 'Event id or type missing.' } };
  const hId = headers.get('x-wms-event-id'), hType = headers.get('x-wms-event');
  if ((hId && hId.trim() !== eventId) || (hType && hType.trim() !== type)) return { status: 400, body: { error: 'Event headers don’t match the signed body.' } };
  return withOrg(async (tx) => {
    const [row] = await tx.insert(wmsInbox).values({ organisationId, eventId, type, payload: event as object }).onConflictDoNothing({ target: wmsInbox.eventId }).returning({ id: wmsInbox.id });
    if (!row) return { status: 200, body: { received: true, duplicate: true } }; // at-least-once delivery: seen before
    await enqueue(tx, organisationId, INBOX_TOPIC, { inboxId: row.id });
    return { status: 202, body: { received: true } };
  }, organisationId);
}

type Envelope = { type: string; data?: Record<string, unknown> };

/** wms.inbox.process: applies one stored event. An event that doesn't fit is marked error and not retried. */
export async function processInbox(msg: Pick<OutboxMessage, 'organisationId' | 'payload'>) {
  const { inboxId } = msg.payload as { inboxId: number };
  const org = msg.organisationId;
  await withOrg(async (tx) => {
    const [row] = await tx.select().from(wmsInbox).where(eq(wmsInbox.id, inboxId)).for('update');
    if (!row || row.status !== 'received') return;
    const done = (status: 'processed' | 'ignored' | 'error', error: string | null = null) =>
      tx.update(wmsInbox).set({ status, error, processedAt: new Date() }).where(eq(wmsInbox.id, row.id));
    const ev = row.payload as Envelope;
    const d = (ev.data ?? {}) as Record<string, string | undefined>;
    const known = ['order.received', 'order.shipped', 'order.cancelled', 'order.short_closed', 'replenishment.shipped', 'integration.ping'];
    if (!known.includes(row.type)) return done('ignored', `Event ${row.type} isn’t used by the shop.`);
    if (row.type === 'integration.ping') return done('processed');
    const ext = d.externalOrderId, num = d.orderNumber;
    const [wo] = ext || num
      ? await tx.select().from(wmsOrders).where(or(ext ? eq(wmsOrders.externalOrderId, ext) : undefined, num ? eq(wmsOrders.wmsOrderNumber, num) : undefined)).for('update')
      : [];
    if (!wo) return done('ignored', `No purchase order here for ${ext ?? num ?? 'this order'} (another channel's order, or not ours).`);
    try {
      await tx.transaction(async (sp) => {
        switch (row.type) {
          case 'order.received':
            await sp.update(wmsOrders).set({ wmsOrderNumber: wo.wmsOrderNumber ?? num ?? null, ...(wo.status === 'pending' || wo.status === 'error' ? { status: 'sent', lastError: null } : {}), wmsStatus: wo.status === 'shipped' ? wo.wmsStatus : 'RECEIVED', updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
            break;
          case 'order.shipped':
            // Costs come with replenishment.shipped; this one only carries the AWB, kept if we don't have it yet
            await sp.update(wmsOrders).set({ awbNumber: wo.awbNumber ?? d.awbNumber ?? null, courier: wo.courier ?? d.courier ?? null, wmsStatus: 'SHIPPED', updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
            break;
          case 'order.short_closed': {
            const cancelled = (ev.data?.cancelled ?? []) as { sku?: string; qty?: string }[];
            await sp.update(wmsOrders).set({ wmsStatus: 'SHORT_CLOSED', note: `Closed short by the warehouse: ${cancelled.map((c) => `${c.qty} × ${c.sku}`).join(', ') || 'nothing listed'}. What doesn’t ship is cancelled when the shipment arrives.`, updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
            break;
          }
          case 'order.cancelled':
            await applyCancelled(sp, org, wo, d.reason);
            break;
          case 'replenishment.shipped':
            await applyShipped(sp, org, wo, ev.data as ShippedEvent);
            break;
        }
      });
      await done('processed');
    } catch (e) {
      if (!(e instanceof WmsOrderError)) throw e; // a database problem: the outbox retries
      await tx.update(wmsOrders).set({ lastError: e.message, updatedAt: new Date() }).where(eq(wmsOrders.id, wo.id));
      await done('error', e.message);
    }
  }, org);
}
