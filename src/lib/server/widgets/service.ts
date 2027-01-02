/**
 * Widget data flow (PLAN.md §10.4): ownership is checked by the caller; this
 * module validates settings, consults the cache, obtains credentials, calls
 * the adapter with a timeout and normalizes the result or error.
 */
import type {
	CalendarEvent,
	OptionsKind,
	WidgetDataMap,
	WidgetDataResponse,
	WidgetType
} from '#lib/widgets/meta.ts';
import { matchCollection } from '#lib/widgets/collections.ts';
import { WIDGETS, isWidgetType } from '#lib/widgets/meta.ts';
import { CredentialError, getDownstreamToken } from '../auth/credentials';
import { TtlCache, stableKey } from '../cache/lru';
import { getConfig } from '../config';
import type { Db } from '../db/client';
import { fetchDecisions, fetchGroups, fetchProtocols } from '../integrations/bot/client';
import { fetchMessages, fetchRooms, roomUrl } from '../integrations/matrix/client';
import { fetchIssues } from '../integrations/meldesystem/client';
import { nextOccurrence, parseVCard } from '../integrations/nextcloud/birthdays';
import { expandIcs, sortOccurrences } from '../integrations/nextcloud/calendar';
import {
	birthdayCards,
	calendarObjects,
	discoverHomes,
	listCollections,
	type Collection,
	type DavContext
} from '../integrations/nextcloud/dav';
import {
	listAccounts,
	listMailboxes,
	listMessages,
	mergeEnvelopes,
	type Mailbox
} from '../integrations/nextcloud/mail';
import { ocsGet } from '../integrations/nextcloud/ocs';
import { normalizePolls, unansweredPolls } from '../integrations/nextcloud/polls';
import { localDate } from '../integrations/time';
import { log } from '../log';
import { recordWidgetFetch } from '../metrics';
import { WidgetError, type WidgetErrorCode } from './errors';
import { normalizeSettings, type WidgetSettings } from './schemas';

export interface ServiceContext {
	db: Db;
	userId: string;
	sessionId: string;
	timezone: string;
	requestId: string;
	now?: number;
}

/** Fresh TTLs per source (PLAN.md §15.2). */
const FRESH_MS: Record<WidgetType, number> = {
	'nextcloud-calendar': 60_000,
	'nextcloud-mail': 60_000,
	'nextcloud-polls': 60_000,
	'meldesystem-issues': 60_000,
	'matrix-messages': 60_000,
	'bot-decisions': 300_000,
	'bot-protocols': 300_000,
	'nextcloud-birthdays': 6 * 3600_000
};
const OPTIONS_FRESH_MS = 10 * 60_000;
const FORCE_MIN_INTERVAL_MS = 15_000;
/** Sources read with a shared service account: identical for every member. */
const SHARED_SOURCES = new Set(['bot', 'matrix']);
/** Access is gone, so what was cached before must not be shown any more. */
const ACCESS_LOST = new Set<WidgetErrorCode>([
	'UPSTREAM_UNAUTHORIZED',
	'SERVICE_ACCOUNT_REJECTED',
	'ROOM_NOT_JOINED',
	'ROOM_ENCRYPTED'
]);

interface Payload {
	data: WidgetDataMap[WidgetType];
	sourceFetchedAt: string | null;
}

const dataCache = new TtlCache<Payload>(5000);
const optionsCache = new TtlCache<unknown>(2000);

export function clearCachesForTests(): void {
	dataCache.clear();
	optionsCache.clear();
}

export function forgetUserCaches(userId: string): void {
	dataCache.deletePrefix(`u:${userId}:`);
	optionsCache.deletePrefix(`u:${userId}:`);
}

async function mapLimit<T, R>(
	items: T[],
	limit: number,
	fn: (item: T) => Promise<R>
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let index = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (index < items.length) {
			const current = index++;
			results[current] = await fn(items[current]!);
		}
	});
	await Promise.all(workers);
	return results;
}

