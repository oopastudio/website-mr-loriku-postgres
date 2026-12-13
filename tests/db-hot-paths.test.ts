import { asc } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { withOrg } from '@/lib/db/client';
import { companies } from '@/modules/customers/schema';
import { balanceOf, balancesOf } from '@/modules/customers/service';
import { staff } from '@/modules/identity/schema';
import { loadActor, loadActors } from '@/modules/identity/service';
import { ORG } from './helpers';

// Pre-production test 13 Dec 2026, findings 9 and 11: the batch loaders must give exactly what the
// one-at-a-time ones give.

describe('batch loaders match the single ones', () => {
  it('balancesOf gives each company the balance balanceOf gives', async () => {
    await withOrg(async (tx) => {
      const ids = (await tx.select({ id: companies.id }).from(companies).orderBy(asc(companies.id)).limit(400)).map((c) => c.id);
      const many = await balancesOf(tx, [...ids, ids[0]]);
      expect(many.size).toBe(ids.length);
      for (const id of ids) expect(many.get(id)).toBe(await balanceOf(tx, id));
      expect((await balancesOf(tx, [])).size).toBe(0);
    }, ORG);
  });

  it('loadActors gives each staff member the actor loadActor gives, in the order asked', async () => {
    await withOrg(async (tx) => {
      const people = await tx.select({ id: staff.id, name: staff.name, organisationId: staff.organisationId }).from(staff).orderBy(asc(staff.id)).limit(150);
      const asked = [...people].reverse();
      const many = await loadActors(tx, asked);
      expect(many.map((a) => a.staffId)).toEqual(asked.map((p) => p.id));
      for (let i = 0; i < asked.length; i++) expect(many[i]).toEqual(await loadActor(tx, asked[i]));
      const [nobody] = await loadActors(tx, [{ id: -1, name: 'x', organisationId: ORG }]);
      expect(nobody.roles).toEqual([]);
      expect(await loadActors(tx, [])).toEqual([]);
    }, ORG);
  });
});
