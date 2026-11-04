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

const TET_MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const dili = (d: Date, tz = 'Asia/Dili') => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));

/** A moment in Dili time: "15 Nov 2026, 5:06 pm", or in Tetun "15 Nov 2026, 17:06". */
export const fmtDate = (d: Date | null | undefined, lang?: string) => {
  if (!d) return '—';
  if (lang !== 'tet') return d.toLocaleString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium', timeStyle: 'short' });
  const p = dili(d);
  return `${Number(p.day)} ${TET_MONTHS[Number(p.month) - 1]} ${p.year}, ${p.hour}:${p.minute}`;
};
/** A calendar day stored as YYYY-MM-DD, shown like fmtDate's date part: "15 Nov 2026". */
export const fmtDay = (d: string | null | undefined, lang?: string) => {
  if (!d) return '—';
  if (lang !== 'tet') return new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', dateStyle: 'medium' });
  const [y, m, day] = d.slice(0, 10).split('-');
  return `${Number(day)} ${TET_MONTHS[Number(m) - 1]} ${y}`;
};
