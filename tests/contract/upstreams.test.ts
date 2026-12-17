import { describe, expect, it, vi } from 'vitest';
import { setFetcherForTests } from '#lib/server/integrations/http.ts';
import { fetchDecisions, fetchProtocols } from '#lib/server/integrations/bot/client.ts';
import { fetchIssues } from '#lib/server/integrations/meldesystem/client.ts';
import {
	mergeEnvelopes,
	normalizeAccounts,
	normalizeEnvelopes,
	normalizeMailboxes
} from '#lib/server/integrations/nextcloud/mail.ts';
import { normalizePolls, unansweredPolls } from '#lib/server/integrations/nextcloud/polls.ts';
import { parseMultistatus } from '#lib/server/integrations/nextcloud/dav.ts';
import { WidgetError } from '#lib/server/widgets/errors.ts';
import { getWidgetData } from '#lib/server/widgets/service.ts';
import { testConfig, testDb } from '../helpers.ts';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const botDecisions = {
	generated_at: '2026-12-17T10:00:00Z',
	source_synced_at: '2026-12-17T09:55:00Z',
	decisions: [
		{
			id: 2,
			title: 'PV-Anlage',
			text: 'Angebote einholen',
			date: '2026-12-15',
			group_name: 'Plenum',
			valid_until: null,
			url: 'https://log.treibhausdonaufeld.at/protocol/12',
			extra: 'ignored'
		},
		{
			id: 1,
			title: 'Küche',
			text: 'Öffnungszeiten',
			date: null,
			group_name: 'AG Räume',
			valid_until: '2027-06-01',
			url: 'javascript:alert(1)'
		}
	]
};

describe('nextcloud-bot client', () => {
	it('sends the bearer token and filters, and normalizes links', async () => {
		testConfig();
		const fetcher = vi.fn(async () => json(botDecisions));
		setFetcherForTests(fetcher as never);
		const { items, sourceFetchedAt } = await fetchDecisions({
			count: 5,
			group: 'Plenum',
			activeOnly: true
		});
		const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
		expect(url.href).toBe('http://bot.test/api/v1/decisions?limit=5&group=Plenum&active_only=true');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer bot-token');
		expect(init.redirect).toBe('manual');
		expect(sourceFetchedAt).toBe('2026-12-17T09:55:00Z');
		expect(items[0]).toEqual({
			id: 2,
			title: 'PV-Anlage',
			text: 'Angebote einholen',
			date: '2026-12-15',
			group: 'Plenum',
			validUntil: null,
			url: 'https://log.treibhausdonaufeld.at/protocol/12'
		});
		expect(items[1]!.url.startsWith('https://')).toBe(true);
	});

	it('rejects responses that do not match the contract', async () => {
		testConfig();
		setFetcherForTests((async () => json({ protocols: 'nope' })) as never);
		await expect(
			fetchProtocols({ count: 5, group: '', includeFuture: false })
		).rejects.toMatchObject({ code: 'UPSTREAM_INVALID_RESPONSE' });
	});

	it('maps upstream statuses to normalized errors', async () => {
		testConfig();
		for (const [status, code] of [
			[401, 'UPSTREAM_UNAUTHORIZED'],
			[404, 'UPSTREAM_UNSUPPORTED'],
			[503, 'UPSTREAM_UNAVAILABLE']
		] as const) {
			setFetcherForTests((async () => json({}, status)) as never);
			await expect(
				fetchDecisions({ count: 5, group: '', activeOnly: false })
			).rejects.toMatchObject({ code });
		}
	});
});

