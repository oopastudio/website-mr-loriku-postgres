// Direct accounting connector (spec section 8, phase 4; brief A5: "connector syncs logged and retried").
// The CSV journal (journal.ts) stays the source: each of its entries becomes one manual journal in Xero.
//
//   queueSync    works out the journal from the first of last month (or the "sync from" day) to yesterday,
//                and for every entry that is new or has changed since it was sent writes a sync log row and an
//                outbox message, in one transaction (brief A4.5)
//   syncEntry    the worker's handler: rebuilds that entry, refreshes the token if needed, sends it and
//                records the result. Network trouble, rate limits and Xero outages throw, so the outbox
//                retries with backoff; an entry Xero rejects (a wrong account code) is marked failed and
//                waits for "Retry failed" once the code is fixed
//
// Each entry is keyed by journal and reference (TILL-DIL-01-2026-11-01, INV-…, COGS-2026-11), so sending
// it again replaces the same journal in Xero (its id is kept) instead of adding a second one. Cost of goods
// is one entry per month, updated as the month goes on.

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { withOrg, type Tx } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { decrypt, encrypt, sha256 } from '@/lib/crypto';
import { enqueue, type OutboxMessage } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { addDays, diliDay } from '@/modules/platform/fx';
import { journal, type JournalLine } from './journal';
import { accountingConnectors, connectorSyncLog } from './schema';
import { connections, exchangeCode, pushManualJournal, refreshTokens, XeroError, type Fetch, type ManualJournal } from './xero';

export class ConnectorError extends Error {
  readonly status = 400;
}
const fail = (m: string): never => { throw new ConnectorError(m); };

export type Entry = { key: string; journal: string; reference: string; date: string; narration: string; lines: JournalLine[] };

/** Groups journal lines into entries, one per journal and reference, dated on its latest line. */
export function entriesFrom(lines: JournalLine[]): Entry[] {
  const map = new Map<string, Entry>();
  for (const l of lines) {
    const key = `${l.journal}:${l.reference}`;
    const e = map.get(key) ?? { key, journal: l.journal, reference: l.reference, date: l.date, narration: l.description, lines: [] };
    if (l.date > e.date) e.date = l.date;
    e.lines.push(l);
    map.set(key, e);
  }
  return [...map.values()];
}

/** What is sent, as one hash: the date and each line's account and amount. */
export const hashEntry = (e: Entry) => sha256(JSON.stringify([e.date, ...e.lines.map((l) => [l.code, l.debit, l.credit, l.description]).sort()]));
const debits = (e: Entry) => e.lines.reduce((a, l) => a + l.debit, 0);

export function toManualJournal(e: Entry): ManualJournal {
  // Lines on the same account and description are merged, so Xero sees the entry as the CSV shows it
  const merged = new Map<string, { accountCode: string; amountCents: number; description: string }>();
  for (const l of e.lines) {
    const k = `${l.code}|${l.description}`;
    const m = merged.get(k) ?? { accountCode: l.code, amountCents: 0, description: l.description };
    m.amountCents += l.debit - l.credit;
    merged.set(k, m);
  }
  return { reference: e.reference, date: e.date, narration: e.narration, lines: [...merged.values()].filter((l) => l.amountCents !== 0) };
}

const firstOfMonth = (day: string) => `${day.slice(0, 7)}-01`;
const endOfMonth = (day: string) => addDays(firstOfMonth(addDays(firstOfMonth(day), 32)), -1);

export async function getConnector(tx: Tx) {
  const [c] = await tx.select().from(accountingConnectors).where(eq(accountingConnectors.provider, 'xero'));
  return c ?? null;
}

// ---- Connecting (Owner) ----

/** After Xero sends the person back with a code: store the tokens and the organisation. */
export async function finishConnect(actor: Actor, code: string, f: Fetch = fetch) {
  requirePermission(actor, 'settings.manage');
  const tokens = await exchangeCode(f, code);
  const orgs = await connections(f, tokens.accessToken);
  if (!orgs.length) fail('Xero didn’t give access to an organisation. Connect again and pick the Mr. Loriku organisation.');
  const org = orgs[0];
  return withOrg(async (tx) => {
    const values = {
      status: 'connected', tenantId: org.tenantId, tenantName: org.tenantName, accessToken: encrypt(tokens.accessToken), refreshToken: encrypt(tokens.refreshToken),
      tokenExpiresAt: tokens.expiresAt, lastError: null, connectedBy: actor.staffId, connectedAt: new Date(), updatedAt: new Date(),
    };
    const existing = await getConnector(tx);
    if (existing) await tx.update(accountingConnectors).set(values).where(eq(accountingConnectors.id, existing.id));
    else await tx.insert(accountingConnectors).values({ organisationId: actor.organisationId, provider: 'xero', syncFrom: firstOfMonth(diliDay()), ...values });
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'connector.connect', actorStaffId: actor.staffId, entityType: 'accounting_connector', entityId: 'xero', after: { tenant: org.tenantName } });
    return org;
  }, actor.organisationId);
}

