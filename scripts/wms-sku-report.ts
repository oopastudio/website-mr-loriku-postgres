// Variant SKU report for the Branditall warehouse link (phase 1). Every variant stocked at the warehouse needs a
// SKU of its own, because the SKU is its code in the WMS. Lists the variants whose SKU is empty, shared with
// another variant (letter case and spaces ignored) or not a valid WMS code. Reads only; changes nothing.
//
//   npm run wms:sku-report            -> exports/wms-sku-report-<date>.csv
//   npm run wms:sku-report -- staging -> from the staging database
//
// "At warehouse" = the item has a supplier item for the WMS supplier (SUP-WMS). Those rows come first: linking
// is refused for them until their SKU is fixed. The CSV opens in Excel or Google Sheets (UTF-8 with a BOM).
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { connect, rowsOf } from './db';
import { isWmsCode } from '../modules/wms/config';

config({ path: '.env.local', quiet: true });
const staging = process.argv.includes('staging');

type Row = { variant_id: string; stock_item_id: string | null; product_id: string; handle: string; product: string; variant: string; sku: string | null; status: string; at_wms: boolean; same_sku: number };

const csv = (rows: (string | number | null | undefined)[][]) =>
  '﻿' + rows.map((r) => r.map((c) => { const s = c == null ? '' : String(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';

async function main() {
  const { pool, db } = connect(staging);
  try {
    const rows = rowsOf<Row>(await db.execute(sql`
      with keyed as (
        select v.id, nullif(lower(trim(coalesce(v.sku, ''))), '') as k from variants v
      ), counts as (select k, count(*) as n from keyed where k is not null group by k)
      select cast(v.id as text) as variant_id, cast(si.id as text) as stock_item_id, cast(p.id as text) as product_id, p.handle,
             p.title as product, v.title as variant, v.sku, p.status,
             exists (select 1 from supplier_items x join suppliers s on s.id = x.supplier_id where x.stock_item_id = si.id and s.kind = 'wms') as at_wms,
             coalesce(c.n, 0) as same_sku
      from variants v join products p on p.id = v.product_id join keyed on keyed.id = v.id
      left join counts c on c.k = keyed.k left join stock_items si on si.variant_id = v.id
      order by lower(trim(coalesce(v.sku, ''))), p.title, v.position`));

    const problems = rows.flatMap((r) => {
      const sku = r.sku?.trim() ?? '';
      const issue = !sku ? 'Empty' : Number(r.same_sku) > 1 ? 'Duplicate' : !isWmsCode(sku) ? 'Not a valid WMS code' : null;
      if (!issue) return [];
      const note = issue === 'Duplicate' ? `${r.same_sku} variants share this SKU` : issue === 'Not a valid WMS code' ? 'Letters, digits and . _ - / only, at most 64, starting with a letter or digit' : '';
      return [{ r, issue, note }];
    });
    problems.sort((a, b) => Number(b.r.at_wms) - Number(a.r.at_wms) || a.issue.localeCompare(b.issue));

    const header = ['At warehouse', 'Issue', 'SKU', 'Product', 'Variant', 'Product status', 'Web address', 'Variant ID', 'Stock item ID', 'Note', 'New SKU'];
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
    const dir = path.join(process.cwd(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wms-sku-report-${day}.csv`);
    fs.writeFileSync(file, csv([header, ...problems.map(({ r, issue, note }) => [r.at_wms ? 'yes' : '', issue, r.sku, r.product, r.variant, r.status, `/products/${r.handle}`, r.variant_id, r.stock_item_id, note, ''])]));

    const count = (issue: string, wms = false) => problems.filter((p) => p.issue === issue && (!wms || p.r.at_wms)).length;
    const groups = new Set(problems.filter((p) => p.issue === 'Duplicate').map((p) => p.r.sku!.trim().toLowerCase())).size;
    console.log(`${rows.length} variants, ${problems.length} with a SKU problem → ${path.relative(process.cwd(), file)}`);
    console.log(`Empty: ${count('Empty')} · duplicate: ${count('Duplicate')} (in ${groups} SKUs) · not a valid WMS code: ${count('Not a valid WMS code')}`);
    console.log(`Stocked at the warehouse with a problem: ${problems.filter((p) => p.r.at_wms).length} (empty ${count('Empty', true)}, duplicate ${count('Duplicate', true)}, invalid ${count('Not a valid WMS code', true)})`);
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
