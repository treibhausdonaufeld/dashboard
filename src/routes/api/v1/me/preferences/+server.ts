import { z } from 'zod';
import { getDb } from '#lib/server/db/client.ts';
import { updatePreferences } from '#lib/server/db/repositories/users.ts';
import { handler, ok, readJson, requireUser } from '#lib/server/api.ts';
import { isValidTimeZone } from '#lib/server/integrations/time.ts';

const schema = z
	.object({
		theme: z.enum(['system', 'light', 'dark']).optional(),
		locale: z.enum(['de-AT', 'de-DE', 'en-GB']).optional(),
		timezone: z.string().max(64).refine(isValidTimeZone, 'invalid time zone').optional(),
		sidebarCollapsed: z.boolean().optional(),
		installNoteDismissed: z.boolean().optional()
	})
	.strict();

export const PATCH = handler(async (event) => {
	const { user } = requireUser(event);
	const patch = await readJson(event.request, schema);
	const prefs = updatePreferences(getDb(), user.id, patch);
	return ok({
		theme: prefs?.theme,
		locale: prefs?.locale,
		timezone: prefs?.timezone,
		sidebarCollapsed: prefs?.sidebarCollapsed,
		installNoteDismissed: prefs?.installNoteDismissed
	});
});
