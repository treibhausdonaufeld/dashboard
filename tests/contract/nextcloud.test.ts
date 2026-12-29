import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/server/auth/credentials.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/server/auth/credentials.ts')>()),
	getDownstreamToken: vi.fn(async () => 'nc-token')
}));

import { setFetcherForTests } from '#lib/server/integrations/http.ts';
import { parseMultistatus } from '#lib/server/integrations/nextcloud/dav.ts';
import { WidgetError } from '#lib/server/widgets/errors.ts';
import { getWidgetData, getWidgetOptions } from '#lib/server/widgets/service.ts';
import { testConfig, testDb } from '../helpers.ts';

/** A tiny fake of Nextcloud's DAV endpoints, shaped like real Sabre responses. */
const ms = (body: string) =>
	new Response(
		`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:card="urn:ietf:params:xml:ns:carddav" xmlns:oc="http://owncloud.org/ns" xmlns:x1="http://apple.com/ns/ical/">${body}</d:multistatus>`,
		{
			status: 207,
			headers: { 'content-type': 'application/xml; charset=utf-8' }
		}
	);
const ok = (href: string, props: string) =>
	`<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const ics = (uid: string, start: string, summary: string) =>
	`BEGIN:VCALENDAR&#13;\nVERSION:2.0&#13;\nPRODID:-//test&#13;\nBEGIN:VEVENT&#13;\nUID:${uid}&#13;\nDTSTART:${start}&#13;\nDTEND:${start.replace(/T(\d\d)/, (_m, h) => `T${String(Number(h) + 1).padStart(2, '0')}`)}&#13;\nSUMMARY:${summary}&#13;\nLOCATION:Gemeinschaftsraum&#13;\nEND:VEVENT&#13;\nEND:VCALENDAR`;

function fakeNextcloud(options: { emptyCollection?: string } = {}) {
	const calls: string[] = [];
	const fetcher = vi.fn(async (input: URL | string, init?: RequestInit) => {
		const url = new URL(String(input));
		const method = init?.method ?? 'GET';
		const auth = (init?.headers as Record<string, string>)?.authorization;
		calls.push(`${method} ${url.pathname}`);
		if (auth !== 'Bearer nc-token') return new Response('', { status: 401 });
		const body = String(init?.body ?? '');
		if (method === 'REPORT' && url.pathname === options.emptyCollection) return ms('');
		if (method === 'PROPFIND' && url.pathname === '/remote.php/dav/')
			return ms(
				ok(
					'/remote.php/dav/',
					'<d:current-user-principal><d:href>/remote.php/dav/principals/users/anna/</d:href></d:current-user-principal>'
				)
			);
		if (method === 'PROPFIND' && url.pathname === '/remote.php/dav/principals/users/anna/')
			return ms(
				ok(
					url.pathname,
					'<cal:calendar-home-set><d:href>/remote.php/dav/calendars/anna/</d:href></cal:calendar-home-set><card:addressbook-home-set><d:href>/remote.php/dav/addressbooks/users/anna/</d:href></card:addressbook-home-set>'
				)
			);
		if (method === 'PROPFIND' && url.pathname === '/remote.php/dav/calendars/anna/')
			return ms(
				ok('/remote.php/dav/calendars/anna/', '<d:resourcetype><d:collection/></d:resourcetype>') +
					ok(
						'/remote.php/dav/calendars/anna/personal/',
						'<d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Persönlich</d:displayname><x1:calendar-color x1:symbolic-color="custom">#0082c9ff</x1:calendar-color><cal:supported-calendar-component-set><cal:comp name="VEVENT"/><cal:comp name="VTODO"/></cal:supported-calendar-component-set>'
					) +
					ok(
						'/remote.php/dav/calendars/anna/haus/',
						'<d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Haus</d:displayname><cal:supported-calendar-component-set><cal:comp name="VEVENT"/></cal:supported-calendar-component-set>'
					) +
					ok(
						'/remote.php/dav/calendars/anna/tasks/',
						'<d:resourcetype><d:collection/><cal:calendar/></d:resourcetype><d:displayname>Aufgaben</d:displayname><cal:supported-calendar-component-set><cal:comp name="VTODO"/></cal:supported-calendar-component-set>'
					) +
					ok(
						'/remote.php/dav/calendars/anna/inbox/',
						'<d:resourcetype><d:collection/><cal:schedule-inbox/></d:resourcetype>'
					)
			);
		if (method === 'REPORT' && url.pathname === '/remote.php/dav/calendars/anna/personal/') {
			expect(body).toContain('time-range start="20261217T100000Z"');
			return ms(
				ok(
					`${url.pathname}a.ics`,
					`<cal:calendar-data>${ics('a', '20261218T170000Z', 'Plenum')}</cal:calendar-data>`
				) +
					ok(
						`${url.pathname}b.ics`,
						`<cal:calendar-data>${ics('b', '20261220T090000Z', 'Flohmarkt')}</cal:calendar-data>`
					)
			);
		}
		if (method === 'REPORT' && url.pathname === '/remote.php/dav/calendars/anna/haus/')
			return ms(
				ok(
					`${url.pathname}c.ics`,
					`<cal:calendar-data>${ics('c', '20261219T150000Z', 'Hausputz')}</cal:calendar-data>`
				)
			);
		if (method === 'PROPFIND' && url.pathname === '/remote.php/dav/addressbooks/users/anna/')
			return ms(
				ok(
					'/remote.php/dav/addressbooks/users/anna/contacts/',
					'<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Kontakte</d:displayname>'
				) +
					(options.emptyCollection?.includes('/addressbooks/')
						? ok(
								options.emptyCollection,
								'<d:resourcetype><d:collection/><card:addressbook/></d:resourcetype><d:displayname>Leer</d:displayname>'
							)
						: '')
			);
		if (method === 'REPORT' && url.pathname === '/remote.php/dav/addressbooks/users/anna/contacts/')
			return ms(
				ok(
					'/x/1.vcf',
					'<card:address-data>BEGIN:VCARD&#13;\nVERSION:3.0&#13;\nUID:1&#13;\nFN:Ben Beispiel&#13;\nBDAY:1990-12-19&#13;\nEND:VCARD</card:address-data>'
				) +
					ok(
						'/x/2.vcf',
						'<card:address-data>BEGIN:VCARD&#13;\nVERSION:3.0&#13;\nUID:2&#13;\nFN:Clara&#13;\nBDAY:--0105&#13;\nEND:VCARD</card:address-data>'
					)
			);
		return new Response('', { status: 404 });
	});
	setFetcherForTests(fetcher as never);
	return calls;
}

