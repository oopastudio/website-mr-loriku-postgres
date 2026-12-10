CREATE TABLE "attribute_definitions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(40) NOT NULL,
	"name_en" varchar(120) NOT NULL,
	"type" varchar(20) NOT NULL,
	"allowed_values" jsonb,
	"variant_axis" boolean DEFAULT false NOT NULL,
	"filterable" boolean DEFAULT true NOT NULL,
	CONSTRAINT "attribute_definitions_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"parent_id" bigint,
	"code" varchar(3) NOT NULL,
	"path" varchar(20) NOT NULL,
	"depth" integer NOT NULL,
	"name_en" varchar(120) NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"stock_tracked" boolean DEFAULT true NOT NULL,
	"expiry_required" boolean DEFAULT false NOT NULL,
	CONSTRAINT "categories_org_path_unique" UNIQUE("organisation_id","path")
);
--> statement-breakpoint
CREATE TABLE "category_attributes" (
	"organisation_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"attribute_id" bigint NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	CONSTRAINT "category_attributes_category_id_attribute_id_pk" PRIMARY KEY("category_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "collection_products" (
	"organisation_id" bigint NOT NULL,
	"collection_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "collection_products_collection_id_product_id_pk" PRIMARY KEY("collection_id","product_id")
);
--> statement-breakpoint
CREATE TABLE "collections" (
	"id" bigint PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"handle" varchar(255) NOT NULL,
	"title" varchar(255) NOT NULL,
	"description" text NOT NULL,
	"image_src" varchar(1000),
	"image_width" integer,
	"image_height" integer,
	"image_alt" varchar(500),
	"published_at" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone,
	"kind" varchar(10) DEFAULT 'manual' NOT NULL,
	"rules" jsonb,
	CONSTRAINT "collections_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
CREATE TABLE "product_attribute_values" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"variant_id" bigint,
	"attribute_id" bigint NOT NULL,
	"value" jsonb NOT NULL,
	CONSTRAINT "product_attribute_values_unique" UNIQUE("product_id","variant_id","attribute_id")
);
--> statement-breakpoint
CREATE TABLE "product_images" (
	"organisation_id" bigint NOT NULL,
	"id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"src" varchar(1000) NOT NULL,
	"width" integer DEFAULT 0 NOT NULL,
	"height" integer DEFAULT 0 NOT NULL,
	"alt" varchar(500),
	"variant_ids" jsonb NOT NULL,
	CONSTRAINT "product_images_product_id_id_pk" PRIMARY KEY("product_id","id")
);
--> statement-breakpoint
CREATE TABLE "product_options" (
	"organisation_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"name" varchar(255) NOT NULL,
	"values" jsonb NOT NULL,
	CONSTRAINT "product_options_product_id_position_pk" PRIMARY KEY("product_id","position")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" bigint PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"handle" varchar(255) NOT NULL,
	"title" varchar(500) NOT NULL,
	"body_html" text NOT NULL,
	"vendor" varchar(255) DEFAULT '' NOT NULL,
	"product_type" varchar(255) DEFAULT '' NOT NULL,
	"tags" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"category_id" bigint,
	"published_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "products_handle_unique" UNIQUE("handle")
);
--> statement-breakpoint
CREATE TABLE "variants" (
	"id" bigint PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"title" varchar(255) NOT NULL,
	"option1" varchar(255),
	"option2" varchar(255),
	"option3" varchar(255),
	"sku" varchar(255),
	"price" numeric(10, 2) NOT NULL,
	"compare_at_price" numeric(10, 2),
	"price_cents" integer,
	"compare_at_cents" integer,
	"barcode" varchar(64),
	"available" boolean DEFAULT true NOT NULL,
	"image_id" bigint,
	"grams" integer DEFAULT 0 NOT NULL,
	"requires_shipping" boolean DEFAULT true NOT NULL,
	"taxable" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "currencies" (
	"organisation_id" bigint NOT NULL,
	"code" varchar(3) NOT NULL,
	"name" varchar(100) NOT NULL,
	"minor_units" smallint DEFAULT 2 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "currencies_organisation_id_code_pk" PRIMARY KEY("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "exchange_rates" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate_to_usd" numeric(18, 8) NOT NULL,
	"rate_date" date NOT NULL,
	"entered_by" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exchange_rates_org_currency_date_unique" UNIQUE("organisation_id","currency","rate_date")
);
--> statement-breakpoint
CREATE TABLE "locations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" varchar(20) DEFAULT 'shop' NOT NULL,
	"address" text,
	"phone" varchar(40),
	"timezone" varchar(64) DEFAULT 'Asia/Dili' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "locations_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "number_sequences" (
	"organisation_id" bigint NOT NULL,
	"series" varchar(40) NOT NULL,
	"scope" varchar(40) NOT NULL,
	"next_value" bigint DEFAULT 1 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "number_sequences_organisation_id_series_scope_pk" PRIMARY KEY("organisation_id","series","scope")
);
--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(255) NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"organisation_id" bigint NOT NULL,
	"key" varchar(100) NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "settings_organisation_id_key_pk" PRIMARY KEY("organisation_id","key")
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" varchar(20) NOT NULL,
	"location_id" bigint,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"token_hash" varchar(64),
	"registered_by" bigint,
	"registered_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	"last_seen_at" timestamp (3) with time zone,
	CONSTRAINT "devices_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "devices_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "login_attempts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"kind" varchar(20) NOT NULL,
	"identifier" varchar(255) NOT NULL,
	"ip" varchar(64),
	"success" boolean NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"organisation_id" bigint NOT NULL,
	"role_id" bigint NOT NULL,
	"permission" varchar(60) NOT NULL,
	"effect" varchar(20) NOT NULL,
	"rule" jsonb,
	CONSTRAINT "role_permissions_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"key" varchar(40) NOT NULL,
	"name_en" varchar(100) NOT NULL,
	CONSTRAINT "roles_org_key_unique" UNIQUE("organisation_id","key")
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"totp_secret" text,
	"totp_enabled_at" timestamp (3) with time zone,
	"pin_hash" text,
	"pin_lookup" varchar(64),
	"pin_offline" jsonb,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"deactivated_at" timestamp (3) with time zone,
	"last_login_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_org_code_unique" UNIQUE("organisation_id","code"),
	CONSTRAINT "staff_org_email_unique" UNIQUE("organisation_id","email"),
	CONSTRAINT "staff_org_pin_unique" UNIQUE("organisation_id","pin_lookup")
);
--> statement-breakpoint
CREATE TABLE "staff_roles" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"staff_id" bigint NOT NULL,
	"role_id" bigint NOT NULL,
	"location_id" bigint,
	CONSTRAINT "staff_roles_unique" UNIQUE("staff_id","role_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "staff_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"staff_id" bigint NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"two_factor_passed" boolean DEFAULT false NOT NULL,
	"device_id" bigint,
	"ip" varchar(64),
	"user_agent" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	CONSTRAINT "staff_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"location_id" bigint,
	"actor_staff_id" bigint,
	"approver_staff_id" bigint,
	"action" varchar(80) NOT NULL,
	"entity_type" varchar(60),
	"entity_id" varchar(60),
	"before" jsonb,
	"after" jsonb,
	"device_id" bigint,
	"ip" varchar(64),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"topic" varchar(80) NOT NULL,
	"payload" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 8 NOT NULL,
	"run_after" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp (3) with time zone,
	"last_error" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"organisation_id" bigint NOT NULL,
	"scope" varchar(80) NOT NULL,
	"key" varchar(128) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_organisation_id_scope_key_pk" PRIMARY KEY("organisation_id","scope","key")
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"group_id" varchar(36) NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"lot_id" bigint,
	"state" varchar(12) NOT NULL,
	"delta" integer NOT NULL,
	"qty_after" integer DEFAULT 0 NOT NULL,
	"lot_qty_after" integer,
	"reason" varchar(30) NOT NULL,
	"ref_type" varchar(30),
	"ref_id" varchar(40),
	"note" text,
	"staff_id" bigint,
	"device_id" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot_levels" (
	"organisation_id" bigint NOT NULL,
	"lot_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"available" integer DEFAULT 0 NOT NULL,
	"committed" integer DEFAULT 0 NOT NULL,
	"damaged" integer DEFAULT 0 NOT NULL,
	"on_hold" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lot_levels_lot_id_location_id_pk" PRIMARY KEY("lot_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "lots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"code" varchar(40) NOT NULL,
	"supplier_lot" varchar(80),
	"expires_on" date,
	"certificate_url" varchar(1000),
	"note" text,
	"created_by" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lots_item_code_unique" UNIQUE("stock_item_id","code")
);
--> statement-breakpoint
CREATE TABLE "stock_count_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"count_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint NOT NULL,
	"counted" integer NOT NULL,
	"expected" integer,
	CONSTRAINT "stock_count_lines_unique" UNIQUE("count_id","lot_id")
);
--> statement-breakpoint
CREATE TABLE "stock_counts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"location_id" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"submitted_by" bigint,
	"submitted_at" timestamp (3) with time zone,
	"decided_by" bigint,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"ledger_group_id" varchar(36),
	CONSTRAINT "stock_counts_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "stock_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"variant_id" bigint NOT NULL,
	"tracked" boolean DEFAULT true NOT NULL,
	"avg_cost_cents" integer DEFAULT 0 NOT NULL,
	"last_cost_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_items_variant_unique" UNIQUE("variant_id")
);
--> statement-breakpoint
CREATE TABLE "stock_levels" (
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"available" integer DEFAULT 0 NOT NULL,
	"committed" integer DEFAULT 0 NOT NULL,
	"damaged" integer DEFAULT 0 NOT NULL,
	"on_hold" integer DEFAULT 0 NOT NULL,
	"incoming" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_levels_stock_item_id_location_id_pk" PRIMARY KEY("stock_item_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "cash_movements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" varchar(36) NOT NULL,
	"cash_session_id" bigint NOT NULL,
	"kind" varchar(10) NOT NULL,
	"amount_cents" integer NOT NULL,
	"note" text NOT NULL,
	"staff_id" bigint NOT NULL,
	"approval_id" bigint,
	"created_at" timestamp (3) with time zone NOT NULL,
	CONSTRAINT "cash_movements_client_unique" UNIQUE("organisation_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "cash_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" varchar(36) NOT NULL,
	"number" varchar(30) NOT NULL,
	"till_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"training" boolean DEFAULT false NOT NULL,
	"opened_by" bigint NOT NULL,
	"opened_at" timestamp (3) with time zone NOT NULL,
	"opening_float_cents" integer NOT NULL,
	"closed_by" bigint,
	"closed_at" timestamp (3) with time zone,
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
	"attributed_staff_id" bigint,
	"committed" integer DEFAULT 0 NOT NULL,
	"fulfilled" integer DEFAULT 0 NOT NULL,
	"backordered" integer DEFAULT 0 NOT NULL,
	"special" boolean DEFAULT false NOT NULL,
	"po_line_id" bigint,
	"names" jsonb,
	"service" varchar(20),
	"job_id" bigint,
	"returned" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"client_id" varchar(36) NOT NULL,
	"number" varchar(30) NOT NULL,
	"channel" varchar(12) NOT NULL,
	"location_id" bigint NOT NULL,
	"till_id" bigint,
	"cash_session_id" bigint,
	"staff_id" bigint,
	"customer_name" varchar(200),
	"customer_phone" varchar(30),
	"customer_email" varchar(200),
	"account_id" bigint,
	"company_id" bigint,
	"address_id" bigint,
	"client_po" varchar(60),
	"quote_id" bigint,
	"tender_id" bigint,
	"approval" varchar(16) DEFAULT 'none' NOT NULL,
	"payment_method" varchar(20),
	"fulfilment" varchar(10) DEFAULT 'pickup' NOT NULL,
	"pickup_slot_id" bigint,
	"pickup_code" varchar(16),
	"delivery_zone_id" bigint,
	"delivery_address" text,
	"delivery_fee_cents" integer DEFAULT 0 NOT NULL,
	"deposit_due_cents" integer DEFAULT 0 NOT NULL,
	"deposit_rule_id" bigint,
	"promotion_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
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
	"created_at" timestamp (3) with time zone NOT NULL,
	"synced_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp (3) with time zone,
	"cancelled_at" timestamp (3) with time zone,
	CONSTRAINT "orders_client_unique" UNIQUE("organisation_id","client_id"),
	CONSTRAINT "orders_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "payment_photos" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"payment_id" bigint NOT NULL,
	"photo" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"order_id" bigint NOT NULL,
	"method" varchar(20) NOT NULL,
	"kind" varchar(10) DEFAULT 'payment' NOT NULL,
	"tender" varchar(60),
	"amount_cents" integer NOT NULL,
	"tendered_cents" integer,
	"reference" varchar(120),
	"status" varchar(12) DEFAULT 'captured' NOT NULL,
	"cash_session_id" bigint,
	"staff_id" bigint,
	"created_at" timestamp (3) with time zone NOT NULL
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
	"last_sync_at" timestamp (3) with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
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
	"decided_at" timestamp (3) with time zone,
	"decided_on_till" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp (3) with time zone,
	"completed_at" timestamp (3) with time zone,
	"escalated_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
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
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "accounting_connectors" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"provider" varchar(20) NOT NULL,
	"status" varchar(16) DEFAULT 'disconnected' NOT NULL,
	"tenant_id" varchar(80),
	"tenant_name" varchar(200),
	"access_token" text,
	"refresh_token" text,
	"token_expires_at" timestamp (3) with time zone,
	"sync_from" date,
	"auto_sync" boolean DEFAULT true NOT NULL,
	"last_sync_at" timestamp (3) with time zone,
	"last_error" text,
	"connected_by" bigint,
	"connected_at" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounting_connectors_provider_unique" UNIQUE("organisation_id","provider")
);
--> statement-breakpoint
CREATE TABLE "bank_imports" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account" varchar(60) NOT NULL,
	"file_name" varchar(255) NOT NULL,
	"lines" integer NOT NULL,
	"new_lines" integer NOT NULL,
	"matched" integer DEFAULT 0 NOT NULL,
	"imported_by" bigint NOT NULL,
	"imported_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"import_id" bigint NOT NULL,
	"account" varchar(60) NOT NULL,
	"line_hash" varchar(64) NOT NULL,
	"posted_on" date NOT NULL,
	"description" text NOT NULL,
	"reference" varchar(200),
	"amount_cents" integer NOT NULL,
	"status" varchar(12) DEFAULT 'unmatched' NOT NULL,
	"payment_id" bigint,
	"matched_by" bigint,
	"matched_at" timestamp (3) with time zone,
	"note" text,
	CONSTRAINT "bank_lines_hash_unique" UNIQUE("organisation_id","line_hash")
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
	"sent_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_sync_log_reference_unique" UNIQUE("connector_id","reference")
);
--> statement-breakpoint
CREATE TABLE "daily_runs" (
	"organisation_id" bigint NOT NULL,
	"job" varchar(30) NOT NULL,
	"day" date NOT NULL,
	"ran_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_runs_organisation_id_job_day_pk" PRIMARY KEY("organisation_id","job","day")
);
--> statement-breakpoint
CREATE TABLE "period_locks" (
	"organisation_id" bigint NOT NULL,
	"period" varchar(7) NOT NULL,
	"status" varchar(10) DEFAULT 'closed' NOT NULL,
	"closed_by" bigint NOT NULL,
	"closed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"reopened_by" bigint,
	"reopened_at" timestamp (3) with time zone,
	"reopen_reason" text,
	CONSTRAINT "period_locks_organisation_id_period_pk" PRIMARY KEY("organisation_id","period")
);
--> statement-breakpoint
CREATE TABLE "cost_adjustments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"extra_cost_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"in_stock_usd_cents" integer NOT NULL,
	"sold_usd_cents" integer NOT NULL,
	"avg_before" integer NOT NULL,
	"avg_after" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "po_extra_costs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"type" varchar(12) NOT NULL,
	"description" varchar(200),
	"amount" integer NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"usd_cents" integer,
	"adjustment" boolean DEFAULT false NOT NULL,
	"added_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "po_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"po_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost" integer NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchase_orders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"destination_id" bigint NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"currency" varchar(3) NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"rate_date" date,
	"terms_days" integer NOT NULL,
	"reference" varchar(100),
	"expected_on" date,
	"note" text,
	"goods_total" bigint DEFAULT 0 NOT NULL,
	"est_usd_cents" bigint,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp (3) with time zone,
	"decided_by" bigint,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"ordered_at" timestamp (3) with time zone,
	"closed_at" timestamp (3) with time zone,
	CONSTRAINT "purchase_orders_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "receipt_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"receipt_id" bigint NOT NULL,
	"transfer_line_id" bigint NOT NULL,
	"po_line_id" bigint,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL,
	"reject_reason" varchar(20),
	"over_received" integer DEFAULT 0 NOT NULL,
	"landed_unit_usd_cents" integer,
	"avg_before" integer,
	"avg_after" integer
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"transfer_id" bigint NOT NULL,
	"po_id" bigint,
	"received_on" date NOT NULL,
	"rate_to_usd" numeric(18, 8),
	"received_by" bigint NOT NULL,
	"ledger_group_id" varchar(40),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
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
	"decided_at" timestamp (3) with time zone,
	"calculated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reorder_suggestions_item_location_unique" UNIQUE("stock_item_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "returns_to_supplier" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"po_id" bigint,
	"location_id" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"reason" varchar(20) NOT NULL,
	"note" text,
	"credit_bill_id" bigint,
	"replacement_po_id" bigint,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp (3) with time zone,
	CONSTRAINT "returns_to_supplier_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "rts_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"rts_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost_usd_cents" integer
);
--> statement-breakpoint
CREATE TABLE "stock_rules" (
	"organisation_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"min_qty" integer NOT NULL,
	"max_qty" integer NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_rules_stock_item_id_location_id_pk" PRIMARY KEY("stock_item_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_allocations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"bill_id" bigint NOT NULL,
	"payment_id" bigint,
	"credit_id" bigint,
	"amount" bigint NOT NULL,
	"usd_cents" bigint NOT NULL,
	"costed_usd_cents" bigint NOT NULL,
	"fx_gain_cents" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_bill_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"bill_id" bigint NOT NULL,
	"po_line_id" bigint,
	"stock_item_id" bigint,
	"description" varchar(200),
	"quantity" integer NOT NULL,
	"unit_cost" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_bills" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"kind" varchar(8) DEFAULT 'bill' NOT NULL,
	"supplier_id" bigint NOT NULL,
	"po_id" bigint,
	"rts_id" bigint,
	"supplier_ref" varchar(100) NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" varchar(3) NOT NULL,
	"total" bigint NOT NULL,
	"paid" bigint DEFAULT 0 NOT NULL,
	"costed_usd_cents" bigint NOT NULL,
	"cost_rate" numeric(18, 8) NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"match" varchar(12) DEFAULT 'matched' NOT NULL,
	"variances" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"variance_accepted_by" bigint,
	"variance_note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_bills_org_number_unique" UNIQUE("organisation_id","number"),
	CONSTRAINT "supplier_bills_ref_unique" UNIQUE("organisation_id","supplier_id","kind","supplier_ref")
);
--> statement-breakpoint
CREATE TABLE "supplier_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"supplier_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"supplier_sku" varchar(80),
	"case_pack" integer DEFAULT 1 NOT NULL,
	"min_order" integer DEFAULT 1 NOT NULL,
	"lead_time_days" integer,
	"last_cost" integer,
	"currency" varchar(3),
	"preferred" boolean DEFAULT false NOT NULL,
	CONSTRAINT "supplier_items_unique" UNIQUE("supplier_id","stock_item_id")
);
--> statement-breakpoint
CREATE TABLE "supplier_payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"supplier_id" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"currency" varchar(3) NOT NULL,
	"amount" bigint NOT NULL,
	"usd_cents" bigint NOT NULL,
	"method" varchar(20) DEFAULT 'bank_transfer' NOT NULL,
	"reference" varchar(100),
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payments_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"country" varchar(2) NOT NULL,
	"phone" varchar(40),
	"email" varchar(200),
	"default_currency" varchar(3) DEFAULT 'USD' NOT NULL,
	"terms_days" integer DEFAULT 30 NOT NULL,
	"lead_time_days" integer DEFAULT 14 NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "transfer_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"transfer_id" bigint NOT NULL,
	"stock_item_id" bigint NOT NULL,
	"lot_id" bigint,
	"po_line_id" bigint,
	"quantity" integer NOT NULL,
	"accepted" integer DEFAULT 0 NOT NULL,
	"rejected" integer DEFAULT 0 NOT NULL,
	"cancelled" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"origin_id" bigint,
	"destination_id" bigint,
	"po_id" bigint,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"shipped_at" timestamp (3) with time zone,
	"received_at" timestamp (3) with time zone,
	CONSTRAINT "transfers_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "companies" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(200) NOT NULL,
	"type" varchar(10) DEFAULT 'business' NOT NULL,
	"status" varchar(12) DEFAULT 'approved' NOT NULL,
	"phone" varchar(40),
	"email" varchar(200),
	"address" text,
	"tax_number" varchar(40),
	"payment_terms_days" integer DEFAULT 30 NOT NULL,
	"credit_limit_cents" bigint DEFAULT 0 NOT NULL,
	"on_hold" boolean DEFAULT false NOT NULL,
	"hold_reason" varchar(200),
	"held_at" timestamp (3) with time zone,
	"released_by" bigint,
	"released_at" timestamp (3) with time zone,
	"hold_override_until" date,
	"price_list_id" bigint,
	"show_prices_on_dockets" boolean DEFAULT false NOT NULL,
	"invoice_per" varchar(8) DEFAULT 'order' NOT NULL,
	"join_code" varchar(20),
	"expected_volume" varchar(100),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_org_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"invoice_id" bigint,
	"issued_on" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"allocated_cents" bigint DEFAULT 0 NOT NULL,
	"reason" text NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "customer_allocations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"invoice_id" bigint NOT NULL,
	"payment_id" bigint,
	"credit_note_id" bigint,
	"amount_cents" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_payments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"received_on" date NOT NULL,
	"method" varchar(20) NOT NULL,
	"reference" varchar(100),
	"amount_cents" bigint NOT NULL,
	"allocated_cents" bigint DEFAULT 0 NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_payments_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"invoice_id" bigint NOT NULL,
	"description" varchar(300) NOT NULL,
	"variant_id" bigint,
	"lot_code" varchar(40),
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"total_cents" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"company_id" bigint NOT NULL,
	"order_id" bigint,
	"docket_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"customer_po" varchar(60),
	"issued_on" date NOT NULL,
	"due_on" date NOT NULL,
	"subtotal_cents" bigint NOT NULL,
	"tax_cents" bigint DEFAULT 0 NOT NULL,
	"total_cents" bigint NOT NULL,
	"paid_cents" bigint DEFAULT 0 NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"note" text,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_org_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "sales_daily" (
	"organisation_id" bigint NOT NULL,
	"day" date NOT NULL,
	"location_id" bigint NOT NULL,
	"category_id" bigint NOT NULL,
	"orders" integer NOT NULL,
	"units" integer NOT NULL,
	"gross_cents" bigint NOT NULL,
	"discount_cents" bigint NOT NULL,
	"tax_cents" bigint NOT NULL,
	"cost_cents" bigint NOT NULL,
	"uncosted_net_cents" bigint NOT NULL,
	"refreshed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_daily_organisation_id_day_location_id_category_id_pk" PRIMARY KEY("organisation_id","day","location_id","category_id")
);
--> statement-breakpoint
CREATE TABLE "company_addresses" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint,
	"account_id" bigint,
	"label" varchar(100) NOT NULL,
	"address" text NOT NULL,
	"area" varchar(100),
	"contact_name" varchar(200),
	"contact_phone" varchar(30),
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_users" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"role" varchar(12) DEFAULT 'buyer' NOT NULL,
	"approval_limit_cents" integer,
	"address_ids" jsonb,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_users_unique" UNIQUE("organisation_id","company_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "consents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint,
	"phone" varchar(30),
	"visitor_id" varchar(64),
	"kind" varchar(20) NOT NULL,
	"granted" boolean NOT NULL,
	"source" varchar(40) NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customer_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(20) NOT NULL,
	"type" varchar(12) DEFAULT 'individual' NOT NULL,
	"name" varchar(200) NOT NULL,
	"phone" varchar(30),
	"email" varchar(200),
	"password_hash" text,
	"totp_secret" text,
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"school_id" bigint,
	"email_opt_in" boolean DEFAULT false NOT NULL,
	"store_credit_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_sign_in_at" timestamp (3) with time zone,
	"deleted_at" timestamp (3) with time zone,
	CONSTRAINT "customer_accounts_code_unique" UNIQUE("organisation_id","code"),
	CONSTRAINT "customer_accounts_phone_unique" UNIQUE("organisation_id","phone"),
	CONSTRAINT "customer_accounts_email_unique" UNIQUE("organisation_id","email")
);
--> statement-breakpoint
CREATE TABLE "customer_logos" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint,
	"company_id" bigint,
	"name" varchar(80) NOT NULL,
	"file" varchar(80) NOT NULL,
	"added_by" varchar(10) NOT NULL,
	"staff_id" bigint,
	"set_up_at" timestamp (3) with time zone,
	"set_up_by" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "customer_sessions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"ip" varchar(64),
	"user_agent" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp (3) with time zone,
	CONSTRAINT "customer_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "otp_codes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"email" varchar(200) NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"purpose" varchar(12) DEFAULT 'sign_in' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"used_at" timestamp (3) with time zone,
	"ip" varchar(64),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_list_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"price_list_id" bigint NOT NULL,
	"variant_id" bigint NOT NULL,
	"min_qty" integer DEFAULT 1 NOT NULL,
	"price_cents" integer NOT NULL,
	CONSTRAINT "price_list_items_unique" UNIQUE("organisation_id","price_list_id","variant_id","min_qty")
);
--> statement-breakpoint
CREATE TABLE "price_lists" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(100) NOT NULL,
	"kind" varchar(12) DEFAULT 'company' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "saved_lists" (
	"account_id" bigint PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"items" jsonb NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "school_items" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint NOT NULL,
	"variant_id" bigint NOT NULL,
	"price_cents" integer NOT NULL,
	"name_max_chars" integer,
	"service" varchar(20),
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "school_items_unique" UNIQUE("organisation_id","company_id","variant_id")
);
--> statement-breakpoint
CREATE TABLE "special_prices" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"company_id" bigint,
	"group_type" varchar(12),
	"product_id" bigint NOT NULL,
	"price_cents" integer,
	"previous_cents" integer,
	"status" varchar(12) NOT NULL,
	"reason" text,
	"proposed_by" bigint NOT NULL,
	"proposed_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"decided_by" bigint,
	"decided_at" timestamp (3) with time zone,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "customisation_jobs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"service" varchar(20) NOT NULL,
	"status" varchar(20) DEFAULT 'awaiting_artwork' NOT NULL,
	"artwork" text,
	"placement" varchar(100),
	"colours" varchar(200),
	"stitch_count" integer,
	"proof" text,
	"proof_token" varchar(64),
	"proof_decision" varchar(10),
	"proof_decided_at" timestamp (3) with time zone,
	"proof_note" text,
	"machine" varchar(40),
	"operator_id" bigint,
	"scheduled_on" date,
	"due_on" date,
	"machine_minutes" integer DEFAULT 0 NOT NULL,
	"materials_cents" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"done_at" timestamp (3) with time zone,
	CONSTRAINT "jobs_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "delivery_dockets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"company_id" bigint,
	"address_id" bigint,
	"delivery_address" text,
	"client_po" varchar(60),
	"tender_id" bigint,
	"status" varchar(30) DEFAULT 'draft' NOT NULL,
	"packages" integer DEFAULT 1 NOT NULL,
	"created_by" bigint NOT NULL,
	"dispatched_by" bigint,
	"vehicle" varchar(60),
	"dispatched_at" timestamp (3) with time zone,
	"delivered_at" timestamp (3) with time zone,
	"recorded_by" bigint,
	"received_by_name" varchar(200),
	"signature" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"condition" varchar(12),
	"notes" text,
	"client_id" varchar(64),
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dockets_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "delivery_zones" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(100) NOT NULL,
	"areas" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"free_from_cents" integer,
	"days" jsonb DEFAULT '[1,2,3,4,5,6]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "deposit_rules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"account_type" varchar(12) DEFAULT 'any' NOT NULL,
	"min_cents" integer DEFAULT 0 NOT NULL,
	"max_cents" integer,
	"kind" varchar(8) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "docket_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"docket_id" bigint NOT NULL,
	"order_line_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"lots" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"exception_type" varchar(10),
	"exception_quantity" integer DEFAULT 0 NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "pickup_slots" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"starts_at" timestamp (3) with time zone NOT NULL,
	"ends_at" timestamp (3) with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"booked" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "pickup_slots_unique" UNIQUE("organisation_id","location_id","starts_at")
);
--> statement-breakpoint
CREATE TABLE "promotion_redemptions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"promotion_id" bigint NOT NULL,
	"order_id" bigint NOT NULL,
	"account_id" bigint,
	"phone" varchar(30),
	"discount_cents" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotion_redemptions_unique" UNIQUE("organisation_id","promotion_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(120) NOT NULL,
	"code" varchar(40),
	"kind" varchar(12) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"buy_qty" integer,
	"get_qty" integer,
	"scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"starts_at" timestamp (3) with time zone,
	"ends_at" timestamp (3) with time zone,
	"min_spend_cents" integer DEFAULT 0 NOT NULL,
	"usage_limit" integer,
	"per_customer_limit" integer,
	"stackable" boolean DEFAULT false NOT NULL,
	"channels" jsonb DEFAULT '["till","portal"]'::jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotions_code_unique" UNIQUE("organisation_id","code")
);
--> statement-breakpoint
CREATE TABLE "quote_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"quote_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"variant_id" bigint,
	"title" varchar(500) NOT NULL,
	"sku" varchar(255),
	"quantity" integer NOT NULL,
	"unit_price_cents" integer NOT NULL,
	"service" varchar(20),
	"note" text
);
--> statement-breakpoint
CREATE TABLE "quotes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"company_id" bigint,
	"account_id" bigint,
	"customer_name" varchar(200),
	"customer_phone" varchar(30),
	"customer_email" varchar(200),
	"status" varchar(12) DEFAULT 'draft' NOT NULL,
	"valid_until" date NOT NULL,
	"terms_days" integer,
	"subtotal_cents" integer DEFAULT 0 NOT NULL,
	"discount_cents" integer DEFAULT 0 NOT NULL,
	"total_cents" integer DEFAULT 0 NOT NULL,
	"deposit_due_cents" integer DEFAULT 0 NOT NULL,
	"note" text,
	"access_token" varchar(64) NOT NULL,
	"created_by" bigint NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp (3) with time zone,
	"decided_at" timestamp (3) with time zone,
	"order_id" bigint,
	CONSTRAINT "quotes_number_version_unique" UNIQUE("organisation_id","number","version")
);
--> statement-breakpoint
CREATE TABLE "return_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"return_id" bigint NOT NULL,
	"order_line_id" bigint NOT NULL,
	"quantity" integer NOT NULL,
	"reason" varchar(16) NOT NULL,
	"disposition" varchar(10),
	"lot_id" bigint,
	"refund_cents" integer DEFAULT 0 NOT NULL,
	"rts_id" bigint
);
--> statement-breakpoint
CREATE TABLE "returns" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"order_id" bigint NOT NULL,
	"location_id" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'requested' NOT NULL,
	"source" varchar(12) NOT NULL,
	"refund_to" varchar(16) DEFAULT 'original' NOT NULL,
	"refund_cents" integer DEFAULT 0 NOT NULL,
	"exchange_order_id" bigint,
	"approval_id" bigint,
	"docket_id" bigint,
	"note" text,
	"requested_by" bigint,
	"account_id" bigint,
	"decided_by" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp (3) with time zone,
	CONSTRAINT "returns_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "store_credit_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"amount_cents" integer NOT NULL,
	"reason" varchar(20) NOT NULL,
	"ref_type" varchar(20),
	"ref_id" varchar(40),
	"staff_id" bigint,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_documents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"name" varchar(200) NOT NULL,
	"file" text,
	"expires_on" date,
	"warned_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contract_milestones" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"tender_id" bigint NOT NULL,
	"kind" varchar(10) NOT NULL,
	"description" varchar(300) NOT NULL,
	"due_on" date NOT NULL,
	"amount_cents" bigint,
	"docket_id" bigint,
	"invoice_id" bigint,
	"done_on" date
);
--> statement-breakpoint
CREATE TABLE "shipment_lines" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"shipment_id" bigint NOT NULL,
	"po_line_id" bigint,
	"variant_id" bigint,
	"description" varchar(300),
	"quantity" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"tender_id" bigint,
	"po_id" bigint,
	"supplier_id" bigint,
	"origin" varchar(2),
	"method" varchar(8) DEFAULT 'sea' NOT NULL,
	"carrier" varchar(100),
	"reference" varchar(100),
	"container" varchar(40),
	"status" varchar(20) DEFAULT 'ordered' NOT NULL,
	"eta" date,
	"dates" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"documents" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"delay_note" text,
	"overdue_notified_on" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE TABLE "tender_documents" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"tender_id" bigint NOT NULL,
	"position" integer NOT NULL,
	"name" varchar(200) NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"status" varchar(12) DEFAULT 'missing' NOT NULL,
	"responsible_id" bigint,
	"file" text,
	"library_document_id" bigint,
	"submitted_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "tenders" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"number" varchar(20) NOT NULL,
	"reference" varchar(100) NOT NULL,
	"title" varchar(300) NOT NULL,
	"issuer_id" bigint,
	"type" varchar(10) DEFAULT 'tender' NOT NULL,
	"sales_officer_id" bigint NOT NULL,
	"backup_id" bigint,
	"deadline" timestamp (3) with time zone NOT NULL,
	"value_cents" bigint DEFAULT 0 NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"result_notes" text,
	"bid_security_cents" integer,
	"bid_security_returned_on" date,
	"guarantee_expires_on" date,
	"reminders_sent" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenders_number_unique" UNIQUE("organisation_id","number")
);
--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "collection_products_product_idx" ON "collection_products" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "product_attribute_values_attr_idx" ON "product_attribute_values" USING btree ("attribute_id");--> statement-breakpoint
CREATE INDEX "products_vendor_idx" ON "products" USING btree ("vendor");--> statement-breakpoint
CREATE INDEX "products_type_idx" ON "products" USING btree ("product_type");--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "variants_product_idx" ON "variants" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "variants_sku_idx" ON "variants" USING btree ("sku");--> statement-breakpoint
CREATE INDEX "login_attempts_lookup_idx" ON "login_attempts" USING btree ("organisation_id","kind","identifier","created_at");--> statement-breakpoint
CREATE INDEX "staff_roles_staff_idx" ON "staff_roles" USING btree ("staff_id");--> statement-breakpoint
CREATE INDEX "staff_sessions_staff_idx" ON "staff_sessions" USING btree ("staff_id");--> statement-breakpoint
CREATE INDEX "audit_events_org_time_idx" ON "audit_events" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_entity_idx" ON "audit_events" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "outbox_ready_idx" ON "outbox" USING btree ("status","run_after");--> statement-breakpoint
CREATE INDEX "ledger_balance_idx" ON "ledger_entries" USING btree ("stock_item_id","location_id","state","id");--> statement-breakpoint
CREATE INDEX "ledger_lot_idx" ON "ledger_entries" USING btree ("lot_id","location_id","state","id");--> statement-breakpoint
CREATE INDEX "ledger_group_idx" ON "ledger_entries" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "ledger_created_idx" ON "ledger_entries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "lot_levels_item_idx" ON "lot_levels" USING btree ("stock_item_id","location_id");--> statement-breakpoint
CREATE INDEX "lots_expiry_idx" ON "lots" USING btree ("expires_on");--> statement-breakpoint
CREATE INDEX "stock_levels_location_idx" ON "stock_levels" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "cash_movements_session_idx" ON "cash_movements" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "cash_sessions_till_idx" ON "cash_sessions" USING btree ("till_id","status");--> statement-breakpoint
CREATE INDEX "order_lines_order_idx" ON "order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "order_lines_variant_idx" ON "order_lines" USING btree ("variant_id");--> statement-breakpoint
CREATE INDEX "orders_created_idx" ON "orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "orders_session_idx" ON "orders" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "payment_photos_payment_idx" ON "payment_photos" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payments_order_idx" ON "payments" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "payments_session_idx" ON "payments" USING btree ("cash_session_id");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_ref_idx" ON "approval_requests" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_idx" ON "notifications" USING btree ("recipient_staff_id","read_at","created_at");--> statement-breakpoint
CREATE INDEX "bank_lines_status_idx" ON "bank_lines" USING btree ("status","posted_on");--> statement-breakpoint
CREATE INDEX "connector_sync_log_status_idx" ON "connector_sync_log" USING btree ("connector_id","status");--> statement-breakpoint
CREATE INDEX "cost_adjustments_created_idx" ON "cost_adjustments" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "po_extra_costs_po_idx" ON "po_extra_costs" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "po_lines_po_idx" ON "po_lines" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "purchase_orders_status_idx" ON "purchase_orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "purchase_orders_supplier_idx" ON "purchase_orders" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "receipt_lines_receipt_idx" ON "receipt_lines" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "receipt_lines_po_line_idx" ON "receipt_lines" USING btree ("po_line_id");--> statement-breakpoint
CREATE INDEX "receipts_po_idx" ON "receipts" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "reorder_suggestions_status_idx" ON "reorder_suggestions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "rts_lines_rts_idx" ON "rts_lines" USING btree ("rts_id");--> statement-breakpoint
CREATE INDEX "supplier_allocations_bill_idx" ON "supplier_allocations" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "supplier_bill_lines_bill_idx" ON "supplier_bill_lines" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "supplier_bills_status_idx" ON "supplier_bills" USING btree ("status","due_date");--> statement-breakpoint
CREATE INDEX "supplier_items_item_idx" ON "supplier_items" USING btree ("stock_item_id");--> statement-breakpoint
CREATE INDEX "transfer_lines_transfer_idx" ON "transfer_lines" USING btree ("transfer_id");--> statement-breakpoint
CREATE INDEX "transfers_po_idx" ON "transfers" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "transfers_status_idx" ON "transfers" USING btree ("status");--> statement-breakpoint
CREATE INDEX "customer_allocations_invoice_idx" ON "customer_allocations" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoice_lines_invoice_idx" ON "invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "invoices_company_idx" ON "invoices" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "invoices_due_idx" ON "invoices" USING btree ("status","due_on");--> statement-breakpoint
CREATE INDEX "company_addresses_company_idx" ON "company_addresses" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "company_addresses_account_idx" ON "company_addresses" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "consents_account_idx" ON "consents" USING btree ("account_id","kind");--> statement-breakpoint
CREATE INDEX "customer_logos_account_idx" ON "customer_logos" USING btree ("organisation_id","account_id");--> statement-breakpoint
CREATE INDEX "customer_logos_company_idx" ON "customer_logos" USING btree ("organisation_id","company_id");--> statement-breakpoint
CREATE INDEX "customer_sessions_account_idx" ON "customer_sessions" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "otp_codes_email_idx" ON "otp_codes" USING btree ("organisation_id","email","created_at");--> statement-breakpoint
CREATE INDEX "special_prices_target_idx" ON "special_prices" USING btree ("organisation_id","product_id","status");--> statement-breakpoint
CREATE INDEX "special_prices_company_idx" ON "special_prices" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "jobs_order_idx" ON "customisation_jobs" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "jobs_schedule_idx" ON "customisation_jobs" USING btree ("scheduled_on");--> statement-breakpoint
CREATE INDEX "dockets_order_idx" ON "delivery_dockets" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "docket_lines_docket_idx" ON "docket_lines" USING btree ("docket_id");--> statement-breakpoint
CREATE INDEX "promotion_redemptions_account_idx" ON "promotion_redemptions" USING btree ("promotion_id","account_id");--> statement-breakpoint
CREATE INDEX "quote_lines_quote_idx" ON "quote_lines" USING btree ("quote_id");--> statement-breakpoint
CREATE INDEX "quotes_company_idx" ON "quotes" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "return_lines_return_idx" ON "return_lines" USING btree ("return_id");--> statement-breakpoint
CREATE INDEX "returns_order_idx" ON "returns" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "store_credit_account_idx" ON "store_credit_entries" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "contract_milestones_tender_idx" ON "contract_milestones" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "shipments_tender_idx" ON "shipments" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "tender_documents_tender_idx" ON "tender_documents" USING btree ("tender_id");--> statement-breakpoint
CREATE INDEX "tenders_deadline_idx" ON "tenders" USING btree ("deadline");