/**
 * Matrix client-server API, read with one central account (access token).
 * Every room that account has joined can be shown to every member, so its
 * memberships are the allowlist: other rooms are refused, even public ones.
 */
import { z } from 'zod';
import type { MatrixMessageItem } from '#lib/widgets/meta.ts';
import { getConfig } from '../../config';
import { WidgetError } from '../../widgets/errors';
import { upstreamJson } from '../http';

export interface MatrixRoom {
	roomId: string;
	/** Canonical alias if there is one (readable, survives in settings), else the room id. */
	id: string;
	name: string;
	aliases: string[];
	encrypted: boolean;
}

const MAX_TEXT = 2000;
const MAX_PAGES = 5;

const eventSchema = z.object({
	type: z.string(),
	event_id: z.string().default(''),
	sender: z.string().default(''),
	origin_server_ts: z.number().default(0),
	state_key: z.string().optional(),
	content: z.record(z.string(), z.unknown()).default({}),
	unsigned: z.record(z.string(), z.unknown()).optional()
});
type MatrixEvent = z.output<typeof eventSchema>;

const events = z.object({ events: z.array(eventSchema).default([]) }).default({ events: [] });
const syncResponse = z.object({
	rooms: z
		.object({
			join: z.record(z.string(), z.object({ state: events, timeline: events })).default({})
		})
		.default({ join: {} })
});
const messagesResponse = z.object({
	chunk: z.array(eventSchema),
	end: z.string().optional(),
	state: z.array(eventSchema).default([])
});

async function get<T>(
	path: string,
	params: Record<string, string>,
	schema: z.ZodType<T>,
	timeoutMs?: number
): Promise<T> {
	const { matrix } = getConfig();
	if (!matrix.accessToken) throw new WidgetError('NOT_CONFIGURED', 'MATRIX_ACCESS_TOKEN missing');
	const url = new URL(`${matrix.homeserverUrl}/_matrix/client/v3/${path}`);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	let body: unknown;
	try {
		body = await upstreamJson({
			url: url.href,
			headers: { authorization: `Bearer ${matrix.accessToken}` },
			timeoutMs
		});
	} catch (error) {
		// The viewer's own login is fine; logging in again would not help.
		if (error instanceof WidgetError && error.code === 'UPSTREAM_UNAUTHORIZED')
			throw new WidgetError('SERVICE_ACCOUNT_REJECTED', 'matrix account', error.upstreamStatus);
		throw error;
	}
	const result = schema.safeParse(body);
	if (!result.success) throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'matrix schema');
	return result.data;
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const record = (value: unknown): Record<string, unknown> =>
	value && typeof value === 'object' ? (value as Record<string, unknown>) : {};

let pendingRooms: Promise<MatrixRoom[]> | undefined;

/**
 * Rooms the central account has joined. Spaces and rooms without a name or
 * alias (direct chats) are left out. One filtered sync replaces several state
 * requests per room; simultaneous callers share it.
 */
export function fetchRooms(): Promise<MatrixRoom[]> {
	return (pendingRooms ??= loadRooms().finally(() => (pendingRooms = undefined)));
}

