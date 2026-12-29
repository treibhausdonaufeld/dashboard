import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { addWidget, editOwnerId } from '#lib/server/db/repositories/dashboards.ts';
import { handler, HttpError, ok, readJson, requireUser } from '#lib/server/api.ts';
import { canUseWidget } from '#lib/server/widgets/access.ts';
import { BREAKPOINTS, layoutRectSchema, titleSchema } from '#lib/server/widgets/schemas.ts';
import { WIDGET_TYPES } from '#lib/widgets/meta.ts';

const schema = z
	.object({
		type: z.enum(WIDGET_TYPES),
		title: titleSchema.optional(),
		settings: z.record(z.string(), z.unknown()).optional(),
		layouts: z.partialRecord(z.enum(BREAKPOINTS), layoutRectSchema).optional()
	})
	.strict();

export const POST = handler(async (event) => {
	const { user } = requireUser(event);
	const body = await readJson(event.request, schema);
	if (!canUseWidget(body.type, user.groups))
		throw new HttpError(403, 'FORBIDDEN', 'Dieses Widget ist für dich nicht freigegeben.');
	const db = getDb();
	const owner = editOwnerId(db, user, { dashboardId: event.params.id! });
	return ok(addWidget(db, owner, event.params.id!, body), 201);
});
