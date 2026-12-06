-- Data carried over before the per-company fee columns are dropped:
-- 1. Every line that publishes bookable times gets one service named like the line, priced at the
--    old company fee (USD fees only; any other currency starts at 0 for the owner to set).
INSERT INTO `services` (`business_id`, `branch_id`, `line_id`, `name`, `price`, `sort_order`)
SELECT l.`business_id`, l.`branch_id`, l.`id`, l.`name`, CASE WHEN b.`currency` = 'USD' THEN b.`fee_amount` ELSE 0 END, l.`sort_order`
FROM `lines` l JOIN `branches` b ON b.`id` = l.`branch_id`
WHERE EXISTS (SELECT 1 FROM `appointment_slots` s WHERE s.`line_id` = l.`id`);--> statement-breakpoint
-- 2. A company is shown under its own name only: its place of business takes the company name.
UPDATE `branches` b JOIN `businesses` bu ON bu.`id` = b.`business_id` SET b.`name` = bu.`name`;--> statement-breakpoint
-- 3. Bookings made before services existed: the whole amount was the company's.
UPDATE `appointments` SET `service_price` = `amount_due` WHERE `service_id` IS NULL;--> statement-breakpoint
ALTER TABLE `branches` DROP CONSTRAINT `branches_fee_non_negative`;--> statement-breakpoint
ALTER TABLE `plans` DROP CONSTRAINT `plans_max_branches`;--> statement-breakpoint
ALTER TABLE `branches` DROP COLUMN `fee_amount`;--> statement-breakpoint
ALTER TABLE `branches` DROP COLUMN `currency`;--> statement-breakpoint
ALTER TABLE `branches` DROP COLUMN `fee_type`;--> statement-breakpoint
ALTER TABLE `businesses` DROP COLUMN `max_branches`;--> statement-breakpoint
ALTER TABLE `plans` DROP COLUMN `max_branches`;--> statement-breakpoint
ALTER TABLE `lines` DROP COLUMN `default_alert_lead_minutes`;--> statement-breakpoint
ALTER TABLE `lines` DROP COLUMN `alert_ahead_threshold`;--> statement-breakpoint
ALTER TABLE `queue_tickets` DROP COLUMN `alert_lead_minutes`;