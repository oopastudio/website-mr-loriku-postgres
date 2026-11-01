// WhatsApp inbox (spec section 12 "Messaging"). Inbound messages arrive by webhook: the signature is
// checked (HMAC-SHA256 of the raw body with the app secret), every event is stored once by its id so a
// replay changes nothing, and old events are refused. Conversations are matched to customers by phone and
// assigned to a sales rep; Owner and Manager see every conversation (inbox.view_all), others their own
// and unassigned ones. Free-form replies only within 24 hours of the customer's last message; after that,
// an approved template. STOP opts the number out, and nothing more is sent to it.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { enqueue } from '@/lib/outbox';
import { can, requirePermission, type Actor } from '@/lib/permissions';
import { notify, staffWithRoles } from '@/modules/approvals/service';
import { normalisePhone } from '@/modules/portal/auth';
import { consents, customerAccounts } from '@/modules/portal/schema';
import { settingNumber } from '@/modules/purchasing/service';
import { conversations, messages, webhookEvents } from './schema';

export class MessagingError extends Error {
  readonly status: number = 400;
}
export class BadSignature extends MessagingError {
  readonly status = 401;
  constructor() { super('Signature check failed.'); }
}
const fail = (m: string): never => { throw new MessagingError(m); };

export const REPLY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_EVENT_AGE_S = 7 * 24 * 60 * 60;
const STOP_WORDS = ['stop', 'para', 'hapara', 'unsubscribe', 'berhenti'];
export const TEMPLATES = { follow_up: 'Follow-up on your enquiry', order_update: 'Update on your order', quote_sent: 'Your quote' } as const;

