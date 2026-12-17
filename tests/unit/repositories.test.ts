import { describe, expect, it } from 'vitest';
import {
	ConflictError,
	NotFoundError,
	ValidationError,
	addWidget,
	deleteWidget,
	getDashboardView,
	initializeUser,
	resetLayout,
	saveLayout,
	updateWidget
} from '#lib/server/db/repositories/dashboards.ts';
import {
	AUTH_REQUEST_TTL_MS,
	cleanupExpired,
	consumeAuthRequest,
	createAuthRequest,
	createSession,
	findSession
} from '#lib/server/db/repositories/sessions.ts';
import {
	syncCatalog,
	toolEntrySchema,
	toolsForUser,
	updateToolPreferences
} from '#lib/server/db/repositories/tools.ts';
import { sha256 } from '#lib/server/auth/crypto.ts';
import { DEFAULT_WIDGETS } from '#lib/server/widgets/defaults.ts';
import { makeUser, testDb } from '../helpers.ts';

describe('dashboard initialization', () => {
	it('creates one default dashboard with the default widgets, idempotently', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		expect(initializeUser(db, user.id)).toBe(dashboardId);
		const view = getDashboardView(db, user.id, dashboardId);
		expect(view.widgets.map((w) => w.type)).toEqual(DEFAULT_WIDGETS);
		for (const w of view.widgets)
			expect(Object.keys(w.layouts).sort()).toEqual(['desktop', 'mobile', 'tablet']);
	});
});

describe('authorization by ownership', () => {
	it('treats other users’ dashboards and widgets as missing', () => {
		const db = testDb();
		const anna = makeUser(db, 'anna');
		const ben = makeUser(db, 'ben');
		const annasWidget = getDashboardView(db, anna.user.id, anna.dashboardId).widgets[0]!;
		expect(() => getDashboardView(db, ben.user.id, anna.dashboardId)).toThrow(NotFoundError);
		expect(() => updateWidget(db, ben.user.id, annasWidget.id, { title: 'hijack' })).toThrow(
			NotFoundError
		);
		expect(() => deleteWidget(db, ben.user.id, annasWidget.id)).toThrow(NotFoundError);
		expect(() => addWidget(db, ben.user.id, anna.dashboardId, { type: 'bot-decisions' })).toThrow(
			NotFoundError
		);
		expect(() =>
			saveLayout(
				db,
				ben.user.id,
				ben.dashboardId,
				getDashboardView(db, ben.user.id, ben.dashboardId).revision,
				[{ widgetId: annasWidget.id, breakpoint: 'desktop', rect: { x: 0, y: 0, w: 4, h: 4 } }]
			)
		).toThrow(ValidationError);
		expect(getDashboardView(db, anna.user.id, anna.dashboardId).widgets[0]!.title).toBe(
			annasWidget.title
		);
	});
});

describe('optimistic concurrency', () => {
	it('bumps the revision on every mutation and rejects stale layout saves', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const start = getDashboardView(db, user.id, dashboardId);
		const widget = start.widgets[0]!;
		const first = saveLayout(db, user.id, dashboardId, start.revision, [
			{ widgetId: widget.id, breakpoint: 'desktop', rect: { x: 4, y: 0, w: 4, h: 5 } }
		]);
		expect(first.revision).toBe(start.revision + 1);
		expect(() =>
			saveLayout(db, user.id, dashboardId, start.revision, [
				{ widgetId: widget.id, breakpoint: 'desktop', rect: { x: 0, y: 0, w: 4, h: 5 } }
			])
		).toThrow(ConflictError);
		const updated = updateWidget(db, user.id, widget.id, { title: 'Termine' });
		expect(updated.revision).toBe(first.revision + 1);
		expect(getDashboardView(db, user.id, dashboardId).widgets[0]!.layouts.desktop).toEqual({
			x: 4,
			y: 0,
			w: 4,
			h: 5
		});
	});

	it('validates layout constraints per breakpoint', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const view = getDashboardView(db, user.id, dashboardId);
		const id = view.widgets[0]!.id;
		expect(() =>
			saveLayout(db, user.id, dashboardId, view.revision, [
				{ widgetId: id, breakpoint: 'mobile', rect: { x: 0, y: 0, w: 2, h: 4 } }
			])
		).toThrow(ValidationError);
		expect(() =>
			saveLayout(db, user.id, dashboardId, view.revision, [
				{ widgetId: id, breakpoint: 'desktop', rect: { x: 10, y: 0, w: 4, h: 4 } }
			])
		).toThrow(ValidationError);
	});
});

