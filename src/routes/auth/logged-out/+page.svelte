<script lang="ts">
	import AuthCard from '#lib/components/auth/AuthCard.svelte';
</script>

<AuthCard title="Abgemeldet">
	<p>Du wurdest vom Dashboard abgemeldet.</p>
	<a class="btn btn-primary" href="/auth/login">Wieder anmelden</a>
</AuthCard>
