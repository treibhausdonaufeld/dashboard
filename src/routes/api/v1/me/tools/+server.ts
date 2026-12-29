import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { updateToolPreferences } from '#lib/server/db/repositories/tools.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';

const schema = z
	.object({
		changes: z
			.array(
				z
					.object({
						slug: z.string().regex(/^[a-z0-9-]{1,64}$/),
						hidden: z.boolean().optional(),
						sortOrder: z.number().int().min(0).max(100_000).nullable().optional()
					})
					.strict()
			)
			.max(100)
	})
	.strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const { changes } = await readJson(event.request, schema);
	return ok(updateToolPreferences(getDb(), user.id, user.groups, changes));
});
