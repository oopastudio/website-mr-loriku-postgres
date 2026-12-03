import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/lib/db/client';
import type { ApprovalRequest } from '@/modules/approvals/schema';
import { products, variants } from '@/modules/catalogue/schema';
import { lots, stockItems, stockLevels } from '@/modules/inventory/schema';
import { ADJUST_KINDS } from '@/modules/inventory/service';
import { locations } from '@/modules/platform/schema';
import { orders } from '@/modules/sales/schema';
import { quoteLines } from '@/modules/orders/schema';

// What an approval request is for, from its `details`, so the approver sees the item, quantities and amounts
// rather than "For stock item 41" (29 Nov test, M4 and round 2 R2-L1).

const d = (r: ApprovalRequest) => (r.details ?? {}) as Record<string, unknown>;
const num = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** An approval whose 30 minutes have passed is shown as expired, before the worker marks it (R2-L10). */
export function shownStatus(r: Pick<ApprovalRequest, 'status' | 'expiresAt'>, now = Date.now()) {
  return (r.status === 'approved' || r.status === 'approved_with_changes') && r.expiresAt && r.expiresAt.getTime() < now ? 'expired' : r.status;
}

/** The headline amount: a free-text-only quote gives nothing off the list price, so it shows the free-text value. */
export function headline(r: ApprovalRequest): { cents: number | null; kind: 'amount' | 'free_text' | 'rows' | 'none' } {
  const x = d(r);
  if (r.type === 'discount' && r.refType === 'quote' && !r.amountCents && num(x.freeTextCents) != null) return { cents: num(x.freeTextCents), kind: 'free_text' };
  if (r.type === 'export') return { cents: num(x.rows), kind: 'rows' };
  return r.amountCents == null ? { cents: null, kind: 'none' } : { cents: r.amountCents, kind: 'amount' };
}

export type StockFacts = { item: string; sku: string | null; location: string | null; lot: string | null; onHand: { available: number; damaged: number; onHold: number } | null };
export type DepositFacts = { number: string; totalCents: number; depositCents: number; status: string };
export type QuoteLineFacts = { title: string; sku: string | null; quantity: number; unitPriceCents: number; listCents: number | null; freeText: boolean };

/** The records a request points at, for the detail page. */
export async function facts(tx: Tx, r: ApprovalRequest): Promise<{ stock?: StockFacts; deposit?: DepositFacts; quoteLines?: QuoteLineFacts[] }> {
  const x = d(r);
  if (r.type === 'stock_adjust') {
    const stockItemId = num(x.stockItemId) ?? num(r.refId);
    if (stockItemId == null) return {};
    const [it] = await tx.select({ product: products.title, variant: variants.title, sku: variants.sku }).from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId)).where(eq(stockItems.id, stockItemId));
    const locationId = num(x.locationId);
    const [loc] = locationId != null ? await tx.select({ name: locations.name, code: locations.code }).from(locations).where(eq(locations.id, locationId)) : [];
    const lotId = num(x.lotId);
    const [lot] = lotId != null ? await tx.select({ code: lots.code }).from(lots).where(eq(lots.id, lotId)) : [];
    const newLot = x.newLot as { code?: string } | null | undefined;
    const [lvl] = locationId != null ? await tx.select({ available: stockLevels.available, damaged: stockLevels.damaged, onHold: stockLevels.onHold }).from(stockLevels).where(and(eq(stockLevels.stockItemId, stockItemId), eq(stockLevels.locationId, locationId))) : [];
    return {
      stock: {
        item: it ? (it.variant && it.variant !== 'Default Title' ? `${it.product} · ${it.variant}` : it.product) : `#${stockItemId}`, sku: it?.sku ?? null,
        location: loc ? `${loc.name} (${loc.code})` : null, lot: lot?.code ?? (newLot ? `${newLot.code || 'new lot'}` : null), onHand: lvl ?? (locationId != null ? { available: 0, damaged: 0, onHold: 0 } : null),
      },
    };
  }
  // The quote's lines, so the approver sees what the free-text items and prices are (QA loop 2026-12-03, L1 O-12)
  if (r.type === 'discount' && r.refType === 'quote' && num(r.refId) != null) {
    const rows = await tx.select({ title: quoteLines.title, sku: quoteLines.sku, quantity: quoteLines.quantity, unitPriceCents: quoteLines.unitPriceCents, variantId: quoteLines.variantId, listCents: variants.priceCents })
      .from(quoteLines).leftJoin(variants, eq(variants.id, quoteLines.variantId)).where(eq(quoteLines.quoteId, num(r.refId)!)).orderBy(quoteLines.position);
    return { quoteLines: rows.map((l) => ({ title: l.title, sku: l.sku, quantity: l.quantity, unitPriceCents: l.unitPriceCents, listCents: l.listCents ?? null, freeText: l.variantId == null })) };
  }
  if (r.type === 'deposit_change' && r.refType === 'order') {
    const [o] = await tx.select({ number: orders.number, totalCents: orders.totalCents, depositCents: orders.depositDueCents, status: orders.status }).from(orders).where(eq(orders.id, Number(r.refId)));
    return o ? { deposit: o } : {};
  }
  return {};
}

