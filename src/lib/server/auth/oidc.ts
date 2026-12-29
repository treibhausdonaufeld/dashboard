/**
 * Authentik OIDC client: discovery, authorization code + PKCE, refresh,
 * end-session and token exchange for downstream audiences (PLAN.md §9).
 */
import * as client from 'openid-client';
import { getConfig } from '../config';

let configuration: Promise<client.Configuration> | undefined;
let insecureForTests = false;

export function allowInsecureOidcForTests(): void {
	insecureForTests = true;
	configuration = undefined;
}

export function resetOidcForTests(): void {
	configuration = undefined;
}

export async function getOidc(): Promise<client.Configuration> {
	if (!configuration) {
		const { oidc } = getConfig();
		if (!oidc.issuer || !oidc.clientId) throw new Error('OIDC is not configured');
		configuration = client
			.discovery(
				new URL(oidc.issuer),
				oidc.clientId,
				{ client_secret: oidc.clientSecret, id_token_signed_response_alg: 'RS256' },
				client.ClientSecretPost(oidc.clientSecret),
				{
					timeout: 10,
					execute:
						insecureForTests || oidc.issuer.startsWith('http://')
							? [client.allowInsecureRequests]
							: []
				}
			)
			.catch((error) => {
				configuration = undefined;
				throw error;
			});
	}
	return configuration;
}

export interface StartedLogin {
	url: URL;
	state: string;
	nonce: string;
	codeVerifier: string;
}

export async function startLogin(): Promise<StartedLogin> {
	const config = await getOidc();
	const { oidc } = getConfig();
	const codeVerifier = client.randomPKCECodeVerifier();
	const state = client.randomState();
	const nonce = client.randomNonce();
	const url = client.buildAuthorizationUrl(config, {
		redirect_uri: oidc.redirectUri,
		scope: oidc.scopes,
		response_type: 'code',
		code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
		code_challenge_method: 'S256',
		state,
		nonce
	});
	return { url, state, nonce, codeVerifier };
}

export interface TokenSet {
	accessToken: string;
	refreshToken: string | null;
	idToken: string | null;
	expiresAt: number | null;
	scope: string;
	claims: Record<string, unknown>;
}

function toTokenSet(
	response: client.TokenEndpointResponse & client.TokenEndpointResponseHelpers,
	now: number
): TokenSet {
	const expiresIn = response.expiresIn();
	return {
		accessToken: response.access_token,
		refreshToken: response.refresh_token ?? null,
		idToken: response.id_token ?? null,
		expiresAt: expiresIn !== undefined ? now + expiresIn * 1000 : null,
		scope: response.scope ?? '',
		claims: (response.claims() as Record<string, unknown> | undefined) ?? {}
	};
}

/** Verifies state, nonce, PKCE, issuer, audience, signature and expiry (openid-client). */
export async function finishLogin(
	currentUrl: URL,
	checks: { state: string; nonce: string; codeVerifier: string },
	now = Date.now()
): Promise<TokenSet> {
	const config = await getOidc();
	const response = await client.authorizationCodeGrant(config, currentUrl, {
		pkceCodeVerifier: checks.codeVerifier,
		expectedState: checks.state,
		expectedNonce: checks.nonce,
		idTokenExpected: true
	});
	return toTokenSet(response, now);
}

export async function refresh(refreshToken: string, now = Date.now()): Promise<TokenSet> {
	const config = await getOidc();
	return toTokenSet(await client.refreshTokenGrant(config, refreshToken), now);
}

export async function endSessionUrl(idToken: string | null): Promise<string | null> {
	try {
		const config = await getOidc();
		if (!config.serverMetadata().end_session_endpoint) return null;
		const params: Record<string, string> = {
			post_logout_redirect_uri: `${getConfig().origin}/auth/logged-out`
		};
		if (idToken) params.id_token_hint = idToken;
		return client.buildEndSessionUrl(config, params).href;
	} catch {
		return null;
	}
}

export interface ExchangedToken {
	accessToken: string;
	expiresAt: number;
}

/**
 * Exchanges the user's dashboard access token for a token whose audience is
 * the target provider (Nextcloud or Meldesystem). Two wire formats are
 * supported because the exact Authentik behaviour must be verified in
 * Phase 0 (see docs/RUNBOOK.md):
 *
 * - `rfc8693`: standard OAuth 2.0 Token Exchange at the token endpoint,
 *   authenticated as the dashboard client, `audience=<target client id>`.
 * - `federated-jwt`: Authentik's federated-provider flow: `client_credentials`
 *   as the target client with the dashboard JWT as `client_assertion`.
 */
export async function exchangeToken(
	subjectToken: string,
	target: string,
	now = Date.now()
): Promise<ExchangedToken> {
	const config = await getOidc();
	const { oidc } = getConfig();
	let response: client.TokenEndpointResponse & client.TokenEndpointResponseHelpers;
	if (oidc.tokenExchangeMode === 'rfc8693') {
		response = await client.genericGrantRequest(
			config,
			'urn:ietf:params:oauth:grant-type:token-exchange',
			{
				subject_token: subjectToken,
				subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
				requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
				audience: target
			}
		);
	} else {
		const endpoint = config.serverMetadata().token_endpoint;
		if (!endpoint) throw new Error('No token endpoint');
		const result = await fetch(endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
			body: new URLSearchParams({
				grant_type: 'client_credentials',
				client_id: target,
				client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
				client_assertion: subjectToken,
				scope: 'openid profile email'
			}),
			signal: AbortSignal.timeout(getConfig().upstreamTimeoutMs)
		});
		if (!result.ok) throw new TokenExchangeError(result.status);
		const body = (await result.json()) as { access_token?: string; expires_in?: number };
		if (!body.access_token) throw new TokenExchangeError(result.status);
		return { accessToken: body.access_token, expiresAt: now + (body.expires_in ?? 300) * 1000 };
	}
	const expiresIn = response.expiresIn() ?? 300;
	return { accessToken: response.access_token, expiresAt: now + expiresIn * 1000 };
}

export class TokenExchangeError extends Error {
	constructor(readonly status: number) {
		super(`Token exchange failed (${status})`);
	}
}
