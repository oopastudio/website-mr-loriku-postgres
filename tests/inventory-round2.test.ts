import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { variantIdFromCode, variantLabelCode } from '@/lib/barcode';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { lots, lotLevels, stockItems } from '@/modules/inventory/schema';
import { lotPickOrder } from '@/modules/inventory/picking';
import { applyMovement, createCount, createLot, decideCount, requestStockAdjust, setCountLine, submitCount } from '@/modules/inventory/service';
import { createDocket } from '@/modules/orders/fulfilment';
import { decideProof, initialJobStatus, jobByProofToken, sendProof, updateJob } from '@/modules/orders/jobs';
import { customisationJobs } from '@/modules/orders/schema';
import { orders } from '@/modules/sales/schema';
import { locations } from '@/modules/platform/schema';
import { ORG, seededActor, uid } from './helpers';

// Round 2 of the 29 Nov test: counts, adjustments, expiry, labels, customisation, dockets.

let loc = 0;
let items: number[] = [];
let seq = 0;
const nextItem = () => items[seq++ % items.length];
const lotAvail = (lotId: number) => withOrg(async (tx) => (await tx.select().from(lotLevels).where(and(eq(lotLevels.lotId, lotId), eq(lotLevels.locationId, loc))))[0]?.available ?? 0);
const put = (item: number, lotId: number, n: number) => withOrg((tx) => applyMovement(tx, { organisationId: ORG, reason: 'correction', allowNegative: true }, [{ stockItemId: item, locationId: loc, lotId, deltas: { available: n } }]));
async function lot(item: number, expiresOn: string | null = '2031-01-01') {
  const owner = await seededActor('owner');
  return withOrg((tx) => createLot(tx, owner, { stockItemId: item, code: `T-${uid()}`, expiresOn }));
}

beforeAll(async () => {
  [{ id: loc }] = await withOrg((tx) => tx.insert(locations).values({ organisationId: ORG, code: `R${uid().slice(0, 5).toUpperCase()}`, name: 'Round 2 test location', type: 'warehouse' }).$returningId());
  items = (await withOrg((tx) => tx.select({ id: stockItems.id }).from(stockItems).where(eq(stockItems.tracked, true)).limit(30).offset(60))).map((r) => r.id);
  expect(items.length).toBeGreaterThan(5);
});

describe('R2-M2: a count expects what was there when each line was counted', () => {
  it('a sale between counting and submitting is kept, not added back', async () => {
    const [logistics, manager] = await Promise.all([seededActor('logistics'), seededActor('manager')]);
    const item = nextItem();
    const l = await lot(item);
    await put(item, l.id, 10);
    const c = await createCount(logistics, loc);
    await setCountLine(logistics, c.id, { stockItemId: item, lotId: l.id, counted: 10 });
    await put(item, l.id, -3); // sold after counting
    await submitCount(logistics, c.id);
    const r = await decideCount(manager, c.id, 'approve');
    expect(r.changed).toBe(0);
    expect(await lotAvail(l.id)).toBe(7);
  });

  it('a count that would take stock below zero says why and what to do', async () => {
    const [logistics, manager] = await Promise.all([seededActor('logistics'), seededActor('manager')]);
    const item = nextItem();
    const l = await lot(item);
    await put(item, l.id, 5);
    const c = await createCount(logistics, loc);
    await setCountLine(logistics, c.id, { stockItemId: item, lotId: l.id, counted: 0 });
    await put(item, l.id, -3);
    await submitCount(logistics, c.id);
    await expect(decideCount(manager, c.id, 'approve')).rejects.toThrow(/below zero.*count that item again/);
    expect(await lotAvail(l.id)).toBe(2);
  });
});

describe('R2-M11: impossible adjustment requests are refused when asked', () => {
  it('shrinking more than there is, or releasing an empty hold', async () => {
    const logistics = await seededActor('logistics');
    const item = nextItem();
    const l = await lot(item);
    await put(item, l.id, 3);
    const base = { stockItemId: item, locationId: loc, lotId: l.id, note: 'x', reason: 'Count was wrong' };
    await expect(requestStockAdjust(logistics, { ...base, kind: 'shrinkage', quantity: 50 })).rejects.toThrow(/Only 3 available/);
    await expect(requestStockAdjust(logistics, { ...base, kind: 'release_hold', quantity: 1 })).rejects.toThrow(/Nothing is on hold/);
    await expect(requestStockAdjust(logistics, { ...base, kind: 'shrinkage', quantity: 2 })).resolves.toMatchObject({ status: 'pending' });
  });
});

