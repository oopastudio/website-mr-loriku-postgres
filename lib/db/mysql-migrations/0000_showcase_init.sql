CREATE TABLE `attribute_definitions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(40) NOT NULL,
	`name_en` varchar(120) NOT NULL,
	`name_tet` varchar(120) NOT NULL,
	`type` varchar(20) NOT NULL,
	`allowed_values` json,
	`variant_axis` boolean NOT NULL DEFAULT false,
	`filterable` boolean NOT NULL DEFAULT true,
	CONSTRAINT `attribute_definitions_id` PRIMARY KEY(`id`),
	CONSTRAINT `attribute_definitions_org_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `categories` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`parent_id` bigint,
	`code` varchar(3) NOT NULL,
	`path` varchar(20) NOT NULL,
	`depth` int NOT NULL,
	`name_en` varchar(120) NOT NULL,
	`name_tet` varchar(120) NOT NULL,
	`position` int NOT NULL DEFAULT 0,
	`active` boolean NOT NULL DEFAULT true,
	`stock_tracked` boolean NOT NULL DEFAULT true,
	`expiry_required` boolean NOT NULL DEFAULT false,
	CONSTRAINT `categories_id` PRIMARY KEY(`id`),
	CONSTRAINT `categories_org_path_unique` UNIQUE(`organisation_id`,`path`)
);
--> statement-breakpoint
CREATE TABLE `category_attributes` (
	`organisation_id` bigint NOT NULL,
	`category_id` bigint NOT NULL,
	`attribute_id` bigint NOT NULL,
	`required` boolean NOT NULL DEFAULT false,
	CONSTRAINT `category_attributes_category_id_attribute_id_pk` PRIMARY KEY(`category_id`,`attribute_id`)
);
--> statement-breakpoint
CREATE TABLE `collection_products` (
	`organisation_id` bigint NOT NULL,
	`collection_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`position` int NOT NULL,
	CONSTRAINT `collection_products_collection_id_product_id_pk` PRIMARY KEY(`collection_id`,`product_id`)
);
--> statement-breakpoint
CREATE TABLE `collections` (
	`id` bigint NOT NULL,
	`organisation_id` bigint NOT NULL,
	`handle` varchar(255) NOT NULL,
	`title` varchar(255) NOT NULL,
	`description` text NOT NULL,
	`image_src` varchar(1000),
	`image_width` int,
	`image_height` int,
	`image_alt` varchar(500),
	`published_at` datetime(3),
	`updated_at` datetime(3),
	`kind` varchar(10) NOT NULL DEFAULT 'manual',
	`rules` json,
	CONSTRAINT `collections_id` PRIMARY KEY(`id`),
	CONSTRAINT `collections_handle_unique` UNIQUE(`handle`)
);
--> statement-breakpoint
CREATE TABLE `product_attribute_values` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`variant_id` bigint,
	`attribute_id` bigint NOT NULL,
	`value` json NOT NULL,
	CONSTRAINT `product_attribute_values_id` PRIMARY KEY(`id`),
	CONSTRAINT `product_attribute_values_unique` UNIQUE(`product_id`,`variant_id`,`attribute_id`)
);
--> statement-breakpoint
CREATE TABLE `product_images` (
	`organisation_id` bigint NOT NULL,
	`id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`position` int NOT NULL,
	`src` varchar(1000) NOT NULL,
	`width` int NOT NULL DEFAULT 0,
	`height` int NOT NULL DEFAULT 0,
	`alt` varchar(500),
	`variant_ids` json NOT NULL,
	CONSTRAINT `product_images_product_id_id_pk` PRIMARY KEY(`product_id`,`id`)
);
--> statement-breakpoint
CREATE TABLE `product_options` (
	`organisation_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`position` int NOT NULL,
	`name` varchar(255) NOT NULL,
	`values` json NOT NULL,
	CONSTRAINT `product_options_product_id_position_pk` PRIMARY KEY(`product_id`,`position`)
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` bigint NOT NULL,
	`organisation_id` bigint NOT NULL,
	`handle` varchar(255) NOT NULL,
	`title` varchar(500) NOT NULL,
	`body_html` text NOT NULL,
	`vendor` varchar(255) NOT NULL DEFAULT '',
	`product_type` varchar(255) NOT NULL DEFAULT '',
	`tags` json NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`category_id` bigint,
	`title_tet` varchar(500),
	`published_at` datetime(3),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `products_id` PRIMARY KEY(`id`),
	CONSTRAINT `products_handle_unique` UNIQUE(`handle`)
);
--> statement-breakpoint
CREATE TABLE `variants` (
	`id` bigint NOT NULL,
	`organisation_id` bigint NOT NULL,
	`product_id` bigint NOT NULL,
	`position` int NOT NULL,
	`title` varchar(255) NOT NULL,
	`option1` varchar(255),
	`option2` varchar(255),
	`option3` varchar(255),
	`sku` varchar(255),
	`price` decimal(10,2) NOT NULL,
	`compare_at_price` decimal(10,2),
	`price_cents` int,
	`compare_at_cents` int,
	`barcode` varchar(64),
	`available` boolean NOT NULL DEFAULT true,
	`image_id` bigint,
	`grams` int NOT NULL DEFAULT 0,
	`requires_shipping` boolean NOT NULL DEFAULT true,
	`taxable` boolean NOT NULL DEFAULT true,
	CONSTRAINT `variants_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `currencies` (
	`organisation_id` bigint NOT NULL,
	`code` varchar(3) NOT NULL,
	`name` varchar(100) NOT NULL,
	`minor_units` smallint NOT NULL DEFAULT 2,
	`enabled` boolean NOT NULL DEFAULT true,
	CONSTRAINT `currencies_organisation_id_code_pk` PRIMARY KEY(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `exchange_rates` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`currency` varchar(3) NOT NULL,
	`rate_to_usd` decimal(18,8) NOT NULL,
	`rate_date` date NOT NULL,
	`entered_by` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `exchange_rates_id` PRIMARY KEY(`id`),
	CONSTRAINT `exchange_rates_org_currency_date_unique` UNIQUE(`organisation_id`,`currency`,`rate_date`)
);
--> statement-breakpoint
CREATE TABLE `locations` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(255) NOT NULL,
	`type` varchar(20) NOT NULL DEFAULT 'shop',
	`address` text,
	`phone` varchar(40),
	`timezone` varchar(64) NOT NULL DEFAULT 'Asia/Dili',
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `locations_id` PRIMARY KEY(`id`),
	CONSTRAINT `locations_org_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `number_sequences` (
	`organisation_id` bigint NOT NULL,
	`series` varchar(40) NOT NULL,
	`scope` varchar(40) NOT NULL,
	`next_value` bigint NOT NULL DEFAULT 1,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `number_sequences_organisation_id_series_scope_pk` PRIMARY KEY(`organisation_id`,`series`,`scope`)
);
--> statement-breakpoint
CREATE TABLE `organisations` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(255) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `organisations_id` PRIMARY KEY(`id`),
	CONSTRAINT `organisations_code_unique` UNIQUE(`code`)
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`organisation_id` bigint NOT NULL,
	`key` varchar(100) NOT NULL,
	`value` json NOT NULL,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_by` bigint,
	CONSTRAINT `settings_organisation_id_key_pk` PRIMARY KEY(`organisation_id`,`key`)
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(255) NOT NULL,
	`type` varchar(20) NOT NULL,
	`location_id` bigint,
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`token_hash` varchar(64),
	`registered_by` bigint,
	`registered_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`revoked_at` datetime(3),
	`last_seen_at` datetime(3),
	CONSTRAINT `devices_id` PRIMARY KEY(`id`),
	CONSTRAINT `devices_token_hash_unique` UNIQUE(`token_hash`),
	CONSTRAINT `devices_org_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `login_attempts` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`kind` varchar(20) NOT NULL,
	`identifier` varchar(255) NOT NULL,
	`ip` varchar(64),
	`success` boolean NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `login_attempts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`organisation_id` bigint NOT NULL,
	`role_id` bigint NOT NULL,
	`permission` varchar(60) NOT NULL,
	`effect` varchar(20) NOT NULL,
	`rule` json,
	CONSTRAINT `role_permissions_role_id_permission_pk` PRIMARY KEY(`role_id`,`permission`)
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`key` varchar(40) NOT NULL,
	`name_en` varchar(100) NOT NULL,
	`name_tet` varchar(100) NOT NULL,
	CONSTRAINT `roles_id` PRIMARY KEY(`id`),
	CONSTRAINT `roles_org_key_unique` UNIQUE(`organisation_id`,`key`)
);
--> statement-breakpoint
CREATE TABLE `staff` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(255) NOT NULL,
	`email` varchar(255) NOT NULL,
	`password_hash` text NOT NULL,
	`totp_secret` text,
	`totp_enabled_at` datetime(3),
	`pin_hash` text,
	`pin_lookup` varchar(64),
	`pin_offline` json,
	`language` varchar(3) NOT NULL DEFAULT 'tet',
	`status` varchar(20) NOT NULL DEFAULT 'active',
	`deactivated_at` datetime(3),
	`last_login_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `staff_id` PRIMARY KEY(`id`),
	CONSTRAINT `staff_org_code_unique` UNIQUE(`organisation_id`,`code`),
	CONSTRAINT `staff_org_email_unique` UNIQUE(`organisation_id`,`email`),
	CONSTRAINT `staff_org_pin_unique` UNIQUE(`organisation_id`,`pin_lookup`)
);
--> statement-breakpoint
CREATE TABLE `staff_roles` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`staff_id` bigint NOT NULL,
	`role_id` bigint NOT NULL,
	`location_id` bigint,
	CONSTRAINT `staff_roles_id` PRIMARY KEY(`id`),
	CONSTRAINT `staff_roles_unique` UNIQUE(`staff_id`,`role_id`,`location_id`)
);
--> statement-breakpoint
CREATE TABLE `staff_sessions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`staff_id` bigint NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`two_factor_passed` boolean NOT NULL DEFAULT false,
	`device_id` bigint,
	`ip` varchar(64),
	`user_agent` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_seen_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`revoked_at` datetime(3),
	CONSTRAINT `staff_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `staff_sessions_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`location_id` bigint,
	`actor_staff_id` bigint,
	`approver_staff_id` bigint,
	`action` varchar(80) NOT NULL,
	`entity_type` varchar(60),
	`entity_id` varchar(60),
	`before` json,
	`after` json,
	`device_id` bigint,
	`ip` varchar(64),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `audit_events_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `outbox` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`topic` varchar(80) NOT NULL,
	`payload` json NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'pending',
	`attempts` int NOT NULL DEFAULT 0,
	`max_attempts` int NOT NULL DEFAULT 8,
	`run_after` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`locked_at` datetime(3),
	`last_error` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`processed_at` datetime(3),
	CONSTRAINT `outbox_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`organisation_id` bigint NOT NULL,
	`scope` varchar(80) NOT NULL,
	`key` varchar(128) NOT NULL,
	`request_hash` varchar(64) NOT NULL,
	`response` json NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `idempotency_keys_organisation_id_scope_key_pk` PRIMARY KEY(`organisation_id`,`scope`,`key`)
);
--> statement-breakpoint
CREATE TABLE `ledger_entries` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`group_id` varchar(36) NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`lot_id` bigint,
	`state` varchar(12) NOT NULL,
	`delta` int NOT NULL,
	`qty_after` int NOT NULL DEFAULT 0,
	`lot_qty_after` int,
	`reason` varchar(30) NOT NULL,
	`ref_type` varchar(30),
	`ref_id` varchar(40),
	`note` text,
	`staff_id` bigint,
	`device_id` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `ledger_entries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `lot_levels` (
	`organisation_id` bigint NOT NULL,
	`lot_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`available` int NOT NULL DEFAULT 0,
	`committed` int NOT NULL DEFAULT 0,
	`damaged` int NOT NULL DEFAULT 0,
	`on_hold` int NOT NULL DEFAULT 0,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `lot_levels_lot_id_location_id_pk` PRIMARY KEY(`lot_id`,`location_id`)
);
--> statement-breakpoint
CREATE TABLE `lots` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`code` varchar(40) NOT NULL,
	`supplier_lot` varchar(80),
	`expires_on` date,
	`certificate_url` varchar(1000),
	`note` text,
	`created_by` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `lots_id` PRIMARY KEY(`id`),
	CONSTRAINT `lots_item_code_unique` UNIQUE(`stock_item_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `stock_count_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`count_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`lot_id` bigint NOT NULL,
	`counted` int NOT NULL,
	`expected` int,
	CONSTRAINT `stock_count_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `stock_count_lines_unique` UNIQUE(`count_id`,`lot_id`)
);
--> statement-breakpoint
CREATE TABLE `stock_counts` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`location_id` bigint NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`note` text,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`submitted_by` bigint,
	`submitted_at` datetime(3),
	`decided_by` bigint,
	`decided_at` datetime(3),
	`decision_note` text,
	`ledger_group_id` varchar(36),
	CONSTRAINT `stock_counts_id` PRIMARY KEY(`id`),
	CONSTRAINT `stock_counts_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `stock_items` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`variant_id` bigint NOT NULL,
	`tracked` boolean NOT NULL DEFAULT true,
	`avg_cost_cents` int NOT NULL DEFAULT 0,
	`last_cost_cents` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `stock_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `stock_items_variant_unique` UNIQUE(`variant_id`)
);
--> statement-breakpoint
CREATE TABLE `stock_levels` (
	`organisation_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`available` int NOT NULL DEFAULT 0,
	`committed` int NOT NULL DEFAULT 0,
	`damaged` int NOT NULL DEFAULT 0,
	`on_hold` int NOT NULL DEFAULT 0,
	`incoming` int NOT NULL DEFAULT 0,
	`active` boolean NOT NULL DEFAULT true,
	`version` int NOT NULL DEFAULT 0,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `stock_levels_stock_item_id_location_id_pk` PRIMARY KEY(`stock_item_id`,`location_id`)
);
--> statement-breakpoint
CREATE TABLE `cash_movements` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`cash_session_id` bigint NOT NULL,
	`kind` varchar(10) NOT NULL,
	`amount_cents` int NOT NULL,
	`note` text NOT NULL,
	`staff_id` bigint NOT NULL,
	`approval_id` bigint,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `cash_movements_id` PRIMARY KEY(`id`),
	CONSTRAINT `cash_movements_client_unique` UNIQUE(`organisation_id`,`client_id`)
);
--> statement-breakpoint
CREATE TABLE `cash_sessions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`number` varchar(30) NOT NULL,
	`till_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`status` varchar(10) NOT NULL DEFAULT 'open',
	`training` boolean NOT NULL DEFAULT false,
	`opened_by` bigint NOT NULL,
	`opened_at` datetime(3) NOT NULL,
	`opening_float_cents` int NOT NULL,
	`closed_by` bigint,
	`closed_at` datetime(3),
	`counted_cents` int,
	`expected_cents` int,
	`discrepancy_cents` int,
	`note` text,
	CONSTRAINT `cash_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `cash_sessions_client_unique` UNIQUE(`organisation_id`,`client_id`),
	CONSTRAINT `cash_sessions_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `order_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`order_id` bigint NOT NULL,
	`position` int NOT NULL,
	`variant_id` bigint,
	`stock_item_id` bigint,
	`title` varchar(500) NOT NULL,
	`sku` varchar(255),
	`quantity` int NOT NULL,
	`unit_price_cents` int NOT NULL,
	`list_price_cents` int,
	`discount_cents` int NOT NULL DEFAULT 0,
	`tax_cents` int NOT NULL DEFAULT 0,
	`total_cents` int NOT NULL,
	`cost_cents` int NOT NULL DEFAULT 0,
	`custom` boolean NOT NULL DEFAULT false,
	`lots` json,
	`attributed_staff_id` bigint,
	`committed` int NOT NULL DEFAULT 0,
	`fulfilled` int NOT NULL DEFAULT 0,
	`backordered` int NOT NULL DEFAULT 0,
	`special` boolean NOT NULL DEFAULT false,
	`po_line_id` bigint,
	`names` json,
	`service` varchar(20),
	`job_id` bigint,
	`returned` int NOT NULL DEFAULT 0,
	CONSTRAINT `order_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`client_id` varchar(36) NOT NULL,
	`number` varchar(30) NOT NULL,
	`channel` varchar(12) NOT NULL,
	`location_id` bigint NOT NULL,
	`till_id` bigint,
	`cash_session_id` bigint,
	`staff_id` bigint,
	`customer_name` varchar(200),
	`customer_phone` varchar(30),
	`customer_email` varchar(200),
	`account_id` bigint,
	`company_id` bigint,
	`address_id` bigint,
	`client_po` varchar(60),
	`quote_id` bigint,
	`tender_id` bigint,
	`approval` varchar(16) NOT NULL DEFAULT 'none',
	`payment_method` varchar(20),
	`fulfilment` varchar(10) NOT NULL DEFAULT 'pickup',
	`pickup_slot_id` bigint,
	`pickup_code` varchar(16),
	`delivery_zone_id` bigint,
	`delivery_address` text,
	`delivery_fee_cents` int NOT NULL DEFAULT 0,
	`deposit_due_cents` int NOT NULL DEFAULT 0,
	`deposit_rule_id` bigint,
	`promotion_codes` json NOT NULL DEFAULT ('[]'),
	`language` varchar(3),
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`payment_status` varchar(20) NOT NULL DEFAULT 'unpaid',
	`fulfilment_status` varchar(20) NOT NULL DEFAULT 'unfulfilled',
	`subtotal_cents` int NOT NULL,
	`discount_cents` int NOT NULL DEFAULT 0,
	`tax_cents` int NOT NULL DEFAULT 0,
	`total_cents` int NOT NULL,
	`paid_cents` int NOT NULL DEFAULT 0,
	`currency` varchar(3) NOT NULL DEFAULT 'USD',
	`training` boolean NOT NULL DEFAULT false,
	`offline` boolean NOT NULL DEFAULT false,
	`flags` json NOT NULL DEFAULT ('[]'),
	`note` text,
	`created_at` datetime(3) NOT NULL,
	`synced_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`completed_at` datetime(3),
	`cancelled_at` datetime(3),
	CONSTRAINT `orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `orders_client_unique` UNIQUE(`organisation_id`,`client_id`),
	CONSTRAINT `orders_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`order_id` bigint NOT NULL,
	`method` varchar(20) NOT NULL,
	`kind` varchar(10) NOT NULL DEFAULT 'payment',
	`tender` varchar(60),
	`amount_cents` int NOT NULL,
	`tendered_cents` int,
	`reference` varchar(120),
	`status` varchar(12) NOT NULL DEFAULT 'captured',
	`cash_session_id` bigint,
	`staff_id` bigint,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `payments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tills` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`device_id` bigint,
	`code` varchar(20) NOT NULL,
	`name` varchar(120) NOT NULL,
	`allow_oversell` boolean NOT NULL DEFAULT false,
	`last_sale_seq` int NOT NULL DEFAULT 0,
	`last_sync_at` datetime(3),
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `tills_id` PRIMARY KEY(`id`),
	CONSTRAINT `tills_org_code_unique` UNIQUE(`organisation_id`,`code`),
	CONSTRAINT `tills_device_unique` UNIQUE(`device_id`)
);
--> statement-breakpoint
CREATE TABLE `approval_requests` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`client_id` varchar(60),
	`type` varchar(30) NOT NULL,
	`permission` varchar(60) NOT NULL,
	`requested_by` bigint NOT NULL,
	`location_id` bigint,
	`till_id` bigint,
	`cash_session_id` bigint,
	`ref_type` varchar(30) NOT NULL,
	`ref_id` varchar(60) NOT NULL,
	`amount_cents` bigint,
	`approved_amount_cents` bigint,
	`details` json NOT NULL,
	`reason` varchar(60) NOT NULL,
	`note` text,
	`status` varchar(24) NOT NULL DEFAULT 'pending',
	`decided_by` bigint,
	`decision_note` text,
	`decided_at` datetime(3),
	`decided_on_till` boolean NOT NULL DEFAULT false,
	`expires_at` datetime(3),
	`completed_at` datetime(3),
	`escalated_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `approval_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `approval_requests_number_unique` UNIQUE(`organisation_id`,`number`),
	CONSTRAINT `approval_requests_client_unique` UNIQUE(`organisation_id`,`client_id`)
);
--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`recipient_staff_id` bigint NOT NULL,
	`type` varchar(40) NOT NULL,
	`title` varchar(200) NOT NULL,
	`body` text,
	`href` varchar(300),
	`ref_type` varchar(30),
	`ref_id` varchar(60),
	`channel` varchar(20) NOT NULL DEFAULT 'in_app',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`read_at` datetime(3),
	CONSTRAINT `notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `accounting_connectors` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`provider` varchar(20) NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'disconnected',
	`tenant_id` varchar(80),
	`tenant_name` varchar(200),
	`access_token` text,
	`refresh_token` text,
	`token_expires_at` datetime(3),
	`sync_from` date,
	`auto_sync` boolean NOT NULL DEFAULT true,
	`last_sync_at` datetime(3),
	`last_error` text,
	`connected_by` bigint,
	`connected_at` datetime(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `accounting_connectors_id` PRIMARY KEY(`id`),
	CONSTRAINT `accounting_connectors_provider_unique` UNIQUE(`organisation_id`,`provider`)
);
--> statement-breakpoint
CREATE TABLE `bank_imports` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`account` varchar(60) NOT NULL,
	`file_name` varchar(255) NOT NULL,
	`lines` int NOT NULL,
	`new_lines` int NOT NULL,
	`matched` int NOT NULL DEFAULT 0,
	`imported_by` bigint NOT NULL,
	`imported_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `bank_imports_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bank_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`import_id` bigint NOT NULL,
	`account` varchar(60) NOT NULL,
	`line_hash` varchar(64) NOT NULL,
	`posted_on` date NOT NULL,
	`description` text NOT NULL,
	`reference` varchar(200),
	`amount_cents` int NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'unmatched',
	`payment_id` bigint,
	`matched_by` bigint,
	`matched_at` datetime(3),
	`note` text,
	CONSTRAINT `bank_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `bank_lines_hash_unique` UNIQUE(`organisation_id`,`line_hash`)
);
--> statement-breakpoint
CREATE TABLE `connector_sync_log` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`connector_id` bigint NOT NULL,
	`reference` varchar(120) NOT NULL,
	`journal` varchar(30) NOT NULL,
	`day` date NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'queued',
	`hash` varchar(64),
	`external_id` varchar(80),
	`debit_cents` bigint NOT NULL DEFAULT 0,
	`attempts` int NOT NULL DEFAULT 0,
	`last_error` text,
	`sent_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `connector_sync_log_id` PRIMARY KEY(`id`),
	CONSTRAINT `connector_sync_log_reference_unique` UNIQUE(`connector_id`,`reference`)
);
--> statement-breakpoint
CREATE TABLE `daily_runs` (
	`organisation_id` bigint NOT NULL,
	`job` varchar(30) NOT NULL,
	`day` date NOT NULL,
	`ran_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `daily_runs_organisation_id_job_day_pk` PRIMARY KEY(`organisation_id`,`job`,`day`)
);
--> statement-breakpoint
CREATE TABLE `period_locks` (
	`organisation_id` bigint NOT NULL,
	`period` varchar(7) NOT NULL,
	`status` varchar(10) NOT NULL DEFAULT 'closed',
	`closed_by` bigint NOT NULL,
	`closed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`reopened_by` bigint,
	`reopened_at` datetime(3),
	`reopen_reason` text,
	CONSTRAINT `period_locks_organisation_id_period_pk` PRIMARY KEY(`organisation_id`,`period`)
);
--> statement-breakpoint
CREATE TABLE `cost_adjustments` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`extra_cost_id` bigint NOT NULL,
	`po_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`in_stock_usd_cents` int NOT NULL,
	`sold_usd_cents` int NOT NULL,
	`avg_before` int NOT NULL,
	`avg_after` int NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `cost_adjustments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `po_extra_costs` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`po_id` bigint NOT NULL,
	`type` varchar(12) NOT NULL,
	`description` varchar(200),
	`amount` int NOT NULL,
	`currency` varchar(3) NOT NULL,
	`rate_to_usd` decimal(18,8),
	`usd_cents` int,
	`adjustment` boolean NOT NULL DEFAULT false,
	`added_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `po_extra_costs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `po_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`po_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`quantity` int NOT NULL,
	`unit_cost` int NOT NULL,
	`accepted` int NOT NULL DEFAULT 0,
	`rejected` int NOT NULL DEFAULT 0,
	`cancelled` int NOT NULL DEFAULT 0,
	CONSTRAINT `po_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`supplier_id` bigint NOT NULL,
	`destination_id` bigint NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`currency` varchar(3) NOT NULL,
	`rate_to_usd` decimal(18,8),
	`rate_date` date,
	`terms_days` int NOT NULL,
	`reference` varchar(100),
	`expected_on` date,
	`note` text,
	`goods_total` bigint NOT NULL DEFAULT 0,
	`est_usd_cents` bigint,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`submitted_at` datetime(3),
	`decided_by` bigint,
	`decided_at` datetime(3),
	`decision_note` text,
	`ordered_at` datetime(3),
	`closed_at` datetime(3),
	CONSTRAINT `purchase_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `purchase_orders_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `receipt_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`receipt_id` bigint NOT NULL,
	`transfer_line_id` bigint NOT NULL,
	`po_line_id` bigint,
	`stock_item_id` bigint NOT NULL,
	`lot_id` bigint,
	`accepted` int NOT NULL DEFAULT 0,
	`rejected` int NOT NULL DEFAULT 0,
	`cancelled` int NOT NULL DEFAULT 0,
	`reject_reason` varchar(20),
	`over_received` int NOT NULL DEFAULT 0,
	`landed_unit_usd_cents` int,
	`avg_before` int,
	`avg_after` int,
	CONSTRAINT `receipt_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `receipts` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`transfer_id` bigint NOT NULL,
	`po_id` bigint,
	`received_on` date NOT NULL,
	`rate_to_usd` decimal(18,8),
	`received_by` bigint NOT NULL,
	`ledger_group_id` varchar(40),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `receipts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `reorder_suggestions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`units_sold` int NOT NULL,
	`days` int NOT NULL,
	`per_day` decimal(12,4) NOT NULL,
	`lead_time_days` int NOT NULL,
	`current_min` int,
	`current_max` int,
	`suggested_min` int NOT NULL,
	`suggested_max` int NOT NULL,
	`available` int NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`decided_by` bigint,
	`decided_at` datetime(3),
	`calculated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `reorder_suggestions_id` PRIMARY KEY(`id`),
	CONSTRAINT `reorder_suggestions_item_location_unique` UNIQUE(`stock_item_id`,`location_id`)
);
--> statement-breakpoint
CREATE TABLE `returns_to_supplier` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`supplier_id` bigint NOT NULL,
	`po_id` bigint,
	`location_id` bigint NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'draft',
	`reason` varchar(20) NOT NULL,
	`note` text,
	`credit_bill_id` bigint,
	`replacement_po_id` bigint,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`sent_at` datetime(3),
	CONSTRAINT `returns_to_supplier_id` PRIMARY KEY(`id`),
	CONSTRAINT `returns_to_supplier_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `rts_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`rts_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`lot_id` bigint NOT NULL,
	`quantity` int NOT NULL,
	`unit_cost_usd_cents` int,
	CONSTRAINT `rts_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `stock_rules` (
	`organisation_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`min_qty` int NOT NULL,
	`max_qty` int NOT NULL,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `stock_rules_stock_item_id_location_id_pk` PRIMARY KEY(`stock_item_id`,`location_id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_allocations` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`bill_id` bigint NOT NULL,
	`payment_id` bigint,
	`credit_id` bigint,
	`amount` bigint NOT NULL,
	`usd_cents` bigint NOT NULL,
	`costed_usd_cents` bigint NOT NULL,
	`fx_gain_cents` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `supplier_allocations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_bill_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`bill_id` bigint NOT NULL,
	`po_line_id` bigint,
	`stock_item_id` bigint,
	`description` varchar(200),
	`quantity` int NOT NULL,
	`unit_cost` int NOT NULL,
	CONSTRAINT `supplier_bill_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_bills` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`kind` varchar(8) NOT NULL DEFAULT 'bill',
	`supplier_id` bigint NOT NULL,
	`po_id` bigint,
	`rts_id` bigint,
	`supplier_ref` varchar(100) NOT NULL,
	`bill_date` date NOT NULL,
	`due_date` date NOT NULL,
	`currency` varchar(3) NOT NULL,
	`total` bigint NOT NULL,
	`paid` bigint NOT NULL DEFAULT 0,
	`costed_usd_cents` bigint NOT NULL,
	`cost_rate` decimal(18,8) NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`match` varchar(12) NOT NULL DEFAULT 'matched',
	`variances` json NOT NULL DEFAULT ('[]'),
	`variance_accepted_by` bigint,
	`variance_note` text,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `supplier_bills_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_bills_org_number_unique` UNIQUE(`organisation_id`,`number`),
	CONSTRAINT `supplier_bills_ref_unique` UNIQUE(`organisation_id`,`supplier_id`,`kind`,`supplier_ref`)
);
--> statement-breakpoint
CREATE TABLE `supplier_items` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`supplier_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`supplier_sku` varchar(80),
	`case_pack` int NOT NULL DEFAULT 1,
	`min_order` int NOT NULL DEFAULT 1,
	`lead_time_days` int,
	`last_cost` int,
	`currency` varchar(3),
	`preferred` boolean NOT NULL DEFAULT false,
	CONSTRAINT `supplier_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_items_unique` UNIQUE(`supplier_id`,`stock_item_id`)
);
--> statement-breakpoint
CREATE TABLE `supplier_payments` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`supplier_id` bigint NOT NULL,
	`paid_on` date NOT NULL,
	`currency` varchar(3) NOT NULL,
	`amount` bigint NOT NULL,
	`usd_cents` bigint NOT NULL,
	`method` varchar(20) NOT NULL DEFAULT 'bank_transfer',
	`reference` varchar(100),
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `supplier_payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_payments_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(200) NOT NULL,
	`country` varchar(2) NOT NULL,
	`phone` varchar(40),
	`email` varchar(200),
	`default_currency` varchar(3) NOT NULL DEFAULT 'USD',
	`terms_days` int NOT NULL DEFAULT 30,
	`lead_time_days` int NOT NULL DEFAULT 14,
	`note` text,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `suppliers_id` PRIMARY KEY(`id`),
	CONSTRAINT `suppliers_org_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `transfer_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`transfer_id` bigint NOT NULL,
	`stock_item_id` bigint NOT NULL,
	`lot_id` bigint,
	`po_line_id` bigint,
	`quantity` int NOT NULL,
	`accepted` int NOT NULL DEFAULT 0,
	`rejected` int NOT NULL DEFAULT 0,
	`cancelled` int NOT NULL DEFAULT 0,
	CONSTRAINT `transfer_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `transfers` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`origin_id` bigint,
	`destination_id` bigint,
	`po_id` bigint,
	`status` varchar(20) NOT NULL DEFAULT 'draft',
	`note` text,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`shipped_at` datetime(3),
	`received_at` datetime(3),
	CONSTRAINT `transfers_id` PRIMARY KEY(`id`),
	CONSTRAINT `transfers_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `companies` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`name` varchar(200) NOT NULL,
	`type` varchar(10) NOT NULL DEFAULT 'business',
	`status` varchar(12) NOT NULL DEFAULT 'approved',
	`phone` varchar(40),
	`email` varchar(200),
	`address` text,
	`tax_number` varchar(40),
	`payment_terms_days` int NOT NULL DEFAULT 30,
	`credit_limit_cents` bigint NOT NULL DEFAULT 0,
	`on_hold` boolean NOT NULL DEFAULT false,
	`hold_reason` varchar(200),
	`held_at` datetime(3),
	`released_by` bigint,
	`released_at` datetime(3),
	`hold_override_until` date,
	`price_list_id` bigint,
	`show_prices_on_dockets` boolean NOT NULL DEFAULT false,
	`invoice_per` varchar(8) NOT NULL DEFAULT 'order',
	`join_code` varchar(20),
	`language` varchar(3) NOT NULL DEFAULT 'tet',
	`expected_volume` varchar(100),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `companies_id` PRIMARY KEY(`id`),
	CONSTRAINT `companies_org_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `credit_notes` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`company_id` bigint NOT NULL,
	`invoice_id` bigint,
	`issued_on` date NOT NULL,
	`amount_cents` bigint NOT NULL,
	`allocated_cents` bigint NOT NULL DEFAULT 0,
	`reason` text NOT NULL,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `credit_notes_id` PRIMARY KEY(`id`),
	CONSTRAINT `credit_notes_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `customer_allocations` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`invoice_id` bigint NOT NULL,
	`payment_id` bigint,
	`credit_note_id` bigint,
	`amount_cents` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `customer_allocations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `customer_payments` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`company_id` bigint NOT NULL,
	`received_on` date NOT NULL,
	`method` varchar(20) NOT NULL,
	`reference` varchar(100),
	`amount_cents` bigint NOT NULL,
	`allocated_cents` bigint NOT NULL DEFAULT 0,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `customer_payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_payments_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `invoice_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`invoice_id` bigint NOT NULL,
	`description` varchar(300) NOT NULL,
	`variant_id` bigint,
	`lot_code` varchar(40),
	`quantity` int NOT NULL,
	`unit_price_cents` int NOT NULL,
	`total_cents` bigint NOT NULL,
	CONSTRAINT `invoice_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`company_id` bigint NOT NULL,
	`order_id` bigint,
	`docket_ids` json NOT NULL DEFAULT ('[]'),
	`customer_po` varchar(60),
	`issued_on` date NOT NULL,
	`due_on` date NOT NULL,
	`subtotal_cents` bigint NOT NULL,
	`tax_cents` bigint NOT NULL DEFAULT 0,
	`total_cents` bigint NOT NULL,
	`paid_cents` bigint NOT NULL DEFAULT 0,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`note` text,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `invoices_org_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `sales_daily` (
	`organisation_id` bigint NOT NULL,
	`day` date NOT NULL,
	`location_id` bigint NOT NULL,
	`category_id` bigint NOT NULL,
	`orders` int NOT NULL,
	`units` int NOT NULL,
	`gross_cents` bigint NOT NULL,
	`discount_cents` bigint NOT NULL,
	`tax_cents` bigint NOT NULL,
	`cost_cents` bigint NOT NULL,
	`uncosted_net_cents` bigint NOT NULL,
	`refreshed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `sales_daily_organisation_id_day_location_id_category_id_pk` PRIMARY KEY(`organisation_id`,`day`,`location_id`,`category_id`)
);
--> statement-breakpoint
CREATE TABLE `company_addresses` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`company_id` bigint,
	`account_id` bigint,
	`label` varchar(100) NOT NULL,
	`address` text NOT NULL,
	`area` varchar(100),
	`contact_name` varchar(200),
	`contact_phone` varchar(30),
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `company_addresses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `company_users` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`company_id` bigint NOT NULL,
	`account_id` bigint NOT NULL,
	`role` varchar(12) NOT NULL DEFAULT 'buyer',
	`approval_limit_cents` int,
	`address_ids` json,
	`active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `company_users_id` PRIMARY KEY(`id`),
	CONSTRAINT `company_users_unique` UNIQUE(`organisation_id`,`company_id`,`account_id`)
);
--> statement-breakpoint
CREATE TABLE `consents` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`account_id` bigint,
	`phone` varchar(30),
	`visitor_id` varchar(64),
	`kind` varchar(20) NOT NULL,
	`granted` boolean NOT NULL,
	`source` varchar(40) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `consents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `customer_accounts` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`code` varchar(20) NOT NULL,
	`type` varchar(12) NOT NULL DEFAULT 'individual',
	`name` varchar(200) NOT NULL,
	`phone` varchar(30),
	`email` varchar(200),
	`password_hash` text,
	`totp_secret` text,
	`language` varchar(3) NOT NULL DEFAULT 'tet',
	`status` varchar(12) NOT NULL DEFAULT 'active',
	`school_id` bigint,
	`email_opt_in` boolean NOT NULL DEFAULT false,
	`store_credit_cents` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_sign_in_at` datetime(3),
	`deleted_at` datetime(3),
	CONSTRAINT `customer_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_accounts_code_unique` UNIQUE(`organisation_id`,`code`),
	CONSTRAINT `customer_accounts_phone_unique` UNIQUE(`organisation_id`,`phone`),
	CONSTRAINT `customer_accounts_email_unique` UNIQUE(`organisation_id`,`email`)
);
--> statement-breakpoint
CREATE TABLE `customer_sessions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`account_id` bigint NOT NULL,
	`token_hash` varchar(64) NOT NULL,
	`ip` varchar(64),
	`user_agent` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`last_seen_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`revoked_at` datetime(3),
	CONSTRAINT `customer_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `customer_sessions_token_hash_unique` UNIQUE(`token_hash`)
);
--> statement-breakpoint
CREATE TABLE `otp_codes` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`email` varchar(200) NOT NULL,
	`code_hash` varchar(64) NOT NULL,
	`purpose` varchar(12) NOT NULL DEFAULT 'sign_in',
	`attempts` int NOT NULL DEFAULT 0,
	`expires_at` datetime(3) NOT NULL,
	`used_at` datetime(3),
	`ip` varchar(64),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `otp_codes_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `price_list_items` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`price_list_id` bigint NOT NULL,
	`variant_id` bigint NOT NULL,
	`min_qty` int NOT NULL DEFAULT 1,
	`price_cents` int NOT NULL,
	CONSTRAINT `price_list_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `price_list_items_unique` UNIQUE(`organisation_id`,`price_list_id`,`variant_id`,`min_qty`)
);
--> statement-breakpoint
CREATE TABLE `price_lists` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`name` varchar(100) NOT NULL,
	`kind` varchar(12) NOT NULL DEFAULT 'company',
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `price_lists_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `school_items` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`company_id` bigint NOT NULL,
	`variant_id` bigint NOT NULL,
	`price_cents` int NOT NULL,
	`name_max_chars` int,
	`service` varchar(20),
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `school_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `school_items_unique` UNIQUE(`organisation_id`,`company_id`,`variant_id`)
);
--> statement-breakpoint
CREATE TABLE `customisation_jobs` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`order_id` bigint NOT NULL,
	`service` varchar(20) NOT NULL,
	`status` varchar(20) NOT NULL DEFAULT 'awaiting_artwork',
	`artwork` text,
	`placement` varchar(100),
	`colours` varchar(200),
	`stitch_count` int,
	`proof` text,
	`proof_token` varchar(64),
	`proof_decision` varchar(10),
	`proof_decided_at` datetime(3),
	`proof_note` text,
	`machine` varchar(40),
	`operator_id` bigint,
	`scheduled_on` date,
	`due_on` date,
	`machine_minutes` int NOT NULL DEFAULT 0,
	`materials_cents` int NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`done_at` datetime(3),
	CONSTRAINT `customisation_jobs_id` PRIMARY KEY(`id`),
	CONSTRAINT `jobs_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `delivery_dockets` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`order_id` bigint NOT NULL,
	`company_id` bigint,
	`address_id` bigint,
	`delivery_address` text,
	`client_po` varchar(60),
	`tender_id` bigint,
	`status` varchar(30) NOT NULL DEFAULT 'draft',
	`packages` int NOT NULL DEFAULT 1,
	`created_by` bigint NOT NULL,
	`dispatched_by` bigint,
	`vehicle` varchar(60),
	`dispatched_at` datetime(3),
	`delivered_at` datetime(3),
	`recorded_by` bigint,
	`received_by_name` varchar(200),
	`signature` text,
	`photos` json NOT NULL DEFAULT ('[]'),
	`condition` varchar(12),
	`notes` text,
	`client_id` varchar(64),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `delivery_dockets_id` PRIMARY KEY(`id`),
	CONSTRAINT `dockets_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `delivery_zones` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`name` varchar(100) NOT NULL,
	`areas` json NOT NULL DEFAULT ('[]'),
	`fee_cents` int NOT NULL DEFAULT 0,
	`free_from_cents` int,
	`days` json NOT NULL DEFAULT ('[1,2,3,4,5,6]'),
	`active` boolean NOT NULL DEFAULT true,
	CONSTRAINT `delivery_zones_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `deposit_rules` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`position` int NOT NULL,
	`account_type` varchar(12) NOT NULL DEFAULT 'any',
	`min_cents` int NOT NULL DEFAULT 0,
	`max_cents` int,
	`kind` varchar(8) NOT NULL,
	`value` int NOT NULL DEFAULT 0,
	CONSTRAINT `deposit_rules_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `docket_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`docket_id` bigint NOT NULL,
	`order_line_id` bigint NOT NULL,
	`quantity` int NOT NULL,
	`lots` json NOT NULL DEFAULT ('[]'),
	`exception_type` varchar(10),
	`exception_quantity` int NOT NULL DEFAULT 0,
	`note` text,
	CONSTRAINT `docket_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `pickup_slots` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`starts_at` datetime(3) NOT NULL,
	`ends_at` datetime(3) NOT NULL,
	`capacity` int NOT NULL,
	`booked` int NOT NULL DEFAULT 0,
	CONSTRAINT `pickup_slots_id` PRIMARY KEY(`id`),
	CONSTRAINT `pickup_slots_unique` UNIQUE(`organisation_id`,`location_id`,`starts_at`)
);
--> statement-breakpoint
CREATE TABLE `promotion_redemptions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`promotion_id` bigint NOT NULL,
	`order_id` bigint NOT NULL,
	`account_id` bigint,
	`phone` varchar(30),
	`discount_cents` int NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `promotion_redemptions_id` PRIMARY KEY(`id`),
	CONSTRAINT `promotion_redemptions_unique` UNIQUE(`organisation_id`,`promotion_id`,`order_id`)
);
--> statement-breakpoint
CREATE TABLE `promotions` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`name` varchar(120) NOT NULL,
	`code` varchar(40),
	`kind` varchar(12) NOT NULL,
	`value` int NOT NULL DEFAULT 0,
	`buy_qty` int,
	`get_qty` int,
	`scope` json NOT NULL DEFAULT ('{}'),
	`starts_at` datetime(3),
	`ends_at` datetime(3),
	`min_spend_cents` int NOT NULL DEFAULT 0,
	`usage_limit` int,
	`per_customer_limit` int,
	`stackable` boolean NOT NULL DEFAULT false,
	`channels` json NOT NULL DEFAULT ('["till","portal"]'),
	`active` boolean NOT NULL DEFAULT true,
	`used` int NOT NULL DEFAULT 0,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `promotions_id` PRIMARY KEY(`id`),
	CONSTRAINT `promotions_code_unique` UNIQUE(`organisation_id`,`code`)
);
--> statement-breakpoint
CREATE TABLE `quote_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`quote_id` bigint NOT NULL,
	`position` int NOT NULL,
	`variant_id` bigint,
	`title` varchar(500) NOT NULL,
	`sku` varchar(255),
	`quantity` int NOT NULL,
	`unit_price_cents` int NOT NULL,
	`service` varchar(20),
	`note` text,
	CONSTRAINT `quote_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `quotes` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`company_id` bigint,
	`account_id` bigint,
	`customer_name` varchar(200),
	`customer_phone` varchar(30),
	`customer_email` varchar(200),
	`status` varchar(12) NOT NULL DEFAULT 'draft',
	`valid_until` date NOT NULL,
	`terms_days` int,
	`subtotal_cents` int NOT NULL DEFAULT 0,
	`discount_cents` int NOT NULL DEFAULT 0,
	`total_cents` int NOT NULL DEFAULT 0,
	`deposit_due_cents` int NOT NULL DEFAULT 0,
	`note` text,
	`access_token` varchar(64) NOT NULL,
	`created_by` bigint NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`sent_at` datetime(3),
	`decided_at` datetime(3),
	`order_id` bigint,
	CONSTRAINT `quotes_id` PRIMARY KEY(`id`),
	CONSTRAINT `quotes_number_version_unique` UNIQUE(`organisation_id`,`number`,`version`)
);
--> statement-breakpoint
CREATE TABLE `return_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`return_id` bigint NOT NULL,
	`order_line_id` bigint NOT NULL,
	`quantity` int NOT NULL,
	`reason` varchar(16) NOT NULL,
	`disposition` varchar(10),
	`lot_id` bigint,
	`refund_cents` int NOT NULL DEFAULT 0,
	`rts_id` bigint,
	CONSTRAINT `return_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `returns` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`order_id` bigint NOT NULL,
	`location_id` bigint NOT NULL,
	`status` varchar(12) NOT NULL DEFAULT 'requested',
	`source` varchar(12) NOT NULL,
	`refund_to` varchar(16) NOT NULL DEFAULT 'original',
	`refund_cents` int NOT NULL DEFAULT 0,
	`exchange_order_id` bigint,
	`approval_id` bigint,
	`docket_id` bigint,
	`note` text,
	`requested_by` bigint,
	`account_id` bigint,
	`decided_by` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`closed_at` datetime(3),
	CONSTRAINT `returns_id` PRIMARY KEY(`id`),
	CONSTRAINT `returns_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `store_credit_entries` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`account_id` bigint NOT NULL,
	`amount_cents` int NOT NULL,
	`reason` varchar(20) NOT NULL,
	`ref_type` varchar(20),
	`ref_id` varchar(40),
	`staff_id` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `store_credit_entries_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `company_documents` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`name` varchar(200) NOT NULL,
	`file` text,
	`expires_on` date,
	`warned_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `company_documents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `contract_milestones` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`tender_id` bigint NOT NULL,
	`kind` varchar(10) NOT NULL,
	`description` varchar(300) NOT NULL,
	`due_on` date NOT NULL,
	`amount_cents` bigint,
	`docket_id` bigint,
	`invoice_id` bigint,
	`done_on` date,
	CONSTRAINT `contract_milestones_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shipment_lines` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`shipment_id` bigint NOT NULL,
	`po_line_id` bigint,
	`variant_id` bigint,
	`description` varchar(300),
	`quantity` int NOT NULL,
	CONSTRAINT `shipment_lines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shipments` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`tender_id` bigint,
	`po_id` bigint,
	`supplier_id` bigint,
	`origin` varchar(2),
	`method` varchar(8) NOT NULL DEFAULT 'sea',
	`carrier` varchar(100),
	`reference` varchar(100),
	`container` varchar(40),
	`status` varchar(20) NOT NULL DEFAULT 'ordered',
	`eta` date,
	`dates` json NOT NULL DEFAULT ('{}'),
	`documents` json NOT NULL DEFAULT ('[]'),
	`delay_note` text,
	`overdue_notified_on` date,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `shipments_id` PRIMARY KEY(`id`),
	CONSTRAINT `shipments_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE TABLE `tender_documents` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`tender_id` bigint NOT NULL,
	`position` int NOT NULL,
	`name` varchar(200) NOT NULL,
	`required` boolean NOT NULL DEFAULT true,
	`status` varchar(12) NOT NULL DEFAULT 'missing',
	`responsible_id` bigint,
	`file` text,
	`library_document_id` bigint,
	`submitted_at` datetime(3),
	CONSTRAINT `tender_documents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `tenders` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`number` varchar(20) NOT NULL,
	`reference` varchar(100) NOT NULL,
	`title` varchar(300) NOT NULL,
	`issuer_id` bigint,
	`type` varchar(10) NOT NULL DEFAULT 'tender',
	`sales_officer_id` bigint NOT NULL,
	`backup_id` bigint,
	`deadline` datetime(3) NOT NULL,
	`value_cents` bigint NOT NULL DEFAULT 0,
	`status` varchar(12) NOT NULL DEFAULT 'open',
	`result_notes` text,
	`bid_security_cents` int,
	`bid_security_returned_on` date,
	`guarantee_expires_on` date,
	`reminders_sent` json NOT NULL DEFAULT ('[]'),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `tenders_id` PRIMARY KEY(`id`),
	CONSTRAINT `tenders_number_unique` UNIQUE(`organisation_id`,`number`)
);
--> statement-breakpoint
CREATE INDEX `categories_parent_idx` ON `categories` (`parent_id`);--> statement-breakpoint
CREATE INDEX `collection_products_product_idx` ON `collection_products` (`product_id`);--> statement-breakpoint
CREATE INDEX `product_attribute_values_attr_idx` ON `product_attribute_values` (`attribute_id`);--> statement-breakpoint
CREATE INDEX `products_vendor_idx` ON `products` (`vendor`);--> statement-breakpoint
CREATE INDEX `products_type_idx` ON `products` (`product_type`);--> statement-breakpoint
CREATE INDEX `products_category_idx` ON `products` (`category_id`);--> statement-breakpoint
CREATE INDEX `variants_product_idx` ON `variants` (`product_id`);--> statement-breakpoint
CREATE INDEX `variants_sku_idx` ON `variants` (`sku`);--> statement-breakpoint
CREATE INDEX `login_attempts_lookup_idx` ON `login_attempts` (`organisation_id`,`kind`,`identifier`,`created_at`);--> statement-breakpoint
CREATE INDEX `staff_roles_staff_idx` ON `staff_roles` (`staff_id`);--> statement-breakpoint
CREATE INDEX `staff_sessions_staff_idx` ON `staff_sessions` (`staff_id`);--> statement-breakpoint
CREATE INDEX `audit_events_org_time_idx` ON `audit_events` (`organisation_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_events_entity_idx` ON `audit_events` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `outbox_ready_idx` ON `outbox` (`status`,`run_after`);--> statement-breakpoint
CREATE INDEX `ledger_balance_idx` ON `ledger_entries` (`stock_item_id`,`location_id`,`state`,`id`);--> statement-breakpoint
CREATE INDEX `ledger_lot_idx` ON `ledger_entries` (`lot_id`,`location_id`,`state`,`id`);--> statement-breakpoint
CREATE INDEX `ledger_group_idx` ON `ledger_entries` (`group_id`);--> statement-breakpoint
CREATE INDEX `ledger_created_idx` ON `ledger_entries` (`created_at`);--> statement-breakpoint
CREATE INDEX `lot_levels_item_idx` ON `lot_levels` (`stock_item_id`,`location_id`);--> statement-breakpoint
CREATE INDEX `lots_expiry_idx` ON `lots` (`expires_on`);--> statement-breakpoint
CREATE INDEX `stock_levels_location_idx` ON `stock_levels` (`location_id`);--> statement-breakpoint
CREATE INDEX `cash_movements_session_idx` ON `cash_movements` (`cash_session_id`);--> statement-breakpoint
CREATE INDEX `cash_sessions_till_idx` ON `cash_sessions` (`till_id`,`status`);--> statement-breakpoint
CREATE INDEX `order_lines_order_idx` ON `order_lines` (`order_id`);--> statement-breakpoint
CREATE INDEX `order_lines_variant_idx` ON `order_lines` (`variant_id`);--> statement-breakpoint
CREATE INDEX `orders_created_idx` ON `orders` (`created_at`);--> statement-breakpoint
CREATE INDEX `orders_session_idx` ON `orders` (`cash_session_id`);--> statement-breakpoint
CREATE INDEX `payments_order_idx` ON `payments` (`order_id`);--> statement-breakpoint
CREATE INDEX `payments_session_idx` ON `payments` (`cash_session_id`);--> statement-breakpoint
CREATE INDEX `approval_requests_status_idx` ON `approval_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `approval_requests_ref_idx` ON `approval_requests` (`ref_type`,`ref_id`);--> statement-breakpoint
CREATE INDEX `notifications_recipient_idx` ON `notifications` (`recipient_staff_id`,`read_at`,`created_at`);--> statement-breakpoint
CREATE INDEX `bank_lines_status_idx` ON `bank_lines` (`status`,`posted_on`);--> statement-breakpoint
CREATE INDEX `connector_sync_log_status_idx` ON `connector_sync_log` (`connector_id`,`status`);--> statement-breakpoint
CREATE INDEX `cost_adjustments_created_idx` ON `cost_adjustments` (`created_at`);--> statement-breakpoint
CREATE INDEX `po_extra_costs_po_idx` ON `po_extra_costs` (`po_id`);--> statement-breakpoint
CREATE INDEX `po_lines_po_idx` ON `po_lines` (`po_id`);--> statement-breakpoint
CREATE INDEX `purchase_orders_status_idx` ON `purchase_orders` (`status`);--> statement-breakpoint
CREATE INDEX `purchase_orders_supplier_idx` ON `purchase_orders` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `receipt_lines_receipt_idx` ON `receipt_lines` (`receipt_id`);--> statement-breakpoint
CREATE INDEX `receipt_lines_po_line_idx` ON `receipt_lines` (`po_line_id`);--> statement-breakpoint
CREATE INDEX `receipts_po_idx` ON `receipts` (`po_id`);--> statement-breakpoint
CREATE INDEX `reorder_suggestions_status_idx` ON `reorder_suggestions` (`status`);--> statement-breakpoint
CREATE INDEX `rts_lines_rts_idx` ON `rts_lines` (`rts_id`);--> statement-breakpoint
CREATE INDEX `supplier_allocations_bill_idx` ON `supplier_allocations` (`bill_id`);--> statement-breakpoint
CREATE INDEX `supplier_bill_lines_bill_idx` ON `supplier_bill_lines` (`bill_id`);--> statement-breakpoint
CREATE INDEX `supplier_bills_status_idx` ON `supplier_bills` (`status`,`due_date`);--> statement-breakpoint
CREATE INDEX `supplier_items_item_idx` ON `supplier_items` (`stock_item_id`);--> statement-breakpoint
CREATE INDEX `transfer_lines_transfer_idx` ON `transfer_lines` (`transfer_id`);--> statement-breakpoint
CREATE INDEX `transfers_po_idx` ON `transfers` (`po_id`);--> statement-breakpoint
CREATE INDEX `transfers_status_idx` ON `transfers` (`status`);--> statement-breakpoint
CREATE INDEX `customer_allocations_invoice_idx` ON `customer_allocations` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `invoice_lines_invoice_idx` ON `invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `invoices_company_idx` ON `invoices` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `invoices_due_idx` ON `invoices` (`status`,`due_on`);--> statement-breakpoint
CREATE INDEX `company_addresses_company_idx` ON `company_addresses` (`company_id`);--> statement-breakpoint
CREATE INDEX `company_addresses_account_idx` ON `company_addresses` (`account_id`);--> statement-breakpoint
CREATE INDEX `consents_account_idx` ON `consents` (`account_id`,`kind`);--> statement-breakpoint
CREATE INDEX `customer_sessions_account_idx` ON `customer_sessions` (`account_id`);--> statement-breakpoint
CREATE INDEX `otp_codes_email_idx` ON `otp_codes` (`organisation_id`,`email`,`created_at`);--> statement-breakpoint
CREATE INDEX `jobs_order_idx` ON `customisation_jobs` (`order_id`);--> statement-breakpoint
CREATE INDEX `jobs_schedule_idx` ON `customisation_jobs` (`scheduled_on`);--> statement-breakpoint
CREATE INDEX `dockets_order_idx` ON `delivery_dockets` (`order_id`);--> statement-breakpoint
CREATE INDEX `docket_lines_docket_idx` ON `docket_lines` (`docket_id`);--> statement-breakpoint
CREATE INDEX `promotion_redemptions_account_idx` ON `promotion_redemptions` (`promotion_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `quote_lines_quote_idx` ON `quote_lines` (`quote_id`);--> statement-breakpoint
CREATE INDEX `quotes_company_idx` ON `quotes` (`company_id`);--> statement-breakpoint
CREATE INDEX `return_lines_return_idx` ON `return_lines` (`return_id`);--> statement-breakpoint
CREATE INDEX `returns_order_idx` ON `returns` (`order_id`);--> statement-breakpoint
CREATE INDEX `store_credit_account_idx` ON `store_credit_entries` (`account_id`);--> statement-breakpoint
CREATE INDEX `contract_milestones_tender_idx` ON `contract_milestones` (`tender_id`);--> statement-breakpoint
CREATE INDEX `shipments_tender_idx` ON `shipments` (`tender_id`);--> statement-breakpoint
CREATE INDEX `tender_documents_tender_idx` ON `tender_documents` (`tender_id`);--> statement-breakpoint
CREATE INDEX `tenders_deadline_idx` ON `tenders` (`deadline`);