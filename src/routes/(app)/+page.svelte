<script lang="ts">
	import Dashboard from '#lib/components/grid/Dashboard.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const fmt = $derived({ locale: data.preferences.locale, timeZone: data.preferences.timezone });
</script>

<svelte:head><title>Mein Dashboard · Treibhaus</title></svelte:head>

<Dashboard initial={data.dashboard} {fmt} maxWidgets={data.maxWidgets} />
