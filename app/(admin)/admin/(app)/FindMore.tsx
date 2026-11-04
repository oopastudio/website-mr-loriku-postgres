import { staffTr } from '@/lib/i18n/server';
import { FIND_LIMIT } from '@/modules/catalogue/search';

/** Under an item finder's results: says when there may be more matches than shown, and how to narrow them. */
export async function FindMore({ count, find }: { count: number; find?: string }) {
  if (!find || count < FIND_LIMIT) return null;
  const tr = await staffTr();
  return <p className="adm-muted">{tr('Showing the first {n} matches. Add a colour or size to narrow it, e.g. “{example}”.', { n: FIND_LIMIT, example: `${find.trim()} navy M` })}</p>;
}
