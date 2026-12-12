// Writes the SKUs, barcodes and weights from a checked proposal CSV (see modules/wms/sku-proposal.ts).
//
//   npm run wms:sku-apply -- exports/wms-sku-proposal-<date>.csv            dry run: checks and lists, writes nothing
//   npm run wms:sku-apply -- exports/wms-sku-proposal-<date>.csv --apply    writes, in one transaction
//   add "staging" for the staging database
//
// Every row is checked first: a valid WMS code, unique across the whole catalogue, the variant's SKU unchanged since
// the export, not an item already linked in the WMS. While any row is wrong nothing is written. Before writing, an
// undo file is saved next to the CSV (applying it puts the old SKUs and weights back; a barcode added where there was
// none stays). Take a database backup before applying to production.
//
// Items already stocked at the warehouse whose link is pending or in error: sync them again afterwards under
// Settings → Warehouse (WMS) → "Sync all not linked".
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { connect } from './db';
import { applyChanges, checkChanges, undoCsv } from '../modules/wms/sku-proposal';

config({ path: '.env.local', quiet: true });
const args = process.argv.slice(2);
const staging = args.includes('staging');
const write = args.includes('--apply');
const file = args.find((a) => !a.startsWith('--') && a !== 'staging');

async function main() {
  if (!file || !fs.existsSync(file)) throw new Error('Give the proposal CSV: npm run wms:sku-apply -- exports/wms-sku-proposal-<date>.csv [--apply]');
  const { pool, db } = connect(staging);
  try {
    await db.transaction(async (tx) => {
      // Lock the catalogue against other SKU edits while checking and writing
      if (write) await tx.execute(sql`lock table variants in share row exclusive mode`);
      const checked = await checkChanges(tx, fs.readFileSync(file, 'utf8'));
      if (checked.restore) console.log('Undo file: the old values are put back exactly.');
      const n = (k: 'sku' | 'barcode' | 'grams') => checked.changes.filter((c) => c[k] !== undefined).length;
      console.log(`${checked.changes.length} variants to change (SKU ${n('sku')}, barcode ${n('barcode')}, weight ${n('grams')}); ${checked.unchanged} unchanged.`);
      for (const c of checked.changes.slice(0, 15)) console.log(`  ${c.variantId}  ${c.old.sku ?? '(none)'} -> ${c.sku ?? c.old.sku ?? '(none)'}  ${c.product}${c.variant && c.variant !== 'Default Title' ? ` (${c.variant})` : ''}`);
      if (checked.changes.length > 15) console.log(`  … and ${checked.changes.length - 15} more`);
      if (checked.errors.length) {
        console.log(`\n${checked.errors.length} problems; nothing was written. Fix the file and run again:`);
        for (const e of checked.errors.slice(0, 50)) console.log(`  ${e}`);
        if (checked.errors.length > 50) console.log(`  … and ${checked.errors.length - 50} more`);
        process.exitCode = 1;
        return;
      }
      if (!write) {
        console.log('\nDry run: nothing was written. Add --apply to write these changes.');
        return;
      }
      if (!checked.changes.length) return void console.log('Nothing to write.');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const undo = path.join(path.dirname(file), `wms-sku-undo-${stamp}.csv`);
      fs.writeFileSync(undo, undoCsv(checked));
      const written = await applyChanges(tx, checked);
      console.log(`\nWritten: ${written} variants. Undo file: ${path.relative(process.cwd(), undo)} (npm run wms:sku-apply -- ${path.relative(process.cwd(), undo)} --apply)`);
    });
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
