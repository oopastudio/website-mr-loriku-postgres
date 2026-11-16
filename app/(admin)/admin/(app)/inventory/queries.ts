import 'server-only';
import { asc, eq, gte, lt, lte, sql, type SQL } from 'drizzle-orm';
import { ledgerEntries } from '@/modules/inventory/schema';
import { REASONS } from '@/modules/inventory/service';
import { withOrg } from '@/lib/db/client';
import { sha256 } from '@/lib/crypto';
import { categories } from '@/modules/catalogue/schema';

export const PAGE_SIZE = 50;

/** Category id → "PPE › Hand › Cut-resistant gloves", and the leaf categories for pickers. */
export async function categoryIndex(orgId: number) {
  const rows = await withOrg((tx) => tx.select().from(categories).orderBy(asc(categories.depth), asc(categories.position)), orgId);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const label = (id: number | null | undefined): string => {
    const parts: string[] = [];
    for (let c = id ? byId.get(id) : undefined; c; c = c.parentId ? byId.get(c.parentId) : undefined) parts.unshift(c.nameEn);
    return parts.join(' › ');
  };
  const parents = new Set(rows.map((r) => r.parentId).filter(Boolean));
  // Open leaves in tree order (depth-first); a closed category and everything under it is left out
  const leaves: { id: number; label: string; path: string }[] = [];
  const walk = (parentId: number | null) => {
    for (const c of rows.filter((r) => r.parentId === parentId && r.active).sort((a, b) => a.position - b.position)) {
      if (parents.has(c.id)) walk(c.id);
      else leaves.push({ id: c.id, label: label(c.id), path: c.path });
    }
  };
  walk(null);
  return { rows, byId, label, leaves };
}

/** Total on hand (all on-hand states, all locations) per variant. */
export const onHandSql = sql<number>`coalesce((select sum(sl.available + sl.committed + sl.damaged + sl.on_hold) from stock_levels sl join stock_items si on si.id = sl.stock_item_id where si.variant_id = variants.id), 0)`.mapWith(Number);

export const pageOf = (p?: string) => Math.max(1, Number(p) || 1);

export type LedgerFilters = { item?: string; location?: string; reason?: string; staff?: string; from?: string; to?: string; before?: string };

const FILTER_KEYS = ['item', 'location', 'reason', 'staff', 'from', 'to'] as const;
/** Just the filters, for links and for naming an export (an approval covers exactly these filters). */
export const ledgerFilters = (f: Record<string, string | undefined>) => Object.fromEntries(FILTER_KEYS.filter((k) => f[k]).map((k) => [k, f[k]!])) as Record<string, string>;
export const ledgerExportRef = (f: Record<string, string | undefined>) => `ledger:${sha256(JSON.stringify(ledgerFilters(f))).slice(0, 24)}`;

/** Shared with the CSV export. Dates are Dili days. */
export function ledgerWhere(f: LedgerFilters): SQL[] {
  const w: SQL[] = [];
  if (Number(f.item)) w.push(eq(ledgerEntries.stockItemId, Number(f.item)));
  if (Number(f.location)) w.push(eq(ledgerEntries.locationId, Number(f.location)));
  if (f.reason && (REASONS as readonly string[]).includes(f.reason)) w.push(eq(ledgerEntries.reason, f.reason));
  if (Number(f.staff)) w.push(eq(ledgerEntries.staffId, Number(f.staff)));
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) w.push(gte(ledgerEntries.createdAt, new Date(`${f.from}T00:00:00+09:00`)));
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) w.push(lte(ledgerEntries.createdAt, new Date(`${f.to}T23:59:59.999+09:00`)));
  if (Number(f.before)) w.push(lt(ledgerEntries.id, Number(f.before)));
  return w;
}

