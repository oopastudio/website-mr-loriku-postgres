CREATE TABLE IF NOT EXISTS `saved_lists` (
	`account_id` bigint NOT NULL,
	`organisation_id` bigint NOT NULL,
	`items` json NOT NULL,
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `saved_lists_account_id` PRIMARY KEY(`account_id`)
);
