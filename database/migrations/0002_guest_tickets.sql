ALTER TABLE `push_tokens` MODIFY COLUMN `user_id` int;--> statement-breakpoint
ALTER TABLE `lines` ADD `require_login` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `queue_tickets` ADD `device_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `notifications` ADD `device_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `push_tokens` ADD `device_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `queue_tickets` ADD CONSTRAINT `tickets_one_active_per_device` UNIQUE(`line_id`,`device_hash`,`active_flag`);--> statement-breakpoint
CREATE INDEX `push_tokens_device_idx` ON `push_tokens` (`device_hash`);