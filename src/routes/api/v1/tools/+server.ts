import { getDb } from '#lib/server/db/client.ts';
import { toolsForUser } from '#lib/server/db/repositories/tools.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	return ok(toolsForUser(getDb(), user.id, user.groups));
});
