<script lang="ts">
	import AuthCard from '#lib/components/auth/AuthCard.svelte';
	let { data } = $props();

	const MESSAGES: Record<string, string> = {
		forbidden:
			'Dein Konto ist nicht für das Dashboard freigeschaltet. Wende dich an die Admin-Gruppe, falls das ein Fehler ist.',
		expired:
			'Die Anmeldung hat zu lange gedauert oder wurde bereits verwendet. Bitte versuche es erneut.',
		denied: 'Die Anmeldung wurde abgebrochen.',
		invalid: 'Die Anmeldung konnte nicht überprüft werden. Bitte versuche es erneut.',
		unavailable:
			'Der Anmeldedienst ist gerade nicht erreichbar. Bitte versuche es in ein paar Minuten erneut.'
	};
	const message = $derived(
		MESSAGES[data.reason] ?? 'Bei der Anmeldung ist ein Fehler aufgetreten.'
	);
</script>

<AuthCard title="Anmeldung fehlgeschlagen">
	<p role="alert">{message}</p>
	{#if data.reason !== 'forbidden'}
		<a class="btn btn-primary" href="/auth/login">Erneut anmelden</a>
	{/if}
</AuthCard>
