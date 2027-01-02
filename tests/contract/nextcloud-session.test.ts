import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setFetcherForTests } from '#lib/server/integrations/http.ts';
import { davRequest } from '#lib/server/integrations/nextcloud/dav.ts';
import { ocsGet } from '#lib/server/integrations/nextcloud/ocs.ts';
import { clearNextcloudSessionsForTests } from '#lib/server/integrations/nextcloud/session.ts';
import { testConfig } from '../helpers.ts';

/** Like user_oidc: a request without a known session cookie creates a new device entry. */
function fakeNextcloud() {
	const devices: string[] = [];
	const live = new Set<string>();
	const requests: Record<string, string>[] = [];
	let failNext = 0;
	setFetcherForTests((async (input: URL, init: RequestInit) => {
		await new Promise((resolve) => setTimeout(resolve, 1));
		const sent = init.headers as Record<string, string>;
		requests.push(sent);
		const headers = new Headers();
		const id = /(?:^|; )oc123=(\w+)/.exec(sent.cookie ?? '')?.[1];
		if (failNext) return new Response('', { status: failNext, headers: ((failNext = 0), headers) });
		if (!id || !live.has(id)) {
			const fresh = `s${devices.length}`;
			devices.push(sent['user-agent']!);
			live.add(fresh);
			headers.append('set-cookie', 'oc123=; expires=Thu, 01-Jan-1970 00:00:01 GMT; Max-Age=0');
			headers.append('set-cookie', `oc123=${fresh}; path=/; secure; HttpOnly`);
			headers.append('set-cookie', 'oc_sessionPassphrase=a%2Bb%3D; path=/; HttpOnly');
			headers.append('set-cookie', 'nc_token=remember; Max-Age=1296000; path=/');
		}
		if (String(input).includes('missing')) return new Response('', { status: 404, headers });
		if (String(input).includes('/remote.php/'))
			return new Response('<d:multistatus xmlns:d="DAV:"/>', { status: 207, headers });
		return new Response(JSON.stringify({ ocs: { meta: { statuscode: 200 }, data: [] } }), {
			headers
		});
	}) as never);
	return { devices, live, requests, fail: (status: number) => (failNext = status) };
}

const ctx = (userId: string) => ({ baseUrl: 'http://nc.test', token: `token-${userId}`, userId });
const dav = (userId: string) =>
	davRequest(ctx(userId), 'PROPFIND', '/remote.php/dav/', '<x/>', '0');

describe('Nextcloud session reuse', () => {
	beforeEach(() => {
		testConfig();
		clearNextcloudSessionsForTests();
		vi.useRealTimers();
	});

	it('shows up as one named device for parallel DAV and OCS requests', async () => {
		const nc = fakeNextcloud();
		await Promise.all([dav('anna'), ocsGet(ctx('anna'), '/ocs/a'), ocsGet(ctx('anna'), '/ocs/b')]);
		await dav('anna');
		expect(nc.devices).toEqual(['Treibhaus Dashboard']);
		const last = nc.requests.at(-1)!;
		expect(last.cookie).toBe('oc123=s0; oc_sessionPassphrase=a%2Bb%3D');
		expect(last.authorization).toBe('Bearer token-anna');
		expect(last['OCS-APIRequest']).toBe('true');
	});

	it('never shares a session between users', async () => {
		const nc = fakeNextcloud();
		await Promise.all([dav('anna'), dav('ben')]);
		await dav('ben');
		expect(nc.devices).toHaveLength(2);
		const cookies = (user: string) =>
			nc.requests.filter((r) => r.authorization === `Bearer token-${user}`).map((r) => r.cookie);
		expect(cookies('anna')).toEqual([undefined]);
		expect(cookies('ben')[1]).toContain('oc123=s1');
	});

	it('keeps the session of a request that ends in an error', async () => {
		const nc = fakeNextcloud();
		await expect(ocsGet(ctx('anna'), '/ocs/missing')).rejects.toThrow();
		await dav('anna');
		expect(nc.devices).toHaveLength(1);
	});

	it('logs in once again after the session expired while idle', async () => {
		const nc = fakeNextcloud();
		await dav('anna');
		nc.live.clear();
		const later = Date.now() + 25 * 3600_000;
		vi.spyOn(Date, 'now').mockReturnValue(later);
		await Promise.all([dav('anna'), dav('anna'), dav('anna')]);
		vi.restoreAllMocks();
		expect(nc.devices).toHaveLength(2);
	});

	it.each([401, 412])('drops the session after a %s', async (status) => {
		const nc = fakeNextcloud();
		await dav('anna');
		nc.fail(status);
		await expect(dav('anna')).rejects.toThrow();
		await dav('anna');
		expect(nc.requests.at(-1)!.cookie).toBeUndefined();
	});
});
