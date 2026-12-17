/**
 * Mutation protection (PLAN.md §9.8): same Origin, Fetch Metadata, JSON
 * content type and the per-session CSRF token in a custom header.
 */
import { safeEqual } from './crypto';

export const CSRF_HEADER = 'x-csrf-token';
export const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function checkMutation(
	request: Request,
	expectedOrigin: string,
	csrfToken: string | null
): string | null {
	const origin = request.headers.get('origin');
	if (!origin || origin !== expectedOrigin) return 'bad_origin';
	const site = request.headers.get('sec-fetch-site');
	if (site && site !== 'same-origin') return 'bad_fetch_site';
	const hasBody = request.method !== 'DELETE' || request.headers.has('content-length');
	const type = request.headers.get('content-type') ?? '';
	if (
		hasBody &&
		request.headers.get('content-length') !== '0' &&
		!type.startsWith('application/json')
	)
		return 'bad_content_type';
	const token = request.headers.get(CSRF_HEADER);
	if (!csrfToken || !token || !safeEqual(token, csrfToken)) return 'bad_csrf_token';
	return null;
}