export async function disconnect(actor: Actor) {
  requirePermission(actor, 'settings.manage');
  await withOrg(async (tx) => {
    const c = (await getConnector(tx)) ?? fail('Xero isn’t connected.');
    await tx.update(accountingConnectors).set({ status: 'disconnected', accessToken: null, refreshToken: null, tokenExpiresAt: null, updatedAt: new Date() }).where(eq(accountingConnectors.id, c.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'connector.disconnect', actorStaffId: actor.staffId, entityType: 'accounting_connector', entityId: 'xero', before: { tenant: c.tenantName } });
  }, actor.organisationId);
}

export async function updateConnector(actor: Actor, input: { syncFrom: string; autoSync: boolean }) {
  requirePermission(actor, 'settings.manage');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.syncFrom)) fail('Choose the first day to send.');
  if (input.syncFrom > diliDay()) fail('The first day to send can’t be in the future.');
  await withOrg(async (tx) => {
    const c = (await getConnector(tx)) ?? fail('Connect Xero first.');
    await tx.update(accountingConnectors).set({ syncFrom: input.syncFrom, autoSync: input.autoSync, updatedAt: new Date() }).where(eq(accountingConnectors.id, c.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'connector.update', actorStaffId: actor.staffId, entityType: 'accounting_connector', entityId: 'xero', before: { syncFrom: c.syncFrom, autoSync: c.autoSync }, after: input });
  }, actor.organisationId);
}

// ---- Sending ----

/**
 * Queues every entry from the first of last month (never before "sync from") to yesterday that is new or
 * has changed since it was last sent. Returns how many were queued.
 */
export async function queueSync(tx: Tx, organisationId: number, today = diliDay()) {
  const c = await getConnector(tx);
  if (!c || c.status !== 'connected') return 0;
  const to = addDays(today, -1);
  const lastMonth = firstOfMonth(addDays(firstOfMonth(today), -1));
  const from = c.syncFrom && c.syncFrom > lastMonth ? c.syncFrom : lastMonth;
  if (from > to) return 0;
  const entries = entriesFrom(await journal(tx, from, to));
  const logs = new Map((await tx.select().from(connectorSyncLog).where(eq(connectorSyncLog.connectorId, c.id))).map((l) => [l.reference, l]));
  let queued = 0;
  for (const e of entries) {
    const hash = hashEntry(e);
    const log = logs.get(e.key);
    if (log && (log.status === 'queued' || log.hash === hash)) continue; // waiting already, or unchanged (a failed one waits for "Retry failed")
    if (log) await tx.update(connectorSyncLog).set({ status: 'queued', day: e.date, debitCents: debits(e), updatedAt: new Date() }).where(eq(connectorSyncLog.id, log.id));
    else await tx.insert(connectorSyncLog).values({ organisationId, connectorId: c.id, reference: e.key, journal: e.journal, day: e.date, debitCents: debits(e) });
    await enqueue(tx, organisationId, 'accounting.sync', { connectorId: c.id, reference: e.key });
    queued++;
  }
  return queued;
}

export async function syncNow(actor: Actor) {
  requirePermission(actor, 'accounting.sync');
  return withOrg(async (tx) => {
    const c = await getConnector(tx);
    if (!c || c.status !== 'connected') fail('Connect Xero first.');
    const n = await queueSync(tx, actor.organisationId);
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'connector.sync', actorStaffId: actor.staffId, entityType: 'accounting_connector', entityId: 'xero', after: { queued: n } });
    return n;
  }, actor.organisationId);
}

export async function retryFailed(actor: Actor) {
  requirePermission(actor, 'accounting.sync');
  return withOrg(async (tx) => {
    const c = (await getConnector(tx)) ?? fail('Connect Xero first.');
    const rows = await tx.select({ id: connectorSyncLog.id, reference: connectorSyncLog.reference }).from(connectorSyncLog).where(and(eq(connectorSyncLog.connectorId, c.id), eq(connectorSyncLog.status, 'failed'))).for('update');
    if (rows.length) await tx.update(connectorSyncLog).set({ status: 'queued', updatedAt: new Date() }).where(inArray(connectorSyncLog.id, rows.map((r) => r.id)));
    for (const r of rows) await enqueue(tx, actor.organisationId, 'accounting.sync', { connectorId: c.id, reference: r.reference });
    return rows.length;
  }, actor.organisationId);
}

