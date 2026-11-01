import { bigint, boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, varchar } from 'drizzle-orm/pg-core';

// Catalogue tables (PostgreSQL). Every row carries organisation_id (scoped by row-level security). Ids are the Shopify ids, so orders, links and redirects that
// mention them keep working after the move off Shopify. Times are stored in UTC (timestamptz).

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const orgId = () => bigint('organisation_id', { mode: 'number' }).notNull();

export const products = pgTable(
  'products',
  {
    id: bigint('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    handle: varchar('handle', { length: 255 }).notNull().unique(),
    title: varchar('title', { length: 500 }).notNull(),
    bodyHtml: text('body_html').notNull(),
    vendor: varchar('vendor', { length: 255 }).notNull().default(''),
    productType: varchar('product_type', { length: 255 }).notNull().default(''),
    tags: jsonb('tags').$type<string[]>().notNull(),
    status: varchar('status', { length: 20 }).notNull().default('active'), // active | draft | archived
    publishedAt: ts('published_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('products_vendor_idx').on(t.vendor), index('products_type_idx').on(t.productType)],
);

export const productOptions = pgTable(
  'product_options',
  {
    organisationId: orgId(),
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    values: jsonb('values').$type<string[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.position] })],
);

export const productImages = pgTable(
  'product_images',
  {
    organisationId: orgId(),
    // Shopify lets one image belong to several products, so an image row is keyed by product + image id
    id: bigint('id', { mode: 'number' }).notNull(),
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    src: varchar('src', { length: 1000 }).notNull(),
    width: integer('width').notNull().default(0),
    height: integer('height').notNull().default(0),
    alt: varchar('alt', { length: 500 }),
    variantIds: jsonb('variant_ids').$type<number[]>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.id] })],
);

export const variants = pgTable(
  'variants',
  {
    id: bigint('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    option1: varchar('option1', { length: 255 }),
    option2: varchar('option2', { length: 255 }),
    option3: varchar('option3', { length: 255 }),
    sku: varchar('sku', { length: 255 }),
    // Dollars, as exported from Shopify. Integer cents columns are added in M2 (MIGRATION_PLAN.md 2.4).
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
    compareAtPrice: numeric('compare_at_price', { precision: 10, scale: 2 }),
    available: boolean('available').notNull().default(true),
    imageId: bigint('image_id', { mode: 'number' }),
    grams: integer('grams').notNull().default(0),
    requiresShipping: boolean('requires_shipping').notNull().default(true),
    taxable: boolean('taxable').notNull().default(true),
  },
  (t) => [index('variants_product_idx').on(t.productId), index('variants_sku_idx').on(t.sku)],
);

export const collections = pgTable('collections', {
  id: bigint('id', { mode: 'number' }).primaryKey(),
  organisationId: orgId(),
  handle: varchar('handle', { length: 255 }).notNull().unique(),
  title: varchar('title', { length: 255 }).notNull(),
  description: text('description').notNull(),
  imageSrc: varchar('image_src', { length: 1000 }),
  imageWidth: integer('image_width'),
  imageHeight: integer('image_height'),
  imageAlt: varchar('image_alt', { length: 500 }),
  publishedAt: ts('published_at'),
  updatedAt: ts('updated_at'),
});

/** Which products are in which collection, in the collection's own order. */
export const collectionProducts = pgTable(
  'collection_products',
  {
    organisationId: orgId(),
    collectionId: bigint('collection_id', { mode: 'number' }).notNull(),
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    position: integer('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.collectionId, t.productId] }), index('collection_products_product_idx').on(t.productId)],
);
