import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { withOrg } from '@/lib/db/client';
import type { Actor } from '@/lib/permissions';
import type { RoleKey } from '@/lib/permissions/matrix';
import { createStaff } from '@/modules/identity/admin';
import { loadActor } from '@/modules/identity/service';
import { staff } from '@/modules/identity/schema';

export const ORG = Number(process.env.ORGANISATION_ID ?? 1);
export const uid = () => randomBytes(4).toString('hex');

/** The seeded test account for a role, as an Actor (requires npm run db:seed -- test-staff staging). */
export async function seededActor(role: RoleKey): Promise<Actor> {
  const email = { owner: 'owner', manager: 'manager', cashier: 'cashier', sales_staff: 'sales', logistics: 'logistics', accountant: 'accountant' }[role];
  return withOrg(async (tx) => {
    const [s] = await tx.select().from(staff).where(eq(staff.email, `${email}@mrloriku.test`));
    if (!s) throw new Error('Seed staging first: npm run db:seed -- test-staff staging');
    return loadActor(tx, s);
  });
}

/** A fresh staff member with one role, for tests that change or lock out an account. */
export async function freshStaff(owner: Actor, role: RoleKey, password = 'correct-horse-battery') {
  const email = `t-${uid()}@test.invalid`;
  // PINs are unique: try random ones until one is free
  for (let i = 0; ; i++) {
    const pin = String(Math.floor(Math.random() * 10000)).padStart(4, '0');
    try {
      const s = await createStaff(owner, { name: `Test ${role} ${uid()}`, email, password, pin, role, locationId: null });
      return { staff: s, email, password, pin };
    } catch (e) {
      if (i > 20 || !/PIN/.test((e as Error).message)) throw e;
    }
  }
}