/** A valid access token, refreshed (and the new tokens stored) when it is about to expire. */
async function accessToken(organisationId: number, connectorId: number, f: Fetch) {
  return withOrg(async (tx) => {
    const [c] = await tx.select().from(accountingConnectors).where(eq(accountingConnectors.id, connectorId)).for('update');
    if (!c || c.status !== 'connected' || !c.accessToken || !c.refreshToken || !c.tenantId) return null;
    if (c.tokenExpiresAt && c.tokenExpiresAt.getTime() > Date.now() + 60_000) return { token: decrypt(c.accessToken), tenantId: c.tenantId };
    try {
      const t = await refreshTokens(f, decrypt(c.refreshToken));
      await tx.update(accountingConnectors).set({ accessToken: encrypt(t.accessToken), refreshToken: encrypt(t.refreshToken), tokenExpiresAt: t.expiresAt, updatedAt: new Date() }).where(eq(accountingConnectors.id, c.id));
      return { token: t.accessToken, tenantId: c.tenantId };
    } catch (e) {
      // A refused refresh token (expired after 60 days unused, or access removed in Xero) needs the Owner to connect again
      if (e instanceof XeroError && (e.status === 400 || e.status === 401)) {
        await tx.update(accountingConnectors).set({ status: 'error', lastError: 'Xero refused the saved sign-in. Connect again.', updatedAt: new Date() }).where(eq(accountingConnectors.id, c.id));
        return null;
      }
      throw e;
    }
  }, organisationId);
}

/** Outbox handler for 'accounting.sync'. */
export async function syncEntry(msg: Pick<OutboxMessage, 'organisationId' | 'payload'>, f: Fetch = fetch) {
  const { connectorId, reference } = msg.payload as { connectorId: number; reference: string };
  const org = msg.organisationId;
  const found = await withOrg(async (tx) => {
    const [log] = await tx.select().from(connectorSyncLog).where(and(eq(connectorSyncLog.connectorId, connectorId), eq(connectorSyncLog.reference, reference)));
    if (!log || log.status !== 'queued') return null;
    // Rebuild the entry from the month it belongs to, up to yesterday
    const yesterday = addDays(diliDay(), -1);
    const to = endOfMonth(log.day) < yesterday ? endOfMonth(log.day) : yesterday;
    const entry = entriesFrom(await journal(tx, firstOfMonth(log.day), to)).find((e) => e.key === reference) ?? null;
    return { log, entry };
  }, org);
  if (!found) return; // already sent, or no longer waiting
  const { log, entry } = found;
  const record = (set: Partial<typeof connectorSyncLog.$inferInsert>, connector: Partial<typeof accountingConnectors.$inferInsert>) =>
    withOrg(async (tx) => {
      await tx.update(connectorSyncLog).set({ ...set, attempts: log.attempts + 1, updatedAt: new Date() }).where(eq(connectorSyncLog.id, log.id));
      await tx.update(accountingConnectors).set({ ...connector, updatedAt: new Date() }).where(eq(accountingConnectors.id, connectorId));
    }, org);

  if (!entry) return record({ status: 'failed', lastError: 'No longer in the journal (its amounts are now zero). Void it in Xero if it was sent.' }, {});
  const auth = await accessToken(org, connectorId, f);
  if (!auth) return record({ status: 'failed', lastError: 'Xero isn’t connected.' }, {});
  const hash = hashEntry(entry);
  try {
    const externalId = await pushManualJournal(f, { accessToken: auth.token, tenantId: auth.tenantId }, toManualJournal(entry), { existingId: log.externalId, idempotencyKey: sha256(`${reference}|${hash}`) });
    await record({ status: 'sent', hash, externalId, day: entry.date, debitCents: debits(entry), lastError: null, sentAt: new Date() }, { lastSyncAt: new Date(), lastError: null });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    // Xero rejected the content (a missing account code, a locked period): retrying won't help until it's fixed
    const rejected = e instanceof XeroError && e.status === 400;
    await record({ status: rejected ? 'failed' : 'queued', lastError: message }, { lastError: message });
    if (!rejected) throw e; // the outbox retries with backoff
  }
}

/** For the Settings page: the connector and its recent sync log. */
export async function connectorOverview(actor: Actor) {
  requirePermission(actor, 'accounting.sync');
  return withOrg(async (tx) => {
    const c = await getConnector(tx);
    if (!c) return { connector: null, log: [], counts: {} as Record<string, number> };
    const log = await tx.select().from(connectorSyncLog).where(eq(connectorSyncLog.connectorId, c.id)).orderBy(desc(connectorSyncLog.updatedAt)).limit(100);
    const counts = Object.fromEntries((await tx.select({ status: connectorSyncLog.status, n: sql<number>`count(*)`.mapWith(Number) }).from(connectorSyncLog).where(eq(connectorSyncLog.connectorId, c.id)).groupBy(connectorSyncLog.status)).map((r) => [r.status, r.n]));
    return { connector: c, log, counts };
  }, actor.organisationId);
}

/** Used by the daily job. */
export async function autoSync(tx: Tx, organisationId: number) {
  const c = await getConnector(tx);
  return c?.autoSync ? queueSync(tx, organisationId) : 0;
}
