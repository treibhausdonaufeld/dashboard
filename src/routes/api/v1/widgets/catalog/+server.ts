import { handler, ok, requireUser } from '#lib/server/api.ts';
import { catalog } from '#lib/server/widgets/catalog.ts';

export const GET = handler((event) => {
	requireUser(event);
	return ok(catalog());
});
