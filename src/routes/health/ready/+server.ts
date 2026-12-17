import { json } from '@sveltejs/kit';
import { getConfig } from '#lib/server/config.ts';
import { isReady } from '#lib/server/db/client.ts';

/** Readiness: config parsed and the database answers. Never contacts upstreams. */
export const GET = () => {
	let configOk = true;
	try {
		getConfig();
	} catch {
		configOk = false;
	}
	const dbOk = configOk && isReady();
	return json(
		{ status: dbOk ? 'ok' : 'unavailable', checks: { config: configOk, database: dbOk } },
		{ status: dbOk ? 200 : 503, headers: { 'cache-control': 'no-store' } }
	);
};
