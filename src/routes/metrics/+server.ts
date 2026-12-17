import { getConfig } from '#lib/server/config.ts';
import { safeEqual } from '#lib/server/auth/crypto.ts';
import { appliedMigrationCount } from '#lib/server/db/client.ts';
import { renderMetrics } from '#lib/server/metrics.ts';
import type { RequestHandler } from './$types';

/** Prometheus metrics; disabled unless METRICS_TOKEN is set, then bearer-protected. */
export const GET: RequestHandler = ({ request }) => {
	const token = getConfig().metricsToken;
	if (!token) return new Response('Not found', { status: 404 });
	const header = request.headers.get('authorization') ?? '';
	if (!header.startsWith('Bearer ') || !safeEqual(header.slice(7), token)) {
		return new Response('Unauthorized', { status: 401, headers: { 'www-authenticate': 'Bearer' } });
	}
	return new Response(renderMetrics(appliedMigrationCount()), {
		headers: { 'content-type': 'text/plain; version=0.0.4', 'cache-control': 'no-store' }
	});
};
