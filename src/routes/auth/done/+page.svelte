<script lang="ts">
	import { onMount } from 'svelte';
	import AuthCard from '#lib/components/auth/AuthCard.svelte';

	onMount(() => {
		// Opened as a popup from the Nextcloud-embedded fallback: close it again.
		if (window.opener) setTimeout(() => window.close(), 400);
	});
</script>

<AuthCard title="Angemeldet">
	<p>Du bist angemeldet. Du kannst dieses Fenster schließen und zu Nextcloud zurückkehren.</p>
	<a class="btn" href="/">Dashboard öffnen</a>
</AuthCard>
