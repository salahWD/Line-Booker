ALTER TABLE `businesses` DROP FOREIGN KEY `businesses_plan_id_plans_id_fk`;--> statement-breakpoint
DROP TABLE `plan_requests`;--> statement-breakpoint
DROP TABLE `plans`;--> statement-breakpoint
ALTER TABLE `businesses` DROP COLUMN `plan_id`;--> statement-breakpoint
ALTER TABLE `businesses` DROP COLUMN `plan_started_at`;--> statement-breakpoint
ALTER TABLE `businesses` DROP COLUMN `plan_expires_at`;