/** Checks an `X-Hub-Signature-256: sha256=<hex>` header against the raw body. */
export function verifySignature(raw: string, header: string | null, secret: string | undefined) {
  if (!secret || !header?.startsWith('sha256=')) return false;
  const want = createHmac('sha256', secret).update(raw, 'utf8').digest();
  const got = Buffer.from(header.slice(7), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

type Inbound = { id: string; from: string; name?: string; timestamp: number; text?: string; attachments: { kind: string; ref: string; name?: string }[] };
type Status = { id: string; status: string; timestamp: number };

/** Reads the provider's payload (WhatsApp Cloud API shape) into messages and delivery statuses. */
export function parsePayload(body: unknown): { inbound: Inbound[]; statuses: Status[] } {
  const inbound: Inbound[] = [], statuses: Status[] = [];
  const entries = (body as { entry?: { changes?: { value?: Record<string, unknown> }[] }[] })?.entry ?? [];
  for (const e of entries) for (const c of e.changes ?? []) {
    const v = c.value ?? {};
    const contacts = (v.contacts as { wa_id: string; profile?: { name?: string } }[] | undefined) ?? [];
    for (const m of (v.messages as Record<string, unknown>[] | undefined) ?? []) {
      const type = String(m.type ?? 'text');
      const media = (m[type] as { id?: string; filename?: string } | undefined);
      inbound.push({
        id: String(m.id), from: String(m.from), name: contacts.find((x) => x.wa_id === m.from)?.profile?.name, timestamp: Number(m.timestamp),
        text: type === 'text' ? (m.text as { body?: string })?.body : (media as { caption?: string } | undefined)?.caption,
        attachments: type !== 'text' && media?.id ? [{ kind: type, ref: media.id, name: media.filename }] : [],
      });
    }
    for (const s of (v.statuses as Record<string, unknown>[] | undefined) ?? []) statuses.push({ id: String(s.id), status: String(s.status), timestamp: Number(s.timestamp) });
  }
  return { inbound, statuses };
}

/** Handles one webhook delivery. Returns how many new events it processed (0 for a replay). */
export async function receiveWebhook(raw: string, signature: string | null, opts: { secret?: string; now?: Date } = {}) {
  if (!verifySignature(raw, signature, opts.secret ?? process.env.WHATSAPP_APP_SECRET)) throw new BadSignature();
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return fail('Not JSON.'); }
  const { inbound, statuses } = parsePayload(body);
  const nowS = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const organisationId = currentOrgId();
  return withOrg(async (tx) => {
    let processed = 0;
    for (const m of inbound) {
      if (!Number.isFinite(m.timestamp) || nowS - m.timestamp > MAX_EVENT_AGE_S) continue;
      if (!(await firstTime(tx, organisationId, `msg:${m.id}`, m))) continue;
      await handleInbound(tx, organisationId, m);
      processed++;
    }
    for (const s of statuses) {
      if (!(await firstTime(tx, organisationId, `status:${s.id}:${s.status}`, s))) continue;
      await tx.update(messages).set({ status: s.status }).where(eq(messages.providerId, s.id));
      processed++;
    }
    return processed;
  });
}

async function firstTime(tx: Tx, organisationId: number, eventId: string, payload: unknown) {
  const r = await tx.insert(webhookEvents).values({ organisationId, provider: 'whatsapp', eventId, payload, processedAt: new Date() }).onConflictDoNothing().returning({ id: webhookEvents.id });
  return r.length > 0;
}

async function handleInbound(tx: Tx, organisationId: number, m: Inbound) {
  const phone = normalisePhone(`+${m.from.replace(/^\+/, '')}`) ?? `+${m.from}`;
  const [acc] = await tx.select({ id: customerAccounts.id, name: customerAccounts.name }).from(customerAccounts).where(eq(customerAccounts.phone, phone));
  const at = new Date(m.timestamp * 1000);
  const [conv] = await tx.insert(conversations).values({ organisationId, phone, name: acc?.name ?? m.name ?? null, accountId: acc?.id ?? null, lastInboundAt: at, lastMessageAt: at, unread: 1 })
    .onConflictDoUpdate({ target: [conversations.organisationId, conversations.channel, conversations.phone], set: { lastInboundAt: at, lastMessageAt: at, unread: sql`${conversations.unread} + 1`, status: 'open', accountId: sql`coalesce(${conversations.accountId}, ${acc?.id ?? null})` } })
    .returning();
  await tx.insert(messages).values({ organisationId, conversationId: conv.id, direction: 'in', body: m.text ?? null, attachments: m.attachments, providerId: m.id, status: 'received', createdAt: at });
  if (m.text && STOP_WORDS.includes(m.text.trim().toLowerCase())) {
    await tx.insert(consents).values({ organisationId, accountId: acc?.id ?? null, phone, kind: 'whatsapp', granted: false, source: 'whatsapp_stop' });
    if (acc) await tx.update(customerAccounts).set({ whatsappOptIn: false }).where(eq(customerAccounts.id, acc.id));
    return;
  }
  const to = conv.assignedTo ? [conv.assignedTo] : await staffWithRoles(tx, ['manager', 'sales_staff']);
  await notify(tx, organisationId, to, { type: 'inbox.message', title: `WhatsApp from ${conv.name ?? phone}`, body: (m.text ?? m.attachments[0]?.kind ?? '').slice(0, 140), href: `/admin/inbox/${conv.id}`, refType: 'conversation', refId: conv.id });
}

/** Whether the number has opted out (its latest WhatsApp consent record says no). */
export async function optedOut(tx: Tx, phone: string) {
  const [c] = await tx.select({ granted: consents.granted }).from(consents).where(and(eq(consents.phone, phone), eq(consents.kind, 'whatsapp'))).orderBy(desc(consents.id)).limit(1);
  return c ? !c.granted : false;
}

const visible = (actor: Actor) => can(actor, 'inbox.view_all') ? undefined : or(eq(conversations.assignedTo, actor.staffId), isNull(conversations.assignedTo));

export async function listConversations(actor: Actor, filter: { status?: 'open' | 'closed'; mine?: boolean } = {}) {
  requirePermission(actor, 'inbox.reply');
  return withOrg((tx) => tx.select().from(conversations)
    .where(and(visible(actor), filter.status ? eq(conversations.status, filter.status) : undefined, filter.mine ? eq(conversations.assignedTo, actor.staffId) : undefined))
    .orderBy(desc(conversations.lastMessageAt)).limit(200), actor.organisationId);
}

export async function openConversation(actor: Actor, id: number) {
  requirePermission(actor, 'inbox.reply');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(conversations).where(and(eq(conversations.id, id), visible(actor)));
    if (!c) return null;
    if (c.unread) await tx.update(conversations).set({ unread: 0 }).where(eq(conversations.id, id));
    const msgs = await tx.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.createdAt).limit(500);
    return { conversation: c, messages: msgs, canFreeReply: !!c.lastInboundAt && Date.now() - c.lastInboundAt.getTime() < REPLY_WINDOW_MS, optedOut: await optedOut(tx, c.phone) };
  }, actor.organisationId);
}

