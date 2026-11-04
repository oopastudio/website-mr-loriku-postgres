import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied, type Actor } from '@/lib/permissions';
import { disconnect, finishConnect, getConnector, queueSync, retryFailed, syncEntry, syncNow } from '@/modules/finance/connectors';
import { accountingConnectors, connectorSyncLog } from '@/modules/finance/schema';
import { addDays, diliDay } from '@/modules/platform/fx';
import { locations } from '@/modules/platform/schema';
import { orderLines, orders, payments } from '@/modules/sales/schema';
import { ORG, seededActor, uid } from './helpers';

// M7 acceptance (brief A5): connector syncs logged and retried. Xero is played by a fake fetch.

let owner: Actor, accountant: Actor, cashier: Actor;
let shop: number, code: string, reference: string;
const yesterday = addDays(diliDay(), -1);

type Call = { url: string; init?: RequestInit };
const xero = {
  calls: [] as Call[],
  journalReply: () => new Response(JSON.stringify({ ManualJournals: [{ ManualJournalID: 'mj-1' }] }), { status: 200 }),
  refreshes: 0,
};
const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  xero.calls.push({ url, init });
  if (url.includes('/connect/token')) {
    const body = new URLSearchParams(String(init?.body));
    if (body.get('grant_type') === 'refresh_token') xero.refreshes++;
    return new Response(JSON.stringify({ access_token: `access-${xero.refreshes}`, refresh_token: `refresh-${xero.refreshes}`, expires_in: 1800 }), { status: 200 });
  }
  if (url.endsWith('/connections')) return new Response(JSON.stringify([{ tenantId: 'tenant-1', tenantName: 'Mr. Loriku (test)', tenantType: 'ORGANISATION' }]), { status: 200 });
  if (url.includes('/ManualJournals')) return xero.journalReply();
  return new Response('not found', { status: 404 });
}) as typeof fetch;
const journals = () => xero.calls.filter((c) => c.url.includes('/ManualJournals'));
const lastBody = () => JSON.parse(String(journals().at(-1)!.init!.body)) as { ManualJournals: { ManualJournalID?: string; Date: string; JournalLines: { LineAmount: string; AccountCode: string }[] }[] };
const log = () => withOrg(async (tx) => (await tx.select().from(connectorSyncLog).where(eq(connectorSyncLog.reference, reference)))[0], ORG);
const connectorId = () => withOrg(async (tx) => (await getConnector(tx))!.id, ORG);
const send = async () => syncEntry({ organisationId: ORG, payload: { connectorId: await connectorId(), reference } }, fake);

/** A till sale at the test shop yesterday, paid in cash. */
async function sale(cents: number) {
  await withOrg(async (tx) => {
    const at = new Date(Date.now() - 86_400_000);
    const [o] = await tx.insert(orders).values({ organisationId: ORG, number: `XT-${uid()}`, clientId: randomUUID(), createdAt: at, channel: 'till', locationId: shop, subtotalCents: cents, totalCents: cents, paidCents: cents, status: 'completed' }).returning({ id: orders.id });
    await tx.insert(orderLines).values({ organisationId: ORG, orderId: o.id, position: 1, title: 'Connector test', quantity: 1, unitPriceCents: cents, totalCents: cents });
    await tx.insert(payments).values({ organisationId: ORG, orderId: o.id, method: 'cash', amountCents: cents, status: 'captured', createdAt: at });
  }, ORG);
}

beforeAll(async () => {
  process.env.XERO_CLIENT_ID = 'test-client';
  process.env.XERO_CLIENT_SECRET = 'test-secret';
  process.env.XERO_REDIRECT_URI = 'http://localhost/admin/settings/accounting/callback';
  [owner, accountant, cashier] = await Promise.all((['owner', 'accountant', 'cashier'] as const).map(seededActor));
  code = `X${uid().slice(0, 4).toUpperCase()}-01`;
  [{ id: shop }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code, name: 'Connector test shop', type: 'shop' }).returning({ id: locations.id }), ORG);
  reference = `till:TILL-${code}-${yesterday}`;
  await sale(2500);
});

afterAll(async () => {
  // Leave nothing for other tests' outbox runs to pick up, and no live connection on staging
  await withOrg((tx) => tx.execute(sql`update outbox set status = 'dead', last_error = 'connector test' where topic = 'accounting.sync' and status = 'pending'`), ORG);
  await disconnect(owner).catch(() => {});
});

