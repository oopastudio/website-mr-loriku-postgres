import { roleName, ROLES, type RoleKey } from '@/lib/permissions/matrix';
import type { Location } from '@/modules/platform/schema';

/** Role and location pickers. A Manager only sees the roles they may manage. */
export function RoleFields({ roles = ROLES, locations, language }: { roles?: readonly RoleKey[] | RoleKey[]; locations: Location[]; language?: string | null }) {
  return (
    <>
      <label>
        Role
        <select name="role" required defaultValue="">
          <option value="" disabled>Choose…</option>
          {roles.map((r) => <option key={r} value={r}>{roleName(r, language)}</option>)}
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
