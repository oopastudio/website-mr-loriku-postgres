-- Branditall warehouse (WMS) link, phase 2: replenishment orders (wms_orders), the webhook inbox (wms_inbox) and the
-- WMS cost on purchase order and receipt lines. Down path (this build keeps no down files; restore the backup, or by hand):
--   DROP TABLE IF EXISTS "wms_orders"; DROP TABLE IF EXISTS "wms_inbox";
--   ALTER TABLE "po_lines" DROP COLUMN IF EXISTS "wms_shipped_qty", DROP COLUMN IF EXISTS "wms_unit_cost", DROP COLUMN IF EXISTS "wms_cost_cents";
--   ALTER TABLE "receipt_lines" DROP COLUMN IF EXISTS "wms_value_cents", DROP COLUMN IF EXISTS "wms_loss_cents";
CREATE TABLE "wms_inbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"event_id" varchar(100) NOT NULL,
	"type" varchar(60) NOT NULL,
	"payload" jsonb NOT NULL,
	"status" varchar(12) DEFAULT 'received' NOT NULL,
	"error" text,
	"received_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp (3) with time zone,
	CONSTRAINT "wms_inbox_event_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "wms_orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"external_order_id" varchar(80) NOT NULL,
	"wms_order_id" varchar(64),
	"wms_order_number" varchar(40),
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"wms_status" varchar(30),
	"awb_number" varchar(80),
	"courier" varchar(40),
	"shipment_number" varchar(40),
	"shipped_at" timestamp (3) with time zone,
	"total_cost_cents" bigint,
	"note" text,
	"last_error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wms_orders_po_unique" UNIQUE("po_id")
);
--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "wms_shipped_qty" integer;--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "wms_unit_cost" numeric(14, 4);--> statement-breakpoint
ALTER TABLE "po_lines" ADD COLUMN "wms_cost_cents" integer;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "wms_value_cents" integer;--> statement-breakpoint
ALTER TABLE "receipt_lines" ADD COLUMN "wms_loss_cents" integer;--> statement-breakpoint
CREATE INDEX "wms_inbox_status_idx" ON "wms_inbox" USING btree ("status");--> statement-breakpoint
CREATE INDEX "wms_orders_external_idx" ON "wms_orders" USING btree ("external_order_id");--> statement-breakpoint
CREATE INDEX "wms_orders_number_idx" ON "wms_orders" USING btree ("wms_order_number");