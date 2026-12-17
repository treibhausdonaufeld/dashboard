import { getDb } from '#lib/server/db/client.ts';
import { getDashboardView, getDefaultDashboardId } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	const db = getDb();
	return ok(getDashboardView(db, user.id, getDefaultDashboardId(db, user.id)));
});
