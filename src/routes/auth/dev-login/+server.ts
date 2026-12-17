import { error, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { completeLogin } from '#lib/server/auth/login.ts';
import { safeReturnTo } from '#lib/server/auth/returnTo.ts';
import { getConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/client.ts';

/** Development/E2E only (DEV_AUTH=true and NODE_ENV != production). */
export const GET: RequestHandler = ({ url, cookies }) => {
	if (!getConfig().devAuth) error(404, 'Not found');
	const user =
		(url.searchParams.get('user') ?? 'dev').replace(/[^\w.-]/g, '').slice(0, 40) || 'dev';
	const groups = (url.searchParams.get('groups') ?? 'Mitglieder')
		.split(',')
		.map((g) => g.trim())
		.filter(Boolean);
	completeLogin(
		getDb(),
		cookies,
		{ issuer: 'dev', subject: user, username: user, displayName: `Test ${user}`, email: null },
		groups,
		null
	);
	redirect(303, safeReturnTo(url.searchParams.get('return_to')));
};
