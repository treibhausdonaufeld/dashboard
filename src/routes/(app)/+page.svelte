<script lang="ts">
	import Dashboard from '#lib/components/grid/Dashboard.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const fmt = $derived({ locale: data.preferences.locale, timeZone: data.preferences.timezone });
</script>

<svelte:head>
	<title>{data.dashboard.shared ? 'Dashboard' : 'Mein Dashboard'} · Treibhaus</title>
</svelte:head>

<!-- Switching between the shared and the personal dashboard starts from a clean state. -->
{#key data.dashboard.id}
	<Dashboard
		initial={data.dashboard}
		{fmt}
		widgetTypes={data.widgetTypes}
		maxWidgets={data.maxWidgets}
		canEdit={!data.dashboard.shared || data.user.isAdmin}
	/>
{/key}
