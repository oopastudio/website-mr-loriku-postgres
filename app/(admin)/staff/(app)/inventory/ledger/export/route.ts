import { and, desc, eq } from 'drizzle-orm';
import { getStaffSession } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { PermissionDenied } from '@/lib/permissions';
import { ApprovalError } from '@/modules/approvals/service';
import { authoriseExport, ExportNeedsApproval } from '@/modules/finance/exports';
import { products, variants } from '@/modules/catalogue/schema';
import { staff } from '@/modules/identity/schema';
import { ledgerEntries, lots, stockItems } from '@/modules/inventory/schema';
import { locations } from '@/modules/platform/schema';
import { ledgerExportRef, ledgerFilters, ledgerWhere, type LedgerFilters } from '../../queries';

// Stock history as CSV (spec section 3, rule 5). Exports are controlled (data.export, with approval above the
// Accountant's row limit) and audited.
const MAX_ROWS = 100_000;
const cell = (v: unknown) => {
  if (typeof v === 'number') return String(v); // plain numbers, negatives included, so spreadsheets can add them (29 Nov test)
  const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v);
  // Quote everything; neutralise spreadsheet formulas
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export async function GET(req: Request) {
  const s = await getStaffSession();
  if (!s?.twoFactorPassed) return new Response('Sign in first', { status: 401 });
  const f = Object.fromEntries(new URL(req.url).searchParams) as LedgerFilters & { approval?: string };
  const orgId = s.actor.organisationId;
  let rows;
  try {
    rows = await withOrg(async (tx) => {
      const r = await tx.select({ e: ledgerEntries, sku: variants.sku, variant: variants.title, product: products.title, who: staff.name, lot: lots.code, loc: locations.code })
        .from(ledgerEntries).innerJoin(stockItems, eq(stockItems.id, ledgerEntries.stockItemId)).innerJoin(variants, eq(variants.id, stockItems.variantId))
        .innerJoin(products, eq(products.id, variants.productId)).leftJoin(staff, eq(staff.id, ledgerEntries.staffId)).leftJoin(lots, eq(lots.id, ledgerEntries.lotId))
        .leftJoin(locations, eq(locations.id, ledgerEntries.locationId)).where(and(...ledgerWhere(f))).orderBy(desc(ledgerEntries.id)).limit(MAX_ROWS);
      // The Accountant's exports above the row limit need an approval for exactly these filters (spec section 12)
      await authoriseExport(tx, s.actor, { refId: ledgerExportRef(f), rows: r.length, approvalId: Number(f.approval) || null, range: { kind: 'ledger', filters: ledgerFilters(f) } });
      return r;
    }, orgId);
  } catch (e) {
    if (e instanceof PermissionDenied) return new Response('Your role can’t export data', { status: 403 });
    if (e instanceof ExportNeedsApproval) return Response.redirect(new URL(`/staff/inventory/ledger?${new URLSearchParams({ ...ledgerFilters(f), needs: String(e.rows) })}`, req.url), 303);
    if (e instanceof ApprovalError) return new Response(e.message, { status: 403 });
    throw e;
  }
  const head = ['id', 'created_at', 'location', 'sku', 'product', 'variant', 'lot', 'state', 'delta', 'qty_after', 'reason', 'ref_type', 'ref_id', 'note', 'staff', 'group_id'];
  const lines = rows.map(({ e, sku, variant, product, who, lot, loc }) => [e.id, e.createdAt, loc, sku, product, variant, lot, e.state, e.delta, e.qtyAfter, e.reason, e.refType, e.refId, e.note, who, e.groupId].map(cell).join(','));
  return new Response([head.join(','), ...lines].join('\r\n'), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="stock-history_${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' },
  });
}
