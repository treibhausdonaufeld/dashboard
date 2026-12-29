/**
 * Nextcloud Mail via its read-only OCS routes (envelopes only, never bodies).
 * The normalizers are tolerant of field-name differences between Mail app
 * versions but fail as `unsupported` when required fields are missing.
 */
import type { MailItem } from '#lib/widgets/meta.ts';
import { WidgetError } from '../../widgets/errors';
import { ocsGet, type OcsContext } from './ocs';

export interface MailAccount {
	id: number;
	name: string;
}
export interface Mailbox {
	id: number;
	accountId: number;
	name: string;
	inbox: boolean;
}
export interface Envelope {
	id: number;
	mailboxId: number;
	subject: string;
	from: string;
	dateMs: number;
	unread: boolean;
}

const num = (v: unknown) =>
	typeof v === 'number' && Number.isFinite(v)
		? v
		: typeof v === 'string' && /^\d+$/.test(v)
			? Number(v)
			: null;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function normalizeAccounts(data: unknown): MailAccount[] {
	const list = Array.isArray(data) ? data : (data as { accounts?: unknown })?.accounts;
	if (!Array.isArray(list)) throw new WidgetError('UPSTREAM_UNSUPPORTED', 'accounts shape');
	return list
		.map((raw) => {
			const a = raw as Record<string, unknown>;
			const id = num(a.id ?? a.accountId);
			if (id === null) return null;
			return { id, name: str(a.emailAddress) || str(a.email) || str(a.name) || `Konto ${id}` };
		})
		.filter((a): a is MailAccount => a !== null);
}

export function normalizeMailboxes(data: unknown, accountId: number): Mailbox[] {
	const list = Array.isArray(data) ? data : (data as { mailboxes?: unknown })?.mailboxes;
	if (!Array.isArray(list)) throw new WidgetError('UPSTREAM_UNSUPPORTED', 'mailboxes shape');
	return list
		.map((raw) => {
			const m = raw as Record<string, unknown>;
			const id = num(m.databaseId ?? m.id);
			if (id === null) return null;
			const name = str(m.displayName) || str(m.name) || `Ordner ${id}`;
			const special = Array.isArray(m.specialUse) ? m.specialUse.map(String) : [];
			const inbox = special.includes('inbox') || str(m.name).toUpperCase() === 'INBOX';
			return { id, accountId, name, inbox };
		})
		.filter((m): m is Mailbox => m !== null);
}

export function normalizeEnvelopes(data: unknown, mailboxId: number): Envelope[] {
	const list = Array.isArray(data) ? data : (data as { messages?: unknown })?.messages;
	if (!Array.isArray(list)) throw new WidgetError('UPSTREAM_UNSUPPORTED', 'messages shape');
	return list
		.map((raw) => {
			const e = raw as Record<string, unknown>;
			const id = num(e.databaseId ?? e.id);
			const dateSec = num(e.dateInt ?? e.sentAt ?? e.date);
			if (id === null || dateSec === null) return null;
			const fromList = Array.isArray(e.from) ? (e.from as Record<string, unknown>[]) : [];
			const first = fromList[0] ?? {};
			const flags = (e.flags as Record<string, unknown> | undefined) ?? {};
			return {
				id,
				mailboxId,
				subject: (str(e.subject) || '(kein Betreff)').slice(0, 200),
				from: (str(first.label) || str(first.email) || 'Unbekannt').slice(0, 120),
				dateMs: dateSec * 1000,
				unread: flags.seen === false || flags.unseen === true
			};
		})
		.filter((e): e is Envelope => e !== null);
}

export async function listAccounts(ctx: OcsContext): Promise<MailAccount[]> {
	return normalizeAccounts(await ocsGet(ctx, '/ocs/v2.php/apps/mail/account/list'));
}

export async function listMailboxes(ctx: OcsContext, accountId: number): Promise<Mailbox[]> {
	return normalizeMailboxes(
		await ocsGet(ctx, '/ocs/v2.php/apps/mail/ocs/mailboxes', { accountId }),
		accountId
	);
}

export async function listMessages(
	ctx: OcsContext,
	mailboxId: number,
	limit: number
): Promise<Envelope[]> {
	return normalizeEnvelopes(
		await ocsGet(ctx, `/ocs/v2.php/apps/mail/ocs/mailboxes/${mailboxId}/messages`, {
			limit,
			view: 'singleton'
		}),
		mailboxId
	);
}

/** Merge by date desc across mailboxes, then apply the overall limit. */
export function mergeEnvelopes(
	groups: Envelope[][],
	options: { limit: number; unreadOnly: boolean },
	labels: Map<number, { mailbox: string; account: string }>,
	publicUrl: string
): MailItem[] {
	return groups
		.flat()
		.filter((e) => !options.unreadOnly || e.unread)
		.sort((a, b) => b.dateMs - a.dateMs || b.id - a.id)
		.slice(0, options.limit)
		.map((e) => ({
			id: `${e.mailboxId}:${e.id}`,
			from: e.from,
			subject: e.subject,
			date: new Date(e.dateMs).toISOString(),
			unread: e.unread,
			mailbox: labels.get(e.mailboxId)?.mailbox ?? '',
			account: labels.get(e.mailboxId)?.account ?? '',
			url: `${publicUrl}/apps/mail/box/${e.mailboxId}/thread/${e.id}`
		}));
}
