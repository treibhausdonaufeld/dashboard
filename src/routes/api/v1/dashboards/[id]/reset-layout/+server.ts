import { getDb } from '#lib/server/db/client.ts';
import { editOwnerId, resetLayout } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';
import { visibleDashboard } from '#lib/server/widgets/access.ts';

export const POST = handler((event) => {
	const { user } = requireUser(event);
	const db = getDb();
	const owner = editOwnerId(db, user, { dashboardId: event.params.id! });
	return ok(visibleDashboard(resetLayout(db, owner, event.params.id!), user.groups));
});
