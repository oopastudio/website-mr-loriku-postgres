// The date picker above Shopify-style lists (Orders, Products): today, the last 7 or 30 days,
// each compared with the same stretch one period earlier.
import { diliToday } from './data';

export const DAY = 864e5;
export const PERIODS = [
  { key: 'today', days: 1, label: 'Today', compare: 'Compared to yesterday up to the current hour' },
  { key: '7d', days: 7, label: 'Last 7 days', compare: 'Compared to the previous 7 days' },
  { key: '30d', days: 30, label: 'Last 30 days', compare: 'Compared to the previous 30 days' },
] as const;
export type Period = (typeof PERIODS)[number];

/** The chosen period and its time windows: [from, to) now and [prevFrom, prevTo) before it. */
export function periodOf(key: string | undefined, fallback: Period['key'] = 'today') {
  const period: Period = PERIODS.find((x) => x.key === key) ?? PERIODS.find((x) => x.key === fallback)!;
  const now = Date.now();
  const from = diliToday().getTime() - (period.days - 1) * DAY;
  const span = period.days * DAY;
  return { period, from: new Date(from), to: new Date(now + 60e3), prevFrom: new Date(from - span), prevTo: new Date(now - span) };
}

/** Percentage change, or null when there is nothing to compare with. */
export const change = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
