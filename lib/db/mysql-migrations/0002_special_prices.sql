CREATE TABLE IF NOT EXISTS `special_prices` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`company_id` bigint,
	`group_type` varchar(12),
	`product_id` bigint NOT NULL,
	`price_cents` int,
	`previous_cents` int,
	`status` varchar(12) NOT NULL,
	`reason` text,
	`proposed_by` bigint NOT NULL,
	`proposed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`decided_by` bigint,
	`decided_at` datetime(3),
	`note` text,
	CONSTRAINT `special_prices_id` PRIMARY KEY(`id`),
	INDEX `special_prices_target_idx` (`organisation_id`,`product_id`,`status`),
	INDEX `special_prices_company_idx` (`company_id`)
);
