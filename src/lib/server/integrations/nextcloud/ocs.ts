/** Nextcloud OCS JSON calls with the user's exchanged bearer token. */
import { upstreamJson } from '../http';
import { WidgetError } from '../../widgets/errors';
import { withNextcloudSession } from './session';

export interface OcsContext {
	baseUrl: string;
	token: string;
	/** Dashboard user the Nextcloud session belongs to. */
	userId: string;
}

export async function ocsGet<T = unknown>(
	ctx: OcsContext,
	path: string,
	params: Record<string, string | number> = {}
): Promise<T> {
	const url = new URL(path, ctx.baseUrl);
	url.searchParams.set('format', 'json');
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
	const body = await withNextcloudSession(ctx, { url: url.href }, (req) =>
		upstreamJson<{ ocs?: { meta?: { statuscode?: number }; data?: unknown } }>(req)
	);
	if (!body || typeof body !== 'object' || !('ocs' in body) || !body.ocs) {
		// Some app routes answer without the OCS envelope.
		return body as T;
	}
	const code = body.ocs.meta?.statuscode;
	if (code === 997 || code === 401 || code === 403) throw new WidgetError('UPSTREAM_UNAUTHORIZED');
	if (code === 998 || code === 404) throw new WidgetError('UPSTREAM_UNSUPPORTED');
	return body.ocs.data as T;
}
