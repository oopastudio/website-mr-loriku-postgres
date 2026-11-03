import { describe, expect, it } from 'vitest';
import { contactFields, decide, requirePermission, PermissionDenied, type Actor, type Grant } from '@/lib/permissions';
import { cell, effectOf, PERMISSIONS, ROLES, type RoleKey } from '@/lib/permissions/matrix';
import { seededActor } from './helpers';

// Generated from the matrix: every role × every permission (brief M1 exit criterion).

const actorFor = (roles: { role: RoleKey; locationId: number | null }[]): Actor => ({
  organisationId: 1,
  staffId: 1,
  name: 'x',
  roles,
  grants: roles.flatMap(({ role, locationId }) =>
    PERMISSIONS.flatMap((permission): Grant[] => {
      const c = cell(role, permission);
      return c ? [{ role, permission, effect: effectOf(c), rule: typeof c === 'object' ? c.limited : null, locationId }] : [];
    }),
  ),
});

const expected = (role: RoleKey, permission: (typeof PERMISSIONS)[number]) => {
  const c = cell(role, permission);
  return c ? effectOf(c) : 'deny';
};

describe('permission matrix (pure)', () => {
  for (const role of ROLES) {
    describe(role, () => {
      const actor = actorFor([{ role, locationId: null }]);
      for (const permission of PERMISSIONS) {
        it(`${permission} → ${expected(role, permission)}`, () => {
          const d = decide(actor, permission);
          expect(d.outcome).toBe(expected(role, permission));
          if (d.outcome === 'deny') expect(() => requirePermission(actor, permission)).toThrow(PermissionDenied);
          else expect(requirePermission(actor, permission).outcome).toBe(d.outcome);
        });
      }
    });
  }

  it('a role bound to one location does not grant at another', () => {
    const a = actorFor([{ role: 'manager', locationId: 1 }]);
    expect(decide(a, 'stock.adjust', { locationId: 1 }).outcome).toBe('allow');
    expect(decide(a, 'stock.adjust', { locationId: 2 }).outcome).toBe('deny');
  });

  it('with several roles the most permissive wins', () => {
    const a = actorFor([{ role: 'cashier', locationId: null }, { role: 'manager', locationId: null }]);
    expect(decide(a, 'discount.apply').outcome).toBe('allow');
    const b = actorFor([{ role: 'logistics', locationId: null }, { role: 'sales_staff', locationId: null }]);
    expect(decide(b, 'supplier.manage').outcome).toBe('allow');
  });

  it('two limited grants combine', () => {
    const a = actorFor([{ role: 'logistics', locationId: null }, { role: 'accountant', locationId: null }]);
    const d = decide(a, 'report.view');
    expect(d.outcome).toBe('limited');
    if (d.outcome === 'limited') expect(new Set(d.rule.scope as string[])).toEqual(new Set(['stock', 'deliveries', 'finance']));
  });

  it('contact details follow customer.view_contact', () => {
    expect(contactFields(actorFor([{ role: 'cashier', locationId: null }]))).toEqual({ email: true, phone: true, address: true });
    expect(contactFields(actorFor([{ role: 'logistics', locationId: null }]))).toEqual({ email: false, phone: true, address: true });
    expect(contactFields(actorFor([{ role: 'accountant', locationId: null }]))).toEqual({ email: false, phone: false, address: false });
  });

  it('no actor is denied', () => {
    expect(() => requirePermission(null, 'sale.create')).toThrow(PermissionDenied);
  });
});

describe('permission matrix (as seeded in the database)', () => {
  for (const role of ROLES) {
    it(`${role}: database grants match lib/permissions/matrix.ts`, async () => {
      const actor = await seededActor(role);
      for (const permission of PERMISSIONS) expect([permission, decide(actor, permission).outcome]).toEqual([permission, expected(role, permission)]);
    });
  }
});
