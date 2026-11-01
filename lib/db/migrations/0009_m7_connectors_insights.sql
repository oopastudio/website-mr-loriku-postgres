CREATE TABLE "accounting_connectors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"provider" varchar(20) NOT NULL,
	"status" varchar(16) DEFAULT 'disconnected' NOT NULL,
	"tenant_id" varchar(80),
	"tenant_name" varchar(200),
	"access_token" text,
	"refresh_token" text,
	"token_expires_at" timestamp with time zone,
	"sync_from" date,
	"auto_sync" boolean DEFAULT true NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"connected_by" bigint,
	"connected_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounting_connectors_provider_unique" UNIQUE("organisation_id","provider")
);
--> statement-breakpoint
CREATE TABLE "connector_sync_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"connector_id" bigint NOT NULL,
	"reference" varchar(120) NOT NULL,
	"journal" varchar(30) NOT NULL,
	"day" date NOT NULL,
	"status" varchar(12) DEFAULT 'queued' NOT NULL,
	"hash" varchar(64),
	"external_id" varchar(80),
	"debit_cents" bigint DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_sync_log_reference_unique" UNIQUE("connector_id","reference")
);
--> statement-breakpoint
CREATE TABLE "reorder_suggestions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"units_sold" integer NOT NULL,
	"days" integer NOT NULL,
	"per_day" numeric(12, 4) NOT NULL,
	"lead_time_days" integer NOT NULL,
	"current_min" integer,
	"current_max" integer,
	"suggested_min" integer NOT NULL,
	"suggested_max" integer NOT NULL,
	"available" integer NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"calculated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reorder_suggestions_item_location_unique" UNIQUE("stock_item_id","location_id")
);
--> statement-breakpoint
CREATE INDEX "connector_sync_log_status_idx" ON "connector_sync_log" USING btree ("connector_id","status");--> statement-breakpoint
CREATE INDEX "reorder_suggestions_status_idx" ON "reorder_suggestions" USING btree ("status");--> statement-breakpoint
ALTER TABLE "accounting_connectors" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "accounting_connectors_org_scope" ON "accounting_connectors" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "connector_sync_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "connector_sync_log_org_scope" ON "connector_sync_log" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "reorder_suggestions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "reorder_suggestions_org_scope" ON "reorder_suggestions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
-- The sync log is the record of what reached the accounting system: kept, never deleted.
REVOKE DELETE, TRUNCATE ON "connector_sync_log" FROM mrloriku_app;