describe('connecting', () => {
  it('only the Owner connects; tokens are stored encrypted', async () => {
    await expect(finishConnect(accountant, 'code-1', fake)).rejects.toBeInstanceOf(PermissionDenied);
    const org = await finishConnect(owner, 'code-1', fake);
    expect(org.tenantName).toBe('Mr. Loriku (test)');
    const c = await withOrg((tx) => getConnector(tx), ORG);
    expect(c).toMatchObject({ status: 'connected', tenantId: 'tenant-1' });
    expect(c!.accessToken).not.toContain('access-');
    expect(c!.refreshToken).toMatch(/^v1\./);
    // Send from yesterday on, so the test doesn't queue the whole staging journal
    await withOrg((tx) => tx.update(accountingConnectors).set({ syncFrom: yesterday }).where(eq(accountingConnectors.id, c!.id)), ORG);
  });
});

describe('sending', () => {
  it('queues new entries with an outbox message, and only the permitted roles can', async () => {
    await expect(syncNow(cashier)).rejects.toBeInstanceOf(PermissionDenied);
    expect(await syncNow(accountant)).toBeGreaterThan(0);
    expect(await log()).toMatchObject({ status: 'queued', journal: 'till', day: yesterday, debitCents: 2500 });
    const [msg] = (await withOrg((tx) => tx.execute(sql`select count(*)::int as n from outbox where topic = 'accounting.sync' and payload->>'reference' = ${reference}`), ORG)) as unknown as { n: number }[];
    expect(msg.n).toBe(1);
  });

  it('sends a balanced manual journal and logs it', async () => {
    await send();
    const body = lastBody().ManualJournals[0];
    expect(body.Date).toBe(yesterday);
    expect(body.ManualJournalID).toBeUndefined();
    expect(body.JournalLines.reduce((a, l) => a + Number(l.LineAmount), 0)).toBeCloseTo(0, 6);
    expect(body.JournalLines.map((l) => l.AccountCode).sort()).toEqual(['1000', '4000']);
    expect(journals().at(-1)!.init!.headers).toMatchObject({ 'xero-tenant-id': 'tenant-1' });
    expect(await log()).toMatchObject({ status: 'sent', externalId: 'mj-1', attempts: 1, lastError: null });
  });

  it('leaves an unchanged entry alone and resends a changed one in place', async () => {
    await withOrg((tx) => queueSync(tx, ORG), ORG);
    expect((await log()).status).toBe('sent');
    await sale(1000);
    await withOrg((tx) => queueSync(tx, ORG), ORG);
    expect(await log()).toMatchObject({ status: 'queued', debitCents: 3500 });
    await send();
    expect(lastBody().ManualJournals[0].ManualJournalID).toBe('mj-1'); // replaces, doesn't duplicate
    expect((await log()).status).toBe('sent');
  });

  it('retries when Xero is unavailable, and holds a rejected entry for "Retry failed"', async () => {
    await sale(500);
    await withOrg((tx) => queueSync(tx, ORG), ORG);
    xero.journalReply = () => new Response('busy', { status: 503 });
    await expect(send()).rejects.toThrow(/503/); // the outbox schedules another attempt
    expect(await log()).toMatchObject({ status: 'queued', attempts: 3 });
    xero.journalReply = () => new Response(JSON.stringify({ Elements: [{ ValidationErrors: [{ Message: 'Account code 1000 is not a valid code' }] }] }), { status: 400 });
    await send(); // a rejection doesn't throw: retrying won't help until the code is fixed
    expect(await log()).toMatchObject({ status: 'failed', lastError: expect.stringMatching(/not a valid code/) });
    expect(await retryFailed(accountant)).toBeGreaterThanOrEqual(1);
    xero.journalReply = () => new Response(JSON.stringify({ ManualJournals: [{ ManualJournalID: 'mj-1' }] }), { status: 200 });
    await send();
    expect(await log()).toMatchObject({ status: 'sent', debitCents: 4000, lastError: null });
  });

  it('refreshes an expired token and keeps the new refresh token', async () => {
    const id = await connectorId();
    await withOrg((tx) => tx.update(accountingConnectors).set({ tokenExpiresAt: new Date(Date.now() - 1000) }).where(eq(accountingConnectors.id, id)), ORG);
    await sale(100);
    await withOrg((tx) => queueSync(tx, ORG), ORG);
    const before = xero.refreshes;
    await send();
    expect(xero.refreshes).toBe(before + 1);
    const c = await withOrg(async (tx) => (await tx.select().from(accountingConnectors).where(and(eq(accountingConnectors.id, id))))[0], ORG);
    expect(c.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    expect((await log()).status).toBe('sent');
  });
});
