import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getEncrypter, sha256 } from '#lib/server/auth/crypto.ts';
import { startLogin } from '#lib/server/auth/oidc.ts';
import { safeReturnTo } from '#lib/server/auth/returnTo.ts';
import { getConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/client.ts';
import { createAuthRequest } from '#lib/server/db/repositories/sessions.ts';
import { log } from '#lib/server/log.ts';

export const GET: RequestHandler = async ({ url, locals }) => {
	const config = getConfig();
	const returnTo = safeReturnTo(url.searchParams.get('return_to'));
	if (locals.user) redirect(303, returnTo);
	if (config.devAuth && !config.oidc.issuer)
		redirect(303, `/auth/dev-login?return_to=${encodeURIComponent(returnTo)}`);
	let started;
	try {
		started = await startLogin();
	} catch (error) {
		log.error('oidc.discovery_failed', {
			requestId: locals.requestId,
			error: (error as Error).message
		});
		redirect(303, '/auth/error?reason=unavailable');
	}
	const enc = getEncrypter(config.session.encryptionKey, config.production);
	createAuthRequest(getDb(), {
		stateHash: sha256(started.state),
		nonce: started.nonce,
		codeVerifierEncrypted: enc.encrypt(started.codeVerifier, 'pkce'),
		returnTo,
		embedContext: url.searchParams.get('embed') === 'nextcloud' ? 'nextcloud' : null
	});
	// The identity provider is another origin, which SvelteKit only allows explicitly.
	redirect(303, started.url, { external: true });
};
