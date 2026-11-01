CREATE TABLE "attribute_definitions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"code" varchar(40) NOT NULL,
	"name_en" varchar(120) NOT NULL,
	"name_tet" varchar(120) NOT NULL,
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
	"name_tet" varchar(120) NOT NULL,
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
CREATE TABLE "ledger_entries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organisation_id" bigint NOT NULL,
	"group_id" uuid NOT NULL,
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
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
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" bigint,
	"submitted_at" timestamp with time zone,
	"decided_by" bigint,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"ledger_group_id" uuid,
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
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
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
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_levels_stock_item_id_location_id_pk" PRIMARY KEY("stock_item_id","location_id")
);
--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "kind" varchar(10) DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "collections" ADD COLUMN "rules" jsonb;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "category_id" bigint;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "title_tet" varchar(500);--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "price_cents" integer;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "compare_at_cents" integer;--> statement-breakpoint
ALTER TABLE "variants" ADD COLUMN "barcode" varchar(64);--> statement-breakpoint
CREATE INDEX "categories_parent_idx" ON "categories" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "product_attribute_values_attr_idx" ON "product_attribute_values" USING btree ("attribute_id");--> statement-breakpoint
CREATE INDEX "ledger_balance_idx" ON "ledger_entries" USING btree ("stock_item_id","location_id","state","id");--> statement-breakpoint
CREATE INDEX "ledger_lot_idx" ON "ledger_entries" USING btree ("lot_id","location_id","state","id");--> statement-breakpoint
CREATE INDEX "ledger_group_idx" ON "ledger_entries" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "ledger_created_idx" ON "ledger_entries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "lot_levels_item_idx" ON "lot_levels" USING btree ("stock_item_id","location_id");--> statement-breakpoint
CREATE INDEX "lots_expiry_idx" ON "lots" USING btree ("expires_on");--> statement-breakpoint
CREATE INDEX "stock_levels_location_idx" ON "stock_levels" USING btree ("location_id");--> statement-breakpoint
CREATE INDEX "products_category_idx" ON "products" USING btree ("category_id");
--> statement-breakpoint
-- Money in integer cents (brief A4.6), kept in step with the dollar columns the storefront still reads
UPDATE "variants" SET "price_cents" = round("price" * 100)::int, "compare_at_cents" = CASE WHEN "compare_at_price" IS NULL THEN NULL ELSE round("compare_at_price" * 100)::int END;
--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "categories_org_scope" ON "categories" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "attribute_definitions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "attribute_definitions_org_scope" ON "attribute_definitions" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "category_attributes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "category_attributes_org_scope" ON "category_attributes" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "product_attribute_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "product_attribute_values_org_scope" ON "product_attribute_values" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "stock_items" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_items_org_scope" ON "stock_items" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "stock_levels" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_levels_org_scope" ON "stock_levels" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "lots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lots_org_scope" ON "lots" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "lot_levels" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "lot_levels_org_scope" ON "lot_levels" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "ledger_entries_org_scope" ON "ledger_entries" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "stock_counts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_counts_org_scope" ON "stock_counts" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
ALTER TABLE "stock_count_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "stock_count_lines_org_scope" ON "stock_count_lines" USING ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint) WITH CHECK ("organisation_id" = nullif(current_setting('app.org_id', true), '')::bigint);
--> statement-breakpoint
-- Default privileges (0003) already give the app role DML on new tables. The ledger is append-only.
REVOKE UPDATE, DELETE, TRUNCATE ON "ledger_entries" FROM mrloriku_app;
--> statement-breakpoint
-- The ledger rule, enforced by the database (brief A4.1, spec section 3):
-- 1. A ledger row sets its own qty_after (and lot_qty_after) from the previous row: the app can't fake balances.
CREATE FUNCTION ledger_entries_running_balance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('ledger:' || NEW.stock_item_id || ':' || NEW.location_id, 0));
  SELECT COALESCE((SELECT qty_after FROM ledger_entries
                    WHERE stock_item_id = NEW.stock_item_id AND location_id = NEW.location_id AND state = NEW.state
                    ORDER BY id DESC LIMIT 1), 0) + NEW.delta INTO NEW.qty_after;
  IF NEW.lot_id IS NOT NULL THEN
    SELECT COALESCE((SELECT lot_qty_after FROM ledger_entries
                      WHERE lot_id = NEW.lot_id AND location_id = NEW.location_id AND state = NEW.state
                      ORDER BY id DESC LIMIT 1), 0) + NEW.delta INTO NEW.lot_qty_after;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_entries_running_balance BEFORE INSERT ON "ledger_entries" FOR EACH ROW EXECUTE FUNCTION ledger_entries_running_balance();
