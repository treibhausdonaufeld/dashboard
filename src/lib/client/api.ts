/** Browser API client: same-origin JSON with the per-session CSRF header. */
let csrfToken = '';

export function setCsrfToken(token: string): void {
	csrfToken = token;
}

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly body: Record<string, unknown> = {}
	) {
		super(message);
	}
}

export async function api<T>(
	path: string,
	init: { method?: string; body?: unknown; signal?: AbortSignal } = {}
): Promise<T> {
	const method = init.method ?? 'GET';
	const headers: Record<string, string> = { accept: 'application/json' };
	if (method !== 'GET') {
		headers['x-csrf-token'] = csrfToken;
		headers['content-type'] = 'application/json';
	}
	const response = await fetch(path, {
		method,
		headers,
		body: init.body !== undefined ? JSON.stringify(init.body) : method !== 'GET' ? '{}' : undefined,
		credentials: 'same-origin',
		signal: init.signal
	});
	if (response.status === 401 && typeof location !== 'undefined') {
		location.href = `/auth/login?return_to=${encodeURIComponent(location.pathname + location.search)}`;
		throw new ApiError(401, 'UNAUTHENTICATED', 'Anmeldung erforderlich');
	}
	const text = await response.text();
	const body = text ? JSON.parse(text) : {};
	if (!response.ok) {
		const error = body?.error ?? {};
		throw new ApiError(response.status, error.code ?? 'ERROR', error.message ?? 'Fehler', error);
	}
	return body as T;
}
