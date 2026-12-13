// Makes the small WebP copies of the mega-menu photos (components/sections/header.tsx reads them):
// public/shop-images/<name>-352.webp and -640.webp next to each original. The originals are 2880–3840 px JPEGs
// (0.3–1.5 MB each); the menu shows them at about 260 px. Run after adding or replacing a menu photo:
//   node scripts/menu-images.mjs
// Uses sharp, which ships with Next.js. Existing copies are made again (cheap, keeps them in step).
import path from 'node:path';
import sharp from 'sharp';

export const MENU_IMAGE_WIDTHS = [352, 640];

const DIR = path.join(process.cwd(), 'public', 'shop-images');
// Every image named in components/layout/catalogue.ts (CATALOGUE_TEXT tops and INDUSTRIES)
const FILES = [
  'ml-banner-workwear-v7.jpg',
  'ml-banner-corporate-v7.jpg',
  'ml-cert-head-v2.jpg',
  'ml-cert-tape-v2.jpg',
  'ml-cert-footwear-v2.jpg',
  'ml-banner-medical-v8.jpg',
  'ml-banner-tactical-v8.jpg',
  'ml-embroidery-machine.jpg',
  'ml-banner-hi-vis-v8.jpg',
  'ml-banner-hi-vis-v4.jpg',
  'ml-banner-hospitality-v8.jpg',
  'ml-banner-activewear-v8.jpg',
  'ml-banner-tactical-v7.jpg',
  'ml-hero-team-quote.jpg',
];

for (const file of FILES) {
  const base = file.replace(/\.[a-z]+$/i, '');
  for (const w of MENU_IMAGE_WIDTHS) {
    const out = path.join(DIR, `${base}-${w}.webp`);
    const info = await sharp(path.join(DIR, file)).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 72 }).toFile(out);
    console.log(`${path.basename(out)}  ${info.width}x${info.height}  ${Math.round(info.size / 1024)} KB`);
  }
}
