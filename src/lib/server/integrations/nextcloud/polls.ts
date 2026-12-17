/**
 * Nextcloud Polls: open, non-archived polls the user can vote in and has not
 * voted in yet. If the installed API lacks the current-user vote fields the
 * widget reports `unsupported` instead of guessing.
 */
import type { PollItem } from '#lib/widgets/meta.ts';
import { WidgetError } from '../../widgets/errors';

type Raw = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});

export interface NormalizedPoll {
	id: number;
	title: string;
	owner: string | null;
	createdMs: number | null;
	expireMs: number | null;
	archived: boolean;
	expired: boolean;
	canVote: boolean;
	votes: number;
}

function voteCount(status: Raw): number | null {
	const direct = num(status.countVotes) ?? num(status.votes);
	if (direct !== null) return direct;
	const parts = [status.yesVotes, status.noVotes, status.maybeVotes].map(num);
	return parts.every((p) => p !== null) ? (parts as number[]).reduce((a, b) => a + b, 0) : null;
}

export function normalizePolls(data: unknown, now: number): NormalizedPoll[] {
	const list = Array.isArray(data) ? data : (obj(data).polls as unknown);
	if (!Array.isArray(list)) throw new WidgetError('UPSTREAM_UNSUPPORTED', 'polls shape');
	return list.map((raw) => {
		const p = obj(raw);
		const id = num(p.id);
		const status = obj(p.status);
		const current = obj(p.currentUserStatus);
		const permissions = obj(p.permissions);
		const config = obj(p.configuration);
		const votes = voteCount(current);
		if (id === null || votes === null) throw new WidgetError('UPSTREAM_UNSUPPORTED', 'poll fields');
		const expireSec = num(config.expire) ?? num(p.expire);
		const createdSec = num(status.created) ?? num(p.created);
		const archived =
			status.isArchived === true ||
			(num(status.deletionDate) ?? num(p.deleted) ?? 0) > 0 ||
			p.archived === true;
		const expired =
			status.isExpired === true || (!!expireSec && expireSec > 0 && expireSec * 1000 <= now);
		const owner = obj(p.owner);
		return {
			id,
			title: String(config.title ?? p.title ?? '').slice(0, 200) || '(ohne Titel)',
			owner: typeof owner.displayName === 'string' ? owner.displayName : null,
			createdMs: createdSec ? createdSec * 1000 : null,
			expireMs: expireSec && expireSec > 0 ? expireSec * 1000 : null,
			archived,
			expired,
			canVote: permissions.vote !== false && current.isLocked !== true,
			votes
		};
	});
}

export function unansweredPolls(
	polls: NormalizedPoll[],
	sort: 'newest' | 'closing',
	limit: number,
	publicUrl: string
): PollItem[] {
	return polls
		.filter((p) => !p.archived && !p.expired && p.canVote && p.votes === 0)
		.sort((a, b) =>
			sort === 'closing'
				? (a.expireMs ?? Infinity) - (b.expireMs ?? Infinity) || b.id - a.id
				: (b.createdMs ?? 0) - (a.createdMs ?? 0) || b.id - a.id
		)
		.slice(0, limit)
		.map((p) => ({
			id: p.id,
			title: p.title,
			owner: p.owner,
			created: p.createdMs ? new Date(p.createdMs).toISOString() : null,
			expire: p.expireMs ? new Date(p.expireMs).toISOString() : null,
			url: `${publicUrl}/apps/polls/vote/${p.id}`
		}));
}
