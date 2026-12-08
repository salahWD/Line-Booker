CREATE TABLE `departments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`business_id` int NOT NULL,
	`branch_id` int NOT NULL,
	`name` varchar(160) NOT NULL,
	`description` text,
	`sort_order` smallint NOT NULL DEFAULT 0,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `departments_id` PRIMARY KEY(`id`),
	CONSTRAINT `departments_id_branch_business_uq` UNIQUE(`id`,`branch_id`,`business_id`)
);
--> statement-breakpoint
ALTER TABLE `appointment_slots` ADD `department_id` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `department_id` int;--> statement-breakpoint
ALTER TABLE `reviews` ADD `department_id` int;--> statement-breakpoint
ALTER TABLE `services` ADD `department_id` int;--> statement-breakpoint
ALTER TABLE `departments` ADD CONSTRAINT `departments_branch_fk` FOREIGN KEY (`branch_id`,`business_id`) REFERENCES `branches`(`id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `departments_branch_idx` ON `departments` (`branch_id`);--> statement-breakpoint
ALTER TABLE `appointment_slots` ADD CONSTRAINT `slots_department_fk` FOREIGN KEY (`department_id`,`branch_id`,`business_id`) REFERENCES `departments`(`id`,`branch_id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_department_fk` FOREIGN KEY (`department_id`,`branch_id`,`business_id`) REFERENCES `departments`(`id`,`branch_id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `reviews` ADD CONSTRAINT `reviews_department_id_departments_id_fk` FOREIGN KEY (`department_id`) REFERENCES `departments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `services` ADD CONSTRAINT `services_department_fk` FOREIGN KEY (`department_id`,`branch_id`,`business_id`) REFERENCES `departments`(`id`,`branch_id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Data carried over: every line becomes a department with the same id (so the free times,
-- services, bookings and reviews of a line now belong to its department).
INSERT INTO `departments` (`id`, `business_id`, `branch_id`, `name`, `description`, `sort_order`, `is_active`, `created_at`, `updated_at`)
SELECT `id`, `business_id`, `branch_id`, `name`, `description`, `sort_order`, `is_active`, `created_at`, `updated_at` FROM `lines`;--> statement-breakpoint
UPDATE `services` SET `department_id` = `line_id`;--> statement-breakpoint
UPDATE `appointment_slots` SET `department_id` = `line_id`;--> statement-breakpoint
UPDATE `appointments` SET `department_id` = `line_id`;--> statement-breakpoint
UPDATE `reviews` SET `department_id` = `line_id`;
