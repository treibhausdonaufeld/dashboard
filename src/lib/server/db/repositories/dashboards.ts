/**
 * Dashboards, widgets and per-breakpoint layouts. Every function takes the
 * acting user's id and only touches rows reachable through that user's
 * dashboards; foreign IDs behave exactly like missing ones. The one exception
 * is the shared dashboard: everyone may read it, only admins may change it
 * (see editOwnerId).
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
	BREAKPOINTS,
	GRID_COLUMNS,
	isWidgetType,
	type Breakpoint,
	type LayoutRect,
	type WidgetInstance,
	type WidgetType
} from '#lib/widgets/meta.ts';
import { DEFAULT_WIDGETS, packLayouts } from '../../widgets/defaults';
import { packRects, readingOrder } from '../../widgets/order';
import { normalizeSettings, readStoredSettings, validateLayout } from '../../widgets/schemas';
import { WIDGETS } from '#lib/widgets/meta.ts';
import type { Db } from '../client';
import { dashboards, userPreferences, users, widgetLayouts, widgets } from '../schema';

export type DashboardRow = typeof dashboards.$inferSelect;
export type WidgetRow = typeof widgets.$inferSelect;

export interface DashboardView {
	id: string;
	name: string;
	/** The admin-maintained dashboard everyone sees by default. */
	shared: boolean;
	revision: number;
	widgets: WidgetInstance[];
}

export class NotFoundError extends Error {}
export class ForbiddenError extends Error {}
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

/**
 * Owner of the one dashboard shared by everyone. It is an internal user row
 * nobody can log in as, so the shared dashboard outlives every admin account.
 */
export const SHARED_OWNER_ID = 'shared-dashboard';

/** Marks dashboards whose small screens follow the big screen (see alignExistingDashboards). */
const ORDER_ALIGNED = '{"orderAligned":true}';
/** Also marks that the Matrix widget was added (see addMatrixToSharedDashboard). */
const MATRIX_ADDED = '{"orderAligned":true,"matrixAdded":true}';

/** Inserts a user's (or the shared) dashboard with the built-in widgets. */
function insertDefaultDashboard(tx: Db, userId: string, name: string, now: number): string {
	const dashboardId = randomUUID();
	tx.insert(dashboards)
		.values({
			id: dashboardId,
			userId,
			name,
			isDefault: true,
			revision: 1,
			settingsJson: MATRIX_ADDED,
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
	return dashboardId;
}

function findDefaultDashboard(db: Db, userId: string): DashboardRow | undefined {
	return db
		.select()
		.from(dashboards)
		.where(and(eq(dashboards.userId, userId), eq(dashboards.isDefault, true)))
		.get();
}

/** Creates preferences and the personal dashboard on first login, in one transaction. */
export function initializeUser(db: Db, userId: string, now = Date.now()): string {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const prefs = t.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get();
		const dashboardId =
			findDefaultDashboard(t, userId)?.id ??
			insertDefaultDashboard(t, userId, 'Mein Dashboard', now);
		if (!prefs) {
			t.insert(userPreferences)
				.values({ userId, defaultDashboardId: dashboardId, updatedAt: now })
				.run();
		}
		return dashboardId;
	});
}

/** The dashboard shared by everyone; created with the built-in widgets on first use. */
export function getSharedDashboardId(db: Db, now = Date.now()): string {
	const existing = findDefaultDashboard(db, SHARED_OWNER_ID);
	if (existing) return existing.id;
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		t.insert(users)
			.values({
				id: SHARED_OWNER_ID,
				issuer: 'internal',
				subject: SHARED_OWNER_ID,
				createdAt: now,
				updatedAt: now
			})
			.onConflictDoNothing()
			.run();
		return insertDefaultDashboard(t, SHARED_OWNER_ID, 'Treibhaus Dashboard', now);
	});
}

