/**
 * Keeps one Nextcloud session per dashboard user. Nextcloud's user_oidc logs
 * every bearer request without a session cookie in from scratch and lists each
 * of those logins as its own device under "Devices & sessions". Sending the
 * session cookies back reuses the first login, so there is a single entry.
 *
 * Cookies are kept in memory only and always sent next to a valid bearer token,
 * which Nextcloud falls back to once the session has ended.
 */
import { WidgetError } from '../../widgets/errors';
import type { UpstreamRequest } from '../http';

/** Name of the entry in Nextcloud's device list. */
const USER_AGENT = 'Treibhaus Dashboard';
/**
 * Remember-me cookies are left out: without them Nextcloud removes the device
 * entry of a session that expired from inactivity before it logs in again.
 */
const IGNORED_COOKIES = new Set(['nc_username', 'nc_token', 'nc_session_id']);
/** After this long the session may have expired, so one request goes ahead alone. */
const IDLE_MS = 5 * 60_000;
const MAX_SESSIONS = 2000;

interface NextcloudSession {
	cookies: Map<string, string>;
	lastUsed: number;
}

const sessions = new Map<string, NextcloudSession>();
const opening = new Map<string, Promise<unknown>>();

export function clearNextcloudSessionsForTests(): void {
	sessions.clear();
	opening.clear();
}

function storeCookies(session: NextcloudSession, response: Response): void {
	for (const header of response.headers.getSetCookie()) {
		const [pair = '', ...attributes] = header.split(';').map((part) => part.trim());
		const separator = pair.indexOf('=');
		if (separator < 1) continue;
		const name = pair.slice(0, separator);
		const value = pair.slice(separator + 1);
		if (IGNORED_COOKIES.has(name)) continue;
		const expired = attributes.some((attribute) => {
			const [key = '', setting = ''] = attribute.split('=');
			if (/^max-age$/i.test(key)) return Number(setting) <= 0;
			return /^expires$/i.test(key) && Date.parse(setting) <= Date.now();
		});
		if (expired || value === '') session.cookies.delete(name);
		else session.cookies.set(name, value);
	}
}

/** Runs `send` with the request extended by the bearer token and the user's Nextcloud session. */
export async function withNextcloudSession<T>(
	ctx: { userId: string; token: string },
	req: UpstreamRequest,
	send: (req: UpstreamRequest) => Promise<T>
): Promise<T> {
	const { userId } = ctx;

	const run = async (): Promise<T> => {
		const session = sessions.get(userId) ?? { cookies: new Map<string, string>(), lastUsed: 0 };
		sessions.delete(userId); // refresh LRU position
		sessions.set(userId, session);
		if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value!);
		const cookie = [...session.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
		try {
			return await send({
				...req,
				headers: {
					...req.headers,
					authorization: `Bearer ${ctx.token}`,
					'user-agent': USER_AGENT,
					// Exempts cookie requests, DAV included, from Nextcloud's browser CSRF checks.
					'OCS-APIRequest': 'true',
					...(cookie ? { cookie } : {})
				},
				onResponse: (response) => {
					session.lastUsed = Date.now();
					storeCookies(session, response);
				}
			});
		} catch (error) {
			// Never let a broken session outlive the retry with a fresh token.
			if (
				error instanceof WidgetError &&
				(error.upstreamStatus === 401 || error.upstreamStatus === 412) &&
				sessions.get(userId) === session
			)
				sessions.delete(userId);
			throw error;
		}
	};

	const isOpen = () => {
		const session = sessions.get(userId);
		return !!session?.cookies.size && Date.now() - session.lastUsed < IDLE_MS;
	};
	if (isOpen()) return run();
	// Widgets load in parallel: let the first request log in, the others reuse its session.
	const pending = opening.get(userId);
	if (pending) {
		await pending;
		return run();
	}
	const first = run();
	const settled = first.then(
		() => undefined,
		() => undefined
	);
	opening.set(userId, settled);
	try {
		return await first;
	} finally {
		opening.delete(userId);
	}
}
