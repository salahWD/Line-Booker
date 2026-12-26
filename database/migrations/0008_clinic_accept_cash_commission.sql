ALTER TABLE `platform_settings` MODIFY COLUMN `platform_fee` decimal(12,2) NOT NULL DEFAULT '0.50';--> statement-breakpoint
ALTER TABLE `appointments` MODIFY COLUMN `status` enum('held','pending','confirmed','completed','cancelled','no_show','expired') NOT NULL DEFAULT 'held';--> statement-breakpoint
ALTER TABLE `appointments` MODIFY COLUMN `payment_status` enum('not_required','unpaid','awaiting_verification','confirmed','rejected','refund_due','refunded','at_clinic') NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` DROP INDEX `appointments_one_active_per_day`;--> statement-breakpoint
ALTER TABLE `appointments` DROP COLUMN `active_flag`;--> statement-breakpoint
ALTER TABLE `appointments` ADD `active_flag` tinyint GENERATED ALWAYS AS ((case when status in ('held', 'pending', 'confirmed') then 1 end)) STORED;--> statement-breakpoint
CREATE UNIQUE INDEX `appointments_one_active_per_day` ON `appointments` (`customer_id`,`department_id`,`local_date`,`active_flag`);--> statement-breakpoint
ALTER TABLE `notifications` MODIFY COLUMN `kind` enum('otp','hold_created','appointment_confirmed','payment_submitted','payment_rejected','hold_expired','appointment_cancelled','reminder','offer_created','change_decided','refund_sent','appointment_pending') NOT NULL;--> statement-breakpoint
ALTER TABLE `branches` ADD `accept_cash` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `businesses` ADD `approved_at` datetime(3);--> statement-breakpoint
ALTER TABLE `appointments` ADD `payment_method` enum('online','cash');--> statement-breakpoint
ALTER TABLE `departments` ADD `consultation_price` decimal(12,2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE `departments` ADD CONSTRAINT `departments_price_non_negative` CHECK (`departments`.`consultation_price` >= 0);--> statement-breakpoint
-- Data: companies that are live today stay live (approved); the rest wait for the admin.
UPDATE `businesses` SET `approved_at` = CURRENT_TIMESTAMP(3) WHERE `plan_id` IS NOT NULL;--> statement-breakpoint
-- Data: a department's consultation price = its cheapest active consultation service.
UPDATE `departments` d SET `consultation_price` = COALESCE((SELECT MIN(s.`price`) FROM `services` s WHERE s.`department_id` = d.`id` AND s.`kind` = 'consultation' AND s.`is_active` = 1), 0);--> statement-breakpoint
-- Data: customers no longer pick a service; consultation services are hidden (bookings keep them).
UPDATE `services` SET `is_active` = 0 WHERE `kind` = 'consultation';--> statement-breakpoint
-- Data: the commission is 0.50 per booking, paid by the company (client decision, 2026-12-23).
UPDATE `platform_settings` SET `platform_fee` = 0.50;--> statement-breakpoint
-- Data: bookings paid so far were all Whish transfers.
UPDATE `appointments` SET `payment_method` = 'online' WHERE `payment_status` IN ('awaiting_verification','confirmed','rejected','refund_due','refunded');