/**
 * Server-side credential handling. The browser never sees any of these
 * tokens: the dashboard access/refresh tokens are stored encrypted per
 * session, exchanged downstream tokens are kept in memory only.
 */
import { getConfig } from '../config';
import type { Db } from '../db/client';
import { deleteSession, getCredentials, saveCredentials } from '../db/repositories/sessions';
import { log } from '../log';
import { getEncrypter } from './crypto';
import { exchangeToken, refresh, type ExchangedToken, type TokenSet } from './oidc';

const EXPIRY_MARGIN_MS = 60_000;

export class CredentialError extends Error {
	constructor(
		readonly code: 'NO_CREDENTIALS' | 'REFRESH_FAILED' | 'EXCHANGE_FAILED' | 'NOT_CONFIGURED',
		message?: string
	) {
		super(message ?? code);
	}
}

function encrypter() {
	const config = getConfig();
	return getEncrypter(config.session.encryptionKey, config.production);
}

export function storeTokenSet(
	db: Db,
	sessionId: string,
	tokens: TokenSet,
	previousRefresh: string | null = null
): void {
	const enc = encrypter();
	const refreshToken = tokens.refreshToken ?? previousRefresh;
	saveCredentials(db, {
		sessionId,
		accessTokenEncrypted: enc.encrypt(tokens.accessToken, `access:${sessionId}`),
		refreshTokenEncrypted: refreshToken ? enc.encrypt(refreshToken, `refresh:${sessionId}`) : null,
		accessTokenExpiresAt: tokens.expiresAt,
		scopes: tokens.scope
	});
}

const refreshing = new Map<string, Promise<string>>();

/** A valid dashboard access token for the session, refreshing it when needed (single flight). */
export async function getAccessToken(
	db: Db,
	sessionId: string,
	now = Date.now(),
	force = false
): Promise<string> {
	const row = getCredentials(db, sessionId);
	if (!row?.accessTokenEncrypted) throw new CredentialError('NO_CREDENTIALS');
	const enc = encrypter();
	if (
		!force &&
		(row.accessTokenExpiresAt === null || row.accessTokenExpiresAt - EXPIRY_MARGIN_MS > now)
	) {
		return enc.decrypt(row.accessTokenEncrypted, `access:${sessionId}`);
	}
	if (!row.refreshTokenEncrypted)
		throw new CredentialError('REFRESH_FAILED', 'Access token expired, no refresh token');
	let pending = refreshing.get(sessionId);
	if (!pending) {
		const refreshToken = enc.decrypt(row.refreshTokenEncrypted, `refresh:${sessionId}`);
		pending = refresh(refreshToken, now)
			.then((tokens) => {
				storeTokenSet(db, sessionId, tokens, refreshToken);
				return tokens.accessToken;
			})
			.catch((error: unknown) => {
				// The IdP revoked the grant (user deactivated, consent removed, session
				// ended): end the dashboard session as well so the user must log in again.
				if ((error as { error?: string })?.error === 'invalid_grant') {
					deleteSession(db, sessionId);
					forgetSessionTokens(sessionId);
					log.info('session.revoked_by_idp', { sessionId: sessionId.slice(0, 8) });
				}
				throw new CredentialError('REFRESH_FAILED');
			})
			.finally(() => refreshing.delete(sessionId));
		refreshing.set(sessionId, pending);
	}
	return pending;
}

// --- Downstream token exchange cache (memory only) ---------------------------

const MAX_EXCHANGED = 2000;
const exchanged = new Map<string, ExchangedToken>();
const exchanging = new Map<string, Promise<ExchangedToken>>();

export function forgetSessionTokens(sessionId: string): void {
	for (const key of exchanged.keys()) if (key.startsWith(`${sessionId}|`)) exchanged.delete(key);
}

/** Token for `target` audience (Nextcloud/Meldesystem client id), exchanged and cached server-side. */
export async function getDownstreamToken(
	db: Db,
	sessionId: string,
	target: string,
	options: { force?: boolean; now?: number } = {}
): Promise<string> {
	if (!target) throw new CredentialError('NOT_CONFIGURED', 'Token exchange target not configured');
	const now = options.now ?? Date.now();
	const key = `${sessionId}|${target}`;
	const cached = exchanged.get(key);
	if (!options.force && cached && cached.expiresAt - EXPIRY_MARGIN_MS > now)
		return cached.accessToken;
	let pending = exchanging.get(key);
	if (!pending) {
		pending = (async () => {
			const subject = await getAccessToken(db, sessionId, now, options.force);
			try {
				return await exchangeToken(subject, target, now);
			} catch {
				throw new CredentialError('EXCHANGE_FAILED');
			}
		})()
			.then((token) => {
				if (exchanged.size >= MAX_EXCHANGED) exchanged.delete(exchanged.keys().next().value!);
				exchanged.set(key, token);
				return token;
			})
			.finally(() => exchanging.delete(key));
		exchanging.set(key, pending);
	}
	return (await pending).accessToken;
}
