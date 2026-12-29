import { getDb } from '#lib/server/db/client.ts';
import { getDashboardView, getCurrentDashboardId } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';
import { visibleDashboard } from '#lib/server/widgets/access.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	const db = getDb();
	return ok(
		visibleDashboard(getDashboardView(db, user.id, getCurrentDashboardId(db, user.id)), user.groups)
	);
});
