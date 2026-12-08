-- The app is now only about booking a date: the take-a-number lines, tickets, guest devices and
-- staff (operator) accounts are removed. Data steps first, then the generated schema changes
-- (reordered so no table is dropped while a foreign key still points at it).
--
-- 1. Notes, alerts and guest push tokens that belonged to tickets go with them.
DELETE FROM `notes` WHERE `ticket_id` IS NOT NULL;--> statement-breakpoint
DELETE FROM `notifications` WHERE `ticket_id` IS NOT NULL OR `kind` IN ('ticket_created', 'turn_approaching', 'your_turn');--> statement-breakpoint
DELETE FROM `push_tokens` WHERE `user_id` IS NULL;--> statement-breakpoint
-- 2. A checked-in appointment was attended.
UPDATE `appointments` SET `status` = 'completed', `completed_at` = COALESCE(`completed_at`, `checked_in_at`, `starts_at`) WHERE `status` = 'checked_in';--> statement-breakpoint
-- 3. Staff accounts: their notes and actions move to the company owner (the accounts are deleted below).
UPDATE `notes` n JOIN `users` op ON op.`id` = n.`author_id` AND op.`role` = 'branch_operator'
  JOIN `users` ow ON ow.`business_id` = op.`business_id` AND ow.`role` = 'business_owner'
  SET n.`author_id` = ow.`id`;--> statement-breakpoint
DELETE FROM `notes` WHERE `author_id` IN (SELECT `id` FROM `users` WHERE `role` = 'branch_operator');--> statement-breakpoint
UPDATE `appointment_events` e JOIN `users` op ON op.`id` = e.`actor_user_id` AND op.`role` = 'branch_operator'
  LEFT JOIN `users` ow ON ow.`business_id` = op.`business_id` AND ow.`role` = 'business_owner'
  SET e.`actor_user_id` = ow.`id`;--> statement-breakpoint
UPDATE `appointments` a JOIN `users` op ON op.`id` = a.`cancelled_by_id` AND op.`role` = 'branch_operator'
  LEFT JOIN `users` ow ON ow.`business_id` = op.`business_id` AND ow.`role` = 'business_owner'
  SET a.`cancelled_by_id` = ow.`id`;--> statement-breakpoint
UPDATE `reviews` r JOIN `users` op ON op.`id` = r.`replied_by_id` AND op.`role` = 'branch_operator'
  LEFT JOIN `users` ow ON ow.`business_id` = op.`business_id` AND ow.`role` = 'business_owner'
  SET r.`replied_by_id` = ow.`id`;--> statement-breakpoint
-- 4. Categories: healthcare first. Old categories that no longer exist become "other".
UPDATE `businesses` SET `category` = 'beauty' WHERE `category` = 'barber';--> statement-breakpoint
UPDATE `businesses` SET `category` = 'other'
  WHERE `category` IS NOT NULL AND `category` NOT IN ('hospital', 'medical_center', 'clinic', 'dental', 'lab', 'radiology',
    'physiotherapy', 'eye', 'dermatology', 'mental_health', 'nutrition', 'beauty', 'other');--> statement-breakpoint
