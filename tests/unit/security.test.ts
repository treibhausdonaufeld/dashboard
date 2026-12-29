import { describe, expect, it } from 'vitest';
import { Encrypter, parseKey, randomToken, safeEqual, sha256 } from '#lib/server/auth/crypto.ts';
import { checkMutation } from '#lib/server/auth/csrf.ts';
import { claimGroups, hasRequiredGroup } from '#lib/server/auth/groups.ts';
import { safeReturnTo } from '#lib/server/auth/returnTo.ts';
import { parseConfig } from '#lib/server/config.ts';
import { redact } from '#lib/server/log.ts';

const key = Buffer.alloc(32, 7).toString('base64');

describe('crypto', () => {
	it('round-trips with associated data and rejects tampering or wrong context', () => {
		const enc = new Encrypter(parseKey(key));
		const sealed = enc.encrypt('refresh-token-value', 'refresh');
		expect(sealed.startsWith('v1.')).toBe(true);
		expect(sealed).not.toContain('refresh-token-value');
		expect(enc.decrypt(sealed, 'refresh')).toBe('refresh-token-value');
		expect(() => enc.decrypt(sealed, 'access')).toThrow();
		const parts = sealed.split('.');
		parts[3] = Buffer.from(
			'x' + Buffer.from(parts[3]!, 'base64url').toString('latin1'),
			'latin1'
		).toString('base64url');
		expect(() => enc.decrypt(parts.join('.'), 'refresh')).toThrow();
	});

	it('uses fresh IVs', () => {
		const enc = new Encrypter(parseKey(key));
		expect(enc.encrypt('a', 'x')).not.toBe(enc.encrypt('a', 'x'));
	});

	it('rejects short keys', () => {
		expect(() => parseKey(Buffer.alloc(16).toString('base64'))).toThrow();
	});

	it('hashes and compares tokens', () => {
		const token = randomToken();
		expect(token.length).toBeGreaterThanOrEqual(43);
		expect(sha256(token)).toBe(sha256(token));
		expect(sha256(token)).not.toBe(sha256(token + 'x'));
		expect(safeEqual('abc', 'abc')).toBe(true);
		expect(safeEqual('abc', 'abd')).toBe(false);
		expect(safeEqual('abc', 'abcd')).toBe(false);
	});
});

describe('safeReturnTo', () => {
	it.each([
		['/', '/'],
		['/?x=1#a', '/?x=1#a'],
		['/auth/done', '/auth/done'],
		['//evil.example', '/'],
		['/\\evil.example', '/'],
		['https://evil.example/', '/'],
		['javascript:alert(1)', '/'],
		['/auth/callback?code=1', '/'],
		['/%0d%0aSet-Cookie', '/%0d%0aSet-Cookie'],
		['/\u0000x', '/'],
		[null, '/']
	])('%s → %s', (input, expected) => {
		expect(safeReturnTo(input)).toBe(expected);
	});
});

describe('checkMutation', () => {
	const origin = 'https://dashboard.example.test';
	const req = (headers: Record<string, string>, method = 'POST') =>
		new Request(`${origin}/api/v1/x`, {
			method,
			headers,
			body: method === 'DELETE' ? undefined : '{}'
		});
	const good = {
		origin,
		'content-type': 'application/json',
		'x-csrf-token': 'tok',
		'sec-fetch-site': 'same-origin'
	};

	it('accepts a well-formed same-origin JSON mutation', () => {
		expect(checkMutation(req(good), origin, 'tok')).toBeNull();
	});
	it('rejects a foreign or missing origin', () => {
		expect(checkMutation(req({ ...good, origin: 'https://evil.test' }), origin, 'tok')).toBe(
			'bad_origin'
		);
		const { origin: _o, ...noOrigin } = good;
		expect(checkMutation(req(noOrigin), origin, 'tok')).toBe('bad_origin');
	});
	it('rejects cross-site fetch metadata', () => {
		expect(checkMutation(req({ ...good, 'sec-fetch-site': 'cross-site' }), origin, 'tok')).toBe(
			'bad_fetch_site'
		);
	});
	it('rejects form content types', () => {
		expect(
			checkMutation(
				req({ ...good, 'content-type': 'application/x-www-form-urlencoded' }),
				origin,
				'tok'
			)
		).toBe('bad_content_type');
	});
	it('rejects missing or wrong CSRF tokens', () => {
		expect(checkMutation(req({ ...good, 'x-csrf-token': 'nope' }), origin, 'tok')).toBe(
			'bad_csrf_token'
		);
		expect(checkMutation(req(good), origin, null)).toBe('bad_csrf_token');
	});
});

describe('groups', () => {
	it('reads groups claims defensively', () => {
		expect(claimGroups({ groups: ['a', 'b', 3] })).toEqual(['a', 'b']);
		expect(claimGroups({ groups: 'a' })).toEqual([]);
		expect(claimGroups({})).toEqual([]);
	});
	it('allows everyone when no group is required', () => {
		expect(hasRequiredGroup([], [])).toBe(true);
		expect(hasRequiredGroup(['x'], ['Mitglieder'])).toBe(false);
		expect(hasRequiredGroup(['Mitglieder'], ['Mitglieder', 'admin'])).toBe(true);
	});
});

describe('config', () => {
	it('requires secrets and https in production', () => {
		expect(() => parseConfig({ NODE_ENV: 'production' })).toThrow(/OIDC_ISSUER/);
		const prod = parseConfig({
			NODE_ENV: 'production',
			PUBLIC_ORIGIN: 'https://dashboard.example.test',
			OIDC_ISSUER: 'https://auth.example.test/application/o/dashboard/',
			OIDC_CLIENT_ID: 'dashboard',
			OIDC_CLIENT_SECRET: 'secret',
			SESSION_ENCRYPTION_KEY: key,
			DEV_AUTH: 'true'
		});
		expect(prod.devAuth).toBe(false);
		expect(prod.secureCookies).toBe(true);
		expect(prod.oidc.redirectUri).toBe('https://dashboard.example.test/auth/callback');
	});
});

describe('log redaction', () => {
	it('never emits token-like fields', () => {
		const out = JSON.stringify(
			redact({
				access_token: 'x',
				nested: { refreshToken: 'y', cookie: 'z', subject: 'mail' },
				ok: 1
			})
		);
		expect(out).not.toMatch(/"x"|"y"|"z"|"mail"/);
		expect(out).toContain('"ok":1');
		expect(JSON.stringify(redact({ errorCode: 'UPSTREAM_TIMEOUT', code: 'abc' }))).toBe(
			'{"errorCode":"UPSTREAM_TIMEOUT","code":"[redacted]"}'
		);
	});
});