describe('widget service (shared bot data)', () => {
	it('caches, then serves stale data with an error on transient failure', async () => {
		testConfig();
		const db = testDb();
		let fail = false;
		const fetcher = vi.fn(async () => (fail ? json({}, 502) : json(botDecisions)));
		setFetcherForTests(fetcher as never);
		const ctx = {
			db,
			userId: 'u1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now: 1_000_000
		};
		const widget = {
			type: 'bot-decisions',
			settingsJson: JSON.stringify({ version: 1, count: 5 })
		};
		const first = await getWidgetData(ctx, widget);
		expect(first.status).toBe('ready');
		const second = await getWidgetData({ ...ctx, userId: 'u2', now: 1_000_500 }, widget);
		expect(second.status).toBe('ready');
		expect(fetcher).toHaveBeenCalledTimes(1);
		fail = true;
		const stale = await getWidgetData({ ...ctx, now: 1_000_000 + 10 * 60_000 }, widget);
		expect(stale).toMatchObject({
			status: 'ready',
			stale: true,
			error: { code: 'UPSTREAM_UNAVAILABLE', retryable: true }
		});
	});

	it('reports not_configured for broken settings and unsupported for unknown types', async () => {
		testConfig();
		const ctx = {
			db: testDb(),
			userId: 'u1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r'
		};
		expect(
			(await getWidgetData(ctx, { type: 'bot-decisions', settingsJson: '{"count":999}' })).status
		).toBe('not_configured');
		expect((await getWidgetData(ctx, { type: 'gone', settingsJson: '{}' })).status).toBe(
			'unsupported'
		);
	});

	it('rate-limits forced refreshes', async () => {
		testConfig();
		const fetcher = vi.fn(async () => json(botDecisions));
		setFetcherForTests(fetcher as never);
		const ctx = {
			db: testDb(),
			userId: 'u1',
			sessionId: 's1',
			timezone: 'Europe/Vienna',
			requestId: 'r',
			now: 5_000_000
		};
		const widget = { type: 'bot-decisions', settingsJson: '{}' };
		await getWidgetData(ctx, widget);
		await getWidgetData({ ...ctx, now: 5_005_000 }, widget, { force: true });
		expect(fetcher).toHaveBeenCalledTimes(1);
		await getWidgetData({ ...ctx, now: 5_020_000 }, widget, { force: true });
		expect(fetcher).toHaveBeenCalledTimes(2);
	});
});

describe('meldesystem client', () => {
	it('uses the exchanged token and drops closed issues', async () => {
		testConfig();
		const fetcher = vi.fn(async () =>
			json({
				version: 1,
				generated_at: '2026-12-17T10:00:00Z',
				relation: 'mine',
				issues: [
					{
						id: '2026-0007',
						title: 'Licht im Stiegenhaus',
						status: 'in_arbeit',
						status_label: 'In Arbeit',
						urgency: 'dringend',
						urgency_label: 'Dringend',
						room: 'Stiege 2',
						top: null,
						created_at: null,
						updated_at: '2026-12-16T08:00:00Z',
						url: 'https://melde.treibhausdonaufeld.at/meldung/2026-0007'
					},
					{
						id: '2026-0001',
						title: 'Alt',
						status: 'erledigt',
						urgency: 'bald',
						room: null,
						top: null,
						updated_at: null,
						url: 'https://melde.treibhausdonaufeld.at/meldung/2026-0001'
					}
				]
			})
		);
		setFetcherForTests(fetcher as never);
		const items = await fetchIssues('user-token', { relation: 'mine', count: 8 });
		const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
		expect(url.href).toBe('http://melde.test/api/v1/me/issues?relation=mine&status=open&limit=8');
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer user-token');
		expect(items.map((i) => i.id)).toEqual(['2026-0007']);
		expect(items[0]).toMatchObject({
			statusLabel: 'In Arbeit',
			urgency: 'dringend',
			room: 'Stiege 2'
		});
	});
});

