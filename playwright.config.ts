import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against the production build with DEV_AUTH (never enabled in
 * production) and fake upstreams. PW_CHROMIUM lets CI containers
 * point at a preinstalled browser.
 */
const port = 4173;
const launchOptions = process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {};

export default defineConfig({
	testDir: 'tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? 'github' : 'list',
	use: { baseURL: `http://localhost:${port}`, trace: 'off', launchOptions },
	projects: [
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'], launchOptions },
			testIgnore: /mobile\.spec\.ts/
		},
		{
			name: 'mobile',
			use: { ...devices['Pixel 7'], launchOptions },
			testMatch: /(mobile|drag)\.spec\.ts/
		}
	],
	webServer: [
		{ command: 'node tests/e2e/mock-upstreams.mjs', port: 3999, reuseExistingServer: false },
		{
			command: 'node build',
			port,
			reuseExistingServer: false,
			env: {
				PORT: String(port),
				ORIGIN: `http://localhost:${port}`,
				DEV_AUTH: 'true',
				DATABASE_PATH: 'test-results/e2e.db',
				BOT_INTERNAL_URL: 'http://localhost:3999',
				BOT_API_TOKEN: 'test-token',
				MATRIX_HOMESERVER_URL: 'http://localhost:3999',
				MATRIX_ACCESS_TOKEN: 'test-token',
				UPSTREAM_TIMEOUT_MS: '1500',
				LOG_LEVEL: 'warn'
			}
		}
	]
});
