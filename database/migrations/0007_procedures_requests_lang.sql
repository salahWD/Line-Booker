CREATE TABLE `change_requests` (
	`id` int AUTO_INCREMENT NOT NULL,
	`appointment_id` int NOT NULL,
	`business_id` int NOT NULL,
	`customer_id` int NOT NULL,
	`type` enum('cancel','reschedule') NOT NULL,
	`new_slot_id` int,
	`reason` text,
	`status` enum('pending','approved','rejected','withdrawn','expired') NOT NULL DEFAULT 'pending',
	`decided_by_id` int,
	`decided_at` datetime(3),
	`decision_note` text,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`pending_flag` tinyint GENERATED ALWAYS AS ((case when status = 'pending' then 1 end)) STORED,
	CONSTRAINT `change_requests_id` PRIMARY KEY(`id`),
	CONSTRAINT `change_requests_one_pending` UNIQUE(`appointment_id`,`pending_flag`)
);
--> statement-breakpoint
CREATE TABLE `procedure_offers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`business_id` int NOT NULL,
	`branch_id` int NOT NULL,
	`department_id` int NOT NULL,
	`consultation_id` int NOT NULL,
	`customer_id` int NOT NULL,
	`service_id` int,
	`name` varchar(120) NOT NULL,
	`details` text,
	`price` decimal(12,2) NOT NULL,
	`platform_fee` decimal(12,2) NOT NULL,
	`duration_minutes` smallint,
	`status` enum('proposed','accepted','declined','withdrawn') NOT NULL DEFAULT 'proposed',
	`created_by_id` int NOT NULL,
	`decline_reason` text,
	`decided_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`open_flag` tinyint GENERATED ALWAYS AS ((case when status in ('proposed', 'accepted') then 1 end)) STORED,
	CONSTRAINT `procedure_offers_id` PRIMARY KEY(`id`),
	CONSTRAINT `procedure_offers_one_open` UNIQUE(`consultation_id`,`open_flag`),
	CONSTRAINT `procedure_offers_price_non_negative` CHECK(`procedure_offers`.`price` >= 0 and `procedure_offers`.`platform_fee` >= 0)
);
--> statement-breakpoint
ALTER TABLE `appointments` MODIFY COLUMN `payment_status` enum('not_required','unpaid','awaiting_verification','confirmed','rejected','refund_due','refunded') NOT NULL;--> statement-breakpoint
ALTER TABLE `notifications` MODIFY COLUMN `kind` enum('otp','hold_created','appointment_confirmed','payment_submitted','payment_rejected','hold_expired','appointment_cancelled','reminder','offer_created','change_decided','refund_sent') NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `language` enum('ar','en');--> statement-breakpoint
ALTER TABLE `appointments` ADD `offer_id` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `refund_ref` varchar(80);--> statement-breakpoint
ALTER TABLE `appointments` ADD `refunded_by_id` int;--> statement-breakpoint
ALTER TABLE `appointments` ADD `refunded_at` datetime(3);--> statement-breakpoint
ALTER TABLE `services` ADD `kind` enum('consultation','procedure') DEFAULT 'consultation' NOT NULL;--> statement-breakpoint
ALTER TABLE `change_requests` ADD CONSTRAINT `change_requests_appointment_id_appointments_id_fk` FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `change_requests` ADD CONSTRAINT `change_requests_business_id_businesses_id_fk` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `change_requests` ADD CONSTRAINT `change_requests_customer_id_users_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `change_requests` ADD CONSTRAINT `change_requests_new_slot_id_appointment_slots_id_fk` FOREIGN KEY (`new_slot_id`) REFERENCES `appointment_slots`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `change_requests` ADD CONSTRAINT `change_requests_decided_by_id_users_id_fk` FOREIGN KEY (`decided_by_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `procedure_offers` ADD CONSTRAINT `procedure_offers_consultation_id_appointments_id_fk` FOREIGN KEY (`consultation_id`) REFERENCES `appointments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `procedure_offers` ADD CONSTRAINT `procedure_offers_customer_id_users_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `procedure_offers` ADD CONSTRAINT `procedure_offers_service_id_services_id_fk` FOREIGN KEY (`service_id`) REFERENCES `services`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `procedure_offers` ADD CONSTRAINT `procedure_offers_created_by_id_users_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `procedure_offers` ADD CONSTRAINT `procedure_offers_department_fk` FOREIGN KEY (`department_id`,`branch_id`,`business_id`) REFERENCES `departments`(`id`,`branch_id`,`business_id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `change_requests_business_idx` ON `change_requests` (`business_id`,`status`);--> statement-breakpoint
CREATE INDEX `procedure_offers_customer_idx` ON `procedure_offers` (`customer_id`,`status`);--> statement-breakpoint
CREATE INDEX `procedure_offers_business_idx` ON `procedure_offers` (`business_id`,`status`);--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_offer_id_procedure_offers_id_fk` FOREIGN KEY (`offer_id`) REFERENCES `procedure_offers`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_refunded_by_id_users_id_fk` FOREIGN KEY (`refunded_by_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `appointments_offer_idx` ON `appointments` (`offer_id`);--> statement-breakpoint
CREATE INDEX `appointments_payment_status_idx` ON `appointments` (`payment_status`);