describe('nextcloud mail normalization', () => {
	it('reads accounts, mailboxes and envelopes and merges by date', () => {
		expect(normalizeAccounts([{ accountId: 3, emailAddress: 'anna@example.test' }])).toEqual([
			{ id: 3, name: 'anna@example.test' }
		]);
		expect(
			normalizeMailboxes(
				{
					mailboxes: [
						{ databaseId: 10, name: 'INBOX', displayName: 'Posteingang' },
						{ databaseId: 11, name: 'Archiv', specialUse: [] }
					]
				},
				3
			)
		).toEqual([
			{ id: 10, accountId: 3, name: 'Posteingang', inbox: true },
			{ id: 11, accountId: 3, name: 'Archiv', inbox: false }
		]);
		const a = normalizeEnvelopes(
			[
				{
					databaseId: 1,
					subject: 'Alt',
					from: [{ label: 'Ben' }],
					dateInt: 100,
					flags: { seen: true }
				}
			],
			10
		);
		const b = normalizeEnvelopes(
			{
				messages: [{ databaseId: 2, subject: '', from: [], dateInt: 200, flags: { seen: false } }]
			},
			11
		);
		const labels = new Map([
			[10, { mailbox: 'Posteingang', account: 'anna' }],
			[11, { mailbox: 'Archiv', account: 'anna' }]
		]);
		const merged = mergeEnvelopes(
			[a, b],
			{ limit: 5, unreadOnly: false },
			labels,
			'https://wir.example.test'
		);
		expect(merged.map((m) => [m.id, m.subject, m.unread])).toEqual([
			['11:2', '(kein Betreff)', true],
			['10:1', 'Alt', false]
		]);
		expect(
			mergeEnvelopes([a, b], { limit: 5, unreadOnly: true }, labels, 'https://wir.example.test')
		).toHaveLength(1);
		expect(() => normalizeEnvelopes({ nope: true }, 1)).toThrow(WidgetError);
	});
});

describe('nextcloud polls normalization', () => {
	const now = Date.parse('2026-12-17T10:00:00Z');
	const poll = (id: number, extra: Record<string, unknown>) => ({
		id,
		configuration: { title: `Umfrage ${id}`, expire: 0 },
		owner: { displayName: 'Clara' },
		status: { created: 1_700_000_000 + id, isArchived: false },
		currentUserStatus: { countVotes: 0, isLocked: false },
		permissions: { vote: true },
		...extra
	});

	it('keeps only open polls the user can still vote in', () => {
		const polls = normalizePolls(
			[
				poll(1, {}),
				poll(2, { currentUserStatus: { countVotes: 3 } }),
				poll(3, { status: { isArchived: true } }),
				poll(4, { configuration: { title: 'Abgelaufen', expire: now / 1000 - 10 } }),
				poll(5, { permissions: { vote: false } }),
				poll(6, { configuration: { title: 'Bald', expire: now / 1000 + 3600 } })
			],
			now
		);
		expect(
			unansweredPolls(polls, 'newest', 10, 'https://wir.example.test').map((p) => p.id)
		).toEqual([6, 1]);
		expect(
			unansweredPolls(polls, 'closing', 10, 'https://wir.example.test').map((p) => p.id)
		).toEqual([6, 1]);
	});

	it('reports unsupported when vote state is missing', () => {
		expect(() => normalizePolls([{ id: 1, configuration: { title: 'x' } }], now)).toThrow(
			WidgetError
		);
	});
});

describe('webdav multistatus', () => {
	it('parses propstat responses with namespaces', () => {
		const xml = `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav" xmlns:oc="http://owncloud.org/ns" xmlns:x1="http://apple.com/ns/ical/">
 <d:response><d:href>/remote.php/dav/calendars/anna/personal/</d:href>
  <d:propstat><d:prop><d:displayname>Persönlich</d:displayname><x1:calendar-color>#0082c9</x1:calendar-color>
   <d:resourcetype><d:collection/><cal:calendar/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>`;
		const [r] = parseMultistatus(xml);
		expect(r!.href).toBe('/remote.php/dav/calendars/anna/personal/');
		expect(JSON.stringify(r!.props)).toContain('Persönlich');
	});
});
