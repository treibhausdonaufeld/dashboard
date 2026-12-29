CREATE TABLE `dashboards` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`is_default` integer DEFAULT true NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`settings_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `dashboards_user_default_idx` ON `dashboards` (`user_id`,`is_default`);--> statement-breakpoint
CREATE TABLE `oidc_auth_requests` (
	`state_hash` text PRIMARY KEY NOT NULL,
	`nonce` text NOT NULL,
	`code_verifier_encrypted` text NOT NULL,
	`return_to` text NOT NULL,
	`embed_context` text,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `oidc_auth_requests_expires_idx` ON `oidc_auth_requests` (`expires_at`);--> statement-breakpoint
CREATE TABLE `oidc_credentials` (
	`session_id` text PRIMARY KEY NOT NULL,
	`refresh_token_encrypted` text,
	`access_token_encrypted` text,
	`access_token_expires_at` integer,
	`scopes` text NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`groups_json` text NOT NULL,
	`csrf_token` text NOT NULL,
	`id_token_encrypted` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`idle_expires_at` integer NOT NULL,
	`absolute_expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_idle_expires_idx` ON `sessions` (`idle_expires_at`);--> statement-breakpoint
CREATE INDEX `sessions_absolute_expires_idx` ON `sessions` (`absolute_expires_at`);--> statement-breakpoint
CREATE TABLE `tools` (
	`slug` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`category` text NOT NULL,
	`icon` text NOT NULL,
	`description` text,
	`required_authentik_group` text,
	`default_visible` integer NOT NULL,
	`default_sort_order` integer NOT NULL,
	`enabled` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`theme` text DEFAULT 'system' NOT NULL,
	`locale` text DEFAULT 'de-AT' NOT NULL,
	`timezone` text DEFAULT 'Europe/Vienna' NOT NULL,
	`sidebar_collapsed` integer DEFAULT false NOT NULL,
	`default_dashboard_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_preferences_theme_ck" CHECK("user_preferences"."theme" IN ('system','light','dark'))
);
--> statement-breakpoint
CREATE TABLE `user_tool_preferences` (
	`user_id` text NOT NULL,
	`tool_slug` text NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`sort_order` integer,
	PRIMARY KEY(`user_id`, `tool_slug`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tool_slug`) REFERENCES `tools`(`slug`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`username` text,
	`display_name` text,
	`email` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_login_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_issuer_subject_uq` ON `users` (`issuer`,`subject`);--> statement-breakpoint
CREATE TABLE `widget_layouts` (
	`widget_id` text NOT NULL,
	`breakpoint` text NOT NULL,
	`x` integer NOT NULL,
	`y` integer NOT NULL,
	`w` integer NOT NULL,
	`h` integer NOT NULL,
	PRIMARY KEY(`widget_id`, `breakpoint`),
	FOREIGN KEY (`widget_id`) REFERENCES `widgets`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "widget_layouts_breakpoint_ck" CHECK("widget_layouts"."breakpoint" IN ('mobile','tablet','desktop'))
);
--> statement-breakpoint
CREATE TABLE `widgets` (
	`id` text PRIMARY KEY NOT NULL,
	`dashboard_id` text NOT NULL,
	`type` text NOT NULL,
	`title` text NOT NULL,
	`settings_json` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`dashboard_id`) REFERENCES `dashboards`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `widgets_dashboard_idx` ON `widgets` (`dashboard_id`);