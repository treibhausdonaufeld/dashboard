/** Shared steps after a successful authentication (OIDC or dev login). */
import type { Cookies } from '@sveltejs/kit';
import { getConfig } from '../config';
import type { Db } from '../db/client';
import { initializeUser } from '../db/repositories/dashboards';
import { createSession } from '../db/repositories/sessions';
import { upsertUser, type Profile } from '../db/repositories/users';
import { getEncrypter } from './crypto';
import { storeTokenSet } from './credentials';
import type { TokenSet } from './oidc';
import { setSessionCookie } from './session';

export function completeLogin(
	db: Db,
	cookies: Cookies,
	profile: Profile,
	groups: string[],
	tokens: TokenSet | null
): { userId: string; sessionId: string } {
	const config = getConfig();
	const { user } = upsertUser(db, profile);
	initializeUser(db, user.id);
	const enc = getEncrypter(config.session.encryptionKey, config.production);
	// Always a brand-new session token: no fixation, never reuse an old ID.
	const { token, session } = createSession(db, user.id, groups, config.session, {
		idTokenEncrypted: tokens?.idToken ? enc.encrypt(tokens.idToken, `id:${user.id}`) : null
	});
	if (tokens) storeTokenSet(db, session.id, tokens);
	setSessionCookie(cookies, token, config.session.absoluteMs);
	return { userId: user.id, sessionId: session.id };
}
