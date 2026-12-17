import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { addWidget } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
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
	return ok(addWidget(getDb(), user.id, event.params.id!, body), 201);
});
