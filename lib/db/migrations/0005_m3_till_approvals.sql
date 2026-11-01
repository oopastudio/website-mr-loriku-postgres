CREATE TABLE "cash_movements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" uuid NOT NULL,
	"cash_session_id" bigint NOT NULL,
	"kind" varchar(10) NOT NULL,
	"amount_cents" integer NOT NULL,
	"note" text NOT NULL,
	"staff_id" bigint NOT NULL,
	"approval_id" bigint,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "cash_movements_client_unique" UNIQUE("organisation_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "cash_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"till_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"training" boolean DEFAULT false NOT NULL,
	"opened_by" bigint NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	"opening_float_cents" integer NOT NULL,
	"closed_by" bigint,
	"closed_at" timestamp with time zone,
	"counted_cents" integer,
	"expected_cents" integer,
	"discrepancy_cents" integer,
	"note" text,
	CONSTRAINT "cash_sessions_client_unique" UNIQUE("organisation_id","client_id"),
	CONSTRAINT "cash_sessions_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "order_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"order_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"variant_id" bigint,
	"stock_item_id" bigint,
	"title" varchar(500) NOT NULL,
	"sku" varchar(255),
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"list_price_cents" integer,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer NOT NULL,
	"cost_cents" integer DEFAULT 0 NOT NULL,
	"custom" boolean DEFAULT false NOT NULL,
	"lots" jsonb,
	"attributed_staff_id" bigint
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" uuid NOT NULL,
	"number" varchar(30) NOT NULL,
	"channel" varchar(12) NOT NULL,
	"location_id" bigint NOT NULL,
	"till_id" bigint,
	"cash_session_id" bigint,
	"staff_id" bigint NOT NULL,
	"customer_name" varchar(200),
	"customer_phone" varchar(30),
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"payment_status" varchar(20) DEFAULT 'unpaid' NOT NULL,
	"fulfilment_status" varchar(20) DEFAULT 'unfulfilled' NOT NULL,
	"subtotal_cents" integer NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"tax_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer NOT NULL,
	"paid_cents" integer DEFAULT 0 NOT NULL,
	"currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"training" boolean DEFAULT false NOT NULL,
	"offline" boolean DEFAULT false NOT NULL,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "orders_client_unique" UNIQUE("organisation_id","client_id"),
	CONSTRAINT "orders_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"order_id" bigint NOT NULL,
	"method" varchar(20) NOT NULL,
	"tender" varchar(60),
	"amount_cents" integer NOT NULL,
	"tendered_cents" integer,
	"reference" varchar(120),
	"status" varchar(12) DEFAULT 'captured' NOT NULL,
	"cash_session_id" bigint,
	"staff_id" bigint NOT NULL,
	"created_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tills" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"device_id" bigint,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"allow_oversell" boolean DEFAULT false NOT NULL,
	"last_sale_seq" integer DEFAULT 0 NOT NULL,
	"last_sync_at" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tills_org_code_unique" UNIQUE("organisation_id","code"),
	CONSTRAINT "tills_device_unique" UNIQUE("device_id")
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"client_id" varchar(60),
	"type" varchar(30) NOT NULL,
	"permission" varchar(60) NOT NULL,
	"requested_by" bigint NOT NULL,
	"location_id" bigint,
	"till_id" bigint,
	"cash_session_id" bigint,
	"ref_type" varchar(30) NOT NULL,
	"ref_id" varchar(60) NOT NULL,
	"amount_cents" bigint,
	"approved_amount_cents" bigint,
	"details" jsonb NOT NULL,
	"reason" varchar(60) NOT NULL,
	"note" text,
	"status" varchar(24) DEFAULT 'pending' NOT NULL,
	"decided_by" bigint,
	"decision_note" text,
	"decided_at" timestamp with time zone,
	"decided_on_till" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_number_unique" UNIQUE("organisation_id","number"),
	CONSTRAINT "approval_requests_client_unique" UNIQUE("organisation_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"recipient_staff_id" bigint NOT NULL,
	"type" varchar(40) NOT NULL,
	"title" varchar(200) NOT NULL,
	"body" text,
	"href" varchar(300),
	"ref_type" varchar(30),
	"ref_id" varchar(60),
	"channel" varchar(20) DEFAULT 'in_app' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "pin_lookup" varchar(64);--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "pin_offline" jsonb;--> statement-breakpoint
CREATE INDEX "cash_movements_session_idx" ON "cash_movements" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "cash_sessions_till_idx" ON "cash_sessions" USING btree ("till_id","status");--> statement-breakpoint
CREATE INDEX "order_lines_order_idx" ON "order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_lines_variant_idx" ON "order_lines" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "orders_created_idx" ON "orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "orders_session_idx" ON "orders" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_session_idx" ON "payments" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_ref_idx" ON "approval_requests" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_staff_id","read_at","created_at");--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_org_pin_unique" UNIQUE("organisation_id","pin_lookup");
--> statement-breakpoint
ALTER TABLE "tills" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tills_org_scope" ON "tills" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "cash_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "cash_sessions_org_scope" ON "cash_sessions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "cash_movements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "cash_movements_org_scope" ON "cash_movements" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "orders_org_scope" ON "orders" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "order_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "order_lines_org_scope" ON "order_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "payments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "payments_org_scope" ON "payments" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "approval_requests" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "approval_requests_org_scope" ON "approval_requests" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "notifications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "notifications_org_scope" ON "notifications" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
-- Money records are kept: sales are cancelled or refunded with new rows, never deleted
REVOKE DELETE, TRUNCATE ON "orders", "order_lines", "payments", "cash_sessions", "cash_movements", "approval_requests" FROM mrloriku_app;
