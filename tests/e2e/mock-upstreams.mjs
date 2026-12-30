/**
 * Minimal fake nextcloud-bot and Matrix homeserver for local runs and
 * Playwright: serves their API shapes from fixtures. Not used in production.
 */
import { createServer } from 'node:http';

const port = Number(process.env.MOCK_PORT ?? 3999);
const now = new Date();
/** @param {number} offset */
const day = (offset) => new Date(now.getTime() + offset * 86400_000).toISOString().slice(0, 10);

const decisions = [
	{
		id: 41,
		title: 'Photovoltaik auf dem Dach von Haus B',
		text: 'Die Plenumsgruppe beschließt, Angebote für eine PV-Anlage einzuholen und bis Februar zu entscheiden.',
		date: day(-2),
		group_name: 'Plenum',
		valid_until: null,
		url: '/protocol/1201'
	},
	{
		id: 40,
		title: 'Neue Öffnungszeiten Gemeinschaftsküche',
		text: 'Die Küche ist ab Jänner täglich von 7 bis 22 Uhr geöffnet.',
		date: day(-9),
		group_name: 'AG Gemeinschaftsräume',
		valid_until: day(180),
		url: '/protocol/1188'
	},
	{
		id: 39,
		title: 'Budget Gartenprojekt 2027',
		text: 'Für das Gartenprojekt werden 2.400 € freigegeben.',
		date: day(-16),
		group_name: 'AG Finanzen',
		valid_until: null,
		url: '/protocol/1170'
	}
];
const protocols = [
	{
		page_id: 1201,
		title: 'Plenum Dezember',
		date: day(-2),
		time: '19:00',
		group: 'Plenum',
		preview: 'Begrüßung, Bericht der AGs, PV-Anlage, Termine für Jänner.',
		attendee_count: 34,
		decision_count: 2,
		url: '/protocol/1201'
	},
	{
		page_id: 1188,
		title: 'AG Gemeinschaftsräume',
		date: day(-9),
		time: '18:30',
		group: 'AG Gemeinschaftsräume',
		preview: 'Küchenregeln, Reinigungsplan, Ausleihsystem.',
		attendee_count: 7,
		decision_count: 1,
		url: '/protocol/1188'
	}
];

/** @type {Record<string, { alias: string, name: string, messages: string[] }>} */
const rooms = {
	'!wichtigstes:mock': {
		alias: '#wichtigstes:treibhausdonaufeld.at',
		name: 'Wichtigstes',
		messages: [
			'Am Samstag um 10 Uhr ist Hausputz.\nBitte Handschuhe mitbringen!',
			'Das Wasser wird am Dienstag von 9 bis 11 Uhr abgedreht.'
		]
	},
	'!garten:mock': {
		alias: '#garten:treibhausdonaufeld.at',
		name: 'Garten',
		messages: ['Die Hochbeete sind frei.']
	}
};

/** @param {URL} url */
function matrix(url) {
	if (url.pathname.endsWith('/sync'))
		return {
			rooms: {
				join: Object.fromEntries(
					Object.entries(rooms).map(([id, { alias, name }]) => [
						id,
						{
							state: {
								events: [
									{ type: 'm.room.name', state_key: '', content: { name } },
									{ type: 'm.room.canonical_alias', state_key: '', content: { alias } }
								]
							}
						}
					])
				)
			}
		};
	const id = decodeURIComponent(/\/rooms\/([^/]+)\/messages$/.exec(url.pathname)?.[1] ?? '');
	const sender = '@clara:mock';
	return {
		chunk: (rooms[id]?.messages ?? []).map((body, index) => ({
			type: 'm.room.message',
			event_id: `$${index}`,
			sender,
			origin_server_ts: now.getTime() - (index + 1) * 3600_000,
			content: { msgtype: 'm.text', body }
		})),
		state: [{ type: 'm.room.member', state_key: sender, content: { displayname: 'Clara' } }]
	};
}

createServer((req, res) => {
	const url = new URL(req.url ?? '/', `http://localhost:${port}`);
	if (req.headers.authorization !== `Bearer ${process.env.BOT_API_TOKEN ?? 'test-token'}`) {
		res.writeHead(401, { 'content-type': 'application/json' }).end('{"detail":"unauthorized"}');
		return;
	}
	/** @param {unknown} body */
	const send = (body) =>
		res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
	if (url.pathname.startsWith('/_matrix/')) return send(matrix(url));
	const base = { generated_at: now.toISOString(), source_synced_at: now.toISOString() };
	const limit = Number(url.searchParams.get('limit') ?? 5);
	if (url.pathname === '/api/v1/decisions')
		return send({ ...base, decisions: decisions.slice(0, limit) });
	if (url.pathname === '/api/v1/protocols')
		return send({ ...base, protocols: protocols.slice(0, limit) });
	if (url.pathname === '/api/v1/groups')
		return send({
			groups: [{ name: 'Plenum' }, { name: 'AG Finanzen' }, { name: 'AG Gemeinschaftsräume' }]
		});
	res.writeHead(404).end();
}).listen(port, () => console.log(`mock upstreams on ${port}`));
