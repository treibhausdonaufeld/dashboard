import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { getDashboardView, renameDashboard } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	return ok(getDashboardView(getDb(), user.id, event.params.id!));
});

const schema = z.object({ name: z.string().trim().min(1).max(80) }).strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const { name } = await readJson(event.request, schema);
	return ok(renameDashboard(getDb(), user.id, event.params.id!, name));
});
