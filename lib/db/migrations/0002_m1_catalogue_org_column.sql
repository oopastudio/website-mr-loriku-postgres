ALTER TABLE "collection_products" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
ALTER TABLE "product_images" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
ALTER TABLE "product_options" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "organisation_id" bigint;--> statement-breakpoint
-- Backfill: every existing catalogue row belongs to the one organisation
UPDATE "products" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "product_options" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "product_images" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "variants" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "collections" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
--> statement-breakpoint
UPDATE "collection_products" SET "organisation_id" = (SELECT "id" FROM "organisations" WHERE "code" = 'MRL') WHERE "organisation_id" IS NULL;
