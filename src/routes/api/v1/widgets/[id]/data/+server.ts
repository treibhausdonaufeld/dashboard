import { getReadableWidget } from '#lib/server/db/repositories/dashboards.ts';
import { handler, HttpError, ok } from '#lib/server/api.ts';
import { serviceContext } from '#lib/server/context.ts';
import { getWidgetData } from '#lib/server/widgets/service.ts';

export const GET = handler(async (event) => {
	const ctx = serviceContext(event);
	const widget = getReadableWidget(ctx.db, ctx.userId, event.params.id!);
	if (!widget) throw new HttpError(404, 'NOT_FOUND', 'Nicht gefunden.');
	return ok(
		await getWidgetData(ctx, widget, { force: event.url.searchParams.get('force') === '1' })
	);
});
