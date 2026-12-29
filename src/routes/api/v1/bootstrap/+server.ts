import { getDb } from '#lib/server/db/client.ts';
import { getDashboardView, getCurrentDashboardId } from '#lib/server/db/repositories/dashboards.ts';
import { toolsForUser } from '#lib/server/db/repositories/tools.ts';
import { getPreferences } from '#lib/server/db/repositories/users.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';
import { visibleDashboard } from '#lib/server/widgets/access.ts';
import { catalog } from '#lib/server/widgets/catalog.ts';

export const GET = handler((event) => {
	const { user, session } = requireUser(event);
	const db = getDb();
	const prefs = getPreferences(db, user.id);
	return ok({
		user: { displayName: user.displayName, username: user.username, isAdmin: user.isAdmin },
		preferences: {
			theme: prefs?.theme ?? 'system',
			locale: prefs?.locale ?? 'de-AT',
			timezone: prefs?.timezone ?? 'Europe/Vienna',
			sidebarCollapsed: prefs?.sidebarCollapsed ?? false,
			installNoteDismissed: prefs?.installNoteDismissed ?? false,
			usePersonalDashboard: prefs?.usePersonalDashboard ?? false
		},
		csrfToken: session.csrfToken,
		dashboard: visibleDashboard(
			getDashboardView(db, user.id, getCurrentDashboardId(db, user.id)),
			user.groups
		),
		tools: toolsForUser(db, user.id, user.groups),
		widgetCatalog: catalog(user.groups)
	});
});
