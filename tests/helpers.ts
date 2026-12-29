import { openDatabase, setDbForTests, type Db } from '#lib/server/db/client.ts';
import { parseConfig, setConfigForTests } from '#lib/server/config.ts';
import { upsertUser } from '#lib/server/db/repositories/users.ts';
import { initializeUser } from '#lib/server/db/repositories/dashboards.ts';

export function testDb(): Db {
	const db = openDatabase(':memory:', { migrate: true });
	setDbForTests(db);
	return db;
}

export function testConfig(env: Record<string, string> = {}) {
	const config = parseConfig({
		NODE_ENV: 'test',
		PUBLIC_ORIGIN: 'https://dashboard.example.test',
		BOT_INTERNAL_URL: 'http://bot.test',
		BOT_API_TOKEN: 'bot-token',
		NEXTCLOUD_INTERNAL_URL: 'http://nc.test',
		NEXTCLOUD_TOKEN_TARGET: 'nextcloud',
		MELDESYSTEM_INTERNAL_URL: 'http://melde.test',
		MELDESYSTEM_TOKEN_TARGET: 'meldesystem',
		...env
	});
	setConfigForTests(config);
	return config;
}

export function makeUser(db: Db, subject: string) {
	const { user } = upsertUser(db, {
		issuer: 'https://auth.test',
		subject,
		username: subject,
		displayName: subject,
		email: null
	});
	const dashboardId = initializeUser(db, user.id);
	return { user, dashboardId };
}
