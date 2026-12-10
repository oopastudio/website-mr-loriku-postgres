import { sql } from 'drizzle-orm';

// Kept free of server-only imports so the seed script can use it.
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/** Every variant gets exactly one stock item (services are untracked). Safe to re-run. */
export async function ensureStockItems(tx: Exec, organisationId: number) {
  await tx.execute(sql`
    insert into stock_items (organisation_id, variant_id, tracked)
    select v.organisation_id, v.id, coalesce(c.stock_tracked, true)
    from variants v join products p on p.id = v.product_id left join categories c on c.id = p.category_id
    where v.organisation_id = ${organisationId}
    on conflict (variant_id) do nothing`);
}
