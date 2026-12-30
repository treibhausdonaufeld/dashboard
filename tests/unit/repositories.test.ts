import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	ConflictError,
	ForbiddenError,
	NotFoundError,
	SHARED_OWNER_ID,
	ValidationError,
	addMatrixToSharedDashboard,
	addWidget,
	alignExistingDashboards,
	deleteWidget,
	editOwnerId,
	getCurrentDashboardId,
	getDashboardView,
	getReadableWidget,
	getSharedDashboardId,
	initializeUser,
	resetLayout,
	saveLayout,
	selectDashboard,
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
	loadCatalog,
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

describe('matrix widget on the existing shared dashboard', () => {
	const setup = () => {
		const db = testDb();
		const id = getSharedDashboardId(db);
		const matrix = () =>
			getDashboardView(db, SHARED_OWNER_ID, id).widgets.filter((w) => w.type === 'matrix-messages');
		return { db, id, matrix };
	};
	const old = `UPDATE dashboards SET settings_json = '{"orderAligned":true}'`;

	it('is added once, below the others, and stays removed', () => {
		const { db, id, matrix } = setup();
		expect(addMatrixToSharedDashboard(db)).toBe(false);
		deleteWidget(db, SHARED_OWNER_ID, matrix()[0]!.id);
		db.$client.exec(old);
		expect(addMatrixToSharedDashboard(db)).toBe(true);
		expect(matrix()).toHaveLength(1);
		const others = getDashboardView(db, SHARED_OWNER_ID, id).widgets.filter(
			(w) => w.type !== 'matrix-messages'
		);
		for (const { layouts } of others)
			expect(matrix()[0]!.layouts.desktop.y).toBeGreaterThanOrEqual(
				layouts.desktop.y + layouts.desktop.h
			);
		deleteWidget(db, SHARED_OWNER_ID, matrix()[0]!.id);
		expect(addMatrixToSharedDashboard(db)).toBe(false);
		expect(matrix()).toHaveLength(0);
	});

	it('is skipped when the dashboard is full', () => {
		const { db, id, matrix } = setup();
		while (getDashboardView(db, SHARED_OWNER_ID, id).widgets.length < 40)
			addWidget(db, SHARED_OWNER_ID, id, { type: 'bot-decisions' });
		db.$client.exec(old);
		expect(addMatrixToSharedDashboard(db)).toBe(false);
		expect(matrix()).toHaveLength(1);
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

describe('shared dashboard', () => {
	it('is what everyone sees until they opt out, and again after opting back in', () => {
		const db = testDb();
		const anna = makeUser(db, 'anna');
		const ben = makeUser(db, 'ben');
		const shared = getCurrentDashboardId(db, anna.user.id);
		expect(shared).not.toBe(anna.dashboardId);
		expect(getCurrentDashboardId(db, ben.user.id)).toBe(shared);
		expect(getDashboardView(db, ben.user.id, shared)).toMatchObject({ shared: true });
		selectDashboard(db, anna.user.id, true);
		expect(getCurrentDashboardId(db, anna.user.id)).toBe(anna.dashboardId);
		expect(getDashboardView(db, anna.user.id, anna.dashboardId).shared).toBe(false);
		expect(getCurrentDashboardId(db, ben.user.id)).toBe(shared);
		selectDashboard(db, anna.user.id, false);
		expect(getCurrentDashboardId(db, anna.user.id)).toBe(shared);
	});

	it('is readable by everyone but only editable by admins', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const shared = getSharedDashboardId(db);
		const widget = getDashboardView(db, user.id, shared).widgets[0]!;
		const member = { id: user.id, isAdmin: false };
		const admin = { id: user.id, isAdmin: true };
		expect(getReadableWidget(db, user.id, widget.id)?.id).toBe(widget.id);
		for (const target of [{ dashboardId: shared }, { widgetId: widget.id }]) {
			expect(() => editOwnerId(db, member, target)).toThrow(ForbiddenError);
			expect(editOwnerId(db, admin, target)).toBe(SHARED_OWNER_ID);
		}
		// Without going through editOwnerId there is no write access at all.
		expect(() => updateWidget(db, user.id, widget.id, { title: 'x' })).toThrow(NotFoundError);
		expect(editOwnerId(db, admin, { dashboardId })).toBe(user.id);
	});

	it('gives admins no access to other users’ dashboards', () => {
		const db = testDb();
		const admin = makeUser(db, 'admin');
		const ben = makeUser(db, 'ben');
		const owner = editOwnerId(
			db,
			{ id: admin.user.id, isAdmin: true },
			{ dashboardId: ben.dashboardId }
		);
		expect(() => resetLayout(db, owner, ben.dashboardId)).toThrow(NotFoundError);
		expect(() => getDashboardView(db, owner, ben.dashboardId)).toThrow(NotFoundError);
	});

	it('seeds an untouched personal dashboard from it and keeps edited ones', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const shared = getSharedDashboardId(db);
		const first = getDashboardView(db, user.id, shared).widgets[0]!;
		updateWidget(db, SHARED_OWNER_ID, first.id, { title: 'Haustermine', settings: { count: 3 } });
		selectDashboard(db, user.id, true);
		const strip = (id: string) =>
			getDashboardView(db, user.id, id).widgets.map((w) => ({ ...w, id: '' }));
		expect(strip(dashboardId)).toEqual(strip(shared));

		const own = getDashboardView(db, user.id, dashboardId).widgets[0]!;
		updateWidget(db, user.id, own.id, { title: 'Meins' });
		expect(getDashboardView(db, user.id, shared).widgets[0]!.title).toBe('Haustermine');
		selectDashboard(db, user.id, false);
		selectDashboard(db, user.id, true);
		expect(getDashboardView(db, user.id, dashboardId).widgets[0]!.title).toBe('Meins');
	});

	it('does not store mail account choices, which exist for one user only', () => {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const input = {
			type: 'nextcloud-mail' as const,
			settings: { accounts: ['1'], mailboxes: ['1:2'], count: 4 }
		};
		const shared = addWidget(db, SHARED_OWNER_ID, getSharedDashboardId(db), input);
		expect(shared.widget.settings).toMatchObject({ accounts: 'all', mailboxes: 'all', count: 4 });
		const own = addWidget(db, user.id, dashboardId, input);
		expect(own.widget.settings).toMatchObject({ accounts: ['1'], mailboxes: ['1:2'] });
	});

	it('migrates users who changed their dashboard to it, everyone else to the shared one', () => {
		const db = testDb();
		const anna = makeUser(db, 'anna');
		const ben = makeUser(db, 'ben');
		resetLayout(db, anna.user.id, anna.dashboardId);
		// Back to the previous schema, then apply the real migration file.
		db.$client.exec('ALTER TABLE user_preferences DROP COLUMN use_personal_dashboard');
		db.$client.exec(readFileSync('drizzle/0002_shared_dashboard.sql', 'utf8'));
		expect(getCurrentDashboardId(db, anna.user.id)).toBe(anna.dashboardId);
		expect(getCurrentDashboardId(db, ben.user.id)).toBe(getSharedDashboardId(db));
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

	it('shows Webmail to the same groups as the mail widget', () => {
		const db = testDb();
		const { user } = makeUser(db, 'anna');
		const sees = (mailGroups: string[], groups: string[]) => {
			syncCatalog(db, loadCatalog('config/tools.json', mailGroups));
			return toolsForUser(db, user.id, groups).some((t) => t.slug === 'webmail');
		};
		expect(sees(['Mail'], ['Mitglieder'])).toBe(false);
		expect(sees(['Mail'], ['Mail'])).toBe(true);
		expect(sees(['Post', 'Vorstand'], ['Mail'])).toBe(false);
		expect(sees(['Post', 'Vorstand'], ['Vorstand'])).toBe(true);
		expect(sees([], [])).toBe(true);
	});
});

describe('widget order across screen sizes', () => {
	const order = (view: ReturnType<typeof getDashboardView>, bp: 'mobile' | 'tablet') =>
		[...view.widgets]
			.sort((a, b) => a.layouts[bp].y - b.layouts[bp].y || a.layouts[bp].x - b.layouts[bp].x)
			.map((w) => w.type);

	function setup() {
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const view = () => getDashboardView(db, user.id, dashboardId);
		const save = (breakpoint: 'mobile' | 'desktop', rects: [number, object][]) => {
			const { widgets, revision } = view();
			return saveLayout(
				db,
				user.id,
				dashboardId,
				revision,
				rects.map(([index, rect]) => ({
					widgetId: widgets[index]!.id,
					breakpoint,
					rect: { ...widgets[index]!.layouts[breakpoint], ...rect }
				}))
			);
		};
		return { db, view, save };
	}

	it('follows the big screen when its order changes and keeps the sizes', () => {
		const { view, save } = setup();
		const [first, second, third, ...others] = DEFAULT_WIDGETS;
		expect(order(view(), 'mobile')).toEqual(DEFAULT_WIDGETS);
		save('mobile', [[0, { h: 8 }]]);
		// Swap the top left and the top right widget.
		const { reordered } = save('desktop', [
			[0, { x: 8 }],
			[2, { x: 0 }]
		]);
		const expected = [third, second, first, ...others];
		expect(order(view(), 'mobile')).toEqual(expected);
		expect(order(view(), 'tablet')).toEqual(expected);
		expect(view().widgets[0]!.layouts.mobile.h).toBe(8);
		expect(reordered).toBe(true);
	});

	it('leaves small screens alone when the order on the big screen stays the same', () => {
		const { view, save } = setup();
		save('mobile', [[0, { y: 100 }]]);
		const custom = order(view(), 'mobile');
		expect(custom.at(-1)).toBe(DEFAULT_WIDGETS[0]);
		expect(save('desktop', [[6, { h: 8 }]]).reordered).toBe(false);
		expect(order(view(), 'mobile')).toEqual(custom);
	});

	it('aligns dashboards from before once', () => {
		const { db, view, save } = setup();
		save('mobile', [[0, { y: 100 }]]);
		expect(alignExistingDashboards(db)).toBe(0);
		db.$client.exec("UPDATE dashboards SET settings_json = '{}'");
		expect(alignExistingDashboards(db)).toBe(1);
		expect(order(view(), 'mobile')).toEqual(DEFAULT_WIDGETS);
		expect(alignExistingDashboards(db)).toBe(0);
	});
});
