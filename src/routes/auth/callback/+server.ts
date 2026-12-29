import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getEncrypter } from '#lib/server/auth/crypto.ts';
import { claimGroups, hasRequiredGroup } from '#lib/server/auth/groups.ts';
import { completeLogin } from '#lib/server/auth/login.ts';
import { finishLogin } from '#lib/server/auth/oidc.ts';
import { getConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/client.ts';
import { consumeAuthRequest } from '#lib/server/db/repositories/sessions.ts';
import { log } from '#lib/server/log.ts';

const str = (v: unknown) => (typeof v === 'string' && v.length < 500 ? v : null);

export const GET: RequestHandler = async ({ url, cookies, locals }) => {
	const config = getConfig();
	const db = getDb();
	if (url.searchParams.get('error')) {
		log.warn('oidc.callback_error', {
			requestId: locals.requestId,
			error: url.searchParams.get('error')
		});
		redirect(303, '/auth/error?reason=denied');
	}
	const state = url.searchParams.get('state');
	const request = state ? consumeAuthRequest(db, state) : undefined;
	if (!request || !state) redirect(303, '/auth/error?reason=expired');

	let tokens;
	try {
		const enc = getEncrypter(config.session.encryptionKey, config.production);
		// Rebuild the callback URL on the configured public origin (proxy-safe).
		const callbackUrl = new URL(config.oidc.redirectUri);
		callbackUrl.search = url.search;
		tokens = await finishLogin(callbackUrl, {
			state,
			nonce: request.nonce,
			codeVerifier: enc.decrypt(request.codeVerifierEncrypted, 'pkce')
		});
	} catch (error) {
		log.warn('oidc.callback_failed', {
			requestId: locals.requestId,
			error: (error as Error).name,
			detail: (error as Error).message.slice(0, 200)
		});
		redirect(303, '/auth/error?reason=invalid');
	}

	const claims = tokens.claims;
	const subject = str(claims.sub);
	const issuer = str(claims.iss) ?? config.oidc.issuer;
	if (!subject) redirect(303, '/auth/error?reason=invalid');
	const groups = claimGroups(claims);
	if (!hasRequiredGroup(groups, config.oidc.requiredGroups)) {
		log.warn('oidc.group_denied', { requestId: locals.requestId });
		redirect(303, '/auth/error?reason=forbidden');
	}
	completeLogin(
		db,
		cookies,
		{
			issuer,
			subject,
			username: str(claims.preferred_username),
			displayName: str(claims.name) ?? str(claims.preferred_username),
			email: str(claims.email)
		},
		groups,
		tokens
	);
	log.info('login', { requestId: locals.requestId });
	redirect(303, request.returnTo);
};
