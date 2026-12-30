/**
 * Versioned widget settings (PLAN.md §10.2). Every settings payload carries a
 * `version`; `normalizeSettings()` migrates old versions, applies defaults
 * without touching unrelated choices and validates the result.
 */
import { z } from 'zod';
import {
	BREAKPOINTS,
	GRID_COLUMNS,
	WIDGETS,
	isWidgetType,
	type Breakpoint,
	type LayoutRect,
	type WidgetType
} from '#lib/widgets/meta.ts';

const id = z
	.string()
	.trim()
	.min(1)
	.max(200)
	.regex(/^[\w@.:/%+-]+$/u);
const selection = z.union([z.literal('all'), z.array(id).min(1).max(50)]);
const count = (fallback: number) => z.number().int().min(1).max(50).default(fallback);
const refresh = (type: WidgetType, fallback: number) =>
	z.number().int().min(WIDGETS[type].minRefreshSeconds).max(86400).default(fallback);

export const settingsSchemas = {
	'nextcloud-calendar': z.object({
		version: z.literal(1).default(1),
		calendars: selection.default('all'),
		count: count(8),
		lookaheadDays: z.number().int().min(1).max(365).default(30),
		showLocation: z.boolean().default(true),
		showDescription: z.boolean().default(false),
		showColor: z.boolean().default(true),
		refreshSeconds: refresh('nextcloud-calendar', 300)
	}),
	'nextcloud-birthdays': z.object({
		version: z.literal(1).default(1),
		addressBooks: selection.default('all'),
		count: count(8),
		lookaheadDays: z.number().int().min(1).max(366).default(60),
		showAge: z.boolean().default(false),
		refreshSeconds: refresh('nextcloud-birthdays', 21600)
	}),
	'bot-decisions': z.object({
		version: z.literal(1).default(1),
		group: z.string().trim().max(200).default(''),
		count: count(5),
		activeOnly: z.boolean().default(false),
		refreshSeconds: refresh('bot-decisions', 900)
	}),
	'bot-protocols': z.object({
		version: z.literal(1).default(1),
		group: z.string().trim().max(200).default(''),
		count: count(5),
		includeFuture: z.boolean().default(false),
		refreshSeconds: refresh('bot-protocols', 900)
	}),
	'meldesystem-issues': z.object({
		version: z.literal(1).default(1),
		relation: z.enum(['mine', 'reported', 'responsible']).default('mine'),
		count: count(8),
		refreshSeconds: refresh('meldesystem-issues', 300)
	}),
	'nextcloud-mail': z.object({
		version: z.literal(1).default(1),
		accounts: selection.default('all'),
		/** 'all' = the INBOX of every selected account. */
		mailboxes: selection.default('all'),
		count: count(8),
		unreadOnly: z.boolean().default(false),
		refreshSeconds: refresh('nextcloud-mail', 300)
	}),
	'nextcloud-polls': z.object({
		version: z.literal(1).default(1),
		count: count(5),
		sort: z.enum(['newest', 'closing']).default('newest'),
		refreshSeconds: refresh('nextcloud-polls', 300)
	}),
	'matrix-messages': z.object({
		version: z.literal(1).default(1),
		/** Room alias or id. */
		room: z
			.string()
			.trim()
			.max(255)
			.regex(/^[#!]\S+$/)
			.default('#wichtigstes:treibhausdonaufeld.at'),
		count: count(1),
		refreshSeconds: refresh('matrix-messages', 300)
	})
} satisfies Record<WidgetType, z.ZodType>;

export type WidgetSettings<T extends WidgetType> = z.output<(typeof settingsSchemas)[T]>;

export const CURRENT_VERSION: Record<WidgetType, number> = Object.fromEntries(
	Object.keys(settingsSchemas).map((type) => [type, 1])
) as Record<WidgetType, number>;

/** Upgrades older payloads step by step; add entries when bumping a version. */
const migrations: Partial<
	Record<WidgetType, Record<number, (s: Record<string, unknown>) => Record<string, unknown>>>
> = {};

export class SettingsError extends Error {
	constructor(
		message: string,
		readonly issues: string[] = []
	) {
		super(message);
	}
}

const MAX_SETTINGS_BYTES = 8 * 1024;

export function normalizeSettings<T extends WidgetType>(type: T, raw: unknown): WidgetSettings<T> {
	if (raw !== undefined && JSON.stringify(raw ?? {}).length > MAX_SETTINGS_BYTES) {
		throw new SettingsError('Settings payload too large');
	}
	let value: Record<string, unknown> =
		raw && typeof raw === 'object' && !Array.isArray(raw)
			? { ...(raw as Record<string, unknown>) }
			: {};
	let version = typeof value.version === 'number' ? value.version : CURRENT_VERSION[type];
	while (version < CURRENT_VERSION[type]) {
		const step = migrations[type]?.[version];
		if (!step) throw new SettingsError(`No migration for ${type} v${version}`);
		value = step(value);
		version += 1;
		value.version = version;
	}
	if (version > CURRENT_VERSION[type]) throw new SettingsError('Settings from a newer version');
	const result = settingsSchemas[type].safeParse(value);
	if (!result.success) {
		throw new SettingsError(
			'Invalid widget settings',
			result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`)
		);
	}
	return result.data as WidgetSettings<T>;
}

/** Like normalizeSettings, but for stored data: invalid stored values fall back to defaults. */
export function readStoredSettings(type: string, raw: string): Record<string, unknown> {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = {};
	}
	if (!isWidgetType(type)) return (parsed as Record<string, unknown>) ?? {};
	try {
		return normalizeSettings(type, parsed);
	} catch {
		return normalizeSettings(type, {});
	}
}

export const titleSchema = z.string().trim().min(1).max(80);

export const layoutRectSchema = z.object({
	x: z.number().int().min(0).max(1000),
	y: z.number().int().min(0).max(10000),
	w: z.number().int().min(1).max(12),
	h: z.number().int().min(1).max(24)
});

/** Validates a rect against the grid and the widget's constraints; clamps nothing silently. */
export function validateLayout(
	type: string,
	breakpoint: Breakpoint,
	rect: LayoutRect
): string | null {
	const parsed = layoutRectSchema.safeParse(rect);
	if (!parsed.success) return 'invalid rectangle';
	const columns = GRID_COLUMNS[breakpoint];
	if (rect.x + rect.w > columns) return `exceeds ${columns} columns`;
	if (!isWidgetType(type)) return null;
	const c = WIDGETS[type].sizes[breakpoint];
	if (rect.w < Math.min(c.minW, columns) || rect.w > Math.min(c.maxW, columns))
		return 'width out of range';
	if (rect.h < c.minH || rect.h > c.maxH) return 'height out of range';
	return null;
}

export function defaultLayout(
	type: WidgetType,
	breakpoint: Breakpoint,
	x: number,
	y: number
): LayoutRect {
	const c = WIDGETS[type].sizes[breakpoint];
	const columns = GRID_COLUMNS[breakpoint];
	const w = Math.min(c.w, columns);
	return { x: x + w > columns ? 0 : x, y, w, h: c.h };
}

export { BREAKPOINTS };