/** The dashboard the user currently looks at: the shared one unless they opted out. */
export function getCurrentDashboardId(db: Db, userId: string): string {
	const prefs = db
		.select({ personal: userPreferences.usePersonalDashboard })
		.from(userPreferences)
		.where(eq(userPreferences.userId, userId))
		.get();
	return prefs?.personal ? getDefaultDashboardId(db, userId) : getSharedDashboardId(db);
}

/**
 * Switches between the shared and the personal dashboard. A personal dashboard
 * that was never changed (revision 1) starts as a copy of the current shared
 * one; anything the user has edited is left alone.
 */
export function selectDashboard(db: Db, userId: string, personal: boolean, now = Date.now()) {
	db.transaction((tx) => {
		const t = tx as unknown as Db;
		const prefs = t.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get();
		if (prefs?.usePersonalDashboard === personal) return;
		if (personal) {
			const own = ownedDashboard(t, userId, getDefaultDashboardId(t, userId));
			if (own.revision === 1) copyWidgets(t, getSharedDashboardId(t, now), own.id, now);
		}
		t.update(userPreferences)
			.set({ usePersonalDashboard: personal, updatedAt: now })
			.where(eq(userPreferences.userId, userId))
			.run();
	});
}

/** Replaces the target's widgets with copies of the source's. */
function copyWidgets(tx: Db, sourceId: string, targetId: string, now: number): void {
	tx.delete(widgets).where(eq(widgets.dashboardId, targetId)).run();
	for (const row of tx.select().from(widgets).where(eq(widgets.dashboardId, sourceId)).all()) {
		const id = randomUUID();
		// createdAt is kept: it defines the widget order.
		tx.insert(widgets)
			.values({ ...row, id, dashboardId: targetId, updatedAt: now })
			.run();
		for (const layout of tx
			.select()
			.from(widgetLayouts)
			.where(eq(widgetLayouts.widgetId, row.id))
			.all())
			tx.insert(widgetLayouts)
				.values({ ...layout, widgetId: id })
				.run();
	}
}

/**
 * The owner id to pass to the mutating functions below: the user, or the
 * shared owner when an admin edits the shared dashboard. This is the only way
 * to obtain write access to it.
 */
export function editOwnerId(
	db: Db,
	user: { id: string; isAdmin: boolean },
	target: { dashboardId: string } | { widgetId: string }
): string {
	const shared =
		'dashboardId' in target
			? db
					.select({ id: dashboards.id })
					.from(dashboards)
					.where(and(eq(dashboards.id, target.dashboardId), eq(dashboards.userId, SHARED_OWNER_ID)))
					.get()
			: getOwnedWidget(db, SHARED_OWNER_ID, target.widgetId);
	if (!shared) return user.id;
	if (!user.isAdmin) throw new ForbiddenError('Shared dashboard is read-only');
	return SHARED_OWNER_ID;
}

/** Validated settings; the shared dashboard cannot hold choices that only exist for one user. */
function settingsFor(ownerId: string, type: WidgetType, raw: unknown): Record<string, unknown> {
	const settings: Record<string, unknown> = normalizeSettings(type, raw);
	if (ownerId === SHARED_OWNER_ID)
		for (const field of WIDGETS[type].fields)
			if (field.kind === 'source' && field.perUser) settings[field.key] = 'all';
	return settings;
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

/** Widgets the user may view: their own and those of the shared dashboard. */
export function getReadableWidget(db: Db, userId: string, widgetId: string): WidgetRow | undefined {
	return getOwnedWidget(db, userId, widgetId) ?? getOwnedWidget(db, SHARED_OWNER_ID, widgetId);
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
	const dashboard = db
		.select()
		.from(dashboards)
		.where(
			and(eq(dashboards.id, dashboardId), inArray(dashboards.userId, [userId, SHARED_OWNER_ID]))
		)
		.get();
	if (!dashboard) throw new NotFoundError('Dashboard not found');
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
		shared: dashboard.userId === SHARED_OWNER_ID,
		revision: dashboard.revision,
		widgets: rows.map((row) => toInstance(row, layouts))
	};
}

