// Proposes a SKU of its own for every variant (see modules/wms/sku-proposal.ts). Reads only; changes nothing.
//
//   npm run wms:sku-propose                          active products -> exports/wms-sku-proposal-<date>.csv
//   npm run wms:sku-propose -- --wms                 only items stocked at the warehouse (SUP-WMS supplier items)
//   npm run wms:sku-propose -- --brand="Biz Collection"   one brand (several: --brand=A --brand=B)
//   npm run wms:sku-propose -- --all                 draft and archived products too
//   npm run wms:sku-propose -- --changes             only the variants whose SKU would change
//   add "staging" to read the staging database
//
// Check the CSV in Excel or Google Sheets: change any Proposed SKU, fill Barcode and Weight (g), keep the other
// columns as they are, save as CSV and run wms:sku-apply on it.
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { connect } from './db';
import { PROPOSAL_HEADER, proposalRow, proposeSkus, readCatalogue, toCsv } from '../modules/wms/sku-proposal';

config({ path: '.env.local', quiet: true });
const args = process.argv.slice(2);
const staging = args.includes('staging');
const brands = args.filter((a) => a.startsWith('--brand=')).map((a) => a.slice(8).trim().toLowerCase()).filter(Boolean);

async function main() {
  const { pool, db } = connect(staging);
  try {
    const catalogue = await readCatalogue(db);
    const scope = catalogue.filter((v) =>
      (args.includes('--all') || v.status === 'active') && (!args.includes('--wms') || v.atWms) && (!brands.length || brands.includes(v.brand.trim().toLowerCase())));
    const proposals = proposeSkus(catalogue, scope);
    const rows = args.includes('--changes') ? proposals.filter((p) => p.source !== 'keep') : proposals;
    // Warehouse items first, then by product as in the catalogue
    rows.sort((a, b) => Number(b.atWms) - Number(a.atWms));

    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dili' }).format(new Date());
    const dir = path.join(process.cwd(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wms-sku-proposal-${day}.csv`);
    fs.writeFileSync(file, toCsv([[...PROPOSAL_HEADER], ...rows.map(proposalRow)]));

    const changed = proposals.filter((p) => p.source !== 'keep');
    const suffixed = changed.filter((p) => p.note.includes('was taken')).length;
    console.log(`${catalogue.length} variants in the catalogue, ${scope.length} in scope -> ${path.relative(process.cwd(), file)} (${rows.length} rows)`);
    console.log(`Keep their SKU: ${proposals.length - changed.length} · new SKU proposed: ${changed.length} (${suffixed} with -2, -3… because the code was taken)`);
    console.log(`Without barcode: ${scope.filter((v) => !v.barcode?.trim()).length} · without weight: ${scope.filter((v) => !v.grams).length}`);
    console.log('Nothing was changed. Check the file, then: npm run wms:sku-apply -- <file>   (dry run; add --apply to write)');
  } finally {
    await pool.end();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
