/**
 * Dashboards, widgets and per-breakpoint layouts. Every function takes the
 * acting user's id and only touches rows reachable through that user's
 * dashboards; foreign IDs behave exactly like missing ones.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
	BREAKPOINTS,
	isWidgetType,
	type Breakpoint,
	type LayoutRect,
	type WidgetInstance,
	type WidgetType
} from '#lib/widgets/meta.ts';
import { DEFAULT_WIDGETS, packLayouts } from '../../widgets/defaults';
import { normalizeSettings, readStoredSettings, validateLayout } from '../../widgets/schemas';
import { WIDGETS } from '#lib/widgets/meta.ts';
import type { Db } from '../client';
import { dashboards, userPreferences, widgetLayouts, widgets } from '../schema';

export type DashboardRow = typeof dashboards.$inferSelect;
export type WidgetRow = typeof widgets.$inferSelect;

export interface DashboardView {
	id: string;
	name: string;
	revision: number;
	widgets: WidgetInstance[];
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {
	constructor(readonly currentRevision: number) {
		super('Revision conflict');
	}
}
export class ValidationError extends Error {
	constructor(
		message: string,
		readonly issues: string[] = []
	) {
		super(message);
	}
}

export const MAX_WIDGETS_PER_DASHBOARD = 40;

/** Creates preferences and the default dashboard on first login, in one transaction. */
export function initializeUser(db: Db, userId: string, now = Date.now()): string {
	return db.transaction((tx) => {
		const prefs = tx.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get();
		const existing = tx
			.select({ id: dashboards.id })
			.from(dashboards)
			.where(and(eq(dashboards.userId, userId), eq(dashboards.isDefault, true)))
			.get();
		if (prefs && existing) return existing.id;
		const dashboardId = existing?.id ?? randomUUID();
		if (!existing) {
			tx.insert(dashboards)
				.values({
					id: dashboardId,
					userId,
					name: 'Mein Dashboard',
					isDefault: true,
					revision: 1,
					settingsJson: '{}',
					createdAt: now,
					updatedAt: now
				})
				.run();
			const layouts = packLayouts(DEFAULT_WIDGETS);
			DEFAULT_WIDGETS.forEach((type, index) => {
				const widgetId = randomUUID();
				tx.insert(widgets)
					.values({
						id: widgetId,
						dashboardId,
						type,
						title: WIDGETS[type].defaultTitle,
						settingsJson: JSON.stringify(normalizeSettings(type, {})),
						createdAt: now + index,
						updatedAt: now
					})
					.run();
				for (const breakpoint of BREAKPOINTS) {
					tx.insert(widgetLayouts)
						.values({ widgetId, breakpoint, ...layouts[index]![breakpoint] })
						.run();
				}
			});
		}
		if (!prefs) {
			tx.insert(userPreferences)
				.values({ userId, defaultDashboardId: dashboardId, updatedAt: now })
				.run();
		}
		return dashboardId;
	});
}

function ownedDashboard(db: Db, userId: string, dashboardId: string): DashboardRow {
	const row = db
		.select()
		.from(dashboards)
		.where(and(eq(dashboards.id, dashboardId), eq(dashboards.userId, userId)))
		.get();
	if (!row) throw new NotFoundError('Dashboard not found');
	return row;
}

export function getOwnedWidget(db: Db, userId: string, widgetId: string): WidgetRow | undefined {
	const row = db
		.select({ widget: widgets })
		.from(widgets)
		.innerJoin(dashboards, eq(widgets.dashboardId, dashboards.id))
		.where(and(eq(widgets.id, widgetId), eq(dashboards.userId, userId)))
		.get();
	return row?.widget;
}

function toInstance(
	row: WidgetRow,
	layouts: Map<string, Partial<Record<Breakpoint, LayoutRect>>>
): WidgetInstance {
	const own = layouts.get(row.id) ?? {};
	const supported = isWidgetType(row.type);
	const fallback = supported ? packLayouts([row.type as WidgetType])[0]! : null;
	const complete = Object.fromEntries(
		BREAKPOINTS.map((bp) => [bp, own[bp] ?? fallback?.[bp] ?? { x: 0, y: 0, w: 1, h: 2 }])
	) as Record<Breakpoint, LayoutRect>;
	return {
		id: row.id,
		type: row.type,
		title: row.title,
		settings: readStoredSettings(row.type, row.settingsJson),
		layouts: complete,
		supported
	};
}

