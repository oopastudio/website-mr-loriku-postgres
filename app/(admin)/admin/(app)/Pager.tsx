import { staffTr } from '@/lib/i18n/server';

/** Previous / next links for paged lists. `href` builds the link for a page number. */
export async function Pager({ page, hasMore, href }: { page: number; hasMore: boolean; href: (p: number) => string }) {
  if (page === 1 && !hasMore) return null;
  const tr = await staffTr();
  return (
    <nav className="adm-pager" aria-label={tr('Pages')}>
      {page > 1 ? <a className="adm-btn ghost small" href={href(page - 1)}>{tr('← Previous')}</a> : <span />}
      <span className="adm-muted">{tr('Page {n}', { n: page })}</span>
      {hasMore ? <a className="adm-btn ghost small" href={href(page + 1)}>{tr('Next →')}</a> : <span />}
    </nav>
  );
}

/** Builds a URL from the current filters plus changes; empty values are dropped. */
export function withParams(path: string, params: Record<string, string | number | undefined | null>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}
