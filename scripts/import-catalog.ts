// Imports the Shopify catalogue export (data/products.json, data/collections.json) into the database.
// Safe to re-run: it replaces the catalogue tables' contents in one transaction.
//
//   npm run db:import
//
// Refresh the export first with `node scripts/export-shopify.mjs` if the store has changed.
import { config } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from '../lib/db/schema';
import { connect } from './db';
import type { Collection, Product } from '../lib/types';

config({ path: '.env.local' });

const DATA = path.join(process.cwd(), 'data');
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(path.join(DATA, file), 'utf8')) as T;
const date = (s: string | null | undefined) => (s ? new Date(s) : null);
const money = (s: string | null | undefined) => (s == null || s === '' ? null : String(s));

async function insertChunked<T>(rows: T[], insert: (chunk: T[]) => Promise<unknown>, size = 500) {
  for (let i = 0; i < rows.length; i += size) await insert(rows.slice(i, i + size));
}

async function main() {
  // Every row gets the site's organisation (MySQL showcase build: one database user, no row-level security).
  const organisationId = Number(process.env.ORGANISATION_ID ?? 1);
  const products = read<Product[]>('products.json');
  const collections = read<Collection[]>('collections.json');

  const { pool, db } = connect();

  const productIds = new Map(products.map((p) => [p.handle, p.id]));
  const now = new Date();

  const productRows = products.map((p) => ({
    organisationId,
    id: p.id,
    handle: p.handle,
    title: p.title,
    bodyHtml: p.body_html ?? '',
    vendor: p.vendor ?? '',
    productType: p.product_type ?? '',
    tags: p.tags ?? [],
    status: 'active',
    publishedAt: date(p.published_at),
    createdAt: date(p.created_at) ?? now,
    updatedAt: date((p as Product & { updated_at?: string }).updated_at) ?? date(p.created_at) ?? now,
  }));
  const optionRows = products.flatMap((p) =>
    p.options.map((o) => ({ organisationId, productId: p.id, position: o.position, name: o.name, values: o.values })),
  );
  const imageRows = products.flatMap((p) =>
    p.images.map((i) => ({
      organisationId,
      id: i.id,
      productId: p.id,
      position: i.position,
      src: i.src,
      width: i.width ?? 0,
      height: i.height ?? 0,
      alt: i.alt ?? null,
      variantIds: i.variant_ids ?? [],
    })),
  );
  type RawVariant = Product['variants'][number] & { grams?: number; requires_shipping?: boolean; taxable?: boolean };
  const variantRows = products.flatMap((p) =>
    (p.variants as RawVariant[]).map((v) => ({
      organisationId,
      id: v.id,
      productId: p.id,
      position: v.position,
      title: v.title,
      option1: v.option1,
      option2: v.option2,
      option3: v.option3,
      sku: v.sku || null,
      price: money(v.price) ?? '0',
      compareAtPrice: money(v.compare_at_price),
      // The back office, till and checkout read prices in cents; a fresh database needs them filled (30 Nov)
      priceCents: Math.round(Number(money(v.price) ?? '0') * 100),
      compareAtCents: v.compare_at_price == null || v.compare_at_price === '' ? null : Math.round(Number(v.compare_at_price) * 100),
      available: !!v.available,
      imageId: v.featured_image?.id ?? null,
      grams: v.grams ?? 0,
      requiresShipping: v.requires_shipping ?? true,
      taxable: v.taxable ?? true,
    })),
  );
  const collectionRows = collections.map((c) => ({
    organisationId,
    id: c.id,
    handle: c.handle,
    title: c.title,
    description: c.description ?? '',
    imageSrc: c.image?.src ?? null,
    imageWidth: c.image?.width ?? null,
    imageHeight: c.image?.height ?? null,
    imageAlt: c.image?.alt ?? null,
    publishedAt: date(c.published_at),
    updatedAt: date((c as Collection & { updated_at?: string }).updated_at),
  }));
  let missing = 0;
  const membershipRows = collections.flatMap((c) =>
    c.product_handles.flatMap((h, position) => {
      const productId = productIds.get(h);
      if (!productId) {
        missing++;
        return [];
      }
      return [{ organisationId, collectionId: c.id, productId, position }];
    }),
  );

  await db.transaction(async (tx) => {
    for (const t of [schema.collectionProducts, schema.collections, schema.variants, schema.productImages, schema.productOptions, schema.products]) {
      await tx.delete(t);
    }
    await insertChunked(productRows, (r) => tx.insert(schema.products).values(r));
    await insertChunked(optionRows, (r) => tx.insert(schema.productOptions).values(r));
    await insertChunked(imageRows, (r) => tx.insert(schema.productImages).values(r));
    await insertChunked(variantRows, (r) => tx.insert(schema.variants).values(r));
    await insertChunked(collectionRows, (r) => tx.insert(schema.collections).values(r));
    await insertChunked(membershipRows, (r) => tx.insert(schema.collectionProducts).values(r), 1000);
  });

  console.log(
    `Imported ${productRows.length} products, ${variantRows.length} variants, ${imageRows.length} images, ` +
      `${optionRows.length} options, ${collectionRows.length} collections, ${membershipRows.length} collection links` +
      (missing ? ` (${missing} links skipped: product not in the export)` : ''),
  );
  await pool.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
