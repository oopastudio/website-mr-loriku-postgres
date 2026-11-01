import { FIND_LIMIT } from '@/modules/catalogue/search';

/** Under an item finder's results: says when there may be more matches than shown, and how to narrow them. */
export function FindMore({ count, find }: { count: number; find?: string }) {
  if (!find || count < FIND_LIMIT) return null;
  return <p className="adm-muted">Showing the first {FIND_LIMIT} matches. Add a colour or size to narrow it, e.g. “{find.trim()} navy M”.</p>;
}
