-- Down for 0002: remove organisation_id from the catalogue tables
ALTER TABLE "products" DROP COLUMN IF EXISTS "organisation_id";
ALTER TABLE "product_options" DROP COLUMN IF EXISTS "organisation_id";
ALTER TABLE "product_images" DROP COLUMN IF EXISTS "organisation_id";
ALTER TABLE "variants" DROP COLUMN IF EXISTS "organisation_id";
ALTER TABLE "collections" DROP COLUMN IF EXISTS "organisation_id";
ALTER TABLE "collection_products" DROP COLUMN IF EXISTS "organisation_id";
