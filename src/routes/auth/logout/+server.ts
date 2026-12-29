import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forgetSessionTokens } from '#lib/server/auth/credentials.ts';
import { getEncrypter, safeEqual } from '#lib/server/auth/crypto.ts';
import { endSessionUrl } from '#lib/server/auth/oidc.ts';
import { clearSessionCookie } from '#lib/server/auth/session.ts';
import { getConfig } from '#lib/server/config.ts';
import { getDb } from '#lib/server/db/client.ts';
import { deleteSession } from '#lib/server/db/repositories/sessions.ts';
import { sessions } from '#lib/server/db/schema.ts';
import { eq } from 'drizzle-orm';
import { forgetUserCaches } from '#lib/server/widgets/service.ts';

export const POST: RequestHandler = async ({ request, cookies, locals }) => {
	const config = getConfig();
	if (!locals.session || !locals.user) redirect(303, '/auth/logged-out');
	const form = await request.formData();
	const token = String(form.get('csrf') ?? '');
	if (
		request.headers.get('origin') !== config.origin ||
		!safeEqual(token, locals.session.csrfToken)
	) {
		return new Response('Forbidden', { status: 403 });
	}
	const db = getDb();
	const row = db.select().from(sessions).where(eq(sessions.id, locals.session.id)).get();
	let idToken: string | null = null;
	if (row?.idTokenEncrypted) {
		try {
			idToken = getEncrypter(config.session.encryptionKey, config.production).decrypt(
				row.idTokenEncrypted,
				`id:${locals.user.id}`
			);
		} catch {
			idToken = null;
		}
	}
	deleteSession(db, locals.session.id);
	forgetSessionTokens(locals.session.id);
	forgetUserCaches(locals.user.id);
	clearSessionCookie(cookies);
	const providerLogout = await endSessionUrl(idToken);
	// The identity provider is another origin, which SvelteKit only allows explicitly.
	if (providerLogout) redirect(303, providerLogout, { external: true });
	redirect(303, '/auth/logged-out');
};
