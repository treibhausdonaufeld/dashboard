import type { PageServerLoad } from './$types';
import { getDb } from '#lib/server/db/client.ts';
import {
	getDashboardView,
	getDefaultDashboardId,
	MAX_WIDGETS_PER_DASHBOARD
} from '#lib/server/db/repositories/dashboards.ts';

export const load: PageServerLoad = ({ locals }) => {
	const user = locals.user!;
	const db = getDb();
	return {
		dashboard: getDashboardView(db, user.id, getDefaultDashboardId(db, user.id)),
		maxWidgets: MAX_WIDGETS_PER_DASHBOARD
	};
};
