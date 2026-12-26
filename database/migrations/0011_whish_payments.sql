CREATE TABLE `payments` (
	`id` int AUTO_INCREMENT NOT NULL,
	`appointment_id` int NOT NULL,
	`customer_id` int NOT NULL,
	`provider` varchar(20) NOT NULL,
	`external_id` bigint NOT NULL,
	`amount` decimal(12,2) NOT NULL,
	`currency` enum('USD','LBP') NOT NULL,
	`collect_url` text,
	`status` enum('pending','success','failed') NOT NULL DEFAULT 'pending',
	`gateway_status` varchar(40),
	`payer_phone` varchar(40),
	`note` varchar(20),
	`last_error` varchar(255),
	`checked_at` datetime(3),
	`resolved_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payments_external_id` UNIQUE(`external_id`)
);
--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_appointment_id_appointments_id_fk` FOREIGN KEY (`appointment_id`) REFERENCES `appointments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_customer_id_users_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `payments_status_idx` ON `payments` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `payments_appointment_idx` ON `payments` (`appointment_id`);