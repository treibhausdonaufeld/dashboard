import type { LayoutServerLoad } from './$types';
import { getConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/client.ts';
import { toolsForUser } from '#lib/server/db/repositories/tools.ts';
import { getPreferences } from '#lib/server/db/repositories/users.ts';

export const load: LayoutServerLoad = ({ locals, cookies, url }) => {
	// hooks.server.ts guarantees an authenticated user for this group.
	const user = locals.user!;
	const db = getDb();
	if (url.searchParams.get('embed') === 'nextcloud') {
		cookies.set('dashboard_embed', '1', {
			path: '/',
			httpOnly: true,
			secure: getConfig().secureCookies,
			sameSite: 'lax'
		});
	} else if (url.searchParams.get('embed') === 'off') {
		cookies.delete('dashboard_embed', { path: '/' });
	}
	const prefs = getPreferences(db, user.id);
	return {
		user: {
			displayName: user.displayName ?? user.username ?? 'Mitglied',
			username: user.username,
			isAdmin: user.isAdmin
		},
		preferences: {
			theme: (prefs?.theme ?? 'system') as 'system' | 'light' | 'dark',
			locale: prefs?.locale ?? 'de-AT',
			timezone: prefs?.timezone ?? 'Europe/Vienna',
			sidebarCollapsed: prefs?.sidebarCollapsed ?? false,
			installNoteDismissed: prefs?.installNoteDismissed ?? false,
			usePersonalDashboard: prefs?.usePersonalDashboard ?? false
		},
		tools: toolsForUser(db, user.id, user.groups),
		csrfToken: locals.session!.csrfToken,
		embed: locals.embed || url.searchParams.get('embed') === 'nextcloud'
	};
};
