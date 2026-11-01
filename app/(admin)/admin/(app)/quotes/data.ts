import 'server-only';
import { asc, eq, ilike, ne, or } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { products, variants } from '@/modules/catalogue/schema';
import { companies } from '@/modules/customers/schema';

export const money = (c: number) => `${c < 0 ? '−' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
/** Cents → the value an input shows ("12.50"). */
export const plain = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));
export const label = (s: string) => s.replace(/_/g, ' ');

export const SERVICES = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' } as const;
export const QUOTE_PILL: Record<string, string> = { draft: '', sent: 'lim', accepted: 'ok', converted: 'ok', declined: 'bad', expired: 'warn' };

export type FoundVariant = { id: number; product: string; variant: string; sku: string | null; priceCents: number };

/** Catalogue variants matching a barcode, SKU or title: for quote lines and exchange items. */
export function findVariants(orgId: number, q: string | undefined): Promise<FoundVariant[]> {
  if (!q?.trim()) return Promise.resolve([]);
  const t = q.trim();
  const like = `%${t.replace(/[%_]/g, '')}%`;
  return withOrg(async (tx) => {
    const rows = await tx.select({ id: variants.id, product: products.title, variant: variants.title, sku: variants.sku, priceCents: variants.priceCents, price: variants.price })
      .from(variants).innerJoin(products, eq(products.id, variants.productId))
      .where(or(eq(variants.barcode, t), ilike(variants.sku, like), ilike(products.title, like), ilike(variants.title, like)))
      .orderBy(asc(products.title), asc(variants.position)).limit(15);
    return rows.map((r) => ({ id: r.id, product: r.product, variant: r.variant, sku: r.sku, priceCents: r.priceCents ?? Math.round(Number(r.price) * 100) }));
  }, orgId);
}

/** Accounts a quote can be made out to (not declined applications). */
export const listCompanies = (orgId: number) =>
  withOrg((tx) => tx.select({ id: companies.id, code: companies.code, name: companies.name, creditLimitCents: companies.creditLimitCents, paymentTermsDays: companies.paymentTermsDays }).from(companies).where(ne(companies.status, 'declined')).orderBy(asc(companies.name)), orgId);
