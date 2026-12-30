import { describe, expect, it, vi } from 'vitest';
import { setFetcherForTests } from '#lib/server/integrations/http.ts';
import {
	clearCachesForTests,
	getWidgetData,
	getWidgetOptions
} from '#lib/server/widgets/service.ts';
import { testConfig, testDb } from '../helpers.ts';

const ALIAS = '#wichtigstes:treibhausdonaufeld.at';
const ROOM = '!main:treibhausdonaufeld.at';

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const state = (type: string, content: object) => ({ type, state_key: '', content });
const joined = (...events: object[]) => ({ state: { events }, timeline: { events: [] } });

const rooms: Record<string, object> = {
	[ROOM]: {
		state: { events: [state('m.room.name', { name: 'Alter Name' })] },
		timeline: {
			events: [
				state('m.room.name', { name: 'Wichtigstes' }),
				state('m.room.canonical_alias', { alias: ALIAS, alt_aliases: ['#news:x.at'] })
			]
		}
	},
	'!garden:x.at': joined(state('m.room.name', { name: 'Garten' })),
	'!secret:x.at': joined(
		state('m.room.name', { name: 'Geheim' }),
		state('m.room.encryption', { algorithm: 'm.megolm.v1.aes-sha2' })
	),
	'!space:x.at': joined(
		state('m.room.create', { type: 'm.space' }),
		state('m.room.name', { name: 'Treibhaus' })
	),
	'!direct:x.at': joined(state('m.room.create', {}))
};

const message = (id: string, content: object, extra: object = {}) => ({
	type: 'm.room.message',
	event_id: `$${id}`,
	sender: '@anna:x.at',
	origin_server_ts: Date.parse('2026-12-29T10:00:00Z'),
	content,
	...extra
});
const say = (id: string, body: string, extra: object = {}) =>
	message(id, { msgtype: 'm.text', body }, extra);

/** Fake homeserver; `pages` are the /messages responses in order. */
function homeserver(...pages: object[][]) {
	testConfig({ MATRIX_HOMESERVER_URL: 'http://hs.test', MATRIX_ACCESS_TOKEN: 'mx-token' });
	clearCachesForTests();
	const override: { status?: number } = {};
	const fetcher = vi.fn(async (url: URL, init: RequestInit) => {
		expect((init.headers as Record<string, string>).authorization).toBe('Bearer mx-token');
		if (override.status) return json({}, override.status);
		if (url.pathname.endsWith('/sync')) return json({ next_batch: 's', rooms: { join: rooms } });
		if (url.pathname.includes('/directory/room/'))
			return url.pathname.includes('garten') ? json({ room_id: '!garden:x.at' }) : json({}, 404);
		const page = Number(url.searchParams.get('from') ?? 0);
		return json({
			chunk: pages[page] ?? [],
			end: page + 1 < pages.length ? String(page + 1) : undefined,
			state: [
				{ type: 'm.room.member', state_key: '@anna:x.at', content: { displayname: 'Anna B.' } }
			]
		});
	});
	setFetcherForTests(fetcher as never);
	return { fetcher, override };
}

const context = (userId = 'u1', now = 1_000_000) => ({
	db: testDb(),
	userId,
	sessionId: 's',
	timezone: 'Europe/Vienna',
	requestId: 'r',
	now
});
const widget = (settings: object = {}) => ({
	type: 'matrix-messages',
	settingsJson: JSON.stringify(settings)
});
const texts = (r: Awaited<ReturnType<typeof getWidgetData>>) =>
	(r.data?.items as { text: string }[] | undefined)?.map((i) => i.text);

