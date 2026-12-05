CREATE TABLE `plan_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`business_id` int NOT NULL,
	`plan_id` int NOT NULL,
	`requested_by_id` int NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`currency` enum('USD','LBP') NOT NULL,
	`status` enum('pending','approved','rejected','cancelled') NOT NULL DEFAULT 'pending',
	`transaction_ref` varchar(80),
	`proof_path` varchar(255),
	`proof_mime` varchar(60),
	`proof_size` int,
	`reviewed_by_id` int,
	`reviewed_at` datetime(3),
	`review_note` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`pending_flag` tinyint GENERATED ALWAYS AS ((case when status = 'pending' then 1 end)) STORED,
	CONSTRAINT `plan_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `plan_requests_one_pending` UNIQUE(`business_id`,`pending_flag`)
);
--> statement-breakpoint
CREATE TABLE `plans` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(80) NOT NULL,
	`description` text,
	`price` decimal(12,2) NOT NULL DEFAULT '0',
	`currency` enum('USD','LBP') NOT NULL DEFAULT 'USD',
	`max_branches` smallint NOT NULL DEFAULT 1,
	`duration_days` int,
	`is_active` boolean NOT NULL DEFAULT true,
	`sort_order` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `plans_id` PRIMARY KEY(`id`),
	CONSTRAINT `plans_price_non_negative` CHECK(`plans`.`price` >= 0),
	CONSTRAINT `plans_max_branches` CHECK(`plans`.`max_branches` between 1 and 500),
	CONSTRAINT `plans_duration` CHECK(`plans`.`duration_days` is null or `plans`.`duration_days` >= 1)
);
--> statement-breakpoint
ALTER TABLE `businesses` ADD `plan_id` int;--> statement-breakpoint
ALTER TABLE `businesses` ADD `max_branches` smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `businesses` ADD `plan_started_at` datetime(3);--> statement-breakpoint
ALTER TABLE `businesses` ADD `plan_expires_at` datetime(3);--> statement-breakpoint
ALTER TABLE `plan_requests` ADD CONSTRAINT `plan_requests_business_id_businesses_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `plan_requests` ADD CONSTRAINT `plan_requests_plan_id_plans_id_fk` FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `plan_requests` ADD CONSTRAINT `plan_requests_requested_by_id_users_id_fk` FOREIGN KEY (`requested_by_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `plan_requests` ADD CONSTRAINT `plan_requests_reviewed_by_id_users_id_fk` FOREIGN KEY (`reviewed_by_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `plan_requests_status_idx` ON `plan_requests` (`status`,`created_at`);--> statement-breakpoint
ALTER TABLE `businesses` ADD CONSTRAINT `businesses_plan_id_plans_id_fk` FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON DELETE no action ON UPDATE no action;