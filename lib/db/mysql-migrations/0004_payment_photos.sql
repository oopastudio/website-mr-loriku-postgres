CREATE TABLE IF NOT EXISTS `payment_photos` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`organisation_id` bigint NOT NULL,
	`payment_id` bigint NOT NULL,
	`photo` mediumtext NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `payment_photos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `payment_photos_payment_idx` ON `payment_photos` (`payment_id`);