/** One upstream 401 triggers at most one forced token refresh/exchange retry. */
async function withToken<T>(
	get: (force: boolean) => Promise<string>,
	fn: (token: string) => Promise<T>
): Promise<T> {
	let token: string;
	try {
		token = await get(false);
	} catch (error) {
		throw credentialToWidget(error);
	}
	try {
		return await fn(token);
	} catch (error) {
		if (!(error instanceof WidgetError) || error.code !== 'UPSTREAM_UNAUTHORIZED') throw error;
		try {
			token = await get(true);
		} catch (inner) {
			throw credentialToWidget(inner);
		}
		return fn(token);
	}
}

function credentialToWidget(error: unknown): WidgetError {
	if (error instanceof WidgetError) return error;
	if (error instanceof CredentialError) {
		return error.code === 'NOT_CONFIGURED'
			? new WidgetError('UPSTREAM_UNAVAILABLE', 'token target not configured')
			: new WidgetError('UPSTREAM_UNAUTHORIZED', error.code);
	}
	return new WidgetError('UPSTREAM_UNAVAILABLE');
}

function nextcloudToken(ctx: ServiceContext) {
	const { nextcloud } = getConfig();
	return (force: boolean) =>
		getDownstreamToken(ctx.db, ctx.sessionId, nextcloud.tokenTarget, { force });
}

async function cachedOption<T>(key: string, load: () => Promise<T>): Promise<T> {
	const hit = optionsCache.get(key);
	if (hit && hit.freshUntil > Date.now()) return hit.value as T;
	const value = await load();
	optionsCache.set(key, value, OPTIONS_FRESH_MS);
	return value;
}

async function collections(
	ctx: ServiceContext,
	kind: 'calendar' | 'addressbook',
	token: string
): Promise<Collection[]> {
	const base = getConfig().nextcloud.internalUrl;
	return cachedOption(`u:${ctx.userId}:dav:${kind}`, async () => {
		const dav: DavContext = { baseUrl: base, token, userId: ctx.userId };
		const homes = await discoverHomes(dav);
		const home = kind === 'calendar' ? homes.calendarHome : homes.addressBookHome;
		if (!home) return [];
		return listCollections(dav, home, kind);
	});
}

function select<T extends { id: string }>(
	all: T[],
	selection: 'all' | string[]
): { chosen: T[]; invalid: string[] } {
	if (selection === 'all') return { chosen: all, invalid: [] };
	const matches = selection.map((id) => ({ id, item: matchCollection(all, id) }));
	return {
		chosen: [...new Set(matches.map((m) => m.item))].filter((c): c is T => !!c),
		invalid: matches.filter((m) => !m.item).map((m) => m.id)
	};
}

// --- adapters -------------------------------------------------------------------

async function calendarData(
	ctx: ServiceContext,
	s: WidgetSettings<'nextcloud-calendar'>
): Promise<Payload> {
	const { nextcloud } = getConfig();
	const now = ctx.now ?? Date.now();
	return withToken(nextcloudToken(ctx), async (token) => {
		const { chosen, invalid } = select(await collections(ctx, 'calendar', token), s.calendars);
		if (s.calendars !== 'all' && chosen.length === 0)
			throw new WidgetError('NOT_CONFIGURED', 'selected calendars gone');
		const end = now + s.lookaheadDays * 86400_000;
		const dav: DavContext = { baseUrl: nextcloud.internalUrl, token, userId: ctx.userId };
		const perCalendar = await mapLimit(chosen, 4, async (calendar) => {
			const objects = await calendarObjects(dav, calendar.id, now, end);
			return objects.flatMap((ics) =>
				expandIcs(ics, now, end, ctx.timezone).map((o) => ({ o, calendar }))
			);
		});
		const merged = perCalendar.flat();
		const sorted = sortOccurrences(merged.map((m) => m.o));
		const byOccurrence = new Map(merged.map((m) => [m.o, m.calendar]));
		const items: CalendarEvent[] = sorted.slice(0, s.count).map((o) => {
			const calendar = byOccurrence.get(o)!;
			const day = o.startDate ?? localDate(o.startMs, ctx.timezone);
			return {
				id: `${calendar.id}|${o.uid}|${o.startMs}`,
				title: o.title,
				start: o.allDay ? o.startDate! : new Date(o.startMs).toISOString(),
				end: o.allDay ? o.endDate : new Date(o.endMs).toISOString(),
				allDay: o.allDay,
				inProgress: o.startMs <= now && o.endMs > now,
				calendar: { id: calendar.id, name: calendar.name, color: calendar.color },
				location: s.showLocation ? o.location : null,
				description: s.showDescription ? o.description : null,
				url: `${nextcloud.publicUrl}/apps/calendar/timeGridDay/${day}`
			};
		});
		return { data: { items, invalidSelections: invalid }, sourceFetchedAt: null };
	});
}