export function getDashboardView(db: Db, userId: string, dashboardId: string): DashboardView {
	const dashboard = ownedDashboard(db, userId, dashboardId);
	const rows = db
		.select()
		.from(widgets)
		.where(eq(widgets.dashboardId, dashboard.id))
		.orderBy(asc(widgets.createdAt), asc(widgets.id))
		.all();
	const layouts = new Map<string, Partial<Record<Breakpoint, LayoutRect>>>();
	if (rows.length) {
		for (const l of db
			.select()
			.from(widgetLayouts)
			.where(
				inArray(
					widgetLayouts.widgetId,
					rows.map((r) => r.id)
				)
			)
			.all()) {
			const entry = layouts.get(l.widgetId) ?? {};
			entry[l.breakpoint] = { x: l.x, y: l.y, w: l.w, h: l.h };
			layouts.set(l.widgetId, entry);
		}
	}
	return {
		id: dashboard.id,
		name: dashboard.name,
		revision: dashboard.revision,
		widgets: rows.map((row) => toInstance(row, layouts))
	};
}

export function getDefaultDashboardId(db: Db, userId: string): string {
	const row = db
		.select({ id: dashboards.id })
		.from(dashboards)
		.where(and(eq(dashboards.userId, userId), eq(dashboards.isDefault, true)))
		.get();
	return row?.id ?? initializeUser(db, userId);
}

function bump(db: Db, dashboardId: string, now: number): number {
	const row = db
		.update(dashboards)
		.set({ revision: sql`${dashboards.revision} + 1`, updatedAt: now })
		.where(eq(dashboards.id, dashboardId))
		.returning({ revision: dashboards.revision })
		.get();
	return row!.revision;
}

export function renameDashboard(
	db: Db,
	userId: string,
	dashboardId: string,
	name: string,
	now = Date.now()
) {
	return db.transaction((tx) => {
		ownedDashboard(tx as unknown as Db, userId, dashboardId);
		tx.update(dashboards).set({ name }).where(eq(dashboards.id, dashboardId)).run();
		return { revision: bump(tx as unknown as Db, dashboardId, now) };
	});
}

export interface NewWidget {
	type: WidgetType;
	title?: string;
	settings?: unknown;
	layouts?: Partial<Record<Breakpoint, LayoutRect>>;
}

/** Places a new widget below everything else on each breakpoint unless layouts are given. */
export function addWidget(
	db: Db,
	userId: string,
	dashboardId: string,
	input: NewWidget,
	now = Date.now()
) {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		ownedDashboard(t, userId, dashboardId);
		const existing = t
			.select({ id: widgets.id })
			.from(widgets)
			.where(eq(widgets.dashboardId, dashboardId))
			.all();
		if (existing.length >= MAX_WIDGETS_PER_DASHBOARD) throw new ValidationError('Too many widgets');
		const settings = normalizeSettings(input.type, input.settings ?? {});
		const id = randomUUID();
		const title =
			(input.title ?? WIDGETS[input.type].defaultTitle).trim().slice(0, 80) ||
			WIDGETS[input.type].defaultTitle;
		t.insert(widgets)
			.values({
				id,
				dashboardId,
				type: input.type,
				title,
				settingsJson: JSON.stringify(settings),
				createdAt: now,
				updatedAt: now
			})
			.run();
		const ids = existing.map((w) => w.id);
		const packed = packLayouts([input.type])[0]!;
		for (const breakpoint of BREAKPOINTS) {
			let rect = input.layouts?.[breakpoint];
			if (rect) {
				const problem = validateLayout(input.type, breakpoint, rect);
				if (problem) throw new ValidationError(`Invalid ${breakpoint} layout: ${problem}`);
			} else {
				const bottom = ids.length
					? (t
							.select({ bottom: sql<number>`max(${widgetLayouts.y} + ${widgetLayouts.h})` })
							.from(widgetLayouts)
							.where(
								and(inArray(widgetLayouts.widgetId, ids), eq(widgetLayouts.breakpoint, breakpoint))
							)
							.get()?.bottom ?? 0)
					: 0;
				rect = { ...packed[breakpoint], x: 0, y: bottom };
			}
			t.insert(widgetLayouts)
				.values({ widgetId: id, breakpoint, ...rect })
				.run();
		}
		const revision = bump(t, dashboardId, now);
		return {
			revision,
			widget: getDashboardView(t, userId, dashboardId).widgets.find((w) => w.id === id)!
		};
	});
}

