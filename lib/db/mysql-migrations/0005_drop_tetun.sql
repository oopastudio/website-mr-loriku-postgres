ALTER TABLE `attribute_definitions` DROP COLUMN `name_tet`;--> statement-breakpoint
ALTER TABLE `categories` DROP COLUMN `name_tet`;--> statement-breakpoint
ALTER TABLE `products` DROP COLUMN `title_tet`;--> statement-breakpoint
ALTER TABLE `roles` DROP COLUMN `name_tet`;--> statement-breakpoint
ALTER TABLE `staff` DROP COLUMN `language`;--> statement-breakpoint
ALTER TABLE `orders` DROP COLUMN `language`;--> statement-breakpoint
ALTER TABLE `companies` DROP COLUMN `language`;--> statement-breakpoint
ALTER TABLE `customer_accounts` DROP COLUMN `language`;--> statement-breakpoint
DELETE FROM `settings` WHERE `key` = 'default_language';--> statement-breakpoint
UPDATE `attribute_definitions` SET `allowed_values` = REGEXP_REPLACE(`allowed_values`, ',[[:space:]]*"tet":[[:space:]]*"[^"]*"', '') WHERE `allowed_values` LIKE '%"tet"%';