export type Summary = { text: string; quantity?: number | null; rows?: number | null };

/** A short "what" for the list: item and quantity, order number, quote number, report and rows. */
export async function summaries(tx: Tx, rows: ApprovalRequest[]): Promise<Map<number, Summary>> {
  const out = new Map<number, Summary>();
  const itemIds = [...new Set(rows.filter((r) => r.type === 'stock_adjust').map((r) => num(d(r).stockItemId) ?? num(r.refId)).filter((v): v is number => v != null))];
  const items = itemIds.length ? await tx.select({ id: stockItems.id, product: products.title, variant: variants.title }).from(stockItems).innerJoin(variants, eq(variants.id, stockItems.variantId)).innerJoin(products, eq(products.id, variants.productId)).where(inArray(stockItems.id, itemIds)) : [];
  const orderIds = [...new Set(rows.filter((r) => r.type === 'deposit_change' && r.refType === 'order').map((r) => Number(r.refId)).filter(Number.isSafeInteger))];
  const ords = orderIds.length ? await tx.select({ id: orders.id, number: orders.number }).from(orders).where(inArray(orders.id, orderIds)) : [];
  for (const r of rows) {
    const x = d(r);
    if (r.type === 'stock_adjust') {
      const it = items.find((i) => i.id === (num(x.stockItemId) ?? num(r.refId)));
      out.set(r.id, { text: it ? (it.variant && it.variant !== 'Default Title' ? `${it.product} · ${it.variant}` : it.product) : '', quantity: num(x.quantity) });
    } else if (r.type === 'deposit_change') out.set(r.id, { text: ords.find((o) => o.id === Number(r.refId))?.number ?? String(x.number ?? '') });
    else if (r.type === 'export') out.set(r.id, { text: x.kind === 'journal' ? `${x.from ?? ''} – ${x.to ?? ''}` : String(x.number ?? x.kind ?? ''), rows: num(x.rows) });
    else if (x.number != null) out.set(r.id, { text: String(x.number) });
    // A return's sale number is details.order; a till sale shows its items (QA loop 2026-12-03, L1 T-9)
    else if (x.order != null) out.set(r.id, { text: String(x.order) });
    else if (r.refType === 'cart' && Array.isArray(x.items)) out.set(r.id, { text: (x.items as { title?: string }[]).map((l) => l.title ?? '').filter(Boolean).slice(0, 3).join(', ') + ((x.items as unknown[]).length > 3 ? '…' : '') });
  }
  return out;
}

export const kindLabel = (k: unknown) => (typeof k === 'string' && k in ADJUST_KINDS ? ADJUST_KINDS[k as keyof typeof ADJUST_KINDS].label : String(k ?? ''));
