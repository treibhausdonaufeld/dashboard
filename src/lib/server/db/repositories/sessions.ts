/**
 * Opaque sessions: the cookie holds a random token, SQLite only its hash.
 * Sessions expire after an idle period and at an absolute deadline.
 */
import { eq, lt, or } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { randomToken, sha256 } from '../../auth/crypto';
import type { Db } from '../client';
import { oidcAuthRequests, oidcCredentials, sessions } from '../schema';

export type SessionRow = typeof sessions.$inferSelect;
export type CredentialsRow = typeof oidcCredentials.$inferSelect;

export interface SessionTimes {
	idleMs: number;
	absoluteMs: number;
}

export function createSession(
	db: Db,
	userId: string,
	groups: string[],
	times: SessionTimes,
	extra: { idTokenEncrypted?: string | null } = {},
	now = Date.now()
): { token: string; session: SessionRow } {
	const token = randomToken(32);
	const session: SessionRow = {
		id: randomUUID(),
		tokenHash: sha256(token),
		userId,
		groupsJson: JSON.stringify(groups),
		csrfToken: randomToken(24),
		idTokenEncrypted: extra.idTokenEncrypted ?? null,
		createdAt: now,
		lastSeenAt: now,
		idleExpiresAt: now + times.idleMs,
		absoluteExpiresAt: now + times.absoluteMs
	};
	db.insert(sessions).values(session).run();
	return { token, session };
}

/** Looks up a session by cookie token; expired sessions are deleted and not returned. */
export function findSession(
	db: Db,
	token: string,
	times: SessionTimes,
	now = Date.now()
): SessionRow | undefined {
	if (!token || token.length > 200) return undefined;
	const session = db
		.select()
		.from(sessions)
		.where(eq(sessions.tokenHash, sha256(token)))
		.get();
	if (!session) return undefined;
	if (session.idleExpiresAt <= now || session.absoluteExpiresAt <= now) {
		deleteSession(db, session.id);
		return undefined;
	}
	// Touch at most once a minute to keep writes low.
	if (now - session.lastSeenAt > 60_000) {
		const idleExpiresAt = Math.min(now + times.idleMs, session.absoluteExpiresAt);
		db.update(sessions)
			.set({ lastSeenAt: now, idleExpiresAt })
			.where(eq(sessions.id, session.id))
			.run();
		return { ...session, lastSeenAt: now, idleExpiresAt };
	}
	return session;
}

export function deleteSession(db: Db, id: string): void {
	// Credentials cascade via the foreign key.
	db.delete(sessions).where(eq(sessions.id, id)).run();
}

export function deleteUserSessions(db: Db, userId: string): void {
	db.delete(sessions).where(eq(sessions.userId, userId)).run();
}

export function sessionGroups(session: Pick<SessionRow, 'groupsJson'>): string[] {
	try {
		const value = JSON.parse(session.groupsJson);
		return Array.isArray(value) ? value.filter((g): g is string => typeof g === 'string') : [];
	} catch {
		return [];
	}
}

export function saveCredentials(
	db: Db,
	row: Omit<CredentialsRow, 'updatedAt'>,
	now = Date.now()
): void {
	db.insert(oidcCredentials)
		.values({ ...row, updatedAt: now })
		.onConflictDoUpdate({ target: oidcCredentials.sessionId, set: { ...row, updatedAt: now } })
		.run();
}

export function getCredentials(db: Db, sessionId: string): CredentialsRow | undefined {
	return db.select().from(oidcCredentials).where(eq(oidcCredentials.sessionId, sessionId)).get();
}

/** Periodic cleanup of expired sessions and auth requests. */
export function cleanupExpired(
	db: Db,
	now = Date.now()
): { sessions: number; authRequests: number } {
	const s = db
		.delete(sessions)
		.where(or(lt(sessions.idleExpiresAt, now), lt(sessions.absoluteExpiresAt, now)))
		.run();
	const a = db.delete(oidcAuthRequests).where(lt(oidcAuthRequests.expiresAt, now)).run();
	return { sessions: s.changes, authRequests: a.changes };
}

// --- OIDC auth requests (single use, short lived) ----------------------------

export type AuthRequestRow = typeof oidcAuthRequests.$inferSelect;
export const AUTH_REQUEST_TTL_MS = 10 * 60_000;

export function createAuthRequest(
	db: Db,
	row: Omit<AuthRequestRow, 'createdAt' | 'expiresAt'>,
	now = Date.now()
): void {
	db.insert(oidcAuthRequests)
		.values({ ...row, createdAt: now, expiresAt: now + AUTH_REQUEST_TTL_MS })
		.run();
}

/** Returns and deletes the auth request for `state` (single use). */
export function consumeAuthRequest(
	db: Db,
	state: string,
	now = Date.now()
): AuthRequestRow | undefined {
	return db.transaction((tx) => {
		const stateHash = sha256(state);
		const row = tx
			.select()
			.from(oidcAuthRequests)
			.where(eq(oidcAuthRequests.stateHash, stateHash))
			.get();
		if (!row) return undefined;
		tx.delete(oidcAuthRequests).where(eq(oidcAuthRequests.stateHash, stateHash)).run();
		return row.expiresAt > now ? row : undefined;
	});
}