export function updateWidget(
	db: Db,
	userId: string,
	widgetId: string,
	patch: { title?: string; settings?: unknown },
	now = Date.now()
) {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const row = getOwnedWidget(t, userId, widgetId);
		if (!row) throw new NotFoundError('Widget not found');
		if (!isWidgetType(row.type)) throw new ValidationError('Unsupported widget type');
		const set: Partial<WidgetRow> = { updatedAt: now };
		if (patch.title !== undefined) set.title = patch.title;
		if (patch.settings !== undefined)
			set.settingsJson = JSON.stringify(normalizeSettings(row.type, patch.settings));
		t.update(widgets).set(set).where(eq(widgets.id, widgetId)).run();
		const revision = bump(t, row.dashboardId, now);
		return {
			revision,
			widget: getDashboardView(t, userId, row.dashboardId).widgets.find((w) => w.id === widgetId)!
		};
	});
}

export function deleteWidget(db: Db, userId: string, widgetId: string, now = Date.now()) {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const row = getOwnedWidget(t, userId, widgetId);
		if (!row) throw new NotFoundError('Widget not found');
		t.delete(widgets).where(eq(widgets.id, widgetId)).run();
		return { revision: bump(t, row.dashboardId, now) };
	});
}

export interface LayoutChange {
	widgetId: string;
	breakpoint: Breakpoint;
	rect: LayoutRect;
}

/** Saves a batch of layout changes atomically with optimistic concurrency. */
export function saveLayout(
	db: Db,
	userId: string,
	dashboardId: string,
	expectedRevision: number,
	changes: LayoutChange[],
	now = Date.now()
) {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const dashboard = ownedDashboard(t, userId, dashboardId);
		if (dashboard.revision !== expectedRevision) throw new ConflictError(dashboard.revision);
		const owned = new Map(
			t
				.select({ id: widgets.id, type: widgets.type })
				.from(widgets)
				.where(eq(widgets.dashboardId, dashboardId))
				.all()
				.map((w) => [w.id, w.type])
		);
		const issues: string[] = [];
		for (const change of changes) {
			const type = owned.get(change.widgetId);
			if (!type) {
				issues.push(`${change.widgetId}: unknown widget`);
				continue;
			}
			const problem = validateLayout(type, change.breakpoint, change.rect);
			if (problem) issues.push(`${change.widgetId}/${change.breakpoint}: ${problem}`);
		}
		if (issues.length) throw new ValidationError('Invalid layout', issues);
		for (const { widgetId, breakpoint, rect } of changes) {
			t.insert(widgetLayouts)
				.values({ widgetId, breakpoint, ...rect })
				.onConflictDoUpdate({
					target: [widgetLayouts.widgetId, widgetLayouts.breakpoint],
					set: rect
				})
				.run();
		}
		return { revision: bump(t, dashboardId, now) };
	});
}

/** Re-packs every widget (in creation order) on all breakpoints. */
export function resetLayout(db: Db, userId: string, dashboardId: string, now = Date.now()) {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		ownedDashboard(t, userId, dashboardId);
		const rows = t
			.select({ id: widgets.id, type: widgets.type })
			.from(widgets)
			.where(eq(widgets.dashboardId, dashboardId))
			.orderBy(asc(widgets.createdAt), asc(widgets.id))
			.all()
			.filter((row): row is { id: string; type: WidgetType } => isWidgetType(row.type));
		const packed = packLayouts(rows.map((r) => r.type));
		rows.forEach((row, index) => {
			for (const breakpoint of BREAKPOINTS) {
				const rect = packed[index]![breakpoint];
				t.insert(widgetLayouts)
					.values({ widgetId: row.id, breakpoint, ...rect })
					.onConflictDoUpdate({
						target: [widgetLayouts.widgetId, widgetLayouts.breakpoint],
						set: rect
					})
					.run();
			}
		});
		bump(t, dashboardId, now);
		return getDashboardView(t, userId, dashboardId);
	});
}