describe('widgets', () => {
	it('adds below existing widgets with normalized settings and resets layouts', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const { widget } = addWidget(db, user.id, dashboardId, {
			type: 'bot-protocols',
			settings: { count: 3 }
		});
		expect(widget.settings).toMatchObject({ version: 1, count: 3, includeFuture: false });
		const others = getDashboardView(db, user.id, dashboardId).widgets.filter(
			(w) => w.id !== widget.id
		);
		const bottom = Math.max(...others.map((w) => w.layouts.desktop.y + w.layouts.desktop.h));
		expect(widget.layouts.desktop.y).toBe(bottom);
		expect(() =>
			addWidget(db, user.id, dashboardId, { type: 'bot-protocols', settings: { count: 999 } })
		).toThrow();
		const reset = resetLayout(db, user.id, dashboardId);
		expect(reset.widgets.find((w) => w.id === widget.id)!.layouts.mobile.w).toBe(1);
	});

	it('marks unknown stored widget types unsupported instead of failing', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const view = getDashboardView(db, user.id, dashboardId);
		db.$client
			.prepare('UPDATE widgets SET type = ? WHERE id = ?')
			.run('retired-widget', view.widgets[0]!.id);
		const after = getDashboardView(db, user.id, dashboardId);
		expect(after.widgets[0]!.supported).toBe(false);
	});
});

describe('sessions', () => {
	const times = { idleMs: 60_000, absoluteMs: 3600_000 };
	it('finds sessions by token hash and expires them by idle and absolute timeouts', () => {
		const db = testDb();
		const { user } = makeUser(db, 'anna');
		const now = 1_000_000;
		const { token } = createSession(db, user.id, ['Mitglieder'], times, {}, now);
		const row = db.$client.prepare('SELECT token_hash FROM sessions').get() as {
			token_hash: string;
		};
		expect(row.token_hash).toBe(sha256(token));
		expect(findSession(db, token, times, now + 1000)?.userId).toBe(user.id);
		expect(findSession(db, 'wrong', times, now + 1000)).toBeUndefined();
		expect(findSession(db, token, times, now + 50_000)).toBeDefined();
		expect(findSession(db, token, times, now + 50_000 + 61_000)).toBeUndefined();
	});

	it('consumes auth requests once and expires them', () => {
		const db = testDb();
		const now = 5_000_000;
		createAuthRequest(
			db,
			{
				stateHash: sha256('s1'),
				nonce: 'n',
				codeVerifierEncrypted: 'v1.x',
				returnTo: '/',
				embedContext: null
			},
			now
		);
		expect(consumeAuthRequest(db, 's1', now + 1000)?.nonce).toBe('n');
		expect(consumeAuthRequest(db, 's1', now + 2000)).toBeUndefined();
		createAuthRequest(
			db,
			{
				stateHash: sha256('s2'),
				nonce: 'n',
				codeVerifierEncrypted: 'v1.x',
				returnTo: '/',
				embedContext: null
			},
			now
		);
		expect(consumeAuthRequest(db, 's2', now + AUTH_REQUEST_TTL_MS + 1)).toBeUndefined();
		expect(cleanupExpired(db, now + AUTH_REQUEST_TTL_MS * 10).authRequests).toBeGreaterThanOrEqual(
			0
		);
	});
});

describe('tools', () => {
	const entries = [
		toolEntrySchema.parse({
			slug: 'nextcloud',
			name: 'Nextcloud',
			url: 'https://nc.test',
			category: 'member',
			icon: 'cloud',
			default_sort_order: 10
		}),
		toolEntrySchema.parse({
			slug: 'bank',
			name: 'Bank',
			url: 'https://bank.test',
			category: 'administration',
			icon: 'landmark',
			default_sort_order: 20,
			required_authentik_group: ['finanzen']
		})
	];
	it('filters by group server-side and ignores preferences for forbidden tools', () => {
		const db = testDb();
		const { user } = makeUser(db, 'anna');
		syncCatalog(db, entries);
		expect(toolsForUser(db, user.id, []).map((t) => t.slug)).toEqual(['nextcloud']);
		expect(toolsForUser(db, user.id, ['finanzen']).map((t) => t.slug)).toEqual([
			'nextcloud',
			'bank'
		]);
		const after = updateToolPreferences(
			db,
			user.id,
			[],
			[
				{ slug: 'bank', hidden: false },
				{ slug: 'nextcloud', hidden: true }
			]
		);
		expect(after.map((t) => [t.slug, t.hidden])).toEqual([['nextcloud', true]]);
	});
});
