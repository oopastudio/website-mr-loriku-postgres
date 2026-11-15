// Suppliers from the Shopify product vendors (pulled 12 Nov 2026), with the brand names written one way
// (modules/catalogue/naming.ts). The country is a best guess from the brand and is part of the supplier code,
// so check it before the first purchase order. Mr. Loriku itself is left out.
//
//   npm run suppliers:import            adds the suppliers that aren't there yet (matched by name)
//   npm run suppliers:import -- --demo-off   also marks the seven demo suppliers inactive (development data)
//
// Runs as STAFF_EMAIL (default owner@mrloriku.test), who needs supplier.manage.
import { config } from 'dotenv';

config({ path: '.env.local', quiet: true });

import { eq, inArray } from 'drizzle-orm';
import { withOrg } from '@/lib/db/client';
import { cleanBrand } from '@/modules/catalogue/naming';
import { loadActor } from '@/modules/identity/service';
import { staff } from '@/modules/identity/schema';
import { suppliers } from '@/modules/purchasing/schema';
import { createSupplier, updateSupplier } from '@/modules/purchasing/service';

const ORG = Number(process.env.ORGANISATION_ID ?? 1);

/** Shopify vendor → country (ISO alpha-2). Names are as Shopify has them; cleanBrand and NAME fix the spelling. */
const VENDORS: Record<string, string> = {
  '3M': 'US', '5.11': 'US', 'Abilio da Costa': 'TL', 'Aero Healthcare': 'AU', 'Altama': 'US', 'Anaconda': 'AU', 'Anko': 'AU',
  'AU Remedial': 'AU', 'Aussie Ties': 'AU', 'Australia Wide Fire Supplies': 'AU', 'BENCHMARK': 'AU', 'Bisley': 'AU', 'Biz Care': 'AU',
  'Biz Collection': 'AU', 'Biz Corporate': 'AU', 'BizCo.Lab': 'AU', 'Blue Rapta': 'AU', 'Bolle Safety': 'FR', 'Bonds': 'AU',
  'Bool Work Wear': 'AU', 'Branditall': 'AU', 'Bravo Concealment': 'US', 'Brockman Supply': 'AU', 'Bunnings Warehouse': 'AU',
  'Calvin Klein': 'US', 'Capps': 'AU', 'CAT': 'US', 'Chef Works': 'US', 'Chrissie Brazil': 'AU', 'Clarks': 'GB', 'Club Chef': 'AU',
  'Croc Wear': 'AU', 'D-Pro': 'AU', 'DeployFootball': 'AU', 'DNC': 'AU', 'Dolce & Gabbana': 'IT', 'Dräger': 'DE', 'Duwell': 'AU',
  'ESS': 'US', 'EZYsee': 'AU', 'Fellowes': 'US', 'Fire Wize': 'AU', 'Flir': 'US', 'Force 360': 'AU', 'G2 Systems': 'AU', 'Gildan': 'US',
  'Giorgio Armani': 'IT', 'Givenchy': 'FR', 'GME': 'AU', 'Golden Valu': 'TL', 'H&M': 'SE', 'Haix': 'DE', "Hamilton's Textiles": 'AU',
  'Hard Yakka': 'AU', 'Hidden Hybrid': 'US', 'IKEA': 'SE', 'IWEAPONS': 'US', "JB's wear": 'AU', 'JBL': 'US', 'K2 Base Camp': 'AU',
  'KingGee': 'AU', 'Kmart': 'AU', 'M.R.X.': 'AU', 'Madeira': 'DE', 'Magnum': 'GB', 'Maxisafe': 'AU', 'MediQ': 'AU', 'MSA': 'US',
  'Narciso Rodriguez': 'US', 'Nike': 'US', 'NNT': 'AU', 'Nude Footwear': 'AU', 'Original S.W.A.T.': 'US', 'Oscar de la Renta': 'US',
  'Paco Rabanne': 'FR', 'Paramount Safety': 'AU', 'Portwest': 'IE', 'PPSS GROUP': 'GB', 'Prada': 'IT', 'ProChoice': 'AU', 'PROPAN': 'AU',
  'Ralph Lauren': 'US', 'Ritemate': 'AU', 'RM Williams': 'AU', 'Safety Vest AU': 'AU', 'Salomon': 'FR', 'Sareguard Safety Australia': 'AU',
  'SETON Australia': 'AU', 'Shopee Indonesia': 'ID', 'Silynx': 'US', 'Siren Shoes': 'AU', 'Smith & Wesson': 'US', 'Snowys': 'AU',
  'Steel Blue': 'AU', 'Stencil': 'AU', 'Stormy': 'AU', 'SYZMIK': 'AU', 'Tajima': 'JP', 'Teamatical': 'US', 'Thorzt': 'AU', 'Timberland': 'US',
  'Tolsen': 'CN', 'Total Tools': 'AU', 'Tradie Workwear': 'AU', 'TRÉSOR': 'FR', 'Uvex': 'DE', 'Versace': 'IT', 'Vicon': 'AU', 'Viking': 'AU',
  'Winning Spirit': 'AU', 'Wirra': 'AU', 'Yves Saint Laurent': 'FR',
};
/** Capitals that are only shouting, not the brand's own spelling. */
const NAME: Record<string, string> = { 'PPSS GROUP': 'PPSS Group', 'PROPAN': 'Propan', 'SETON Australia': 'Seton Australia', 'TRÉSOR': 'Trésor' };
const EURO = new Set(['IT', 'FR', 'DE', 'IE']);
const DEMO = ['Darwin Workwear Supplies', 'Darwin Office Supplies', 'Guangzhou Uniform Factory', 'Kupang Trading Co.', 'Surabaya Garments', 'Singapore Print & Stitch', 'Dili Wholesale Lda'];

