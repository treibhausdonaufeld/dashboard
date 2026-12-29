/** Helpers for JSON API routes: consistent error shape (PLAN.md §13.4). */
import { json, type RequestEvent } from '@sveltejs/kit';
import type { z } from 'zod';

export function apiError(
	event: Pick<RequestEvent, 'locals'>,
	status: number,
	code: string,
	message: string,
	extra: Record<string, unknown> = {}
): Response {
	return json(
		{
			error: {
				code,
				message,
				retryable: status >= 500 || status === 429,
				requestId: event.locals.requestId,
				...extra
			}
		},
		{ status, headers: { 'cache-control': 'no-store' } }
	);
}

export function ok(body: unknown, status = 200): Response {
	return json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly extra: Record<string, unknown> = {}
	) {
		super(message);
	}
}

export function requireUser(event: Pick<RequestEvent, 'locals'>) {
	const { user, session } = event.locals;
	if (!user || !session) throw new HttpError(401, 'UNAUTHENTICATED', 'Anmeldung erforderlich.');
	return { user, session };
}

const MAX_BODY = 64 * 1024;

export async function readJson<T extends z.ZodType>(
	request: Request,
	schema: T
): Promise<z.output<T>> {
	const length = Number(request.headers.get('content-length') ?? '0');
	if (length > MAX_BODY) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Anfrage zu groß.');
	const text = await request.text();
	if (text.length > MAX_BODY) throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Anfrage zu groß.');
	let body: unknown;
	try {
		body = text ? JSON.parse(text) : {};
	} catch {
		throw new HttpError(400, 'INVALID_JSON', 'Ungültiges JSON.');
	}
	const result = schema.safeParse(body);
	if (!result.success) {
		throw new HttpError(400, 'VALIDATION_FAILED', 'Ungültige Eingabe.', {
			issues: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`)
		});
	}
	return result.data;
}

/** Wraps a handler so HttpError and repository errors map onto the error shape. */
export function handler<E extends RequestEvent>(fn: (event: E) => Promise<Response> | Response) {
	return async (event: E): Promise<Response> => {
		try {
			return await fn(event);
		} catch (error) {
			if (error instanceof HttpError)
				return apiError(event, error.status, error.code, error.message, error.extra);
			const name = (error as Error)?.constructor?.name;
			if (name === 'NotFoundError') return apiError(event, 404, 'NOT_FOUND', 'Nicht gefunden.');
			if (name === 'ForbiddenError')
				return apiError(
					event,
					403,
					'FORBIDDEN',
					'Nur Administrator:innen können das Standard-Dashboard ändern.'
				);
			if (name === 'ConflictError') {
				return apiError(
					event,
					409,
					'REVISION_CONFLICT',
					'Das Dashboard wurde inzwischen anderswo geändert.',
					{
						currentRevision: (error as { currentRevision: number }).currentRevision
					}
				);
			}
			if (name === 'ValidationError' || name === 'SettingsError') {
				return apiError(event, 400, 'VALIDATION_FAILED', (error as Error).message, {
					issues: (error as { issues?: string[] }).issues ?? []
				});
			}
			throw error;
		}
	};
}
