import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { selectDashboard } from '#lib/server/db/repositories/dashboards.ts';
import { updatePreferences } from '#lib/server/db/repositories/users.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
import { isValidTimeZone } from '#lib/server/integrations/time.ts';

const schema = z
	.object({
		theme: z.enum(['system', 'light', 'dark']).optional(),
		locale: z.enum(['de-AT', 'de-DE', 'en-GB']).optional(),
		timezone: z.string().max(64).refine(isValidTimeZone, 'invalid time zone').optional(),
		sidebarCollapsed: z.boolean().optional(),
		installNoteDismissed: z.boolean().optional(),
		usePersonalDashboard: z.boolean().optional()
	})
	.strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const { usePersonalDashboard, ...patch } = await readJson(event.request, schema);
	const db = getDb();
	if (usePersonalDashboard !== undefined) selectDashboard(db, user.id, usePersonalDashboard);
	const prefs = updatePreferences(db, user.id, patch);
	return ok({
		theme: prefs?.theme,
		locale: prefs?.locale,
		timezone: prefs?.timezone,
		sidebarCollapsed: prefs?.sidebarCollapsed,
		installNoteDismissed: prefs?.installNoteDismissed,
		usePersonalDashboard: prefs?.usePersonalDashboard
	});
});
