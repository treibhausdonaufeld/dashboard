ALTER TABLE `user_preferences` ADD `use_personal_dashboard` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Everyone starts on the shared dashboard, except users who already changed their own.
UPDATE `user_preferences` SET `use_personal_dashboard` = 1 WHERE `user_id` IN (
	SELECT `user_id` FROM `dashboards` WHERE `is_default` = 1 AND `revision` > 1
);
