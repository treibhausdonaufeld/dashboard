/**
 * Curated tool catalog (config/tools.json) synchronized into `tools` at
 * startup; per-user visibility/order lives in `user_tool_preferences`.
 * Hiding a tool is presentation only — the target app enforces access.
 */
import { eq, notInArray } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { Db } from '../client';
import { tools, userToolPreferences } from '../schema';

export const CATEGORIES = ['member', 'organization', 'information', 'administration'] as const;

export const toolEntrySchema = z.object({
	slug: z.string().regex(/^[a-z0-9-]+$/),
	name: z.string().min(1).max(60),
	url: z.url({ protocol: /^https$/ }),
	category: z.enum(CATEGORIES),
	icon: z.string().regex(/^[a-z0-9-]+$/),
	description: z.string().max(200).optional(),
	required_authentik_group: z
		.union([z.string().min(1), z.array(z.string().min(1)).min(1)])
		.optional(),
	/** Same groups as the mail widget (MAIL_WIDGET_GROUPS) instead of a fixed list. */
	mail_groups_only: z.boolean().optional(),
	default_visible: z.boolean().default(true),
	default_sort_order: z.number().int(),
	enabled: z.boolean().default(true)
});
export const toolCatalogSchema = z
	.object({ tools: z.array(toolEntrySchema) })
	.superRefine((value, ctx) => {
		const seen = new Set<string>();
		for (const tool of value.tools) {
			if (seen.has(tool.slug))
				ctx.addIssue({ code: 'custom', message: `duplicate slug ${tool.slug}` });
			seen.add(tool.slug);
		}
	});

export type ToolEntry = z.output<typeof toolEntrySchema>;

/** Reads the catalog; `mailGroups` applies to `mail_groups_only` tools (empty = everyone). */
export function loadCatalog(path: string, mailGroups: string[]): ToolEntry[] {
	const { tools } = toolCatalogSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
	return tools.map((tool) =>
		tool.mail_groups_only
			? { ...tool, required_authentik_group: mailGroups.length ? mailGroups : undefined }
			: tool
	);
}

function groupField(entry: ToolEntry): string | null {
	const value = entry.required_authentik_group;
	if (!value) return null;
	return Array.isArray(value) ? value.join(',') : value;
}

export function syncCatalog(db: Db, entries: ToolEntry[], now = Date.now()): void {
	db.transaction((tx) => {
		for (const entry of entries) {
			const row = {
				slug: entry.slug,
				name: entry.name,
				url: entry.url,
				category: entry.category,
				icon: entry.icon,
				description: entry.description ?? null,
				requiredAuthentikGroup: groupField(entry),
				defaultVisible: entry.default_visible,
				defaultSortOrder: entry.default_sort_order,
				enabled: entry.enabled,
				updatedAt: now
			};
			tx.insert(tools).values(row).onConflictDoUpdate({ target: tools.slug, set: row }).run();
		}
		const slugs = entries.map((e) => e.slug);
		// Removed entries are disabled rather than deleted so user prefs survive a re-add.
		if (slugs.length)
			tx.update(tools)
				.set({ enabled: false, updatedAt: now })
				.where(notInArray(tools.slug, slugs))
				.run();
	});
}

export interface VisibleTool {
	slug: string;
	name: string;
	url: string;
	category: (typeof CATEGORIES)[number];
	icon: string;
	description: string | null;
	hidden: boolean;
	sortOrder: number;
}

export function allowedForGroups(required: string | null, groups: string[]): boolean {
	if (!required) return true;
	const set = new Set(groups);
	return required.split(',').some((group) => set.has(group.trim()));
}

/** Tools the user may see (group-filtered server-side), with their own order/hidden flags. */
export function toolsForUser(db: Db, userId: string, groups: string[]): VisibleTool[] {
	const prefs = new Map(
		db
			.select()
			.from(userToolPreferences)
			.where(eq(userToolPreferences.userId, userId))
			.all()
			.map((p) => [p.toolSlug, p])
	);
	return db
		.select()
		.from(tools)
		.where(eq(tools.enabled, true))
		.all()
		.filter((tool) => allowedForGroups(tool.requiredAuthentikGroup, groups))
		.map((tool) => {
			const pref = prefs.get(tool.slug);
			return {
				slug: tool.slug,
				name: tool.name,
				url: tool.url,
				category: tool.category as VisibleTool['category'],
				icon: tool.icon,
				description: tool.description,
				hidden: pref ? pref.hidden : !tool.defaultVisible,
				sortOrder: pref?.sortOrder ?? tool.defaultSortOrder
			};
		})
		.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'de'));
}

export function updateToolPreferences(
	db: Db,
	userId: string,
	groups: string[],
	changes: { slug: string; hidden?: boolean; sortOrder?: number | null }[]
): VisibleTool[] {
	const allowed = new Set(toolsForUser(db, userId, groups).map((t) => t.slug));
	db.transaction((tx) => {
		for (const change of changes) {
			if (!allowed.has(change.slug)) continue;
			const current = tx
				.select()
				.from(userToolPreferences)
				.where(eq(userToolPreferences.userId, userId))
				.all()
				.find((p) => p.toolSlug === change.slug);
			const tool = tx.select().from(tools).where(eq(tools.slug, change.slug)).get()!;
			const row = {
				userId,
				toolSlug: change.slug,
				hidden: change.hidden ?? current?.hidden ?? !tool.defaultVisible,
				sortOrder: change.sortOrder === undefined ? (current?.sortOrder ?? null) : change.sortOrder
			};
			tx.insert(userToolPreferences)
				.values(row)
				.onConflictDoUpdate({
					target: [userToolPreferences.userId, userToolPreferences.toolSlug],
					set: row
				})
				.run();
		}
	});
	return toolsForUser(db, userId, groups);
}
