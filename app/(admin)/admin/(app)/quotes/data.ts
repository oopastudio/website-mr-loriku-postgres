import 'server-only';
import { and, asc, eq, notInArray, or } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { products, variants } from '@/modules/catalogue/schema';
import { bySize, FIND_LIMIT, itemMatch } from '@/modules/catalogue/search';
import { companies } from '@/modules/customers/schema';
import { accountPrices } from '@/modules/orders/quotes';

export const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
/** Cents → the value an input shows ("12.50"). */
export const plain = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));
export const label = (s: string) => s.replace(/_/g, ' ');

export const SERVICES = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' } as const;
export const QUOTE_PILL: Record<string, string> = { draft: '', sent: 'lim', accepted: 'ok', converted: 'ok', declined: 'bad', expired: 'warn' };

export type FoundVariant = { id: number; product: string; variant: string; sku: string | null; priceCents: number };

/** Catalogue variants matching a barcode, SKU or title: for quote lines and exchange items. */
export function findVariants(orgId: number, q: string | undefined, companyId?: number | null): Promise<FoundVariant[]> {
  if (!q?.trim()) return Promise.resolve([]);
  return withOrg(async (tx) => {
    const rows = bySize(await tx.select({ id: variants.id, product: products.title, variant: variants.title, sku: variants.sku, priceCents: variants.priceCents, price: variants.price })
      .from(variants).innerJoin(products, eq(products.id, variants.productId))
      .where(itemMatch(q)).orderBy(asc(products.title), asc(variants.position)).limit(FIND_LIMIT));
    // With an account chosen, found items come at the account's special or price-list price (QA loop 2026-12-03, S2-1)
    const own = companyId ? await accountPrices(tx, companyId, rows.map((r) => ({ variantId: r.id, quantity: 1 }))) : new Map<number, { own: number | null }>();
    return rows.map((r) => ({ id: r.id, product: r.product, variant: r.variant, sku: r.sku, priceCents: own.get(r.id)?.own ?? r.priceCents ?? Math.round(Number(r.price) * 100) }));
  }, orgId);
}

/** Accounts a quote can be made out to: not declined, and not applications still waiting for a decision
 *  (QA loop 2026-12-03, S2-18), except the account the quote already has. */
export const listCompanies = (orgId: number, keepId?: number | null) =>
  withOrg((tx) => tx.select({ id: companies.id, code: companies.code, name: companies.name, creditLimitCents: companies.creditLimitCents, paymentTermsDays: companies.paymentTermsDays }).from(companies)
    .where(keepId ? or(notInArray(companies.status, ['declined', 'applied']), eq(companies.id, keepId)) : and(notInArray(companies.status, ['declined', 'applied']))).orderBy(asc(companies.name)), orgId);
