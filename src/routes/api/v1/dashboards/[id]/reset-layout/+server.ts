import { getDb } from '#lib/server/db/client.ts';
import { resetLayout } from '#lib/server/db/repositories/dashboards.ts';
import { handler, ok, requireUser } from '#lib/server/api.ts';

export const POST = handler((event) => {
	const { user } = requireUser(event);
	return ok(resetLayout(getDb(), user.id, event.params.id!));
});
