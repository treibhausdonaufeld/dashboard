import { describe, expect, it } from 'vitest';
import {
	availableWidgetTypes,
	canUseWidget,
	visibleDashboard
} from '#lib/server/widgets/access.ts';
import { getDashboardView } from '#lib/server/db/repositories/dashboards.ts';
import { makeUser, testConfig, testDb } from '../helpers.ts';

describe('matrix widget access', () => {
	it('exists for everyone, but only with a token', () => {
		testConfig();
		expect(canUseWidget('matrix-messages', ['admin'])).toBe(false);
		testConfig({ MATRIX_ACCESS_TOKEN: 'mx-token' });
		expect(canUseWidget('matrix-messages', [])).toBe(true);
		expect(availableWidgetTypes([])).toContain('matrix-messages');
	});
});

describe('mail widget access', () => {
	it('requires the group "Mail" by default and leaves other widgets alone', () => {
		testConfig();
		expect(canUseWidget('nextcloud-mail', ['Mitglieder'])).toBe(false);
		expect(canUseWidget('nextcloud-mail', ['Mitglieder', 'Mail'])).toBe(true);
		expect(canUseWidget('nextcloud-calendar', [])).toBe(true);
		expect(availableWidgetTypes([])).not.toContain('nextcloud-mail');
	});

	it('is left out, and small screens keep following what the big screen then shows', () => {
		testConfig();
		const db = testDb();
		const { user, dashboardId } = makeUser(db, 'anna');
		const view = getDashboardView(db, user.id, dashboardId);
		const mobile = (v: typeof view) =>
			[...v.widgets].sort((a, b) => a.layouts.mobile.y - b.layouts.mobile.y).map((w) => w.type);
		testConfig({ MATRIX_ACCESS_TOKEN: 'mx-token' });
		expect(visibleDashboard(view, ['Mail'])).toEqual(view);
		testConfig();
		// Birthdays move up into the free spot on the left of the second row.
		expect(mobile(visibleDashboard(view, []))).toEqual([
			'nextcloud-calendar',
			'meldesystem-issues',
			'bot-decisions',
			'nextcloud-birthdays',
			'nextcloud-polls',
			'bot-protocols'
		]);
		// An order chosen on the phone stays.
		view.widgets[0]!.layouts.mobile.y = 100;
		expect(mobile(visibleDashboard(view, []))).toEqual([
			'meldesystem-issues',
			'bot-decisions',
			'nextcloud-polls',
			'bot-protocols',
			'nextcloud-birthdays',
			'nextcloud-calendar'
		]);
	});

	it('uses the groups from MAIL_WIDGET_GROUPS; empty means everyone', () => {
		testConfig({ MAIL_WIDGET_GROUPS: 'Post, Vorstand' });
		expect(canUseWidget('nextcloud-mail', ['Mail'])).toBe(false);
		expect(canUseWidget('nextcloud-mail', ['Vorstand'])).toBe(true);
		testConfig({ MAIL_WIDGET_GROUPS: '' });
		expect(canUseWidget('nextcloud-mail', [])).toBe(true);
	});
});
