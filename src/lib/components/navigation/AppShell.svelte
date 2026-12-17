<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { api } from '#lib/client/api.ts';
	import { announce, ui } from '#lib/client/ui.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import Sidebar from './Sidebar.svelte';
	import ToolsDialog from './ToolsDialog.svelte';

	type Theme = 'system' | 'light' | 'dark';
	interface Data {
		user: { displayName: string; username: string | null };
		preferences: { theme: Theme; sidebarCollapsed: boolean };
		tools: {
			slug: string;
			name: string;
			url: string;
			category: string;
			icon: string;
			description: string | null;
			hidden: boolean;
			sortOrder: number;
		}[];
		csrfToken: string;
		embed: boolean;
	}

	let { data, children }: { data: Data; children: Snippet } = $props();

	// svelte-ignore state_referenced_locally
	let collapsed = $state(data.preferences.sidebarCollapsed);
	// svelte-ignore state_referenced_locally
	let theme = $state<Theme>(data.preferences.theme);
	// svelte-ignore state_referenced_locally
	let tools = $state(data.tools);
	let drawer: HTMLDialogElement | undefined = $state();
	let toolsDialog: ToolsDialog | undefined = $state();
	let installEvent = $state<(Event & { prompt: () => Promise<void> }) | null>(null);
	let isIos = $state(false);
	let standalone = $state(false);

	onMount(() => {
		const onPrompt = (event: Event) => {
			event.preventDefault();
			installEvent = event as Event & { prompt: () => Promise<void> };
		};
		window.addEventListener('beforeinstallprompt', onPrompt);
		isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
		standalone = window.matchMedia('(display-mode: standalone)').matches;
		return () => window.removeEventListener('beforeinstallprompt', onPrompt);
	});

	async function toggleCollapsed() {
		collapsed = !collapsed;
		await api('/api/v1/me/preferences', {
			method: 'PATCH',
			body: { sidebarCollapsed: collapsed }
		}).catch(() => undefined);
	}

	const THEMES: { value: Theme; label: string; icon: string }[] = [
		{ value: 'system', label: 'Wie System', icon: 'monitor' },
		{ value: 'light', label: 'Hell', icon: 'sun' },
		{ value: 'dark', label: 'Dunkel', icon: 'moon' }
	];

	async function setTheme(value: Theme) {
		theme = value;
		if (value === 'system') document.documentElement.removeAttribute('data-theme');
		else document.documentElement.setAttribute('data-theme', value);
		announce(`Farbschema: ${THEMES.find((t) => t.value === value)?.label}`);
		await api('/api/v1/me/preferences', { method: 'PATCH', body: { theme: value } }).catch(
			() => undefined
		);
	}

	function cycleTheme() {
		const index = THEMES.findIndex((t) => t.value === theme);
		void setTheme(THEMES[(index + 1) % THEMES.length]!.value);
	}

	async function install() {
		await installEvent?.prompt();
		installEvent = null;
	}

	const currentTheme = $derived(THEMES.find((t) => t.value === theme) ?? THEMES[0]!);
	const initials = $derived(
		data.user.displayName
			.split(/\s+/)
			.map((p) => p[0])
			.join('')
			.slice(0, 2)
			.toUpperCase()
	);
</script>

<a class="skip-link" href="#main">Zum Inhalt springen</a>

