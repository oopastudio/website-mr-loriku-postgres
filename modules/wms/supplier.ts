import { sql } from 'drizzle-orm';

// Kept free of server-only imports so the seed script can use it.
type Exec = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

/**
 * The supplier that stands for the Branditall warehouse: SUP-WMS "Gudang Branditall (WMS)", in USD, kind = 'wms'.
 * Made when missing; an existing one is only marked kind = 'wms' (its name, terms and currency are left alone).
 * Safe to re-run (npm run db:seed).
 */
export async function ensureWmsSupplier(tx: Exec, organisationId: number) {
  await tx.execute(sql`
    insert into suppliers (organisation_id, code, name, country, default_currency, terms_days, lead_time_days, note, kind)
    values (${organisationId}, 'SUP-WMS', 'Gudang Branditall (WMS)', 'TL', 'USD', 0, 3,
            'Branditall warehouse BRD-DIL, the same company. Orders to it are replenishment orders in the WMS; no bills or payments.', 'wms')
    on conflict (organisation_id, code) do update set kind = 'wms'`);
}
