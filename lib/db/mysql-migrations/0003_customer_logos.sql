CREATE TABLE IF NOT EXISTS `customer_logos` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`account_id` bigint,
	`company_id` bigint,
	`name` varchar(80) NOT NULL,
	`file` varchar(80) NOT NULL,
	`added_by` varchar(10) NOT NULL,
	`staff_id` bigint,
	`set_up_at` datetime(3),
	`set_up_by` bigint,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`removed_at` datetime(3),
	CONSTRAINT `customer_logos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `customer_logos_account_idx` ON `customer_logos` (`organisation_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `customer_logos_company_idx` ON `customer_logos` (`organisation_id`,`company_id`);