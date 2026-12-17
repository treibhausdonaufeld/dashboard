<script lang="ts">
	import Icon from '#lib/components/ui/Icon.svelte';

	interface Tool {
		slug: string;
		name: string;
		url: string;
		category: string;
		icon: string;
		description: string | null;
		hidden: boolean;
	}

	let {
		tools,
		collapsed = false,
		onCustomize,
		onNavigate,
		idPrefix = 'nav'
	}: {
		tools: Tool[];
		collapsed?: boolean;
		onCustomize: () => void;
		onNavigate?: () => void;
		idPrefix?: string;
	} = $props();

	const LABELS: Record<string, string> = {
		member: 'Für Mitglieder',
		organization: 'Organisation',
		information: 'Information',
		administration: 'Verwaltung'
	};
	const ORDER = ['member', 'organization', 'information', 'administration'];

	let filter = $state('');
	const visible = $derived(tools.filter((t) => !t.hidden));
	const filtered = $derived(
		filter.trim()
			? visible.filter((t) =>
					`${t.name} ${t.description ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase())
				)
			: visible
	);
	const sections = $derived(
		ORDER.map((category) => ({
			category,
			items: filtered.filter((t) => t.category === category)
		})).filter((s) => s.items.length)
	);
</script>

<nav class="sidebar" class:collapsed aria-label="Werkzeuge">
	<a class="brand" href="/" onclick={onNavigate}>
		<img
			class="logo light"
			src="/logo/logo-gruen.webp"
			alt="Treibhaus Donaufeld"
			width="146"
			height="53"
		/>
		<img class="logo dark" src="/logo/logo-hell-dunkelmodus.webp" alt="" width="146" height="53" />
		<img class="mark" src="/logo/bildmarke.svg" alt="Treibhaus Donaufeld" width="32" height="32" />
	</a>

	{#if visible.length > 10 && !collapsed}
		<label class="filter">
			<span class="sr-only">Werkzeuge filtern</span>
			<input type="search" placeholder="Werkzeuge filtern…" bind:value={filter} />
		</label>
	{/if}

	<div class="sections">
		{#each sections as section (section.category)}
			<section aria-labelledby="{idPrefix}-{section.category}">
				<h2 id="{idPrefix}-{section.category}" class:sr-only={collapsed}>
					{LABELS[section.category]}
				</h2>
				<ul>
					{#each section.items as tool (tool.slug)}
						<li>
							<a
								href={tool.url}
								target="_blank"
								rel="noopener noreferrer"
								title={collapsed ? tool.name : (tool.description ?? undefined)}
								onclick={onNavigate}
							>
								<Icon name={tool.icon} />
								<span class="label" class:sr-only={collapsed}>{tool.name}</span>
								<span class="sr-only">(öffnet in neuem Tab)</span>
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{:else}
			<p class="empty">Keine Werkzeuge gefunden.</p>
		{/each}
	</div>

	<button type="button" class="customize" onclick={onCustomize} title="Werkzeuge anpassen">
		<Icon name="settings" />
		<span class:sr-only={collapsed}>Werkzeuge anpassen</span>
	</button>
</nav>

<style>
	.sidebar {
		display: flex;
		flex-direction: column;
		height: 100%;
		background: var(--sidebar-bg);
		color: var(--sidebar-ink);
		padding: 16px 12px;
		gap: 12px;
		overflow-y: auto;
	}
	.brand {
		display: flex;
		align-items: center;
		min-height: 56px;
		padding: 4px 8px;
		border-radius: var(--radius-sm);
		background: #faf8f3;
	}
	.logo {
		height: 44px;
		width: auto;
	}
	.logo.dark,
	.mark {
		display: none;
	}
	.collapsed .brand {
		justify-content: center;
		padding: 6px;
	}
	.collapsed .logo {
		display: none !important;
	}
	.collapsed .mark {
		display: block;
	}
	.filter input {
		width: 100%;
		min-height: 40px;
		padding: 0 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--sidebar-hover);
		background: var(--sidebar-hover);
		color: var(--sidebar-ink);
	}
	.filter input::placeholder {
		color: var(--sidebar-muted);
	}
	.sections {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	h2 {
		font-size: var(--text-xs);
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--sidebar-muted);
		padding: 0 10px 6px;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	a:not(.brand) {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 0 10px;
		border-radius: var(--radius-sm);
		color: var(--sidebar-ink);
		text-decoration: none;
		font-weight: 600;
		font-size: var(--text-sm);
	}
	a:not(.brand):hover {
		background: var(--sidebar-hover);
	}
	.collapsed a:not(.brand) {
		justify-content: center;
		padding: 0;
	}
	.label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.customize {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--sidebar-muted);
		cursor: pointer;
		font-size: var(--text-sm);
	}
	.collapsed .customize {
		justify-content: center;
	}
	.customize:hover {
		background: var(--sidebar-hover);
		color: var(--sidebar-ink);
	}
	.empty {
		color: var(--sidebar-muted);
		padding: 0 10px;
	}
	.sidebar :global(:focus-visible) {
		box-shadow:
			0 0 0 2px var(--sidebar-bg),
			0 0 0 4px var(--sidebar-ink);
	}
</style>