/** A reply: free text inside 24 hours, an approved template outside; never to a number that opted out. */
export async function reply(actor: Actor, conversationId: number, input: { body?: string; template?: keyof typeof TEMPLATES; params?: Record<string, string> }) {
  requirePermission(actor, 'inbox.reply');
  if (!input.body?.trim() && !input.template) fail('Write a message.');
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(conversations).where(and(eq(conversations.id, conversationId), visible(actor))).for('update');
    if (!c) return fail('Conversation not found.');
    if (await optedOut(tx, c.phone)) fail('This customer replied STOP. Nothing more can be sent to them on WhatsApp.');
    const inWindow = !!c.lastInboundAt && Date.now() - c.lastInboundAt.getTime() < REPLY_WINDOW_MS;
    if (!input.template && !inWindow) fail('It’s more than 24 hours since their last message. Send a template instead.');
    if (input.template && !(input.template in TEMPLATES)) fail('Choose a template.');
    const [msg] = await tx.insert(messages).values({ organisationId: actor.organisationId, conversationId: c.id, direction: 'out', body: input.body?.trim() || TEMPLATES[input.template!], template: input.template ?? null, status: 'queued', staffId: actor.staffId }).returning();
    await tx.update(conversations).set({ lastMessageAt: new Date(), assignedTo: c.assignedTo ?? actor.staffId }).where(eq(conversations.id, c.id));
    await enqueue(tx, actor.organisationId, 'whatsapp.send', input.template ? { to: c.phone, template: input.template, params: input.params ?? {}, messageId: msg.id } : { to: c.phone, text: input.body!.trim(), messageId: msg.id });
    return msg;
  }, actor.organisationId);
}

export async function addNote(actor: Actor, conversationId: number, body: string) {
  requirePermission(actor, 'inbox.reply');
  if (!body.trim()) fail('Write the note.');
  return withOrg(async (tx) => {
    const [c] = await tx.select({ id: conversations.id }).from(conversations).where(and(eq(conversations.id, conversationId), visible(actor)));
    if (!c) return fail('Conversation not found.');
    const [m] = await tx.insert(messages).values({ organisationId: actor.organisationId, conversationId, direction: 'note', body: body.trim(), status: 'sent', staffId: actor.staffId }).returning();
    return m;
  }, actor.organisationId);
}

/** Assign to yourself, or (Owner, Manager) to anyone; close or reopen. */
export async function updateConversation(actor: Actor, id: number, input: { assignedTo?: number | null; status?: 'open' | 'closed' }) {
  requirePermission(actor, 'inbox.reply');
  if (input.assignedTo !== undefined && input.assignedTo !== actor.staffId) requirePermission(actor, 'inbox.view_all');
  return withOrg(async (tx) => {
    const [c] = await tx.update(conversations).set(input).where(and(eq(conversations.id, id), visible(actor))).returning();
    if (!c) return fail('Conversation not found.');
    if (input.assignedTo && input.assignedTo !== actor.staffId) await notify(tx, actor.organisationId, [input.assignedTo], { type: 'inbox.assigned', title: `WhatsApp conversation with ${c.name ?? c.phone} assigned to you`, href: `/admin/inbox/${c.id}`, refType: 'conversation', refId: c.id });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'conversation.update', actorStaffId: actor.staffId, entityType: 'conversation', entityId: id, after: input });
    return c;
  }, actor.organisationId);
}

/** Nightly: messages older than the retention setting are removed (spec section 8). */
export async function purgeOldMessages(tx: Tx) {
  const days = await settingNumber(tx, 'chat_retention_days', 730);
  const cutoff = new Date(Date.now() - days * 86_400_000);
  const r = await tx.delete(messages).where(lt(messages.createdAt, cutoff)).returning({ id: messages.id });
  await tx.delete(webhookEvents).where(lt(webhookEvents.receivedAt, cutoff));
  return r.length;
}