-- Schema: foreign keys, indexes and checks that point at lines or tickets.
ALTER TABLE `branches` DROP INDEX `branches_displayToken_unique`;--> statement-breakpoint
ALTER TABLE `appointment_slots` DROP INDEX `slots_line_start_uq`;--> statement-breakpoint
ALTER TABLE `appointments` DROP INDEX `appointments_one_active_per_day`;--> statement-breakpoint
ALTER TABLE `users` DROP CONSTRAINT `users_business_matches_role`;--> statement-breakpoint
ALTER TABLE `notes` DROP CONSTRAINT `notes_one_target`;--> statement-breakpoint
ALTER TABLE `appointment_slots` DROP FOREIGN KEY `slots_line_fk`;--> statement-breakpoint
ALTER TABLE `appointments` DROP FOREIGN KEY `appointments_line_fk`;--> statement-breakpoint
ALTER TABLE `notes` DROP FOREIGN KEY `notes_ticket_id_queue_tickets_id_fk`;--> statement-breakpoint
ALTER TABLE `reviews` DROP FOREIGN KEY `reviews_line_id_lines_id_fk`;--> statement-breakpoint
ALTER TABLE `services` DROP FOREIGN KEY `services_line_fk`;--> statement-breakpoint
ALTER TABLE `notifications` DROP FOREIGN KEY `notifications_ticket_id_queue_tickets_id_fk`;--> statement-breakpoint
DROP INDEX `slots_line_day_idx` ON `appointment_slots`;--> statement-breakpoint
DROP INDEX `notes_ticket_idx` ON `notes`;--> statement-breakpoint
DROP INDEX `notifications_ticket_idx` ON `notifications`;--> statement-breakpoint
DROP INDEX `push_tokens_device_idx` ON `push_tokens`;--> statement-breakpoint
-- The line tables (tickets first: they point at lines).
DROP TABLE `queue_tickets`;--> statement-breakpoint
DROP TABLE `queue_counters`;--> statement-breakpoint
DROP TABLE `line_pauses`;--> statement-breakpoint
DROP TABLE `line_locks`;--> statement-breakpoint
DROP TABLE `operator_branches`;--> statement-breakpoint
DROP TABLE `lines`;--> statement-breakpoint
-- Staff accounts (nothing points at them any more).
DELETE FROM `users` WHERE `role` = 'branch_operator';--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('platform_admin','business_owner','customer') NOT NULL;--> statement-breakpoint
ALTER TABLE `appointment_slots` MODIFY COLUMN `department_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` MODIFY COLUMN `department_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` MODIFY COLUMN `status` enum('held','confirmed','completed','cancelled','no_show','expired') NOT NULL DEFAULT 'held';--> statement-breakpoint
ALTER TABLE `appointments` drop column `active_flag`;--> statement-breakpoint
ALTER TABLE `appointments` ADD `active_flag` tinyint GENERATED ALWAYS AS ((case when status in ('held', 'confirmed') then 1 end)) STORED;--> statement-breakpoint
ALTER TABLE `notes` MODIFY COLUMN `appointment_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `reviews` MODIFY COLUMN `department_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `services` MODIFY COLUMN `department_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `notifications` MODIFY COLUMN `kind` enum('otp','hold_created','appointment_confirmed','payment_submitted','payment_rejected','hold_expired','appointment_cancelled','reminder') NOT NULL;--> statement-breakpoint
ALTER TABLE `push_tokens` MODIFY COLUMN `user_id` int NOT NULL;--> statement-breakpoint
ALTER TABLE `appointment_slots` ADD CONSTRAINT `slots_department_start_uq` UNIQUE(`department_id`,`starts_at`);--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_one_active_per_day` UNIQUE(`customer_id`,`department_id`,`local_date`,`active_flag`);--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_business_matches_role` CHECK ((`users`.`role` = 'business_owner') = (`users`.`business_id` is not null));--> statement-breakpoint
CREATE INDEX `slots_department_day_idx` ON `appointment_slots` (`department_id`,`local_date`);--> statement-breakpoint
ALTER TABLE `branches` DROP COLUMN `display_token`;--> statement-breakpoint
ALTER TABLE `appointment_slots` DROP COLUMN `line_id`;--> statement-breakpoint
ALTER TABLE `appointments` DROP COLUMN `line_id`;--> statement-breakpoint
ALTER TABLE `appointments` DROP COLUMN `checked_in_at`;--> statement-breakpoint
ALTER TABLE `notes` DROP COLUMN `ticket_id`;--> statement-breakpoint
ALTER TABLE `reviews` DROP COLUMN `line_id`;--> statement-breakpoint
ALTER TABLE `services` DROP COLUMN `line_id`;--> statement-breakpoint
ALTER TABLE `notifications` DROP COLUMN `device_hash`;--> statement-breakpoint
ALTER TABLE `notifications` DROP COLUMN `ticket_id`;--> statement-breakpoint
ALTER TABLE `push_tokens` DROP COLUMN `device_hash`;
