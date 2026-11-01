import { ROLE_NAMES, ROLES, type RoleKey } from '@/lib/permissions/matrix';
import type { Location } from '@/modules/platform/schema';

/** Role and location pickers. A Manager only sees the roles they may manage. */
export function RoleFields({ roles = ROLES, locations }: { roles?: readonly RoleKey[] | RoleKey[]; locations: Location[] }) {
  return (
    <>
      <label>
        Role
        <select name="role" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {roles.map((r) => <option key={r} value={r}>{ROLE_NAMES[r].en}</option>)}
        </select>
      </label>
      <label>
        Location
        <select name="locationId" defaultValue="">
          <option value="">All locations</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select>
      </label>
    </>
  );
}
