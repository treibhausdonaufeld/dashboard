import { isRedirect } from '@sveltejs/kit';
import { expect, it, vi } from 'vitest';

vi.mock('#lib/server/auth/oidc.ts', () => ({
	startLogin: vi.fn(async () => ({
		url: new URL('https://auth.test/authorize?client_id=dashboard'),
		state: 'state',
		nonce: 'nonce',
		codeVerifier: 'verifier'
	})),
	endSessionUrl: vi.fn(),
	refresh: vi.fn(),
	exchangeToken: vi.fn()
}));

import { endSessionUrl } from '#lib/server/auth/oidc.ts';
import { GET as login } from '../../src/routes/auth/login/+server.ts';
import { POST as logout } from '../../src/routes/auth/logout/+server.ts';
import { testConfig, testDb } from '../helpers.ts';

async function redirectOf(run: () => unknown) {
	try {
		await run();
	} catch (thrown) {
		if (isRedirect(thrown)) return { status: thrown.status, location: thrown.location };
		throw thrown;
	}
	throw new Error('Expected a redirect');
}

it('login redirects to the identity provider on another origin', async () => {
	testConfig({ OIDC_ISSUER: 'https://auth.test' });
	testDb();
	const event = {
		url: new URL('https://dashboard.example.test/auth/login'),
		locals: { user: null, session: null, requestId: 'test' }
	} as unknown as Parameters<typeof login>[0];
	expect(await redirectOf(() => login(event))).toEqual({
		status: 303,
		location: 'https://auth.test/authorize?client_id=dashboard'
	});
});

it.each([
	['https://auth.test/end-session', 'https://auth.test/end-session'],
	[null, '/auth/logged-out']
])('logout with end-session URL %s redirects to %s', async (endSession, expected) => {
	testConfig();
	testDb();
	vi.mocked(endSessionUrl).mockResolvedValue(endSession);
	const event = {
		request: new Request('https://dashboard.example.test/auth/logout', {
			method: 'POST',
			headers: { origin: 'https://dashboard.example.test' },
			body: new URLSearchParams({ csrf: 'csrf-token' })
		}),
		cookies: { delete: vi.fn(), set: vi.fn(), get: vi.fn() },
		locals: { user: { id: 'u1' }, session: { id: 's1', csrfToken: 'csrf-token' } }
	} as unknown as Parameters<typeof logout>[0];
	expect(await redirectOf(() => logout(event))).toEqual({ status: 303, location: expected });
});
