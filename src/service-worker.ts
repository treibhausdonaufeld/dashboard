/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />
/**
 * Static-only service worker (PLAN.md §16): caches the versioned app shell
 * assets and the offline page. It never caches navigations, API responses,
 * auth routes or anything personal; offline navigations get /offline.
 */
import { version } from '$app/env';
import { assets, immutable, prerendered } from '$app/manifest';
import { self } from '$app/service-worker';

const sw = self;
const CACHE = `static-${version}`;
const ASSETS: string[] = [
	...immutable.map((a) => a.path),
	...assets.map((a) => String(a.path)).filter((p) => !p.endsWith('.webmanifest')),
	...prerendered.map((a) => String(a.path))
];
const ASSET_SET = new Set(ASSETS);

sw.addEventListener('install', (event) => {
	event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		caches
			.keys()
			.then((keys) =>
				Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
			)
			.then(() => sw.clients.claim())
	);
});

sw.addEventListener('message', (event) => {
	if (event.data === 'skipWaiting') void sw.skipWaiting();
});

sw.addEventListener('fetch', (event) => {
	const request = event.request;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);
	if (url.origin !== sw.location.origin) return;

	if (ASSET_SET.has(url.pathname)) {
		event.respondWith(caches.match(url.pathname).then((hit) => hit ?? fetch(request)));
		return;
	}
	if (request.mode === 'navigate') {
		// Network only; fall back to the static offline page without caching the response.
		event.respondWith(
			fetch(request).catch(async () => (await caches.match('/offline')) ?? Response.error())
		);
	}
});
