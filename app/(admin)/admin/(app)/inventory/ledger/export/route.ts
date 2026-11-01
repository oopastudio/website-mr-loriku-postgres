import { and, desc, eq } from 'drizzle-orm';
import { getStaffSession } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { writeAudit } from '@/lib/audit';
import { decide } from '@/lib/permissions';
import { products, variants } from '@/modules/catalogue/schema';
import { staff } from '@/modules/identity/schema';
import { ledgerEntries, lots, stockItems } from '@/modules/inventory/schema';
import { locations, settings } from '@/modules/platform/schema';
import { ledgerWhere, type LedgerFilters } from '../../queries';

// Stock history as CSV (spec section 3, rule 5). Exports are controlled (data.export) and audited.
const MAX_ROWS = 100_000;
const cell = (v: unknown) => {
  const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  // Quote everything; neutralise spreadsheet formulas
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: Request) {
  const s = await getStaffSession();
  if (!s?.twoFactorPassed) return new Response('Sign in first', { status: 401 });
  const d = decide(s.actor, 'data.export');
  if (d.outcome === 'deny') return new Response('Your role can’t export data', { status: 403 });
  const f = Object.fromEntries(new URL(req.url).searchParams) as LedgerFilters;
  const orgId = s.actor.organisationId;
  const rows = await withOrg(async (tx) => {
    const r = await tx.select({ e: ledgerEntries, sku: variants.sku, variant: variants.title, product: products.title, who: staff.name, lot: lots.code, loc: locations.code })
      .from(ledgerEntries).innerJoin(stockItems, eq(stockItems.id, ledgerEntries.stockItemId)).innerJoin(variants, eq(variants.id, stockItems.variantId))
      .innerJoin(products, eq(products.id, variants.productId)).leftJoin(staff, eq(staff.id, ledgerEntries.staffId)).leftJoin(lots, eq(lots.id, ledgerEntries.lotId))
      .leftJoin(locations, eq(locations.id, ledgerEntries.locationId)).where(and(...ledgerWhere(f))).orderBy(desc(ledgerEntries.id)).limit(MAX_ROWS + 1);
    // Accountant exports above the row limit need approval (spec section 12); approvals arrive in M3
    const key = d.rule?.approvalAboveRowsSetting;
    const [setting] = typeof key === 'string' ? await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, key)) : [];
    const limit = typeof key === 'string' ? Number(setting?.value ?? 5000) : Infinity;
    if (r.length > limit) return null;
    await writeAudit(tx, { organisationId: orgId, action: 'data.export', actorStaffId: s.staff.id, entityType: 'ledger', entityId: 'csv', after: { rows: Math.min(r.length, MAX_ROWS), filters: f } });
    return r.slice(0, MAX_ROWS);
  }, orgId);
  if (!rows) return new Response('This export is over your row limit and needs approval. Narrow the filters.', { status: 403 });
  const head = ['id', 'created_at', 'location', 'sku', 'product', 'variant', 'lot', 'state', 'delta', 'qty_after', 'reason', 'ref_type', 'ref_id', 'note', 'staff', 'group_id'];
  const lines = rows.map(({ e, sku, variant, product, who, lot, loc }) => [e.id, e.createdAt, loc, sku, product, variant, lot, e.state, e.delta, e.qtyAfter, e.reason, e.refType, e.refId, e.note, who, e.groupId].map(cell).join(','));
  return new Response([head.join(','), ...lines].join('\r\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="stock-history_${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' },
  });
}
