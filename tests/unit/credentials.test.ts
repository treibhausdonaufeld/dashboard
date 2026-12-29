import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/auth/oidc.ts', () => ({
	refresh: vi.fn(),
	exchangeToken: vi.fn()
}));

import { exchangeToken, refresh } from '#lib/server/auth/oidc.ts';
import {
	CredentialError,
	getAccessToken,
	getDownstreamToken,
	storeTokenSet
} from '#lib/server/auth/credentials.ts';
import { createSession } from '#lib/server/db/repositories/sessions.ts';
import { makeUser, testConfig, testDb } from '../helpers.ts';

const times = { idleMs: 3600_000, absoluteMs: 86400_000 };
const now = 10_000_000;

function setup() {
	testConfig({ SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64') });
	const db = testDb();
	const { user } = makeUser(db, 'anna');
	const { session } = createSession(db, user.id, [], times, {}, now);
	return { db, sessionId: session.id };
}

const tokens = (access: string, expiresAt: number, refreshToken: string | null = 'refresh-1') => ({
	accessToken: access,
	refreshToken,
	idToken: null,
	expiresAt,
	scope: 'openid',
	claims: {}
});

describe('credentials', () => {
	beforeEach(() => {
		vi.mocked(refresh).mockReset();
		vi.mocked(exchangeToken).mockReset();
	});

	it('stores tokens encrypted and returns them while valid', async () => {
		const { db, sessionId } = setup();
		storeTokenSet(db, sessionId, tokens('access-plain', now + 600_000));
		const raw = JSON.stringify(db.$client.prepare('SELECT * FROM oidc_credentials').all());
		expect(raw).not.toContain('access-plain');
		expect(raw).not.toContain('refresh-1');
		expect(await getAccessToken(db, sessionId, now)).toBe('access-plain');
		expect(refresh).not.toHaveBeenCalled();
	});

	it('refreshes once for concurrent callers and keeps the old refresh token if none is returned', async () => {
		const { db, sessionId } = setup();
		storeTokenSet(db, sessionId, tokens('old', now - 1));
		vi.mocked(refresh).mockImplementation(async () => tokens('new', now + 600_000, null));
		const [a, b] = await Promise.all([
			getAccessToken(db, sessionId, now),
			getAccessToken(db, sessionId, now)
		]);
		expect([a, b]).toEqual(['new', 'new']);
		expect(refresh).toHaveBeenCalledTimes(1);
		vi.mocked(refresh).mockImplementation(async () => tokens('newer', now + 1_200_000));
		await getAccessToken(db, sessionId, now + 900_000);
		expect(vi.mocked(refresh).mock.calls[1]![0]).toBe('refresh-1');
	});

	it('ends the session when the IdP rejects the refresh grant', async () => {
		const { db, sessionId } = setup();
		storeTokenSet(db, sessionId, tokens('old', now - 1));
		vi.mocked(refresh).mockRejectedValue(
			Object.assign(new Error('rejected'), { error: 'invalid_grant' })
		);
		await expect(getAccessToken(db, sessionId, now)).rejects.toBeInstanceOf(CredentialError);
		expect(db.$client.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 0 });
	});

	it('keeps the session on transient refresh failures', async () => {
		const { db, sessionId } = setup();
		storeTokenSet(db, sessionId, tokens('old', now - 1));
		vi.mocked(refresh).mockRejectedValue(new TypeError('fetch failed'));
		await expect(getAccessToken(db, sessionId, now)).rejects.toBeInstanceOf(CredentialError);
		expect(db.$client.prepare('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 1 });
	});

	it('exchanges per target and caches downstream tokens in memory', async () => {
		const { db, sessionId } = setup();
		storeTokenSet(db, sessionId, tokens('dash', now + 600_000));
		vi.mocked(exchangeToken).mockImplementation(async (_s, target) => ({
			accessToken: `for-${target}`,
			expiresAt: now + 300_000
		}));
		expect(await getDownstreamToken(db, sessionId, 'nextcloud', { now })).toBe('for-nextcloud');
		expect(await getDownstreamToken(db, sessionId, 'nextcloud', { now: now + 1000 })).toBe(
			'for-nextcloud'
		);
		expect(await getDownstreamToken(db, sessionId, 'meldesystem', { now })).toBe('for-meldesystem');
		expect(exchangeToken).toHaveBeenCalledTimes(2);
		expect(vi.mocked(exchangeToken).mock.calls[0]![0]).toBe('dash');
		await expect(getDownstreamToken(db, sessionId, '', { now })).rejects.toMatchObject({
			code: 'NOT_CONFIGURED'
		});
	});
});