async function loadRooms(): Promise<MatrixRoom[]> {
	const none = { types: [] };
	const types = ['m.room.create', 'm.room.name', 'm.room.canonical_alias', 'm.room.encryption'];
	const filter = {
		presence: none,
		account_data: none,
		room: { state: { types }, timeline: { types, limit: 1 }, ephemeral: none, account_data: none }
	};
	const data = await get(
		'sync',
		{ filter: JSON.stringify(filter), timeout: '0', set_presence: 'offline' },
		syncResponse,
		Math.max(15_000, getConfig().upstreamTimeoutMs)
	);
	const rooms: MatrixRoom[] = [];
	for (const [roomId, room] of Object.entries(data.rooms.join)) {
		// A state event in the timeline is newer than the one in `state`.
		const state = new Map(
			[...room.state.events, ...room.timeline.events]
				.filter((e) => e.state_key === '')
				.map((e) => [e.type, e.content])
		);
		if (state.get('m.room.create')?.type === 'm.space') continue;
		const alias = text(state.get('m.room.canonical_alias')?.alias);
		const alternatives = state.get('m.room.canonical_alias')?.alt_aliases;
		const name = text(state.get('m.room.name')?.name) || alias;
		if (!name) continue;
		rooms.push({
			roomId,
			id: alias || roomId,
			name,
			aliases: [alias, ...(Array.isArray(alternatives) ? alternatives.map(text) : [])].filter(
				Boolean
			),
			encrypted: state.has('m.room.encryption')
		});
	}
	return rooms.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Finds a joined room by id or alias; aliases the room itself does not list are looked up. */
async function resolveRoom(room: string, joined: MatrixRoom[]): Promise<MatrixRoom> {
	let found = joined.find((r) => r.roomId === room || r.aliases.includes(room));
	if (!found && room.startsWith('#')) {
		const target = await get(
			`directory/room/${encodeURIComponent(room)}`,
			{},
			z.object({ room_id: z.string() })
		).catch((error) => {
			// 404: no such alias.
			if (error instanceof WidgetError && error.code === 'UPSTREAM_UNSUPPORTED') return null;
			throw error;
		});
		found = joined.find((r) => r.roomId === target?.room_id);
	}
	if (!found) throw new WidgetError('ROOM_NOT_JOINED');
	if (found.encrypted) throw new WidgetError('ROOM_ENCRYPTED');
	return found;
}

/** Link into the web client; `room` is an id or alias. */
export function roomUrl(room: string, eventId?: string): string {
	const path = [room, ...(eventId ? [eventId] : [])].map(encodeURIComponent).join('/');
	return `${getConfig().matrix.publicUrl}/#/room/${path}`;
}

const MEDIA: Record<string, string> = {
	'm.image': 'Bild',
	'm.video': 'Video',
	'm.audio': 'Audio',
	'm.file': 'Datei',
	'm.location': 'Standort'
};

/** Plain text of a message, or null for events that are not shown in the channel itself. */
function messageText(event: MatrixEvent): { text: string; edited: boolean } | null {
	const relation = record(event.content['m.relates_to']);
	// Edits are merged into their original by the server; thread replies are side discussions.
	if (relation.rel_type === 'm.replace' || relation.rel_type === 'm.thread') return null;
	const replacement = record(record(event.unsigned?.['m.relations'])['m.replace']);
	const edit = record(record(replacement.content)['m.new_content']);
	const edited = typeof edit.msgtype === 'string';
	const content = edited ? edit : event.content;
	let body = text(content.body);
	const type = text(content.msgtype); // empty for deleted messages
	if (type in MEDIA) {
		body = body ? `${MEDIA[type]}: ${body}` : MEDIA[type]!;
	} else if (type === 'm.text' || type === 'm.notice' || type === 'm.emote') {
		// Older clients quote the message being answered at the top.
		if (relation['m.in_reply_to'] && body.startsWith('> '))
			body = body.replace(/^(?:>.*(?:\n|$))+/, '').trim();
	} else return null;
	if (!body) return null;
	const characters = Array.from(body);
	if (characters.length > MAX_TEXT) body = `${characters.slice(0, MAX_TEXT).join('').trimEnd()}…`;
	return { text: body, edited };
}

/** The newest messages of a room, newest first. */
export async function fetchMessages(
	settings: { room: string; count: number },
	joined: MatrixRoom[]
): Promise<MatrixMessageItem[]> {
	const room = await resolveRoom(settings.room, joined);
	const names = new Map<string, string>();
	const items: Omit<MatrixMessageItem, 'sender'>[] = [];
	const senders: string[] = [];
	let from: string | undefined;
	// Edits, thread replies and deleted messages are skipped, so one page may not be enough.
	for (let page = 0; page < MAX_PAGES && items.length < settings.count; page++) {
		const data = await get(
			`rooms/${encodeURIComponent(room.roomId)}/messages`,
			{
				dir: 'b',
				limit: String(Math.min(100, settings.count * 3 + 10)),
				filter: JSON.stringify({ types: ['m.room.message'], lazy_load_members: true }),
				...(from ? { from } : {})
			},
			messagesResponse
		);
		for (const event of data.state)
			if (event.type === 'm.room.member' && event.state_key) {
				const name = text(event.content.displayname);
				if (name && !names.has(event.state_key)) names.set(event.state_key, name);
			}
		for (const event of data.chunk) {
			if (items.length === settings.count) break;
			const message = event.type === 'm.room.message' ? messageText(event) : null;
			if (!message) continue;
			senders.push(event.sender);
			items.push({
				id: event.event_id,
				...message,
				sentAt: new Date(event.origin_server_ts).toISOString(),
				url: roomUrl(room.id, event.event_id)
			});
		}
		if (!data.end || data.end === from) break;
		from = data.end;
	}
	return items.map((item, index) => {
		const id = senders[index]!;
		return { ...item, sender: names.get(id) ?? id.replace(/^@/, '').split(':')[0]! };
	});
}
