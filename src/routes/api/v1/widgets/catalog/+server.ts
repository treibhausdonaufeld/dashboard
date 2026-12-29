import { handler, ok, requireUser } from '#lib/server/api.ts';
import { catalog } from '#lib/server/widgets/catalog.ts';

export const GET = handler((event) => {
	const { user } = requireUser(event);
	return ok(catalog(user.groups));
});