<div class="shell" class:collapsed class:embed={data.embed}>
	<aside class="desktop-sidebar">
		<Sidebar {tools} {collapsed} onCustomize={() => toolsDialog?.open()} />
	</aside>

	<dialog
		class="drawer"
		bind:this={drawer}
		aria-label="Navigation"
		onclick={(e) => e.target === drawer && drawer?.close()}
	>
		<div class="drawer-inner">
			<button
				type="button"
				class="icon-btn close"
				onclick={() => drawer?.close()}
				aria-label="Navigation schließen"
			>
				<Icon name="x" />
			</button>
			<Sidebar
				{tools}
				idPrefix="drawer"
				onCustomize={() => {
					drawer?.close();
					toolsDialog?.open();
				}}
				onNavigate={() => drawer?.close()}
			/>
		</div>
	</dialog>

	<div class="main-column">
		<header class="topbar">
			<button
				type="button"
				class="icon-btn menu-btn"
				onclick={() => drawer?.showModal()}
				aria-label="Navigation öffnen"
			>
				<Icon name="menu" />
			</button>
			<button
				type="button"
				class="icon-btn collapse-btn"
				onclick={toggleCollapsed}
				aria-label={collapsed ? 'Seitenleiste ausklappen' : 'Seitenleiste einklappen'}
				aria-pressed={collapsed}
			>
				<Icon name={collapsed ? 'panel-left-open' : 'panel-left-close'} />
			</button>
			<h1>Mein Dashboard</h1>
			<div class="actions">
				{#if ui.saveState !== 'idle'}
					<span class="save-state {ui.saveState}" role="status">
						{#if ui.saveState === 'saving'}Speichert…{:else if ui.saveState === 'saved'}Gespeichert{:else if ui.saveState === 'conflict'}Konflikt{:else}Nicht
							gespeichert{/if}
					</span>
				{/if}
				{#if installEvent && !data.embed}
					<button type="button" class="btn btn-ghost hide-sm" onclick={install}>
						<Icon name="download" />Installieren
					</button>
				{/if}
				<button
					type="button"
					class="icon-btn"
					onclick={() => ui.refreshTick++}
					aria-label="Alle Widgets aktualisieren"
					title="Aktualisieren"
				>
					<Icon name="refresh-cw" />
				</button>
				<button
					type="button"
					class="btn {ui.editing ? 'btn-primary' : ''}"
					onclick={() => (ui.editing = !ui.editing)}
					aria-pressed={ui.editing}
				>
					<Icon name={ui.editing ? 'check' : 'pencil'} />
					<span class="hide-sm">{ui.editing ? 'Fertig' : 'Bearbeiten'}</span>
				</button>
				<button
					type="button"
					class="icon-btn"
					onclick={cycleTheme}
					aria-label="Farbschema: {currentTheme.label}. Wechseln"
					title="Farbschema: {currentTheme.label}"
				>
					<Icon name={currentTheme.icon} />
				</button>
				<details class="user-menu">
					<summary aria-label="Benutzermenü für {data.user.displayName}">
						<span class="avatar" aria-hidden="true">{initials}</span>
						<span class="name hide-sm">{data.user.displayName}</span>
					</summary>
					<div class="menu card">
						<p class="who">
							<strong>{data.user.displayName}</strong>{#if data.user.username}<br /><span
									class="muted"
								>
									{data.user.username}
								</span>{/if}
						</p>
						{#if isIos && !standalone && !data.embed}
							<p class="hint muted">
								Auf dem iPhone: Teilen → „Zum Home-Bildschirm“, um das Dashboard als App zu
								installieren.
							</p>
						{/if}
						<a
							class="btn btn-ghost"
							href="https://auth.treibhausdonaufeld.at/if/user/"
							target="_blank"
							rel="noopener noreferrer"
						>
							<Icon name="user-cog" />Konto
						</a>
						<form method="POST" action="/auth/logout">
							<input type="hidden" name="csrf" value={data.csrfToken} />
							<button type="submit" class="btn btn-ghost"><Icon name="log-out" />Abmelden</button>
						</form>
					</div>
				</details>
			</div>
		</header>

		<main id="main" tabindex="-1">
			{@render children()}
		</main>
	</div>
</div>

<div class="sr-only" aria-live="polite" role="status">{ui.announcement}</div>

<ToolsDialog bind:this={toolsDialog} bind:tools />

<style>
	.shell {
		display: grid;
		grid-template-columns: var(--sidebar-width) 1fr;
		min-height: 100dvh;
		background: linear-gradient(to right, var(--sidebar-bg) var(--sidebar-width), transparent 0);
	}
	.shell.collapsed {
		background: linear-gradient(
			to right,
			var(--sidebar-bg) var(--sidebar-collapsed-width),
			transparent 0
		);
		grid-template-columns: var(--sidebar-collapsed-width) 1fr;
	}
	.desktop-sidebar {
		background: var(--sidebar-bg);
		position: sticky;
		top: 0;
		height: 100dvh;
	}
	.main-column {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.topbar {
		position: sticky;
		top: 0;
		z-index: 20;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--topbar-height);
		padding: 8px 20px;
		background: color-mix(in srgb, var(--bg) 92%, transparent);
		backdrop-filter: blur(8px);
		border-bottom: 1px solid var(--line);
	}
	.topbar h1 {
		font-size: var(--text-lg);
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.actions {
		display: flex;
		align-items: center;
		gap: 4px;
	}
	.save-state {
		font-size: var(--text-xs);
		font-weight: 600;
		padding: 4px 10px;
		border-radius: 999px;
		background: var(--surface-2);
	}
	.save-state.error,
	.save-state.conflict {
		background: var(--err-bg);
		color: var(--err);
	}
	.save-state.saved {
		background: var(--ok-bg);
		color: var(--ok-ink);
	}
	.menu-btn {
		display: none;
	}
	main {
		flex: 1;
		padding: 20px;
		width: 100%;
		max-width: 1600px;
		margin: 0 auto;
	}
	main:focus {
		outline: none;
	}
	.user-menu {
		position: relative;
	}
	.user-menu summary {
		list-style: none;
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 6px;
		border-radius: var(--radius-sm);
		cursor: pointer;
		font-weight: 600;
	}
	.user-menu summary::-webkit-details-marker {
		display: none;
	}
	.avatar {
		display: inline-grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--surface-2);
		color: var(--primary);
		font-weight: 800;
		font-size: var(--text-xs);
	}
	.menu {
		position: absolute;
		right: 0;
		top: calc(100% + 6px);
		min-width: 240px;
		padding: 12px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		z-index: 30;
	}
	.menu .btn {
		justify-content: flex-start;
		width: 100%;
	}
	.who {
		margin: 0 0 8px;
	}
	.hint {
		font-size: var(--text-xs);
		margin: 0 0 8px;
	}
	.drawer {
		margin: 0;
		height: 100dvh;
		max-height: 100dvh;
		width: min(320px, 88vw);
		max-width: none;
		border-radius: 0;
		border: 0;
		background: var(--sidebar-bg);
	}
	.drawer-inner {
		position: relative;
		height: 100%;
	}
	.drawer .close {
		position: absolute;
		top: 10px;
		right: 10px;
		z-index: 2;
		color: var(--sidebar-ink);
	}
	.drawer[open] {
		animation: slide-in 0.18s ease-out;
	}
	@keyframes slide-in {
		from {
			transform: translateX(-100%);
		}
	}
	.embed .desktop-sidebar :global(.brand) {
		display: none;
	}
	@media (max-width: 899px) {
		.shell,
		.shell.collapsed {
			grid-template-columns: 1fr;
			background: none;
		}
		.desktop-sidebar,
		.collapse-btn {
			display: none;
		}
		.menu-btn {
			display: inline-flex;
		}
		.topbar {
			padding: 8px 10px;
		}
		main {
			padding: 12px;
		}
	}
	@media (max-width: 560px) {
		.hide-sm {
			display: none;
		}
	}
</style>
