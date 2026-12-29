import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { editOwnerId, saveLayout } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
import { BREAKPOINTS, layoutRectSchema } from '#lib/server/widgets/schemas.ts';

const schema = z
	.object({
		revision: z.number().int().min(0),
		changes: z
			.array(
				z
					.object({
						widgetId: z.string().uuid(),
						breakpoint: z.enum(BREAKPOINTS),
						rect: layoutRectSchema
					})
					.strict()
			)
			.max(400)
	})
	.strict();

export const PUT = handler(async (event) => {
	const { user } = requireUser(event);
	const body = await readJson(event.request, schema);
	const db = getDb();
	const owner = editOwnerId(db, user, { dashboardId: event.params.id! });
	return ok(saveLayout(db, owner, event.params.id!, body.revision, body.changes));
});
