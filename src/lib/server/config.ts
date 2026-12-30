/**
 * Environment configuration, parsed and validated once (fail fast).
 *
 * Server modules read configuration only through `getConfig()` instead of
 * `$env/*`, so they stay importable from plain Vitest tests.
 */
import { z } from 'zod';

const list = (value: string | undefined) =>
	(value ?? '')
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean);

const optionalUrl = z
	.string()
	.trim()
	.transform((value) => value.replace(/\/+$/, ''))
	.pipe(z.union([z.literal(''), z.url({ protocol: /^https?$/ })]))
	.default('');

const httpUrl = (fallback: string) => optionalUrl.transform((value) => value || fallback);

const httpsUrl = (fallback: string) =>
	z
		.string()
		.trim()
		.transform((value) => value.replace(/\/+$/, ''))
		.pipe(z.url({ protocol: /^https$/ }))
		.default(fallback);

const schema = z
	.object({
		NODE_ENV: z.string().default('development'),
		PUBLIC_ORIGIN: z.string().trim().default(''),
		ORIGIN: z.string().trim().default(''),
		DATABASE_PATH: z.string().trim().min(1).default('./data/dashboard.db'),
		TOOLS_CONFIG_PATH: z.string().trim().min(1).default('./config/tools.json'),
		LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),

		OIDC_ISSUER: z.string().trim().default(''),
		OIDC_CLIENT_ID: z.string().trim().default(''),
		OIDC_CLIENT_SECRET: z.string().default(''),
		OIDC_SCOPES: z.string().trim().default('openid profile email offline_access'),
		OIDC_REQUIRED_GROUPS: z.string().default(''),
		OIDC_ADMIN_GROUPS: z.string().default('admin'),
		/** `rfc8693` (standard token exchange) or `federated-jwt` (authentik
		 * client_credentials with the dashboard JWT as client assertion). */
		TOKEN_EXCHANGE_MODE: z.enum(['rfc8693', 'federated-jwt']).default('rfc8693'),

		/** 32 random bytes, base64 or hex. Encrypts stored credentials. */
		SESSION_ENCRYPTION_KEY: z.string().default(''),
		SESSION_IDLE_HOURS: z.coerce
			.number()
			.int()
			.min(1)
			.max(24 * 90)
			.default(24 * 7),
		SESSION_ABSOLUTE_HOURS: z.coerce
			.number()
			.int()
			.min(1)
			.max(24 * 365)
			.default(24 * 30),

		NEXTCLOUD_INTERNAL_URL: optionalUrl,
		NEXTCLOUD_PUBLIC_URL: httpsUrl('https://wir.treibhausdonaufeld.at'),
		NEXTCLOUD_TOKEN_TARGET: z.string().trim().default(''),
		MELDESYSTEM_INTERNAL_URL: optionalUrl,
		MELDESYSTEM_PUBLIC_URL: httpsUrl('https://melde.treibhausdonaufeld.at'),
		MELDESYSTEM_TOKEN_TARGET: z.string().trim().default(''),
		BOT_INTERNAL_URL: optionalUrl,
		BOT_PUBLIC_URL: httpsUrl('https://log.treibhausdonaufeld.at'),
		BOT_API_TOKEN: z.string().default(''),

		/** Client-server API of the homeserver; the public URL is the web client (Element). */
		MATRIX_HOMESERVER_URL: httpUrl('https://m.treibhausdonaufeld.at'),
		MATRIX_PUBLIC_URL: httpsUrl('https://matrix.treibhausdonaufeld.at'),
		/** Token of the central read-only account; empty = no Matrix widget. */
		MATRIX_ACCESS_TOKEN: z.string().trim().default(''),

		/** Groups that get the mail widget and the Webmail link; empty = everyone. */
		MAIL_WIDGET_GROUPS: z.string().default('Mail'),

		EMBED_ALLOWED_ANCESTORS: z.string().default('https://wir.treibhausdonaufeld.at'),
		UPSTREAM_TIMEOUT_MS: z.coerce.number().int().min(500).max(30000).default(5000),
		METRICS_TOKEN: z.string().default(''),
		/** Local development / E2E only: `/auth/dev-login` without Authentik. Refused in production. */
		DEV_AUTH: z.string().default('')
	})
	.transform((env) => {
		const origin = (env.PUBLIC_ORIGIN || env.ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
		return {
			production: env.NODE_ENV === 'production',
			origin,
			secureCookies: origin.startsWith('https://'),
			databasePath: env.DATABASE_PATH,
			toolsConfigPath: env.TOOLS_CONFIG_PATH,
			logLevel: env.LOG_LEVEL,
			oidc: {
				issuer: env.OIDC_ISSUER,
				clientId: env.OIDC_CLIENT_ID,
				clientSecret: env.OIDC_CLIENT_SECRET,
				scopes: env.OIDC_SCOPES,
				requiredGroups: list(env.OIDC_REQUIRED_GROUPS),
				adminGroups: list(env.OIDC_ADMIN_GROUPS),
				redirectUri: `${origin}/auth/callback`,
				tokenExchangeMode: env.TOKEN_EXCHANGE_MODE
			},
			session: {
				encryptionKey: env.SESSION_ENCRYPTION_KEY,
				idleMs: env.SESSION_IDLE_HOURS * 3600_000,
				absoluteMs: env.SESSION_ABSOLUTE_HOURS * 3600_000
			},
			nextcloud: {
				internalUrl: env.NEXTCLOUD_INTERNAL_URL || env.NEXTCLOUD_PUBLIC_URL,
				publicUrl: env.NEXTCLOUD_PUBLIC_URL,
				tokenTarget: env.NEXTCLOUD_TOKEN_TARGET
			},
			meldesystem: {
				internalUrl: env.MELDESYSTEM_INTERNAL_URL || env.MELDESYSTEM_PUBLIC_URL,
				publicUrl: env.MELDESYSTEM_PUBLIC_URL,
				tokenTarget: env.MELDESYSTEM_TOKEN_TARGET
			},
			bot: {
				internalUrl: env.BOT_INTERNAL_URL || env.BOT_PUBLIC_URL,
				publicUrl: env.BOT_PUBLIC_URL,
				apiToken: env.BOT_API_TOKEN
			},
			matrix: {
				homeserverUrl: env.MATRIX_HOMESERVER_URL,
				publicUrl: env.MATRIX_PUBLIC_URL,
				accessToken: env.MATRIX_ACCESS_TOKEN
			},
			mailWidgetGroups: list(env.MAIL_WIDGET_GROUPS),
			embedAncestors: list(env.EMBED_ALLOWED_ANCESTORS).filter((value) =>
				/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(value)
			),
			upstreamTimeoutMs: env.UPSTREAM_TIMEOUT_MS,
			metricsToken: env.METRICS_TOKEN,
			devAuth: env.DEV_AUTH === 'true' && env.NODE_ENV !== 'production'
		};
	});

export type AppConfig = z.output<typeof schema>;

let cached: AppConfig | undefined;

export class ConfigError extends Error {}

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
	const result = schema.safeParse(env);
	if (!result.success) {
		const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
		throw new ConfigError(`Invalid configuration: ${issues}`);
	}
	const config = result.data;
	if (config.production) {
		const missing: string[] = [];
		if (!config.oidc.issuer) missing.push('OIDC_ISSUER');
		if (!config.oidc.clientId) missing.push('OIDC_CLIENT_ID');
		if (!config.oidc.clientSecret) missing.push('OIDC_CLIENT_SECRET');
		if (!config.session.encryptionKey) missing.push('SESSION_ENCRYPTION_KEY');
		if (!config.secureCookies) missing.push('PUBLIC_ORIGIN (https)');
		if (missing.length)
			throw new ConfigError(`Missing required configuration: ${missing.join(', ')}`);
	}
	if (config.session.absoluteMs < config.session.idleMs) {
		throw new ConfigError('SESSION_ABSOLUTE_HOURS must be >= SESSION_IDLE_HOURS');
	}
	return config;
}

export function getConfig(): AppConfig {
	cached ??= parseConfig(process.env);
	return cached;
}

/** Test helper: replace or reset the cached configuration. */
export function setConfigForTests(config: AppConfig | undefined): void {
	cached = config;
}
