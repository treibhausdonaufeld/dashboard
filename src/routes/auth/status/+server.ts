import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Lets the embedded login fallback detect a completed top-level login. */
export const GET: RequestHandler = ({ locals }) =>
	json({ authenticated: !!locals.user }, { headers: { 'cache-control': 'no-store' } });
