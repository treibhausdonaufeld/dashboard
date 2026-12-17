<script lang="ts">
	import { onMount } from 'svelte';
	import { setCsrfToken } from '#lib/client/api.ts';
	import AppShell from '#lib/components/navigation/AppShell.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	$effect.pre(() => setCsrfToken(data.csrfToken));

	onMount(() => {
		// Static-only service worker; not inside the Nextcloud iframe and not in dev.
		if ('serviceWorker' in navigator && !data.embed && !import.meta.env.DEV) {
			navigator.serviceWorker
				.register('/service-worker.js', { type: 'module' })
				.catch(() => undefined);
		}
	});
</script>

<AppShell {data}>
	{@render children()}
</AppShell>
