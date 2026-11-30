// The order lots are picked in (29 Nov test, R2-M12): lots that haven't expired first, earliest expiry first,
// then lots with no expiry, and lots already past their expiry last, so a sale or order never takes expired
// stock while good stock is there. Use it as `.orderBy(...lotPickOrder())` on a query that joins `lots`.

import { asc, sql } from 'drizzle-orm';
import { lots } from './schema';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());

export function lotPickOrder(day = today()) {
  return [
    sql`(${lots.expiresOn} is not null and ${lots.expiresOn} < ${day})`, // expired last
    sql`${lots.expiresOn} is null`, // then no expiry after the dated lots
    asc(lots.expiresOn),
    asc(lots.id),
  ] as const;
}