async function birthdaysData(
	ctx: ServiceContext,
	s: WidgetSettings<'nextcloud-birthdays'>
): Promise<Payload> {
	const { nextcloud } = getConfig();
	const today = localDate(ctx.now ?? Date.now(), ctx.timezone);
	return withToken(nextcloudToken(ctx), async (token) => {
		const { chosen, invalid } = select(
			await collections(ctx, 'addressbook', token),
			s.addressBooks
		);
		if (s.addressBooks !== 'all' && chosen.length === 0)
			throw new WidgetError('NOT_CONFIGURED', 'selected address books gone');
		const dav: DavContext = { baseUrl: nextcloud.internalUrl, token, userId: ctx.userId };
		const cards = await mapLimit(chosen, 3, async (book) =>
			(await birthdayCards(dav, book.id)).map((card) => ({ card, book }))
		);
		const seen = new Set<string>();
		const items = cards
			.flat()
			.map(({ card, book }) => ({ contact: parseVCard(card), book }))
			.filter(
				(
					entry
				): entry is { contact: NonNullable<ReturnType<typeof parseVCard>>; book: Collection } =>
					!!entry.contact
			)
			.filter(({ contact }) => {
				const key =
					contact.uid ?? `${contact.name}|${contact.birthday.month}-${contact.birthday.day}`;
				if (seen.has(key)) return false;
				seen.add(key);
				return true;
			})
			.map(({ contact, book }) => {
				const next = nextOccurrence(contact.birthday, today);
				return {
					id: contact.uid ?? `${book.id}|${contact.name}`,
					name: contact.name,
					date: next.date,
					daysUntil: next.daysUntil,
					turning: s.showAge ? next.turning : null,
					addressBook: book.name,
					url: `${nextcloud.publicUrl}/apps/contacts`
				};
			})
			.filter((b) => b.daysUntil <= s.lookaheadDays)
			.sort((a, b) => a.daysUntil - b.daysUntil || a.name.localeCompare(b.name, 'de'))
			.slice(0, s.count);
		return { data: { items, invalidSelections: invalid }, sourceFetchedAt: null };
	});
}

