import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import {
	editOwnerId,
	getDashboardView,
	renameDashboard
} from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
import { visibleDashboard } from '#lib/server/widgets/access.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	return ok(visibleDashboard(getDashboardView(getDb(), user.id, event.params.id!), user.groups));
});

const schema = z.object({ name: z.string().trim().min(1).max(80) }).strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const { name } = await readJson(event.request, schema);
	const db = getDb();
	const owner = editOwnerId(db, user, { dashboardId: event.params.id! });
	return ok(renameDashboard(db, owner, event.params.id!, name));
});
