import { getReadableWidget } from '#lib/server/db/repositories/dashboards.ts';
import { handler, HttpError, ok } from '#lib/server/api.ts';
import { serviceContext } from '#lib/server/context.ts';
import { canUseWidget } from '#lib/server/widgets/access.ts';
import { WidgetError } from '#lib/server/widgets/errors.ts';
import { getWidgetOptions, OPTIONS_FOR } from '#lib/server/widgets/service.ts';
import { isWidgetType, type OptionsKind } from '#lib/widgets/meta.ts';

export const GET = handler(async (event) => {
	const ctx = serviceContext(event);
	const widget = getReadableWidget(ctx.db, ctx.userId, event.params.id!);
	if (!widget || !isWidgetType(widget.type) || !canUseWidget(widget.type, ctx.groups))
		throw new HttpError(404, 'NOT_FOUND', 'Nicht gefunden.');
	const kind = event.url.searchParams.get('kind') as OptionsKind | null;
	if (!kind || !OPTIONS_FOR[widget.type].includes(kind))
		throw new HttpError(400, 'VALIDATION_FAILED', 'Unbekannte Auswahl.');
	try {
		return ok({ kind, items: await getWidgetOptions(ctx, widget.type, kind) });
	} catch (error) {
		if (error instanceof WidgetError) {
			throw new HttpError(error.httpStatus, error.code, error.message, {
				retryable: error.retryable
			});
		}
		throw error;
	}
});