/** The user's personal dashboard. */
export function getDefaultDashboardId(db: Db, userId: string): string {
	return findDefaultDashboard(db, userId)?.id ?? initializeUser(db, userId);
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
		const settings = settingsFor(userId, input.type, input.settings ?? {});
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
			set.settingsJson = JSON.stringify(settingsFor(userId, row.type, patch.settings));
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

function desktopOrder(db: Db, dashboardId: string): string[] {
	const rows = db
		.select({ layout: widgetLayouts })
		.from(widgetLayouts)
		.innerJoin(widgets, eq(widgetLayouts.widgetId, widgets.id))
		.where(and(eq(widgets.dashboardId, dashboardId), eq(widgetLayouts.breakpoint, 'desktop')))
		.all();
	return readingOrder(
		rows.map(({ layout: { widgetId, x, y, w, h } }) => ({ id: widgetId, rect: { x, y, w, h } }))
	);
}

/** Arranges the smaller screens in the given order; each widget keeps its size there. */
function alignSmallScreens(db: Db, order: string[]): void {
	if (!order.length) return;
	const rows = db.select().from(widgetLayouts).where(inArray(widgetLayouts.widgetId, order)).all();
	for (const breakpoint of BREAKPOINTS) {
		if (breakpoint === 'desktop') continue;
		const sizes = new Map(
			rows.filter((r) => r.breakpoint === breakpoint).map((r) => [r.widgetId, r])
		);
		const ids = order.filter((id) => sizes.has(id));
		packRects(
			ids.map((id) => sizes.get(id)!),
			GRID_COLUMNS[breakpoint]
		).forEach((rect, index) => {
			const widgetId = ids[index]!;
			db.update(widgetLayouts)
				.set(rect)
				.where(and(eq(widgetLayouts.widgetId, widgetId), eq(widgetLayouts.breakpoint, breakpoint)))
				.run();
		});
	}
}

/** Once per dashboard: small screens used to be arranged independently of the big one. */
export function alignExistingDashboards(db: Db): number {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const rows = t
			.select({ id: dashboards.id })
			.from(dashboards)
			.where(eq(dashboards.settingsJson, '{}'))
			.all();
		for (const { id } of rows) {
			alignSmallScreens(t, desktopOrder(t, id));
			t.update(dashboards).set({ settingsJson: ORDER_ALIGNED }).where(eq(dashboards.id, id)).run();
		}
		return rows.length;
	});
}

/**
 * Once: the shared dashboard from before the Matrix widget existed gets it, at
 * the bottom. Admins can move or remove it; it does not come back.
 */
export function addMatrixToSharedDashboard(db: Db): boolean {
	return db.transaction((tx) => {
		const t = tx as unknown as Db;
		const shared = findDefaultDashboard(t, SHARED_OWNER_ID);
		if (!shared || shared.settingsJson === MATRIX_ADDED) return false;
		const existing = t.select().from(widgets).where(eq(widgets.dashboardId, shared.id)).all();
		const add = existing.length < MAX_WIDGETS_PER_DASHBOARD;
		if (add) addWidget(t, SHARED_OWNER_ID, shared.id, { type: 'matrix-messages' });
		t.update(dashboards)
			.set({ settingsJson: MATRIX_ADDED })
			.where(eq(dashboards.id, shared.id))
			.run();
		return add;
	});
}

/**
 * Saves a batch of layout changes atomically with optimistic concurrency.
 * A new order on the big screen carries over to the smaller ones
 * (`reordered`); changes made on a small screen stay there.
 */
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
		const before = desktopOrder(t, dashboardId);
		for (const { widgetId, breakpoint, rect } of changes) {
			t.insert(widgetLayouts)
				.values({ widgetId, breakpoint, ...rect })
				.onConflictDoUpdate({
					target: [widgetLayouts.widgetId, widgetLayouts.breakpoint],
					set: rect
				})
				.run();
		}
		const after = desktopOrder(t, dashboardId);
		const reordered = after.some((id, index) => id !== before[index]);
		if (reordered) alignSmallScreens(t, after);
		return { revision: bump(t, dashboardId, now), reordered };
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