async function main() {
  const email = process.env.STAFF_EMAIL ?? 'owner@mrloriku.test';
  const actor = await withOrg(async (tx) => {
    const [s] = await tx.select().from(staff).where(eq(staff.email, email));
    if (!s) throw new Error(`No staff member ${email}: set STAFF_EMAIL.`);
    return loadActor(tx, s);
  }, ORG);
  const have = new Set((await withOrg((tx) => tx.select({ name: suppliers.name }).from(suppliers), ORG)).map((r) => r.name.toLowerCase()));

  let added = 0;
  for (const [vendor, country] of Object.entries(VENDORS)) {
    const name = NAME[vendor] ?? cleanBrand(vendor).brand;
    if (have.has(name.toLowerCase())) continue;
    await createSupplier(actor, {
      name, country, defaultCurrency: country === 'AU' ? 'AUD' : EURO.has(country) ? 'EUR' : 'USD',
      termsDays: 30, leadTimeDays: country === 'AU' || country === 'TL' ? 14 : 30,
      note: 'From the Shopify vendors. Country is a best guess: check it, and add contact details.',
    });
    have.add(name.toLowerCase());
    added++;
  }
  console.log(`Suppliers added: ${added} (of ${Object.keys(VENDORS).length})`);

  if (process.argv.includes('--demo-off')) {
    const demo = await withOrg((tx) => tx.select().from(suppliers).where(inArray(suppliers.name, DEMO)), ORG);
    for (const s of demo.filter((x) => x.active)) {
      await updateSupplier(actor, s.id, { name: s.name, country: s.country, phone: s.phone ?? undefined, email: s.email ?? undefined, defaultCurrency: s.defaultCurrency, termsDays: s.termsDays, leadTimeDays: s.leadTimeDays, note: s.note ?? undefined, active: false });
    }
    console.log(`Demo suppliers marked inactive: ${demo.filter((x) => x.active).length}`);
  }
  process.exit(0);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
