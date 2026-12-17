import { afterEach } from 'vitest';
import { resetEncrypterForTests } from '#lib/server/auth/crypto.ts';
import { setConfigForTests } from '#lib/server/config.ts';
import { setDbForTests } from '#lib/server/db/client.ts';
import { setFetcherForTests } from '#lib/server/integrations/http.ts';

afterEach(async () => {
	// Lazy: importing the service eagerly would load auth/oidc before test files can mock it.
	const { clearCachesForTests } = await import('#lib/server/widgets/service.ts');
	setFetcherForTests(undefined);
	setDbForTests(undefined);
	setConfigForTests(undefined);
	resetEncrypterForTests();
	clearCachesForTests();
});
