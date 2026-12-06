CREATE TABLE `business_photos` (
	`id` int AUTO_INCREMENT NOT NULL,
	`business_id` int NOT NULL,
	`path` varchar(255) NOT NULL,
	`sort_order` smallint NOT NULL DEFAULT 0,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `business_photos_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `services` (
	`id` int AUTO_INCREMENT NOT NULL,
	`business_id` int NOT NULL,
	`branch_id` int NOT NULL,
	`line_id` int NOT NULL,
	`name` varchar(120) NOT NULL,
	`description` text,
	`price` decimal(12,2) NOT NULL DEFAULT '0',
	`duration_minutes` smallint,
	`sort_order` smallint NOT NULL DEFAULT 0,
	`is_active` boolean NOT NULL DEFAULT true,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `services_id` PRIMARY KEY(`id`),
	CONSTRAINT `services_price_non_negative` CHECK(`services`.`price` >= 0)
);
--> statement-breakpoint
ALTER TABLE `branches` ADD `latitude` decimal(9,6);--> statement-breakpoint
ALTER TABLE `branches` ADD `longitude` decimal(9,6);--> statement-breakpoint
ALTER TABLE `businesses` ADD `category` varchar(40);--> statement-breakpoint
ALTER TABLE `businesses` ADD `logo_path` varchar(255);--> statement-breakpoint
ALTER TABLE `businesses` ADD `cover_path` varchar(255);--> statement-breakpoint
ALTER TABLE `businesses` ADD `website` varchar(200);--> statement-breakpoint
ALTER TABLE `businesses` ADD `instagram` varchar(80);--> statement-breakpoint
ALTER TABLE `businesses` ADD `facebook` varchar(200);--> statement-breakpoint
ALTER TABLE `businesses` ADD `whatsapp` varchar(20);--> statement-breakpoint
ALTER TABLE `businesses` ADD `bookings_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `businesses` ADD `rating_avg` decimal(3,2);--> statement-breakpoint
ALTER TABLE `businesses` ADD `rating_count` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `platform_settings` ADD `platform_fee` decimal(12,2) DEFAULT '1.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` ADD `service_id` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `service_name` varchar(120);--> statement-breakpoint
ALTER TABLE `appointments` ADD `service_price` decimal(12,2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` ADD `platform_fee` decimal(12,2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE `business_photos` ADD CONSTRAINT `business_photos_business_id_businesses_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `services` ADD CONSTRAINT `services_line_fk` FOREIGN KEY (`line_id`,`branch_id`,`business_id`) REFERENCES `lines`(`id`,`branch_id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `business_photos_business_idx` ON `business_photos` (`business_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `services_business_idx` ON `services` (`business_id`,`is_active`);--> statement-breakpoint
ALTER TABLE `platform_settings` ADD CONSTRAINT `platform_settings_fee_non_negative` CHECK (`platform_settings`.`platform_fee` >= 0);--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_service_id_services_id_fk` FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `businesses_category_idx` ON `businesses` (`category`);--> statement-breakpoint
CREATE INDEX `businesses_bookings_idx` ON `businesses` (`bookings_count`);--> statement-breakpoint
CREATE INDEX `appointments_business_status_idx` ON `appointments` (`business_id`,`status`);--> statement-breakpoint
CREATE INDEX `tickets_business_status_idx` ON `queue_tickets` (`business_id`,`status`);