describe('R2-M12: expired lots', () => {
  it('a count refuses a new lot already expired unless confirmed', async () => {
    const logistics = await seededActor('logistics');
    const item = nextItem();
    const c = await createCount(logistics, loc);
    await expect(setCountLine(logistics, c.id, { stockItemId: item, newLot: { code: `T-${uid()}`, expiresOn: '2020-01-01' }, counted: 2 })).rejects.toThrow(/expired on 2020-01-01/);
    await expect(setCountLine(logistics, c.id, { stockItemId: item, newLot: { code: `T-${uid()}`, expiresOn: '2020-01-01' }, counted: 2, confirmExpired: true })).resolves.toBeUndefined();
  });

  it('expired lots are picked last', async () => {
    const item = nextItem();
    const [past, none, soon] = [await lot(item, '2020-01-01'), await lot(item, null).catch(() => null), await lot(item, '2030-01-01')];
    const ids = [past.id, soon.id, ...(none ? [none.id] : [])];
    const order = (await withOrg((tx) => tx.select({ id: lots.id }).from(lots).where(inArray(lots.id, ids)).orderBy(...lotPickOrder()))).map((r) => r.id);
    expect(order[0]).toBe(soon.id);
    expect(order[order.length - 1]).toBe(past.id);
  });
});

describe('R2-M13: labels get a per-variant code', () => {
  it('falls back to an internal code the scanner lookup reads back', () => {
    expect(variantLabelCode({ id: 123, barcode: null })).toBe('ML000123');
    expect(variantLabelCode({ id: 123, barcode: '9300001' })).toBe('9300001');
    expect(variantIdFromCode('ml000123')).toBe(123);
    expect(variantIdFromCode('SKU-1')).toBeNull();
  });
});

describe('M8 and R2-M10: customisation jobs', () => {
  async function job(status = 'approved') {
    return withOrg(async (tx) => {
      const [{ id: orderId }] = await tx.insert(orders).values({ organisationId: ORG, clientId: randomUUID(), number: `T-${uid()}`, channel: 'staff', locationId: loc, subtotalCents: 0, totalCents: 0, createdAt: new Date() }).$returningId();
      const [{ id }] = await tx.insert(customisationJobs).values({ organisationId: ORG, number: `JOB-T-${uid()}`, orderId, service: 'embroidery', status }).$returningId();
      return id;
    });
  }

  it('Logistics can’t change the materials cost; the Owner can', async () => {
    const [logistics, owner] = await Promise.all([seededActor('logistics'), seededActor('owner')]);
    const id = await job();
    await expect(updateJob(logistics, id, { materialsCents: 500 })).rejects.toThrow(PermissionDenied);
    await expect(updateJob(logistics, id, { machineMinutes: 30 })).resolves.toMatchObject({ machineMinutes: 30, materialsCents: 0 });
    await expect(updateJob(owner, id, { materialsCents: 500 })).resolves.toMatchObject({ materialsCents: 500 });
  });

  it('names-only jobs start approved, others wait for artwork; an approved job can still get a proof link', async () => {
    expect(initialJobStatus({ names: true })).toBe('approved');
    expect(initialJobStatus({ names: false })).toBe('awaiting_artwork');
    const logistics = await seededActor('logistics');
    const id = await job('approved');
    const { path } = await sendProof(logistics, id, { proof: 'https://example.invalid/mock.png' });
    expect(path).toMatch(/^\/proof\/[A-Za-z0-9_-]+$/);
    const token = path.split('/').pop()!;
    expect((await jobByProofToken(token))?.open).toBe(true);
    await decideProof(token, 'approved');
    const [j] = await withOrg((tx) => tx.select().from(customisationJobs).where(eq(customisationJobs.id, id)));
    expect(j.status).toBe('approved');
  });
});

describe('R2-L4: dockets refuse a wrong package count', () => {
  it('−5 packages is refused, not saved as 1', async () => {
    const logistics = await seededActor('logistics');
    await expect(createDocket(logistics, { orderId: 0, lines: [{ orderLineId: 1, quantity: 1 }], packages: -5 })).rejects.toThrow(/Packages must be/);
  });
});
