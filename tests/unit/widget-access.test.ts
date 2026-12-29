import { describe, expect, it } from 'vitest';
import {
	availableWidgetTypes,
	canUseWidget,
	visibleDashboard
} from '#lib/server/widgets/access.ts';
import { testConfig } from '../helpers.ts';

describe('mail widget access', () => {
	it('requires the group "Mail" by default and leaves other widgets alone', () => {
		testConfig();
		expect(canUseWidget('nextcloud-mail', ['Mitglieder'])).toBe(false);
		expect(canUseWidget('nextcloud-mail', ['Mitglieder', 'Mail'])).toBe(true);
		expect(canUseWidget('nextcloud-calendar', [])).toBe(true);
		expect(availableWidgetTypes([])).not.toContain('nextcloud-mail');
		const view = { id: 'd', widgets: [{ type: 'nextcloud-mail' }, { type: 'bot-decisions' }] };
		expect(visibleDashboard(view, []).widgets).toEqual([{ type: 'bot-decisions' }]);
		expect(visibleDashboard(view, ['Mail']).widgets).toHaveLength(2);
	});

	it('uses the groups from MAIL_WIDGET_GROUPS; empty means everyone', () => {
		testConfig({ MAIL_WIDGET_GROUPS: 'Post, Vorstand' });
		expect(canUseWidget('nextcloud-mail', ['Mail'])).toBe(false);
		expect(canUseWidget('nextcloud-mail', ['Vorstand'])).toBe(true);
		testConfig({ MAIL_WIDGET_GROUPS: '' });
		expect(canUseWidget('nextcloud-mail', [])).toBe(true);
	});
});
