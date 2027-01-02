/**
 * fetch wrapper for upstream calls: explicit timeout, bounded concurrency per
 * host, and HTTP errors mapped to WidgetError. URLs are built from validated
 * server configuration only.
 */
import { getConfig } from '../config';
import { WidgetError } from '../widgets/errors';

const MAX_PER_HOST = 6;
const active = new Map<string, number>();
const queues = new Map<string, (() => void)[]>();

async function acquire(host: string): Promise<() => void> {
	const count = active.get(host) ?? 0;
	if (count >= MAX_PER_HOST) {
		await new Promise<void>((resolve) => {
			const queue = queues.get(host) ?? [];
			queue.push(resolve);
			queues.set(host, queue);
		});
	}
	active.set(host, (active.get(host) ?? 0) + 1);
	return () => {
		active.set(host, (active.get(host) ?? 1) - 1);
		queues.get(host)?.shift()?.();
	};
}

export interface UpstreamRequest {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
	timeoutMs?: number;
	/** Sees the headers of every response, including those that end in an error. */
	onResponse?: (response: Response) => void;
}

export type Fetcher = typeof fetch;
let fetcher: Fetcher = (...args) => fetch(...args);

export function setFetcherForTests(f: Fetcher | undefined): void {
	fetcher = f ?? ((...args) => fetch(...args));
}

/** Performs the request; non-2xx statuses throw WidgetError (401/403 → unauthorized, 404/405/501 → unsupported). */
export async function upstream(req: UpstreamRequest): Promise<Response> {
	const url = new URL(req.url);
	if (url.protocol !== 'https:' && url.protocol !== 'http:')
		throw new WidgetError('NOT_CONFIGURED', 'bad scheme');
	const release = await acquire(url.host);
	try {
		const response = await fetcher(url, {
			method: req.method ?? 'GET',
			headers: req.headers,
			body: req.body,
			redirect: 'manual',
			signal: AbortSignal.timeout(req.timeoutMs ?? getConfig().upstreamTimeoutMs)
		});
		req.onResponse?.(response);
		if (response.ok || response.status === 207) return response;
		await response.body?.cancel().catch(() => undefined);
		if (response.status === 401 || response.status === 403)
			throw new WidgetError('UPSTREAM_UNAUTHORIZED', '', response.status);
		if (response.status === 404 || response.status === 405 || response.status === 501) {
			throw new WidgetError('UPSTREAM_UNSUPPORTED', '', response.status);
		}
		if (response.status === 503 && url.pathname.includes('/api/v1/')) {
			// Bot/Melde answer 503 when their dashboard API is not configured.
			throw new WidgetError('UPSTREAM_UNAVAILABLE', 'not configured upstream', 503);
		}
		throw new WidgetError('UPSTREAM_UNAVAILABLE', '', response.status);
	} catch (error) {
		if (error instanceof WidgetError) throw error;
		if (
			error instanceof DOMException &&
			(error.name === 'TimeoutError' || error.name === 'AbortError')
		) {
			throw new WidgetError('UPSTREAM_TIMEOUT');
		}
		throw new WidgetError('UPSTREAM_UNAVAILABLE', (error as Error).name);
	} finally {
		release();
	}
}

export async function upstreamJson<T = unknown>(req: UpstreamRequest): Promise<T> {
	const response = await upstream({
		...req,
		headers: { accept: 'application/json', ...req.headers }
	});
	try {
		return (await response.json()) as T;
	} catch {
		throw new WidgetError('UPSTREAM_INVALID_RESPONSE');
	}
}

/** Only https links (or the configured public origins) may reach the browser. */
export function safeLink(value: unknown, fallback: string): string {
	if (typeof value !== 'string') return fallback;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' ? url.href : fallback;
	} catch {
		return fallback;
	}
}
