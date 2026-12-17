<script lang="ts">
	import AuthCard from '#lib/components/auth/AuthCard.svelte';
</script>

<AuthCard title="Keine Verbindung">
	<p>
		Das Dashboard braucht eine Internetverbindung, um deine Daten zu laden. Es werden bewusst keine
		persönlichen Daten offline gespeichert.
	</p>
	<button type="button" class="btn btn-primary" onclick={() => location.replace('/')}>
		Erneut versuchen
	</button>
</AuthCard>
