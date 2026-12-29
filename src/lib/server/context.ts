/** Builds per-request service contexts for widget data/options routes. */
import type { RequestEvent } from '@sveltejs/kit';
import { getDb } from './db/client';
import { getPreferences } from './db/repositories/users';
import { requireUser } from './api';
import type { ServiceContext } from './widgets/service';

export function serviceContext(
	event: Pick<RequestEvent, 'locals'>
): ServiceContext & { groups: string[] } {
	const { user, session } = requireUser(event);
	const db = getDb();
	const prefs = getPreferences(db, user.id);
	return {
		db,
		userId: user.id,
		groups: user.groups,
		sessionId: session.id,
		timezone: prefs?.timezone ?? 'Europe/Vienna',
		requestId: event.locals.requestId
	};
}
