import 'server-only';
import { asc, eq } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { locations } from '@/modules/platform/schema';
import { roles, staffRoles } from '@/modules/identity/schema';

export const listLocations = (orgId: number) => withOrg((tx) => tx.select().from(locations).orderBy(asc(locations.code)), orgId);

export const staffRoleRows = (orgId: number, staffId?: number) =>
  withOrg(
    (tx) => {
      const q = tx.select({ id: staffRoles.id, staffId: staffRoles.staffId, role: roles.key, locationId: staffRoles.locationId }).from(staffRoles).innerJoin(roles, eq(roles.id, staffRoles.roleId));
      return staffId ? q.where(eq(staffRoles.staffId, staffId)) : q;
    },
    orgId,
  );

export const fmtDate = (d: Date | null | undefined) => (d ? d.toLocaleString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium', timeStyle: 'short' }) : '—');
