// One reader for every back-office money field (QA loop 2026-12-03, SO3-1). Each form used to strip commas
// as thousands separators, so "12,50" (a decimal comma, as people write prices in Timor-Leste) was saved as
// $1,250.00. Here a comma followed by 1 or 2 digits at the end is the decimal point; commas before groups of
// 3 digits are thousands separators; anything else is refused. Safe to import in client components.

export const MONEY_INPUT_ERROR = 'Enter the amount like 12.50.';

/** Cents from "12.50", "12,50", "12,5", "1,250", "1,250.00", "$12.50" or "-3.00"; 0 for blank; NaN when it
 *  can't be read for certain (e.g. "1.250,00", "12.505", "1,25,0", "abc"). */
export function moneyCents(raw: unknown): number {
  let t = String(raw ?? '').replace(/[\s$]/g, '').replace(/^USD/i, '');
  if (t === '') return 0;
  let sign = 1;
  if (t.startsWith('-') || t.startsWith('−')) { sign = -1; t = t.slice(1); }
  let n: string;
  if (/^\d+(\.\d{1,2})?$/.test(t) || /^\.\d{1,2}$/.test(t)) n = t;
  else if (/^\d+,\d{1,2}$/.test(t)) n = t.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) n = t.replace(/,/g, '');
  else return NaN;
  const cents = Math.round(Number(n) * 100);
  return Number.isSafeInteger(cents) ? sign * cents : NaN;
}

/** As moneyCents, but null for a blank field. */
export function moneyCentsOrNull(raw: unknown): number | null {
  return String(raw ?? '').trim() === '' ? null : moneyCents(raw);
}