const now = Date.parse('2026-12-17T10:00:00Z');

describe('nextcloud widgets through the service (fake Nextcloud)', () => {
	beforeEach(() => testConfig());

	it.each([
		['nextcloud-calendar', '/calendars/anna/haus/', 'Plenum'],
		['nextcloud-birthdays', '/addressbooks/users/anna/empty/', 'Ben Beispiel']
	])('%s: a collection without matches does not break the others', async (type, empty, first) => {
		fakeNextcloud({ emptyCollection: `/remote.php/dav${empty}` });
		const ctx = {
			db: testDb(),
			userId: `u-empty-${type}`,
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, { type, settingsJson: '{}' });
		expect(result.error).toBeNull();
		const [item] = (result.data as { items: { title?: string; name?: string }[] }).items;
		expect(item?.title ?? item?.name).toBe(first);
	});

	it('still rejects responses that are not a multistatus', () => {
		expect(parseMultistatus('<d:multistatus xmlns:d="DAV:"/>')).toEqual([]);
		expect(() => parseMultistatus('<html><body>Login</body></html>')).toThrow(WidgetError);
	});

	it('lists only event calendars as options', async () => {
		fakeNextcloud();
		const ctx = {
			db: testDb(),
			userId: 'u1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const options = await getWidgetOptions(ctx, 'nextcloud-calendar', 'calendars');
		expect(options).toEqual([
			{ id: '/remote.php/dav/calendars/anna/personal/', name: 'Persönlich', color: '#0082c9' },
			{ id: '/remote.php/dav/calendars/anna/haus/', name: 'Haus', color: null }
		]);
	});

	it('merges calendars, sorts by start and applies the count', async () => {
		fakeNextcloud();
		const ctx = {
			db: testDb(),
			userId: 'u2',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, {
			type: 'nextcloud-calendar',
			settingsJson: JSON.stringify({ count: 2 })
		});
		expect(result.status).toBe('ready');
		const data = result.data as {
			items: { title: string; calendar: { name: string }; location: string | null; url: string }[];
		};
		expect(data.items.map((i) => [i.title, i.calendar.name])).toEqual([
			['Plenum', 'Persönlich'],
			['Hausputz', 'Haus']
		]);
		expect(data.items[0]!.location).toBe('Gemeinschaftsraum');
		expect(data.items[0]!.url.startsWith('https://wir.treibhausdonaufeld.at/')).toBe(true);
	});

	it('resolves calendars selected by an admin of the shared dashboard', async () => {
		fakeNextcloud();
		const ctx = {
			db: testDb(),
			userId: 'u-shared',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const calendars = ['/remote.php/dav/calendars/admin/haus_shared_by_anna/'];
		const response = await getWidgetData(ctx, {
			type: 'nextcloud-calendar',
			settingsJson: JSON.stringify({ calendars })
		});
		expect(response.data).toMatchObject({ items: [{ title: 'Hausputz' }], invalidSelections: [] });
	});

	it('reports removed calendar selections', async () => {
		fakeNextcloud();
		const ctx = {
			db: testDb(),
			userId: 'u3',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, {
			type: 'nextcloud-calendar',
			settingsJson: JSON.stringify({
				calendars: ['/remote.php/dav/calendars/anna/haus/', '/remote.php/dav/calendars/anna/gone/']
			})
		});
		expect(result.data).toMatchObject({
			invalidSelections: ['/remote.php/dav/calendars/anna/gone/']
		});
		expect((result.data as { items: unknown[] }).items).toHaveLength(1);
	});

	it('computes upcoming birthdays across the year end', async () => {
		fakeNextcloud();
		const ctx = {
			db: testDb(),
			userId: 'u4',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, {
			type: 'nextcloud-birthdays',
			settingsJson: JSON.stringify({ showAge: true })
		});
		expect(result.status).toBe('ready');
		const items = (
			result.data as {
				items: { name: string; date: string; daysUntil: number; turning: number | null }[];
			}
		).items;
		expect(items.map((i) => [i.name, i.date, i.daysUntil, i.turning])).toEqual([
			['Ben Beispiel', '2026-12-19', 2, 36],
			['Clara', '2027-01-05', 19, null]
		]);
	});
});

describe('nextcloud mail and polls through the service (fake OCS)', () => {
	beforeEach(() => testConfig());
	const ocs = (data: unknown) =>
		new Response(JSON.stringify({ ocs: { meta: { status: 'ok', statuscode: 200 }, data } }), {
			headers: { 'content-type': 'application/json' }
		});

	it('reads the inboxes of all accounts, newest first, headers only', async () => {
		const paths: string[] = [];
		setFetcherForTests((async (input: URL) => {
			const url = new URL(String(input));
			paths.push(url.pathname + url.search);
			if (url.pathname === '/ocs/v2.php/apps/mail/account/list')
				return ocs([
					{ id: 1, emailAddress: 'anna@example.test' },
					{ id: 2, emailAddress: 'kassa@example.test' }
				]);
			if (url.pathname === '/ocs/v2.php/apps/mail/ocs/mailboxes') {
				const account = Number(url.searchParams.get('accountId'));
				return ocs([
					{
						databaseId: account * 10,
						name: 'INBOX',
						displayName: 'Posteingang',
						specialUse: ['inbox']
					},
					{ databaseId: account * 10 + 1, name: 'Sent', specialUse: ['sent'] }
				]);
			}
			const m = url.pathname.match(/mailboxes\/(\d+)\/messages$/);
			if (m) {
				const box = Number(m[1]);
				return ocs([
					{
						databaseId: box * 100,
						subject: `Mail in ${box}`,
						from: [{ label: `Absender ${box}` }],
						dateInt: 1_765_000_000 + box,
						flags: { seen: box === 20 }
					}
				]);
			}
			return new Response('', { status: 404 });
		}) as never);
		const ctx = {
			db: testDb(),
			userId: 'm1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, { type: 'nextcloud-mail', settingsJson: '{}' });
		const items = (
			result.data as { items: { subject: string; unread: boolean; account: string }[] }
		).items;
		expect(items.map((i) => [i.subject, i.unread, i.account])).toEqual([
			['Mail in 20', false, 'kassa@example.test'],
			['Mail in 10', true, 'anna@example.test']
		]);
		expect(paths.some((p) => /mailboxes\/(11|21)\//.test(p))).toBe(false);
		expect(paths.every((p) => !p.includes('/body'))).toBe(true);
	});

	it('shows an empty state for users without mail accounts', async () => {
		setFetcherForTests((async () => ocs([])) as never);
		const ctx = {
			db: testDb(),
			userId: 'm2',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		expect((await getWidgetData(ctx, { type: 'nextcloud-mail', settingsJson: '{}' })).status).toBe(
			'empty'
		);
	});

	it('falls back to the index.php Polls route on older Polls versions', async () => {
		setFetcherForTests((async (input: URL) => {
			const url = new URL(String(input));
			if (url.pathname.startsWith('/ocs/'))
				return new Response(JSON.stringify({ ocs: { meta: { statuscode: 998 }, data: null } }));
			return new Response(
				JSON.stringify({
					polls: [
						{
							id: 7,
							configuration: { title: 'Sommerfest-Termin', expire: 0 },
							status: { created: 1_765_000_000 },
							currentUserStatus: { countVotes: 0 },
							permissions: { vote: true },
							owner: { displayName: 'Dora' }
						}
					]
				}),
				{ headers: { 'content-type': 'application/json' } }
			);
		}) as never);
		const ctx = {
			db: testDb(),
			userId: 'p1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now
		};
		const result = await getWidgetData(ctx, { type: 'nextcloud-polls', settingsJson: '{}' });
		expect((result.data as { items: { title: string }[] }).items.map((p) => p.title)).toEqual([
			'Sommerfest-Termin'
		]);
	});
});
