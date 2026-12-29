/** Meldesystem `/api/v1/me/issues` with a user token exchanged for the Melde audience. */
import { z } from 'zod';
import type { IssueItem } from '#lib/widgets/meta.ts';
import { getConfig } from '../../config';
import { WidgetError } from '../../widgets/errors';
import { safeLink, upstreamJson } from '../http';

export const issuesResponse = z.object({
	generated_at: z.string().nullable().optional(),
	issues: z.array(
		z
			.object({
				id: z.string().regex(/^[\w.-]+$/),
				title: z.string(),
				status: z.string(),
				status_label: z.string().optional(),
				urgency: z.union([z.string(), z.number()]),
				urgency_label: z.string().optional(),
				room: z.string().nullable(),
				top: z.string().nullable(),
				updated_at: z.string().nullable(),
				url: z.string()
			})
			.passthrough()
	)
});

export async function fetchIssues(
	token: string,
	settings: { relation: string; count: number }
): Promise<IssueItem[]> {
	const { meldesystem } = getConfig();
	const url = new URL('api/v1/me/issues', meldesystem.internalUrl + '/');
	url.searchParams.set('relation', settings.relation);
	url.searchParams.set('status', 'open');
	url.searchParams.set('limit', String(settings.count));
	const body = await upstreamJson({ url: url.href, headers: { authorization: `Bearer ${token}` } });
	const parsed = issuesResponse.safeParse(body);
	if (!parsed.success) throw new WidgetError('UPSTREAM_INVALID_RESPONSE', 'melde schema');
	return parsed.data.issues
		.filter((i) => i.status !== 'erledigt')
		.map((i) => ({
			id: i.id,
			title: i.title,
			status: i.status,
			statusLabel: i.status_label ?? i.status,
			urgency: String(i.urgency),
			urgencyLabel: i.urgency_label ?? String(i.urgency),
			room: i.room,
			top: i.top,
			updatedAt: i.updated_at,
			url: safeLink(i.url, `${meldesystem.publicUrl}/meldung/${encodeURIComponent(i.id)}`)
		}));
}
