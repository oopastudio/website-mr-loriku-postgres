import 'server-only';
import { decide, type Actor } from '@/lib/permissions';

// Who sees which report (spec section 4 report.view scopes and section 8 audiences).
export const REPORTS = {
  sales: { label: 'Daily sales', scopes: ['sales', 'finance', 'own_shift'] },
  tenders: { label: 'Payments by tender', scopes: ['finance'] },
  products: { label: 'Sales by product', scopes: ['sales'] },
  stock: { label: 'Stock on hand and value', scopes: ['stock', 'finance'] },
  profit: { label: 'Profit by category', scopes: ['finance'] },
  purchases: { label: 'Purchases by supplier', scopes: ['finance', 'purchasing'] },
  payables: { label: 'Aged payables', scopes: ['finance'] },
  receivables: { label: 'Aged receivables', scopes: ['finance'] },
  day: { label: 'End of day', scopes: [] as string[] },
} as const;
export type ReportKey = keyof typeof REPORTS;

/** Which reports this person can open, and whether they only see their own sales (Cashier: own shift). */
export function reportAccess(actor: Actor) {
  const d = decide(actor, 'report.view');
  if (d.outcome === 'allow') return { keys: Object.keys(REPORTS) as ReportKey[], ownOnly: false };
  if (d.outcome !== 'limited') return { keys: [] as ReportKey[], ownOnly: false };
  const scope = (d.rule.scope as string[] | undefined) ?? [];
  const keys = (Object.keys(REPORTS) as ReportKey[]).filter((k) => REPORTS[k].scopes.some((s) => scope.includes(s)) && (k !== 'profit' || seesCost(actor)));
  return { keys, ownOnly: scope.includes('own_shift') && !scope.includes('sales') && !scope.includes('finance') };
}

/** Costs, margins and stock value are for roles with cost.view (Sales Staff see costs only on purchase orders). */
export const seesCost = (actor: Actor) => decide(actor, 'cost.view').outcome === 'allow';
/** CSV export is data.export: the Owner, and the Accountant up to the row limit (above it, with approval). */
export const canExport = (actor: Actor) => decide(actor, 'data.export').outcome !== 'deny';

/** What a report export is called in its approval request: the report and the exact range (29 Nov test, M13). */
export const reportExportRef = (key: ReportKey, range: { from: string; to: string; locationId: number | null }) => `report:${key}:${range.from}:${range.to}:${range.locationId ?? 'all'}`;