describe('matrix widget', () => {
	it('shows the newest message of #wichtigstes by default, once for all users', async () => {
		const { fetcher } = homeserver([say('2', 'Neu'), say('1', 'Alt')]);
		const result = await getWidgetData(context(), widget());
		expect(result.status).toBe('ready');
		expect(result.sourceUrl).toBe(
			'https://matrix.treibhausdonaufeld.at/#/room/%23wichtigstes%3Atreibhausdonaufeld.at'
		);
		expect(result.data!.items).toEqual([
			{
				id: '$2',
				sender: 'Anna B.',
				text: 'Neu',
				sentAt: '2026-12-29T10:00:00.000Z',
				edited: false,
				url: `${result.sourceUrl}/%242`
			}
		]);
		const url = fetcher.mock.calls[1]![0];
		expect(url.pathname).toBe(`/_matrix/client/v3/rooms/${encodeURIComponent(ROOM)}/messages`);
		await getWidgetData(context('u2'), widget());
		expect(fetcher).toHaveBeenCalledTimes(2);
	});

	it('skips thread replies, edit events and deleted messages, and reads on when needed', async () => {
		homeserver(
			[
				message('6', { 'm.relates_to': { rel_type: 'm.thread' }, msgtype: 'm.text', body: 'T' }),
				message('5', { 'm.relates_to': { rel_type: 'm.replace' }, msgtype: 'm.text', body: '* E' }),
				message('4', {})
			],
			[
				say('3', 'Tippfeler', {
					unsigned: {
						'm.relations': {
							'm.replace': {
								content: { 'm.new_content': { msgtype: 'm.text', body: 'Tippfehler' } }
							}
						}
					}
				}),
				message('2', { msgtype: 'm.image', body: 'plan.png' }),
				message('1', {
					msgtype: 'm.text',
					body: '> <@ben:x.at> Wann?\n> Wo?\n\nMorgen',
					'm.relates_to': { 'm.in_reply_to': { event_id: '$0' } }
				})
			]
		);
		const result = await getWidgetData(context(), widget({ count: 3 }));
		expect(texts(result)).toEqual(['Tippfehler', 'Bild: plan.png', 'Morgen']);
		expect(result.data!.items[0]).toMatchObject({ edited: true });
	});

	it('offers joined channels only, without spaces, direct chats and encrypted ones', async () => {
		homeserver();
		expect(await getWidgetOptions(context(), 'matrix-messages', 'rooms')).toEqual([
			{ id: '!garden:x.at', name: 'Garten' },
			{ id: ALIAS, name: 'Wichtigstes' }
		]);
	});

	it('finds channels by id, alternative and unlisted alias', async () => {
		homeserver([say('1', 'Hallo')]);
		for (const room of [ROOM, '#news:x.at', '!garden:x.at', '#garten:x.at'])
			expect(texts(await getWidgetData(context(), widget({ room })))).toEqual(['Hallo']);
	});

	it('refuses channels the account has not joined, direct chats and encrypted ones', async () => {
		const { fetcher } = homeserver([say('1', 'Privat')]);
		for (const [room, code] of [
			['!public:x.at', 'ROOM_NOT_JOINED'],
			['#unknown:x.at', 'ROOM_NOT_JOINED'],
			['!direct:x.at', 'ROOM_NOT_JOINED'],
			['!secret:x.at', 'ROOM_ENCRYPTED']
		])
			expect(await getWidgetData(context(), widget({ room }))).toMatchObject({
				status: 'unavailable',
				data: null,
				error: { code, retryable: false }
			});
		expect(fetcher.mock.calls.some(([url]) => url.pathname.endsWith('/messages'))).toBe(false);
	});

	it('serves stale data in an outage, but not after the token was rejected', async () => {
		const { override } = homeserver([say('1', 'Hallo')]);
		await getWidgetData(context(), widget());
		override.status = 502;
		const later = 1_000_000 + 2 * 60_000;
		const outage = await getWidgetData(context('u1', later), widget());
		expect(outage).toMatchObject({ status: 'ready', stale: true });
		override.status = 401;
		const rejected = await getWidgetData(context('u1', later), widget());
		expect(rejected).toMatchObject({
			status: 'unavailable',
			data: null,
			error: { code: 'SERVICE_ACCOUNT_REJECTED' }
		});
		override.status = 502;
		expect((await getWidgetData(context('u1', later), widget())).data).toBeNull();
	});
});
