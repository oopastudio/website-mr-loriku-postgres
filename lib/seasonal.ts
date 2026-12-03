// Seasonal decorations (Han, 2 Dec 2026). Christmas decor shows from 1 December to 6 January
// (Epiphany, when decorations come down in Timor-Leste) and hides itself the rest of the year.
// CHRISTMAS_DECOR=on or off in the environment overrides the dates, e.g. to preview it in July.

/** Dili time (UTC+9), so the switch happens at local midnight rather than the server's. */
function diliDate(now: Date) {
  const d = new Date(now.getTime() + 9 * 3600_000);
  return { month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export function christmasDecorOn(now = new Date()): boolean {
  const flag = (process.env.CHRISTMAS_DECOR ?? '').toLowerCase();
  if (flag === 'on') return true;
  if (flag === 'off') return false;
  const { month, day } = diliDate(now);
  return month === 12 || (month === 1 && day <= 6);
}
