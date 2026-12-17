/** Session cookie handling (PLAN.md §9.3). */
import type { Cookies } from '@sveltejs/kit';
import { getConfig } from '../config';

export function sessionCookieName(): string {
	return getConfig().secureCookies ? '__Host-dashboard_session' : 'dashboard_session';
}

export function setSessionCookie(cookies: Cookies, token: string, maxAgeMs: number): void {
	cookies.set(sessionCookieName(), token, {
		path: '/',
		httpOnly: true,
		secure: getConfig().secureCookies,
		sameSite: 'lax',
		maxAge: Math.floor(maxAgeMs / 1000)
	});
}

export function clearSessionCookie(cookies: Cookies): void {
	cookies.delete(sessionCookieName(), { path: '/', secure: getConfig().secureCookies });
}
