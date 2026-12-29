/**
 * SQLite schema (PLAN.md §14). IDs are UUID strings; timestamps are UTC epoch
 * milliseconds stored as INTEGER.
 */
import { sql } from 'drizzle-orm';
import {
	check,
	index,
	integer,
	primaryKey,
	sqliteTable,
	text,
	uniqueIndex
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
	'users',
	{
		id: text('id').primaryKey(),
		issuer: text('issuer').notNull(),
		subject: text('subject').notNull(),
		username: text('username'),
		displayName: text('display_name'),
		email: text('email'),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull(),
		lastLoginAt: integer('last_login_at')
	},
	(t) => [uniqueIndex('users_issuer_subject_uq').on(t.issuer, t.subject)]
);

export const userPreferences = sqliteTable(
	'user_preferences',
	{
		userId: text('user_id')
			.primaryKey()
			.references(() => users.id, { onDelete: 'cascade' }),
		theme: text('theme').notNull().default('system'),
		locale: text('locale').notNull().default('de-AT'),
		timezone: text('timezone').notNull().default('Europe/Vienna'),
		sidebarCollapsed: integer('sidebar_collapsed', { mode: 'boolean' }).notNull().default(false),
		installNoteDismissed: integer('install_note_dismissed', { mode: 'boolean' })
			.notNull()
			.default(false),
		/** false = the admin-maintained dashboard shared by everyone; true = the user's own. */
		usePersonalDashboard: integer('use_personal_dashboard', { mode: 'boolean' })
			.notNull()
			.default(false),
		defaultDashboardId: text('default_dashboard_id'),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [check('user_preferences_theme_ck', sql`${t.theme} IN ('system','light','dark')`)]
);

export const oidcAuthRequests = sqliteTable(
	'oidc_auth_requests',
	{
		stateHash: text('state_hash').primaryKey(),
		nonce: text('nonce').notNull(),
		codeVerifierEncrypted: text('code_verifier_encrypted').notNull(),
		returnTo: text('return_to').notNull(),
		embedContext: text('embed_context'),
		createdAt: integer('created_at').notNull(),
		expiresAt: integer('expires_at').notNull()
	},
	(t) => [index('oidc_auth_requests_expires_idx').on(t.expiresAt)]
);

export const sessions = sqliteTable(
	'sessions',
	{
		id: text('id').primaryKey(),
		tokenHash: text('token_hash').notNull().unique(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		groupsJson: text('groups_json').notNull(),
		csrfToken: text('csrf_token').notNull(),
		idTokenEncrypted: text('id_token_encrypted'),
		createdAt: integer('created_at').notNull(),
		lastSeenAt: integer('last_seen_at').notNull(),
		idleExpiresAt: integer('idle_expires_at').notNull(),
		absoluteExpiresAt: integer('absolute_expires_at').notNull()
	},
	(t) => [
		index('sessions_user_idx').on(t.userId),
		index('sessions_idle_expires_idx').on(t.idleExpiresAt),
		index('sessions_absolute_expires_idx').on(t.absoluteExpiresAt)
	]
);

export const oidcCredentials = sqliteTable('oidc_credentials', {
	sessionId: text('session_id')
		.primaryKey()
		.references(() => sessions.id, { onDelete: 'cascade' }),
	refreshTokenEncrypted: text('refresh_token_encrypted'),
	accessTokenEncrypted: text('access_token_encrypted'),
	accessTokenExpiresAt: integer('access_token_expires_at'),
	scopes: text('scopes').notNull(),
	updatedAt: integer('updated_at').notNull()
});

export const dashboards = sqliteTable(
	'dashboards',
	{
		id: text('id').primaryKey(),
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(true),
		revision: integer('revision').notNull().default(1),
		settingsJson: text('settings_json').notNull(),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [index('dashboards_user_default_idx').on(t.userId, t.isDefault)]
);

export const widgets = sqliteTable(
	'widgets',
	{
		id: text('id').primaryKey(),
		dashboardId: text('dashboard_id')
			.notNull()
			.references(() => dashboards.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		title: text('title').notNull(),
		settingsJson: text('settings_json').notNull(),
		createdAt: integer('created_at').notNull(),
		updatedAt: integer('updated_at').notNull()
	},
	(t) => [index('widgets_dashboard_idx').on(t.dashboardId)]
);

export const widgetLayouts = sqliteTable(
	'widget_layouts',
	{
		widgetId: text('widget_id')
			.notNull()
			.references(() => widgets.id, { onDelete: 'cascade' }),
		breakpoint: text('breakpoint', { enum: ['mobile', 'tablet', 'desktop'] }).notNull(),
		x: integer('x').notNull(),
		y: integer('y').notNull(),
		w: integer('w').notNull(),
		h: integer('h').notNull()
	},
	(t) => [
		primaryKey({ columns: [t.widgetId, t.breakpoint] }),
		check('widget_layouts_breakpoint_ck', sql`${t.breakpoint} IN ('mobile','tablet','desktop')`)
	]
);

export const tools = sqliteTable('tools', {
	slug: text('slug').primaryKey(),
	name: text('name').notNull(),
	url: text('url').notNull(),
	category: text('category').notNull(),
	icon: text('icon').notNull(),
	description: text('description'),
	requiredAuthentikGroup: text('required_authentik_group'),
	defaultVisible: integer('default_visible', { mode: 'boolean' }).notNull(),
	defaultSortOrder: integer('default_sort_order').notNull(),
	enabled: integer('enabled', { mode: 'boolean' }).notNull(),
	updatedAt: integer('updated_at').notNull()
});

export const userToolPreferences = sqliteTable(
	'user_tool_preferences',
	{
		userId: text('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		toolSlug: text('tool_slug')
			.notNull()
			.references(() => tools.slug, { onDelete: 'cascade' }),
		hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
		sortOrder: integer('sort_order')
	},
	(t) => [primaryKey({ columns: [t.userId, t.toolSlug] })]
);
