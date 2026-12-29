<script lang="ts">
	/* One-time note for phones and tablets: the dashboard can be installed as an app. */
	import Icon from '#lib/components/ui/Icon.svelte';

	let {
		isIos,
		onInstall,
		onDismiss
	}: {
		isIos: boolean;
		/** Only set when the browser offers its own install dialog. */
		onInstall?: () => void;
		onDismiss: () => void;
	} = $props();
</script>

<section class="note" aria-labelledby="install-note-title">
	<div class="text">
		<strong id="install-note-title">Dashboard als App installieren</strong>
		<p>
			{#if onInstall}
				Installiere das Dashboard auf diesem Gerät und öffne es direkt vom Startbildschirm.
			{:else if isIos}
				Tippe auf Teilen und dann auf „Zum Home-Bildschirm“.
			{:else}
				Öffne das Browser-Menü und wähle „App installieren“ oder „Zum Startbildschirm hinzufügen“.
			{/if}
		</p>
		{#if onInstall}
			<button type="button" class="btn btn-primary" onclick={onInstall}>
				<Icon name="download" />Installieren
			</button>
		{/if}
	</div>
	<button
		type="button"
		class="icon-btn"
		onclick={onDismiss}
		aria-label="Hinweis nicht mehr anzeigen"
		title="Nicht mehr anzeigen"
	>
		<Icon name="x" />
	</button>
</section>

<style>
	.note {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 8px 10px 12px 16px;
		background: var(--surface-2);
		font-size: var(--text-sm);
	}
	.text {
		flex: 1;
		min-width: 0;
		padding-top: 8px;
	}
	p {
		margin: 2px 0 0;
	}
	.btn {
		margin-top: 10px;
	}
	.icon-btn {
		flex: none;
	}
</style>
