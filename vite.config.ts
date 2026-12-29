import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter({ out: 'build', precompress: true }),
			// The service worker is registered manually so that it can be
			// skipped inside the Nextcloud iframe and in development.
			serviceWorker: { register: false },
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					// GridStack positions widgets with inline style attributes.
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:'],
					'font-src': ['self'],
					'connect-src': ['self'],
					'manifest-src': ['self'],
					'worker-src': ['self'],
					'base-uri': ['self'],
					// The OIDC issuer's origin is added at runtime in hooks.server.ts.
					'form-action': ['self'],
					'object-src': ['none']
					// frame-ancestors is appended at runtime in hooks.server.ts from
					// EMBED_ALLOWED_ANCESTORS.
				}
			},
			// Mutations are JSON requests protected by our own Origin, Fetch
			// Metadata and CSRF-token checks (see src/lib/server/auth/csrf.ts).
			csrf: { trustedOrigins: [] }
		})
	]
});
