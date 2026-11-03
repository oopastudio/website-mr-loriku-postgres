import { roleName, ROLES, type RoleKey } from '@/lib/permissions/matrix';
import type { Location } from '@/modules/platform/schema';
import type { Tr } from '@/lib/i18n/tr';

/** Role and location pickers. A Manager only sees the roles they may manage. */
export function RoleFields({ roles = ROLES, locations, language, tr }: { roles?: readonly RoleKey[] | RoleKey[]; locations: Location[]; language?: string | null; tr: Tr }) {
  return (
    <>
      <label>
        {tr('Role')}
        <select name="role" required defaultValue="">
          <option value="" disabled>{tr('Choose…')}</option>
          {roles.map((r) => <option key={r} value={r}>{roleName(r, language)}</option>)}
        </select>
      </label>
      <label>
        {tr('Location')}
        <select name="locationId" defaultValue="">
          <option value="">{tr('All locations')}</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}
        </select>
      </label>
    </>
  );
}
