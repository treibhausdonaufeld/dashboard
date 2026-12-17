/**
 * nextcloud-bot read-only dashboard API (bearer service token). Community
 * data, so responses may be cached across users.
 */
import { z } from 'zod';
import type { DecisionItem, ProtocolItem } from '#lib/widgets/meta.ts';
import { getConfig } from '../../config';
import { WidgetError } from '../../widgets/errors';
import { safeLink, upstreamJson } from '../http';

const decisionSchema = z.object({
	id: z.number().int(),
	title: z.string(),
	text: z.string(),
	date: z.string().nullable(),
	group_name: z.string(),
	valid_until: z.string().nullable(),
	url: z.string()
});
export const decisionsResponse = z.object({
	generated_at: z.string(),
	source_synced_at: z.string().nullable(),
	decisions: z.array(decisionSchema.passthrough())
});
const protocolSchema = z.object({
	page_id: z.number().int(),
	title: z.string(),
	date: z.string().nullable(),
	time: z.string(),
	group: z.string(),
	preview: z.string(),
	attendee_count: z.number().int(),
	decision_count: z.number().int(),
	url: z.string()
});
export const protocolsResponse = z.object({
	generated_at: z.string(),
	source_synced_at: z.string().nullable(),
	protocols: z.array(protocolSchema.passthrough())
});
const groupsResponse = z.object({ groups: z.array(z.object({ name: z.string() }).passthrough()) });

function botUrl(path: string, params: Record<string, string | number | boolean>): string {
	const { bot } = getConfig();
	if (!bot.apiToken) throw new WidgetError('NOT_CONFIGURED', 'BOT_API_TOKEN missing');
	const url = new URL(path, bot.internalUrl + '/');
	for (const [k, v] of Object.entries(params))
		if (v !== '' && v !== undefined) url.searchParams.set(k, String(v));
	return url.href;
}

function link(value: string): string {
	const { bot } = getConfig();
	if (value.startsWith('/')) return bot.publicUrl + value;
	return safeLink(value, bot.publicUrl);
}

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
	const result = schema.safeParse(body);
	if (!result.success) throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'bot schema');
	return result.data;
}

export async function fetchDecisions(settings: {
	count: number;
	group: string;
	activeOnly: boolean;
}) {
	const body = await upstreamJson({
		url: botUrl('api/v1/decisions', {
			limit: settings.count,
			group: settings.group,
			active_only: settings.activeOnly
		}),
		headers: { authorization: `Bearer ${getConfig().bot.apiToken}` }
	});
	const data = parse(decisionsResponse, body);
	const items: DecisionItem[] = data.decisions.map((d) => ({
		id: d.id,
		title: d.title,
		text: d.text,
		date: d.date,
		group: d.group_name,
		validUntil: d.valid_until,
		url: link(d.url)
	}));
	return { items, sourceFetchedAt: data.source_synced_at };
}

export async function fetchProtocols(settings: {
	count: number;
	group: string;
	includeFuture: boolean;
}) {
	const body = await upstreamJson({
		url: botUrl('api/v1/protocols', {
			limit: settings.count,
			group: settings.group,
			include_future: settings.includeFuture
		}),
		headers: { authorization: `Bearer ${getConfig().bot.apiToken}` }
	});
	const data = parse(protocolsResponse, body);
	const items: ProtocolItem[] = data.protocols.map((p) => ({
		id: p.page_id,
		title: p.title || p.date || 'Protokoll',
		date: p.date,
		time: p.time,
		group: p.group,
		preview: p.preview,
		attendeeCount: p.attendee_count,
		decisionCount: p.decision_count,
		url: link(p.url)
	}));
	return { items, sourceFetchedAt: data.source_synced_at };
}

export async function fetchGroups(): Promise<{ id: string; name: string }[]> {
	const body = await upstreamJson({
		url: botUrl('api/v1/groups', {}),
		headers: { authorization: `Bearer ${getConfig().bot.apiToken}` }
	});
	return parse(groupsResponse, body)
		.groups.map((g) => ({ id: g.name, name: g.name }))
		.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
