import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { deleteWidget, updateWidget } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
import { titleSchema } from '#lib/server/widgets/schemas.ts';

const schema = z
	.object({ title: titleSchema.optional(), settings: z.record(z.string(), z.unknown()).optional() })
	.strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const patch = await readJson(event.request, schema);
	return ok(updateWidget(getDb(), user.id, event.params.id!, patch));
});

export const DELETE = handler((event) => {
	const { user } = requireUser(event);
	return ok(deleteWidget(getDb(), user.id, event.params.id!));
});
