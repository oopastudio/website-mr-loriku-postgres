// Delivers outbox email.send messages through Resend (https://resend.com/docs/api-reference/emails/send-email).
// Payload: { to: address | 'owner', template, params? } (end_of_day carries `summary`, purchase_order `poId`).
// 'owner' means every active Owner's staff email. Without RESEND_API_KEY (development) the email is written
// to the worker's log instead and counts as sent. The outbox id is the idempotency key, so a retry after a
// timeout doesn't send the same email twice.

import { and, asc, eq } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { orderLink } from '@/lib/order-link';
import type { OutboxMessage } from '@/lib/outbox';
import { products, variants } from '@/modules/catalogue/schema';
import { roles, staff, staffRoles } from '@/modules/identity/schema';
import { stockItems } from '@/modules/inventory/schema';
import { poLines, purchaseOrders } from '@/modules/purchasing/schema';
import { renderEmail, type EmailParams } from './templates';

type Payload = { to?: string; template?: string; params?: EmailParams; summary?: unknown; poId?: number; number?: string };

/** Templates about one order: they link to the customer's order page (`order` on returns, else `number`). */
const ORDER_KEY: Record<string, 'number' | 'order'> = {
  order_received: 'number', order_approved: 'number', order_declined: 'number', order_cancelled: 'number', order_ready: 'number',
  backorder_arrived: 'number', payment_received: 'number', docket_dispatched: 'number', docket_delivered: 'number',
  return_accepted: 'order', return_declined: 'order',
};

const site = () => (process.env.SITE_URL ?? 'https://mrloriku.com').replace(/\/$/, '');

async function ownerEmails(tx: Tx) {
  const rows = await tx.selectDistinct({ email: staff.email }).from(staff).innerJoin(staffRoles, eq(staffRoles.staffId, staff.id)).innerJoin(roles, eq(roles.id, staffRoles.roleId))
    .where(and(eq(staff.status, 'active'), eq(roles.key, 'owner')));
  return rows.map((r) => r.email);
}

async function purchaseOrderParams(tx: Tx, poId: number) {
  const [po] = await tx.select({ currency: purchaseOrders.currency }).from(purchaseOrders).where(eq(purchaseOrders.id, poId));
  const lines = await tx.select({ quantity: poLines.quantity, unitCost: poLines.unitCost, product: products.title, variant: variants.title, sku: variants.sku })
    .from(poLines).innerJoin(stockItems, eq(stockItems.id, poLines.stockItemId)).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId))
    .where(eq(poLines.poId, poId)).orderBy(asc(poLines.id));
  return {
    currency: po?.currency,
    lines: lines.map((l) => ({ title: l.variant && l.variant !== 'Default Title' ? `${l.product}, ${l.variant}` : l.product, sku: l.sku, quantity: l.quantity, unitCost: (l.unitCost / 100).toFixed(2) })),
  };
}

/** Works out the recipients and the rendered email for one outbox message. */
export async function prepareEmail(msg: OutboxMessage) {
  const p = (msg.payload ?? {}) as Payload;
  if (!p.to || !p.template) throw new Error('Email payload needs "to" and "template".');
  return withOrg(async (tx) => {
    const owner = p.to === 'owner';
    const to = owner ? await ownerEmails(tx) : [p.to!];
    if (!to.length) throw new Error('No active Owner has an email address.');
    const params: EmailParams = { ...p.params, ...(p.summary ? { summary: p.summary } : {}), ...(p.number ? { number: p.number } : {}) };
    if (p.template === 'purchase_order' && p.poId) Object.assign(params, await purchaseOrderParams(tx, p.poId));
    const key = ORDER_KEY[p.template!];
    const orderUrl = key && params[key] ? `${site()}${orderLink(String(params[key]))}` : undefined;
    return { to, ...renderEmail(p.template!, params, { site: site(), orderUrl, owner }) };
  }, msg.organisationId);
}

export class EmailSendError extends Error {}

export async function sendEmail(msg: OutboxMessage, fetcher: typeof fetch = fetch) {
  const email = await prepareEmail(msg);
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    console.log(`[outbox] email.send #${msg.id} (log delivery: RESEND_API_KEY not set) ${(msg.payload as Payload).template} to ${email.to.join(', ')}`);
    return;
  }
  const res = await fetcher('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `outbox-${msg.id}` },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM ?? 'Mr. Loriku <orders@mrloriku.com>',
      to: email.to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      ...(process.env.EMAIL_REPLY_TO ? { reply_to: process.env.EMAIL_REPLY_TO } : {}),
    }),
  });
  // Any failure throws, so the outbox retries with backoff and records the error (dead after max attempts)
  if (!res.ok) throw new EmailSendError(`Resend ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
