ALTER TABLE `users` ADD `notifications_seen_at` datetime(3);--> statement-breakpoint
CREATE INDEX `notifications_user_idx` ON `notifications` (`user_id`,`created_at`);