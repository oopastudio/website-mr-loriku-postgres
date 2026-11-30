// The outbox page (29 Nov test, M3): what is waiting, sent or failed, who it goes to, and a retry for failed
// messages. Payloads are shown with codes, tokens and private links masked, so the page never shows anyone
// a sign-in code, a pickup code or a customer's proof or quote link.

import { and, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { requirePermission, type Actor } from '@/lib/permissions';
import { outbox } from './schema';

export const OUTBOX_STATUSES = ['pending', 'processing', 'sent', 'dead'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];
export const OUTBOX_PAGE = 50;

export class OutboxError extends Error {
  readonly status = 400;
}

const MASK = '••••••';
// Keys whose values are secret or let someone in: one-time codes, pickup codes, tokens, keys, passwords, links
const SECRET_KEY = /(code|token|secret|password|passwd|pin|otp|key|signature|auth|cookie|session|link|url)/i;
// Inside free text: a token in a link's path or query (16+ letters and digits), or an access token parameter
const TOKEN_IN_TEXT = /([?&](?:token|t|key|code|sig|signature)=)[^&\s"]+|(\/)[A-Za-z0-9_-]{16,}(?=$|[/?#\s"])/g;

/** A copy of the payload with secrets masked: whole values under secret-looking keys, tokens inside text. */
export function maskPayload(value: unknown, key = ''): unknown {
  if (value == null) return value;
  if (Array.isArray(value)) return value.map((v) => maskPayload(v, key));
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, maskPayload(v, k)]));
  if (key && SECRET_KEY.test(key)) {
    // Keep a link's site so staff can tell what it points to, never the part that opens it
    if (typeof value === 'string' && /^https?:\/\//.test(value)) {
      try { return `${new URL(value).origin}/${MASK}`; } catch { return MASK; }
    }
    return MASK;
  }
  if (typeof value === 'string') return value.replace(TOKEN_IN_TEXT, (_m, q?: string, slash?: string) => `${q ?? slash ?? ''}${MASK}`);
  return value;
}

/** Who a message goes to, from its payload: an address, a phone number, "owner", or the accounting connector. */
export function recipientOf(topic: string, payload: unknown): string {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (typeof p.to === 'string') return p.to === 'owner' ? 'Owner' : p.to;
  if (topic === 'accounting.sync') return 'Xero';
  return '—';
}

export const templateOf = (payload: unknown) => {
  const t = (payload as { template?: unknown } | null)?.template;
  return typeof t === 'string' ? t : null;
};

export async function listOutbox(actor: Actor, opts: { status?: string; topic?: string; page?: number } = {}) {
  requirePermission(actor, 'settings.manage');
  const where: SQL[] = [];
  if (opts.status && (OUTBOX_STATUSES as readonly string[]).includes(opts.status)) where.push(eq(outbox.status, opts.status));
  if (opts.topic) where.push(eq(outbox.topic, opts.topic));
  const page = Math.max(1, opts.page ?? 1);
  return withOrg(async (tx) => {
    const rows = await tx.select({
      id: outbox.id, topic: outbox.topic, status: outbox.status, attempts: outbox.attempts, maxAttempts: outbox.maxAttempts, lastError: outbox.lastError,
      createdAt: outbox.createdAt, runAfter: outbox.runAfter, processedAt: outbox.processedAt, payload: outbox.payload,
    }).from(outbox).where(where.length ? and(...where) : undefined).orderBy(desc(outbox.id)).limit(OUTBOX_PAGE + 1).offset((page - 1) * OUTBOX_PAGE);
    const counts = Object.fromEntries((await tx.select({ status: outbox.status, n: sql<number>`count(*)`.mapWith(Number) }).from(outbox).groupBy(outbox.status)).map((r) => [r.status, r.n]));
    const topics = (await tx.selectDistinct({ topic: outbox.topic }).from(outbox).where(sql`${outbox.topic} not like 'test.%'`).orderBy(outbox.topic)).map((r) => r.topic);
    return {
      rows: rows.slice(0, OUTBOX_PAGE).map(({ payload, ...r }) => ({ ...r, to: recipientOf(r.topic, payload), template: templateOf(payload) })),
      hasMore: rows.length > OUTBOX_PAGE, counts: counts as Partial<Record<OutboxStatus, number>>, topics,
    };
  }, actor.organisationId);
}

export async function getOutboxMessage(actor: Actor, id: number) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const [row] = await tx.select().from(outbox).where(eq(outbox.id, id));
    if (!row) return null;
    return { ...row, payload: maskPayload(row.payload), to: recipientOf(row.topic, row.payload), template: templateOf(row.payload) };
  }, actor.organisationId);
}

/**
 * Sends a failed (dead) message again: back to pending with a fresh set of attempts, picked up by the worker's
 * next run. Only failed messages; one that is waiting or sent is left alone. Audited.
 */
export async function retryOutboxMessage(actor: Actor, id: number, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const [row] = await tx.select({ status: outbox.status, attempts: outbox.attempts, topic: outbox.topic }).from(outbox).where(eq(outbox.id, id)).for('update');
    if (!row) throw new OutboxError('That message no longer exists.');
    if (row.status !== 'dead') throw new OutboxError('Only a failed message can be sent again. This one is still waiting or was sent.');
    await tx.update(outbox).set({ status: 'pending', attempts: 0, runAfter: new Date(), lockedAt: null, processedAt: null }).where(and(eq(outbox.id, id), eq(outbox.status, 'dead')));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'outbox.retry', actorStaffId: actor.staffId, entityType: 'outbox', entityId: id, before: { status: row.status, attempts: row.attempts }, after: { status: 'pending', attempts: 0 }, ip: ctx.ip });
    return true;
  }, actor.organisationId);
}

/** Retries every failed message of one topic (or all), up to 500 at a time. Returns how many. */
export async function retryFailedOutbox(actor: Actor, topic: string | null, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'settings.manage');
  return withOrg(async (tx) => {
    const ids = (await tx.select({ id: outbox.id }).from(outbox).where(and(eq(outbox.status, 'dead'), topic ? eq(outbox.topic, topic) : undefined)).orderBy(outbox.id).limit(500).for('update')).map((r) => r.id);
    if (!ids.length) return 0;
    await tx.update(outbox).set({ status: 'pending', attempts: 0, runAfter: new Date(), lockedAt: null, processedAt: null }).where(and(inArray(outbox.id, ids), eq(outbox.status, 'dead')));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'outbox.retry', actorStaffId: actor.staffId, entityType: 'outbox', entityId: null, after: { topic, count: ids.length, ids: ids.slice(0, 50) }, ip: ctx.ip });
    return ids.length;
  }, actor.organisationId);
}
