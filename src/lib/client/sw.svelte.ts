/**
 * Service-worker registration with a user-confirmed update (PLAN.md §16.3):
 * a waiting worker is activated only when the user clicks reload and no
 * layout/config change is in flight, so nothing reloads mid-edit.
 */
import { ui } from './ui.svelte.ts';

export const swState = $state({ updateReady: false });
let waiting: ServiceWorker | null = null;

export async function registerServiceWorker(): Promise<void> {
	if (!('serviceWorker' in navigator)) return;
	const registration = await navigator.serviceWorker.register('/service-worker.js', {
		type: 'module'
	});
	const track = (worker: ServiceWorker | null) => {
		if (!worker) return;
		const check = () => {
			if (worker.state === 'installed' && navigator.serviceWorker.controller) {
				waiting = worker;
				swState.updateReady = true;
			}
		};
		check();
		worker.addEventListener('statechange', check);
	};
	track(registration.waiting);
	registration.addEventListener('updatefound', () => track(registration.installing));
	// Check for updates when the app comes back to the foreground.
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) registration.update().catch(() => undefined);
	});
}

export function applyUpdate(): void {
	if (!waiting || ui.busy || ui.editing) return;
	navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), {
		once: true
	});
	waiting.postMessage('skipWaiting');
}
