import { bigint, bigserial, boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, timestamp, unique, varchar } from 'drizzle-orm/pg-core';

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
    // M2: one home in the category tree (a lowest-level category). Null only for imported products
    // still waiting to be placed; the back office lists them under "Needs a category".
    categoryId: bigint('category_id', { mode: 'number' }),
    titleTet: varchar('title_tet', { length: 500 }),
    publishedAt: ts('published_at'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [index('products_vendor_idx').on(t.vendor), index('products_type_idx').on(t.productType), index('products_category_idx').on(t.categoryId)],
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
    // Dollars, as exported from Shopify; the storefront still reads these. New code uses the cents
    // columns (brief A4.6: integer minor units). Both are kept in step until the storefront moves over (M6).
    price: numeric('price', { precision: 10, scale: 2 }).notNull(),
    compareAtPrice: numeric('compare_at_price', { precision: 10, scale: 2 }),
    priceCents: integer('price_cents'),
    compareAtCents: integer('compare_at_cents'),
    barcode: varchar('barcode', { length: 64 }),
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
  kind: varchar('kind', { length: 10 }).notNull().default('manual'), // manual | rule
  rules: jsonb('rules'), // for kind = rule, e.g. { category: 'PPE-HND', attributes: { cut_level: { gte: 3 } } }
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

// ---- M2: category tree and attributes (spec section 2, "Catalogue structure") ----

/** Three levels at most; products sit only on the lowest level. Codes are fixed once used. */
export const categories = pgTable(
  'categories',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    parentId: bigint('parent_id', { mode: 'number' }),
    code: varchar('code', { length: 3 }).notNull(), // 3 letters, unique among siblings
    path: varchar('path', { length: 20 }).notNull(), // codes joined with hyphens, e.g. PPE-HND-CUT
    depth: integer('depth').notNull(), // 1..3
    nameEn: varchar('name_en', { length: 120 }).notNull(),
    nameTet: varchar('name_tet', { length: 120 }).notNull(),
    position: integer('position').notNull().default(0),
    active: boolean('active').notNull().default(true),
    stockTracked: boolean('stock_tracked').notNull().default(true), // false for Services
    expiryRequired: boolean('expiry_required').notNull().default(false), // respiratory, first aid, fire, head
  },
  (t) => [unique('categories_org_path_unique').on(t.organisationId, t.path), index('categories_parent_idx').on(t.parentId)],
);

export const attributeDefinitions = pgTable(
  'attribute_definitions',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    code: varchar('code', { length: 40 }).notNull(),
    nameEn: varchar('name_en', { length: 120 }).notNull(),
    nameTet: varchar('name_tet', { length: 120 }).notNull(),
    type: varchar('type', { length: 20 }).notNull(), // list | text | boolean | number
    allowedValues: jsonb('allowed_values').$type<{ code: string; en: string; tet: string }[]>(),
    variantAxis: boolean('variant_axis').notNull().default(false),
    filterable: boolean('filterable').notNull().default(true),
  },
  (t) => [unique('attribute_definitions_org_code_unique').on(t.organisationId, t.code)],
);

/** Which attributes a category uses (inherited by its children). */
export const categoryAttributes = pgTable(
  'category_attributes',
  {
    organisationId: orgId(),
    categoryId: bigint('category_id', { mode: 'number' }).notNull(),
    attributeId: bigint('attribute_id', { mode: 'number' }).notNull(),
    required: boolean('required').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.categoryId, t.attributeId] })],
);

/** An attribute value on a product (variant_id null) or on one variant. */
export const productAttributeValues = pgTable(
  'product_attribute_values',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    organisationId: orgId(),
    productId: bigint('product_id', { mode: 'number' }).notNull(),
    variantId: bigint('variant_id', { mode: 'number' }),
    attributeId: bigint('attribute_id', { mode: 'number' }).notNull(),
    value: jsonb('value').notNull(),
  },
  (t) => [unique('product_attribute_values_unique').on(t.productId, t.variantId, t.attributeId), index('product_attribute_values_attr_idx').on(t.attributeId)],
);

export type Category = typeof categories.$inferSelect;