async function mailData(
	ctx: ServiceContext,
	s: WidgetSettings<'nextcloud-mail'>
): Promise<Payload> {
	const { nextcloud } = getConfig();
	return withToken(nextcloudToken(ctx), async (token) => {
		const ocs = { baseUrl: nextcloud.internalUrl, token, userId: ctx.userId };
		const accounts = await cachedOption(`u:${ctx.userId}:mail:accounts`, () => listAccounts(ocs));
		if (accounts.length === 0)
			return { data: { items: [], invalidSelections: [] }, sourceFetchedAt: null };
		const accountSel = select(
			accounts.map((a) => ({ ...a, id: String(a.id) })),
			s.accounts
		);
		if (s.accounts !== 'all' && accountSel.chosen.length === 0)
			throw new WidgetError('NOT_CONFIGURED', 'accounts gone');
		const boxes = (
			await mapLimit(accountSel.chosen, 3, (a) =>
				cachedOption(`u:${ctx.userId}:mail:boxes:${a.id}`, () => listMailboxes(ocs, Number(a.id)))
			)
		).flat();
		let chosenBoxes: Mailbox[];
		let invalidBoxes: string[] = [];
		if (s.mailboxes === 'all') {
			chosenBoxes = boxes.filter((b) => b.inbox);
		} else {
			const byKey = new Map(boxes.map((b) => [`${b.accountId}:${b.id}`, b]));
			chosenBoxes = s.mailboxes.map((k) => byKey.get(k)).filter((b): b is Mailbox => !!b);
			invalidBoxes = s.mailboxes.filter((k) => !byKey.has(k));
			if (chosenBoxes.length === 0) throw new WidgetError('NOT_CONFIGURED', 'mailboxes gone');
		}
		const accountNames = new Map(accounts.map((a) => [a.id, a.name]));
		const labels = new Map(
			chosenBoxes.map((b) => [
				b.id,
				{ mailbox: b.name, account: accountNames.get(b.accountId) ?? '' }
			])
		);
		const perBox = Math.min(50, s.unreadOnly ? s.count * 3 : s.count);
		const envelopes = await mapLimit(chosenBoxes, 3, (b) => listMessages(ocs, b.id, perBox));
		const items = mergeEnvelopes(
			envelopes,
			{ limit: s.count, unreadOnly: s.unreadOnly },
			labels,
			nextcloud.publicUrl
		);
		return {
			data: { items, invalidSelections: [...accountSel.invalid, ...invalidBoxes] },
			sourceFetchedAt: null
		};
	});
}

async function pollsData(
	ctx: ServiceContext,
	s: WidgetSettings<'nextcloud-polls'>
): Promise<Payload> {
	const { nextcloud } = getConfig();
	return withToken(nextcloudToken(ctx), async (token) => {
		const ocs = { baseUrl: nextcloud.internalUrl, token, userId: ctx.userId };
		// Newer Polls versions serve the API via OCS; older ones only under index.php.
		const raw = await ocsGet(ocs, '/ocs/v2.php/apps/polls/api/v1.0/polls').catch((error) => {
			if (error instanceof WidgetError && error.code === 'UPSTREAM_UNSUPPORTED')
				return ocsGet(ocs, '/index.php/apps/polls/api/v1.0/polls');
			throw error;
		});
		const items = unansweredPolls(
			normalizePolls(raw, ctx.now ?? Date.now()),
			s.sort,
			s.count,
			nextcloud.publicUrl
		);
		return { data: { items }, sourceFetchedAt: null };
	});
}

async function issuesData(
	ctx: ServiceContext,
	s: WidgetSettings<'meldesystem-issues'>
): Promise<Payload> {
	const { meldesystem } = getConfig();
	const items = await withToken(
		(force) => getDownstreamToken(ctx.db, ctx.sessionId, meldesystem.tokenTarget, { force }),
		(token) => fetchIssues(token, s)
	);
	return { data: { items }, sourceFetchedAt: null };
}

async function load(
	ctx: ServiceContext,
	type: WidgetType,
	settings: Record<string, unknown>
): Promise<Payload> {
	switch (type) {
		case 'nextcloud-calendar':
			return calendarData(ctx, settings as WidgetSettings<'nextcloud-calendar'>);
		case 'nextcloud-birthdays':
			return birthdaysData(ctx, settings as WidgetSettings<'nextcloud-birthdays'>);
		case 'nextcloud-mail':
			return mailData(ctx, settings as WidgetSettings<'nextcloud-mail'>);
		case 'nextcloud-polls':
			return pollsData(ctx, settings as WidgetSettings<'nextcloud-polls'>);
		case 'meldesystem-issues':
			return issuesData(ctx, settings as WidgetSettings<'meldesystem-issues'>);
		case 'bot-decisions': {
			const r = await fetchDecisions(settings as WidgetSettings<'bot-decisions'>);
			return { data: { items: r.items }, sourceFetchedAt: r.sourceFetchedAt };
		}
		case 'bot-protocols': {
			const r = await fetchProtocols(settings as WidgetSettings<'bot-protocols'>);
			return { data: { items: r.items }, sourceFetchedAt: r.sourceFetchedAt };
		}
		case 'matrix-messages': {
			const items = await fetchMessages(
				settings as WidgetSettings<'matrix-messages'>,
				await matrixRooms()
			);
			return { data: { items }, sourceFetchedAt: null };
		}
	}
}

