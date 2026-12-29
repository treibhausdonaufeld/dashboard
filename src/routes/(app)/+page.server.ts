import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db/client.ts';
import {
	getDashboardView,
	getCurrentDashboardId,
	MAX_WIDGETS_PER_DASHBOARD
} from '#lib/server/db/repositories/dashboards.ts';
import { availableWidgetTypes, visibleDashboard } from '#lib/server/widgets/access.ts';

export const load: PageServerLoad = ({ locals }) => {
	const user = locals.user!;
	const db = getDb();
	return {
		dashboard: visibleDashboard(
			getDashboardView(db, user.id, getCurrentDashboardId(db, user.id)),
			user.groups
		),
		widgetTypes: availableWidgetTypes(user.groups),
		maxWidgets: MAX_WIDGETS_PER_DASHBOARD
	};
};
