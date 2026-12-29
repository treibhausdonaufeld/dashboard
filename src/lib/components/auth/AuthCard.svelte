<script lang="ts">
	import type { Snippet } from 'svelte';
	let { title, children }: { title: string; children: Snippet } = $props();
</script>

<svelte:head><title>{title} · Treibhaus Dashboard</title></svelte:head>

<main class="auth">
	<div class="card">
		<img
			class="logo light"
			src="/logo/logo-gruen.webp"
			alt="Treibhaus Donaufeld"
			width="180"
			height="60"
		/>
		<img
			class="logo dark"
			src="/logo/logo-hell-dunkelmodus.webp"
			alt="Treibhaus Donaufeld"
			width="180"
			height="60"
		/>
		<h1>{title}</h1>
		{@render children()}
	</div>
</main>

<style>
	.auth {
		min-height: 100dvh;
		display: grid;
		place-items: center;
		padding: 24px;
	}
	.card {
		max-width: 440px;
		width: 100%;
		padding: 32px;
		text-align: center;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
	}
	.logo {
		height: 56px;
		width: auto;
		object-fit: contain;
	}
	.logo.dark {
		display: none;
	}
	:global([data-theme='dark']) .logo.light {
		display: none;
	}
	:global([data-theme='dark']) .logo.dark {
		display: block;
	}
	@media (prefers-color-scheme: dark) {
		:global(html:not([data-theme='light'])) .logo.light {
			display: none;
		}
		:global(html:not([data-theme='light'])) .logo.dark {
			display: block;
		}
	}
	h1 {
		font-size: var(--text-xl);
	}
	.card :global(p) {
		margin: 0;
		color: var(--muted);
	}
	.card :global(.btn) {
		margin-top: 8px;
	}
</style>