--> statement-breakpoint
-- 2. Ledger rows can't be changed or removed, by anyone.
CREATE FUNCTION ledger_entries_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger_entries is append-only (% blocked)', TG_OP;
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_update_delete BEFORE UPDATE OR DELETE ON "ledger_entries" FOR EACH ROW EXECUTE FUNCTION ledger_entries_append_only();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON "ledger_entries" FOR EACH STATEMENT EXECUTE FUNCTION ledger_entries_append_only();
--> statement-breakpoint
-- 3. At commit, every stock level and lot level written in the transaction must equal the ledger's running
--    balance. A stock change without its ledger rows (or with wrong ones) rolls the whole transaction back.
CREATE FUNCTION ledger_balance(p_item bigint, p_location bigint, p_state text) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT qty_after FROM ledger_entries WHERE stock_item_id = p_item AND location_id = p_location AND state = p_state ORDER BY id DESC LIMIT 1), 0)
$$;
--> statement-breakpoint
CREATE FUNCTION lot_ledger_balance(p_lot bigint, p_location bigint, p_state text) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT COALESCE((SELECT lot_qty_after FROM ledger_entries WHERE lot_id = p_lot AND location_id = p_location AND state = p_state ORDER BY id DESC LIMIT 1), 0)
$$;
--> statement-breakpoint
CREATE FUNCTION stock_levels_match_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cur stock_levels%ROWTYPE;
BEGIN
  SELECT * INTO cur FROM stock_levels WHERE stock_item_id = NEW.stock_item_id AND location_id = NEW.location_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF cur.available <> ledger_balance(cur.stock_item_id, cur.location_id, 'available')
     OR cur.committed <> ledger_balance(cur.stock_item_id, cur.location_id, 'committed')
     OR cur.damaged <> ledger_balance(cur.stock_item_id, cur.location_id, 'damaged')
     OR cur.on_hold <> ledger_balance(cur.stock_item_id, cur.location_id, 'on_hold')
     OR cur.incoming <> ledger_balance(cur.stock_item_id, cur.location_id, 'incoming') THEN
    RAISE EXCEPTION 'Stock level for item % at location % does not match the ledger', cur.stock_item_id, cur.location_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_levels_match_ledger AFTER INSERT OR UPDATE ON "stock_levels" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stock_levels_match_ledger();
--> statement-breakpoint
CREATE FUNCTION lot_levels_match_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cur lot_levels%ROWTYPE;
BEGIN
  SELECT * INTO cur FROM lot_levels WHERE lot_id = NEW.lot_id AND location_id = NEW.location_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF cur.available <> lot_ledger_balance(cur.lot_id, cur.location_id, 'available')
     OR cur.committed <> lot_ledger_balance(cur.lot_id, cur.location_id, 'committed')
     OR cur.damaged <> lot_ledger_balance(cur.lot_id, cur.location_id, 'damaged')
     OR cur.on_hold <> lot_ledger_balance(cur.lot_id, cur.location_id, 'on_hold') THEN
    RAISE EXCEPTION 'Lot level for lot % at location % does not match the ledger', cur.lot_id, cur.location_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER lot_levels_match_ledger AFTER INSERT OR UPDATE ON "lot_levels" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION lot_levels_match_ledger();
--> statement-breakpoint
-- Levels are never deleted (history lives in the ledger; an emptied level stays at zero)
REVOKE DELETE, TRUNCATE ON "stock_levels", "lot_levels" FROM mrloriku_app;
