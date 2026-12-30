/**
 * Request pipeline: request ID, session resolution, authentication gate for
 * every private page/API, mutation (CSRF/Origin) checks and security headers.
 */
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { randomUUID } from 'node:crypto';
import { apiError } from '#lib/server/api.ts';
import { MUTATING, checkMutation } from '#lib/server/auth/csrf.ts';
import { sessionCookieName, clearSessionCookie } from '#lib/server/auth/session.ts';
import { getConfig } from '#lib/server/config.ts';
import { getDb, initDatabase } from '#lib/server/db/client.ts';
import { getPreferences, getUser } from '#lib/server/db/repositories/users.ts';
import {
	cleanupExpired,
	findSession,
	sessionGroups
} from '#lib/server/db/repositories/sessions.ts';
import {
	addMatrixToSharedDashboard,
	alignExistingDashboards
} from '#lib/server/db/repositories/dashboards.ts';
import { loadCatalog, syncCatalog } from '#lib/server/db/repositories/tools.ts';
import { log } from '#lib/server/log.ts';
import { recordRequest } from '#lib/server/metrics.ts';

export const init: ServerInit = () => {
	// Prerendering (/offline) runs without runtime configuration or database.
	if (building) return;
	const config = getConfig();
	const db = initDatabase(config.databasePath);
	const aligned = alignExistingDashboards(db);
	if (aligned) log.info('dashboards.order_aligned', { dashboards: aligned });
	if (addMatrixToSharedDashboard(db)) log.info('dashboards.matrix_added');
	syncCatalog(db, loadCatalog(config.toolsConfigPath, config.mailWidgetGroups));
	const cleanup = () => {
		try {
			const removed = cleanupExpired(getDb());
			if (removed.sessions || removed.authRequests) log.info('cleanup', removed);
		} catch (error) {
			log.error('cleanup.failed', { error: (error as Error).message });
		}
	};
	cleanup();
	setInterval(cleanup, 15 * 60_000).unref();
	log.info('startup', { origin: config.origin, production: config.production });
};

const PUBLIC_PREFIXES = ['/health/', '/auth/', '/offline', '/manifest.webmanifest', '/metrics'];

function isPublic(path: string): boolean {
	return PUBLIC_PREFIXES.some(
		(prefix) => path === prefix.replace(/\/$/, '') || path.startsWith(prefix)
	);
}

function securityHeaders(response: Response, path: string): void {
	const config = getConfig();
	const headers = response.headers;
	const ancestors = ["'self'", ...config.embedAncestors].join(' ');
	let csp = headers.get('content-security-policy');
	// Browsers apply form-action to redirects too, and the logout form is
	// redirected to the identity provider's end-session endpoint.
	if (csp && URL.canParse(config.oidc.issuer))
		csp = csp.replace("form-action 'self'", `$& ${new URL(config.oidc.issuer).origin}`);
	headers.set(
		'content-security-policy',
		csp
			? `${csp}; frame-ancestors ${ancestors}`
			: `default-src 'none'; frame-ancestors ${ancestors}`
	);
	headers.delete('x-frame-options');
	headers.set('x-content-type-options', 'nosniff');
	headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	headers.set(
		'permissions-policy',
		'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()'
	);
	headers.set('cross-origin-resource-policy', 'same-origin');
	if (path.startsWith('/api/') || path.startsWith('/auth/'))
		headers.set('cache-control', 'no-store');
	else if (!headers.has('cache-control')) headers.set('cache-control', 'private, no-store');
}

export const handle: Handle = async ({ event, resolve }) => {
	if (building) return resolve(event);
	const started = performance.now();
	const config = getConfig();
	const incoming = event.request.headers.get('x-request-id');
	event.locals.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
	event.locals.user = null;
	event.locals.session = null;
	event.locals.embed =
		event.url.searchParams.get('embed') === 'nextcloud' ||
		event.cookies.get('dashboard_embed') === '1';
	const path = event.url.pathname;

	const token = event.cookies.get(sessionCookieName());
	if (token) {
		const db = getDb();
		const session = findSession(db, token, config.session);
		const user = session ? getUser(db, session.userId) : undefined;
		if (session && user) {
			const groups = sessionGroups(session);
			event.locals.session = { id: session.id, csrfToken: session.csrfToken };
			event.locals.user = {
				id: user.id,
				username: user.username,
				displayName: user.displayName,
				email: user.email,
				groups,
				isAdmin: groups.some((g) => config.oidc.adminGroups.includes(g))
			};
		} else {
			clearSessionCookie(event.cookies);
		}
	}

	let response!: Response;
	if (!event.locals.user && !isPublic(path)) {
		if (path.startsWith('/api/')) {
			response = apiError(event, 401, 'UNAUTHENTICATED', 'Anmeldung erforderlich.');
		} else {
			const returnTo = encodeURIComponent(path + event.url.search);
			const target = event.locals.embed
				? `/auth/embedded?return_to=${returnTo}`
				: `/auth/login?return_to=${returnTo}`;
			response = new Response(null, { status: 303, headers: { location: target } });
		}
	} else if (path.startsWith('/api/') && MUTATING.has(event.request.method)) {
		const problem = checkMutation(
			event.request,
			config.origin,
			event.locals.session?.csrfToken ?? null
		);
		response = problem
			? apiError(event, 403, 'FORBIDDEN', 'Anfrage abgelehnt.', { reason: problem })
			: await resolve(event);
	} else {
		const theme = event.locals.user
			? getPreferences(getDb(), event.locals.user.id)?.theme
			: undefined;
		const attr = theme === 'light' || theme === 'dark' ? `data-theme="${theme}"` : '';
		response = await resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%dashboard.theme%', attr)
		});
	}

	securityHeaders(response, path);
	response.headers.set('x-request-id', event.locals.requestId);
	const duration = performance.now() - started;
	recordRequest(event.route.id ?? 'unmatched', response.status, duration);
	if (!path.startsWith('/_app/') && !path.startsWith('/health/')) {
		log.info('request', {
			requestId: event.locals.requestId,
			method: event.request.method,
			route: event.route.id ?? path.split('?')[0],
			status: response.status,
			ms: Math.round(duration)
		});
	}
	return response;
};

export const handleError: HandleServerError = (input) => {
	const requestId = input.event.locals.requestId;
	// App errors (error(...)), framework errors (404s) and validation errors are expected.
	if (input.kind !== 'unknown') return { code: input.kind.toUpperCase(), requestId };
	const error = input.error as Error | undefined;
	log.error('unhandled', {
		requestId,
		route: input.event.route.id,
		error: error?.message,
		stack: error?.stack?.split('\n').slice(0, 5).join(' | ')
	});
	return { message: 'Interner Fehler', code: 'INTERNAL', requestId };
};
