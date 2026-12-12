// Small client for the WMS REST API (/api/v1), phase 1: SKUs and channel listings. Only HTTP lives here; sync.ts
// decides what to send. `fetch` (and the wait used for rate limits) are passed in so the tests can stand in for the WMS.
//
// Every call carries the unit's key as `Authorization: Bearer`. A POST may carry an Idempotency-Key: the WMS replays
// the stored answer for the same key and body (48 hours), and refuses the key with a different body. Answers are
// `{ data }` on success and `{ error: { code, message, requestId } }` on failure: 4xx is our request (409 for
// *Duplicate, 422 for a business rule), 5xx the WMS. A 429 is waited out (Retry-After) a few times before giving up.

import type { WmsConfig } from './config';

export type Fetch = typeof fetch;
export type WmsClient = { config: WmsConfig; fetch: Fetch; sleep?: (ms: number) => Promise<void>; maxRateLimitWaits?: number };

export class WmsError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly requestId?: string, readonly retryAfter?: number) {
    super(message);
  }
  /** 4xx other than 408/409-in-progress/429: the request itself is wrong, and sending it again won't help. */
  get rejected() {
    return this.status >= 400 && this.status < 500 && this.status !== 408 && this.status !== 429 && this.code !== 'request_in_progress';
  }
}

/** A 429 asks for at most this long before the client gives the message back to the outbox instead. */
const MAX_WAIT_MS = 30_000;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function wmsRequest<T>(c: WmsClient, method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown, opts: { idempotencyKey?: string } = {}): Promise<T> {
  const url = `${c.config.apiUrl}/api/v1${path}`;
  const headers: Record<string, string> = { authorization: `Bearer ${c.config.apiKey}`, accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey;
  const waits = c.maxRateLimitWaits ?? 3;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await c.fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      // Network trouble: status 0, so the caller lets the outbox try again
      throw new WmsError(`WMS unreachable: ${e instanceof Error ? e.message : String(e)}`, 0, 'network');
    }
    if (res.ok) {
      const j = (await res.json().catch(() => ({}))) as { data?: T };
      return j.data as T;
    }
    const text = await res.text().catch(() => '');
    let code = `http_${res.status}`;
    let message = text.slice(0, 300) || res.statusText;
    let requestId: string | undefined;
    try {
      const err = (JSON.parse(text) as { error?: { code?: string; message?: string; requestId?: string } }).error;
      code = err?.code ?? code;
      message = err?.message ?? message;
      requestId = err?.requestId;
    } catch {}
    const retryAfter = Number(res.headers.get('retry-after')) || undefined;
    if (res.status === 429 && attempt < waits && (retryAfter ?? 1) * 1000 <= MAX_WAIT_MS) {
      await (c.sleep ?? wait)((retryAfter ?? 1) * 1000);
      continue;
    }
    throw new WmsError(`WMS ${res.status} ${code}: ${message}${requestId ? ` (request ${requestId})` : ''}`, res.status, code, requestId, retryAfter);
  }
}

// ---- SKUs and listings ----

export type WmsSkuBody = {
  code: string;
  externalId: string;
  name: string;
  categoryCode: string;
  brand?: string | null;
  weightKg?: number;
  barcodes?: { barcode: string; isPrimary?: boolean }[];
};

/** POST /api/v1/skus: create or update the unit's SKU by code (201 created, 200 updated). */
export const upsertSku = (c: WmsClient, body: WmsSkuBody, idempotencyKey: string) =>
  wmsRequest<{ id: string; code: string; created: boolean }>(c, 'POST', '/skus', body, { idempotencyKey });

export type WmsListing = { externalSku: string; sku: string };

/** PUT /api/v1/listings: map our ids to the unit's SKUs on a channel (all rows or none; repeating changes nothing). */
export const putListings = (c: WmsClient, channel: string, listings: WmsListing[]) =>
  wmsRequest<unknown>(c, 'PUT', '/listings', { channel, listings });

// ---- Replenishment orders ----

/** POST /api/v1/orders body. A line's `sku` may be the channel's externalSku (our stock item id): the WMS looks
 *  that up first, then the SKU code. The body is strict: no other fields. */
export type WmsOrderBody = {
  channel: string;
  externalOrderId: string;
  warehouse: string;
  customer: { name: string; email?: string | null; phone?: string | null };
  shipTo: { name: string; phone?: string | null; line1: string; line2?: string | null; city?: string | null; country?: string };
  shippingMethod?: string;
  notes?: string | null;
  lines: { sku: string; qty: number; externalLineId: string }[];
};
export type WmsOrderCreated = { id: string; orderNumber: string; status: string; allocated: boolean };
export type WmsOrderView = { orderNumber: string; externalOrderId: string; status: string; shippedAt: string | null; lines: { sku: string; externalLineId: string | null; ordered: string; shipped: string; cancelled: string }[]; shipments: { awbNumber: string | null; courier: string }[] };

/** POST /api/v1/orders. 409 orderDuplicate when the PO number is already an order on the channel. */
export const createOrder = (c: WmsClient, body: WmsOrderBody, idempotencyKey: string) =>
  wmsRequest<WmsOrderCreated>(c, 'POST', '/orders', body, { idempotencyKey });

/** GET /api/v1/orders/{externalOrderId}?channel=: status, lines and shipments. */
export const getOrder = (c: WmsClient, channel: string, externalOrderId: string) =>
  wmsRequest<WmsOrderView>(c, 'GET', `/orders/${encodeURIComponent(externalOrderId)}?${new URLSearchParams({ channel })}`);

/** POST /api/v1/orders/{externalOrderId}/cancel: only until something is picked (else 422 orderHasPicked). */
export const cancelOrder = (c: WmsClient, channel: string, externalOrderId: string, reason: string) =>
  wmsRequest<{ orderNumber: string; status: string }>(c, 'POST', `/orders/${encodeURIComponent(externalOrderId)}/cancel`, { channel, reason: reason.slice(0, 500) });
