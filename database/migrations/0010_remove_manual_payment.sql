-- Data: the manual Whish transfer is gone (Whish Pay gateway instead). Bookings whose transfer was
-- still being checked go back to unpaid holds with 30 minutes to pay through the gateway.
UPDATE `appointments` SET `payment_status` = 'unpaid', `payment_method` = NULL, `hold_expires_at` = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 30 MINUTE) WHERE `status` = 'held' AND `payment_status` = 'awaiting_verification';--> statement-breakpoint
DROP TABLE `payment_submissions`;--> statement-breakpoint
ALTER TABLE `platform_settings` DROP COLUMN `whish_payment_url`;--> statement-breakpoint
ALTER TABLE `platform_settings` DROP COLUMN `payment_instructions`;