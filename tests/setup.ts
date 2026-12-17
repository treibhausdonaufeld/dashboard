import { afterEach } from 'vitest';
import { resetEncrypterForTests } from '#lib/server/auth/crypto.ts';
import { setConfigForTests } from '#lib/server/config.ts';
import { setDbForTests } from '#lib/server/db/client.ts';
import { setFetcherForTests } from '#lib/server/integrations/http.ts';
import { clearCachesForTests } from '#lib/server/widgets/service.ts';

afterEach(() => {
	setFetcherForTests(undefined);
	setDbForTests(undefined);
	setConfigForTests(undefined);
	resetEncrypterForTests();
	clearCachesForTests();
});
