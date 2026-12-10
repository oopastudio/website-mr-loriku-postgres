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

const dili = (d: Date, tz = 'Asia/Dili') => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((p) => [p.type, p.value]));

// Non-breaking spaces inside the date and the time, so a narrow table column breaks only after the comma
// ("15 Nov 2026," / "5:06 pm"), never mid-date.
const keep = (s: string) => s.replace(/[ \u202f]/g, '\u00a0').replace(/,\u00a0/g, ', ');

/** A moment in Dili time: "15 Nov 2026, 5:06 pm". */
export const fmtDate = (d: Date | null | undefined) => {
  if (!d) return '—';
  return keep(d.toLocaleString('en-AU', { timeZone: 'Asia/Dili', dateStyle: 'medium', timeStyle: 'short' }));
};
const diliDay = (d: Date) => { const p = dili(d); return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)); };
/** Start of today in Dili (UTC+9, no daylight saving). */
export const diliToday = () => new Date(diliDay(new Date()) - 9 * 3600e3);
/** Like fmtDate, but recent moments read like Shopify's lists: "Today at 8:19 am", "Yesterday at 4:46 pm", "Monday at 2:34 pm". */
export const fmtWhen = (d: Date | null | undefined) => {
  if (!d) return '—';
  const ago = Math.round((diliDay(new Date()) - diliDay(d)) / 864e5);
  if (ago < 0 || ago > 6) return fmtDate(d);
  const time = d.toLocaleTimeString('en-AU', { timeZone: 'Asia/Dili', timeStyle: 'short' });
  const day = ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : new Date(diliDay(d)).toLocaleDateString('en-AU', { timeZone: 'UTC', weekday: 'long' });
  return keep(`${day} at ${time}`);
};
/** A calendar day stored as YYYY-MM-DD, shown like fmtDate's date part: "15 Nov 2026". */
export const fmtDay = (d: string | null | undefined) => {
  if (!d) return '—';
  return keep(new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', dateStyle: 'medium' }));
};
