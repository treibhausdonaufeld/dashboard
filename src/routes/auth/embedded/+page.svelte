<script lang="ts">
	import { onMount } from 'svelte';
	import AuthCard from '#lib/components/auth/AuthCard.svelte';
	let { data } = $props();
	let waiting = $state(false);

	/*
	 * Authentik must not be framed, so the login runs in a top-level window.
	 * The iframe polls /auth/status and reloads once the session cookie exists.
	 */
	function openLogin() {
		waiting = true;
		const popup = window.open(
			'/auth/login?return_to=/auth/done',
			'dashboard-login',
			'width=520,height=720'
		);
		if (!popup) window.top!.location.href = '/auth/login';
	}

	onMount(() => {
		const timer = setInterval(async () => {
			if (!waiting || document.hidden) return;
			const response = await fetch('/auth/status', { credentials: 'same-origin' }).catch(
				() => null
			);
			const body = response?.ok ? await response.json() : null;
			if (body?.authenticated) location.href = data.returnTo;
		}, 2000);
		return () => clearInterval(timer);
	});
</script>

<AuthCard title="Anmeldung erforderlich">
	<p>Um dein Dashboard in Nextcloud zu sehen, melde dich einmal in einem eigenen Fenster an.</p>
	<button type="button" class="btn btn-primary" onclick={openLogin}>Anmelden</button>
	{#if waiting}
		<p role="status">Warte auf die Anmeldung… <a href={data.returnTo}>Neu laden</a></p>
	{/if}
	<p><a href="/" target="_blank" rel="noopener">Dashboard in neuem Tab öffnen</a></p>
</AuthCard>
