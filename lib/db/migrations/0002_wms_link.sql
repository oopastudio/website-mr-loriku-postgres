-- Branditall warehouse (WMS) link, phase 0-1: suppliers.kind (external | wms) and wms_sku_links.
-- Down path (this build keeps no down files; restore the backup taken before migrating, or run by hand):
--   DROP TABLE IF EXISTS "wms_sku_links";
--   ALTER TABLE "suppliers" DROP COLUMN IF EXISTS "kind";
CREATE TABLE "wms_sku_links" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"wms_sku_code" varchar(64) NOT NULL,
	"status" varchar(10) DEFAULT 'pending' NOT NULL,
	"last_synced_at" timestamp (3) with time zone,
	"last_error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wms_sku_links_stock_item_unique" UNIQUE("stock_item_id")
);
--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "kind" varchar(10) DEFAULT 'external' NOT NULL;--> statement-breakpoint
CREATE INDEX "wms_sku_links_status_idx" ON "wms_sku_links" USING btree ("status");