const matrixRooms = () => cachedOption('shared:matrix:rooms', fetchRooms);

export function sourceUrl(type: string, settings: Record<string, unknown> = {}): string {
	const config = getConfig();
	switch (type) {
		case 'nextcloud-calendar':
			return `${config.nextcloud.publicUrl}/apps/calendar`;
		case 'nextcloud-birthdays':
			return `${config.nextcloud.publicUrl}/apps/contacts`;
		case 'nextcloud-mail':
			return `${config.nextcloud.publicUrl}/apps/mail`;
		case 'nextcloud-polls':
			return `${config.nextcloud.publicUrl}/apps/polls`;
		case 'meldesystem-issues':
			return config.meldesystem.publicUrl;
		case 'bot-decisions':
			return `${config.bot.publicUrl}/logbook`;
		case 'bot-protocols':
			return `${config.bot.publicUrl}/protocols`;
		case 'matrix-messages':
			return typeof settings.room === 'string' ? roomUrl(settings.room) : config.matrix.publicUrl;
		default:
			return config.origin;
	}
}

function cacheKey(
	ctx: ServiceContext,
	type: WidgetType,
	settings: Record<string, unknown>
): string {
	const relevant = { ...settings, refreshSeconds: undefined };
	const scope = SHARED_SOURCES.has(WIDGETS[type].source) ? 'shared' : `u:${ctx.userId}`;
	return `${scope}:${type}:${ctx.timezone}:${stableKey(relevant)}`;
}

function isEmpty(data: WidgetDataMap[WidgetType]): boolean {
	return !data.items.length;
}

export async function getWidgetData(
	ctx: ServiceContext,
	widget: { type: string; settingsJson: string },
	options: { force?: boolean } = {}
): Promise<WidgetDataResponse> {
	const now = ctx.now ?? Date.now();
	const base = { fetchedAt: new Date(now).toISOString(), sourceUrl: sourceUrl(widget.type) };
	if (!isWidgetType(widget.type)) {
		return {
			...base,
			status: 'unsupported',
			data: null,
			sourceFetchedAt: null,
			stale: false,
			error: { code: 'UNKNOWN_WIDGET', message: 'Unbekannter Widget-Typ.', retryable: false }
		};
	}
	const type = widget.type;
	let settings: Record<string, unknown>;
	try {
		settings = normalizeSettings(type, JSON.parse(widget.settingsJson));
	} catch {
		return {
			...base,
			status: 'not_configured',
			data: null,
			sourceFetchedAt: null,
			stale: false,
			error: {
				code: 'NOT_CONFIGURED',
				message: 'Bitte das Widget neu einrichten.',
				retryable: false
			}
		};
	}
	base.sourceUrl = sourceUrl(type, settings);
	const key = cacheKey(ctx, type, settings);
	const cached = dataCache.get(key, now);
	const forceAllowed = options.force && (!cached || now - cached.storedAt > FORCE_MIN_INTERVAL_MS);
	if (cached && cached.freshUntil > now && !forceAllowed) {
		return {
			...base,
			fetchedAt: new Date(cached.storedAt).toISOString(),
			status: isEmpty(cached.value.data) ? 'empty' : 'ready',
			data: cached.value.data,
			sourceFetchedAt: cached.value.sourceFetchedAt,
			stale: false,
			error: null
		};
	}
	const started = Date.now();
	try {
		const payload = await load(ctx, type, settings);
		dataCache.set(key, payload, FRESH_MS[type], FRESH_MS[type] * 30, now);
		recordWidgetFetch(WIDGETS[type].source, 'ok', Date.now() - started);
		log.info('widget.fetch', {
			requestId: ctx.requestId,
			source: WIDGETS[type].source,
			type,
			ok: true,
			ms: Date.now() - started
		});
		return {
			...base,
			status: isEmpty(payload.data) ? 'empty' : 'ready',
			data: payload.data,
			sourceFetchedAt: payload.sourceFetchedAt,
			stale: false,
			error: null
		};
	} catch (raw) {
		const error =
			raw instanceof WidgetError
				? raw
				: new WidgetError('UPSTREAM_UNAVAILABLE', (raw as Error)?.name);
		log.warn('widget.fetch', {
			requestId: ctx.requestId,
			source: WIDGETS[type].source,
			type,
			ok: false,
			errorCode: error.code,
			upstreamStatus: error.upstreamStatus,
			detail: error.detail,
			ms: Date.now() - started
		});
		recordWidgetFetch(WIDGETS[type].source, error.code, Date.now() - started);
		const errorBody = {
			code: error.code,
			message: error.message,
			retryable: error.retryable,
			requestId: ctx.requestId
		};
		if (ACCESS_LOST.has(error.code)) dataCache.delete(key);
		// Serve stale data for transient failures only — never after an authorization failure.
		if (cached && error.retryable) {
			return {
				...base,
				fetchedAt: new Date(cached.storedAt).toISOString(),
				status: isEmpty(cached.value.data) ? 'empty' : 'ready',
				data: cached.value.data,
				sourceFetchedAt: cached.value.sourceFetchedAt,
				stale: true,
				error: errorBody
			};
		}
		return {
			...base,
			status: error.status,
			data: null,
			sourceFetchedAt: null,
			stale: false,
			error: errorBody
		};
	}
}

export interface OptionItem {
	id: string;
	name: string;
	color?: string | null;
	group?: string;
}

export const OPTIONS_FOR: Record<WidgetType, OptionsKind[]> = {
	'nextcloud-calendar': ['calendars'],
	'nextcloud-birthdays': ['addressbooks'],
	'nextcloud-mail': ['accounts', 'mailboxes'],
	'nextcloud-polls': [],
	'meldesystem-issues': [],
	'bot-decisions': ['groups'],
	'bot-protocols': ['groups'],
	'matrix-messages': ['rooms']
};

export async function getWidgetOptions(
	ctx: ServiceContext,
	type: WidgetType,
	kind: OptionsKind
): Promise<OptionItem[]> {
	if (!OPTIONS_FOR[type].includes(kind))
		throw new WidgetError('NOT_CONFIGURED', 'kind not valid for widget');
	if (kind === 'groups') return cachedOption('shared:bot:groups', fetchGroups);
	if (kind === 'rooms')
		return (await matrixRooms())
			.filter((room) => !room.encrypted)
			.map(({ id, name }) => ({ id, name }));
	const { nextcloud } = getConfig();
	return withToken(nextcloudToken(ctx), async (token) => {
		if (kind === 'calendars')
			return (await collections(ctx, 'calendar', token)).map((c) => ({
				id: c.id,
				name: c.name,
				color: c.color
			}));
		if (kind === 'addressbooks')
			return (await collections(ctx, 'addressbook', token)).map((c) => ({
				id: c.id,
				name: c.name
			}));
		const ocs = { baseUrl: nextcloud.internalUrl, token, userId: ctx.userId };
		const accounts = await cachedOption(`u:${ctx.userId}:mail:accounts`, () => listAccounts(ocs));
		if (kind === 'accounts') return accounts.map((a) => ({ id: String(a.id), name: a.name }));
		const boxes = await mapLimit(accounts, 3, async (a) =>
			(
				await cachedOption(`u:${ctx.userId}:mail:boxes:${a.id}`, () => listMailboxes(ocs, a.id))
			).map((b) => ({
				id: `${a.id}:${b.id}`,
				name: b.name,
				group: a.name
			}))
		);
		return boxes.flat();
	});
}
