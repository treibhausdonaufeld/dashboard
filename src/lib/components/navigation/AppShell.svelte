<script lang="ts">
	import type { Snippet } from 'svelte';
	import { onMount } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import { api } from '#lib/client/api.ts';
	import { announce, ui } from '#lib/client/ui.svelte.ts';
	import { applyUpdate, swState } from '#lib/client/sw.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import InstallNote from './InstallNote.svelte';
	import Sidebar from './Sidebar.svelte';
	import ToolsDialog from './ToolsDialog.svelte';

	type Theme = 'system' | 'light' | 'dark';
	interface Data {
		user: { displayName: string; username: string | null; isAdmin: boolean };
		preferences: {
			theme: Theme;
			sidebarCollapsed: boolean;
			installNoteDismissed: boolean;
			usePersonalDashboard: boolean;
			locale: string;
			timezone: string;
		};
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
	let isMobile = $state(false);
	let standalone = $state(false);
	/** Changes made before hydration would be lost, so the region selects start disabled. */
	let hydrated = $state(false);
	// svelte-ignore state_referenced_locally
	let installNoteDismissed = $state(data.preferences.installNoteDismissed);

	onMount(() => {
		hydrated = true;
		const onPrompt = (event: Event) => {
			event.preventDefault();
			installEvent = event as Event & { prompt: () => Promise<void> };
		};
		window.addEventListener('beforeinstallprompt', onPrompt);
		window.addEventListener('appinstalled', dismissInstallNote);
		// iPadOS reports itself as a Mac; only the touch screen gives it away.
		isIos =
			/iphone|ipad|ipod/i.test(navigator.userAgent) ||
			(/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
		isMobile = isIos || /android/i.test(navigator.userAgent);
		standalone = window.matchMedia('(display-mode: standalone)').matches;
		browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return () => {
			window.removeEventListener('beforeinstallprompt', onPrompt);
			window.removeEventListener('appinstalled', dismissInstallNote);
		};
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

	let browserTz = $state('');
	const LOCALES = [
		{ value: 'de-AT', label: 'Deutsch (Österreich)' },
		{ value: 'de-DE', label: 'Deutsch (Deutschland)' },
		{ value: 'en-GB', label: 'English' }
	];
	const timezones = $derived(
		[
			...new Set([
				'Europe/Vienna',
				'Europe/Berlin',
				'Europe/Zurich',
				'UTC',
				data.preferences.timezone,
				browserTz
			])
		].filter(Boolean)
	);
	async function setRegion(patch: { locale?: string; timezone?: string }) {
		await api('/api/v1/me/preferences', { method: 'PATCH', body: patch }).catch(() => undefined);
		await invalidateAll();
		ui.refreshTick++;
		announce('Regionale Einstellungen gespeichert');
	}

	async function install() {
		await installEvent?.prompt();
		installEvent = null;
	}

	/** Stored per user, so the note stays away on every device and after clearing browser data. */
	async function dismissInstallNote() {
		if (installNoteDismissed) return;
		installNoteDismissed = true;
		await api('/api/v1/me/preferences', {
			method: 'PATCH',
			body: { installNoteDismissed: true }
		}).catch(() => undefined);
	}

	let userMenu: HTMLDetailsElement | undefined = $state();
	// svelte-ignore state_referenced_locally
	let choice = $state(data.preferences.usePersonalDashboard);
	let switching = false;
	let switchFailed = $state(false);
	const personal = $derived(data.preferences.usePersonalDashboard);
	const canEdit = $derived(personal || data.user.isAdmin);

	function startEditing() {
		ui.editing = true;
		if (userMenu) userMenu.open = false;
		// The focused menu entry is hidden now; continue at the edit controls.
		document.getElementById('main')?.focus({ preventScroll: true });
	}

	async function selectDashboard() {
		// A second change while the first is being saved is picked up by the loop below.
		if (switching) return;
		switching = true;
		switchFailed = false;
		ui.editing = false;
		try {
			let saved: boolean;
			do {
				saved = choice;
				await api('/api/v1/me/preferences', {
					method: 'PATCH',
					body: { usePersonalDashboard: saved }
				});
			} while (saved !== choice);
			await invalidateAll();
			announce(saved ? 'Mein Dashboard wird angezeigt' : 'Standard-Dashboard wird angezeigt');
		} catch {
			switchFailed = true;
			choice = personal;
		} finally {
			switching = false;
		}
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
			<h1>{personal ? 'Mein Dashboard' : 'Treibhaus Dashboard'}</h1>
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
				{#if ui.editing}
					<button type="button" class="btn btn-primary" onclick={() => (ui.editing = false)}>
						<Icon name="check" />Fertig
					</button>
				{/if}
				<button
					type="button"
					class="icon-btn"
					onclick={cycleTheme}
					aria-label="Farbschema: {currentTheme.label}. Wechseln"
					title="Farbschema: {currentTheme.label}"
				>
					<Icon name={currentTheme.icon} />
				</button>
				<details class="user-menu" bind:this={userMenu}>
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
						<fieldset class="dashboards" disabled={!hydrated}>
							<legend>Dashboard</legend>
							<label>
								<input
									type="radio"
									name="dashboard"
									value={false}
									bind:group={choice}
									onchange={selectDashboard}
								/>
								<span>Standard<small class="muted">Für alle, laufend gepflegt</small></span>
							</label>
							<label>
								<input
									type="radio"
									name="dashboard"
									value={true}
									bind:group={choice}
									onchange={selectDashboard}
								/>
								<span>Mein Dashboard<small class="muted">Selbst zusammengestellt</small></span>
							</label>
							{#if switchFailed}
								<p class="error" role="alert">Wechsel fehlgeschlagen. Bitte erneut versuchen.</p>
							{/if}
							{#if canEdit && !ui.editing}
								<button type="button" class="btn btn-ghost" onclick={startEditing}>
									<Icon name="pencil" />{personal ? 'Dashboard bearbeiten' : 'Standard bearbeiten'}
								</button>
							{/if}
						</fieldset>
						<div class="region">
							<label>
								<span>Sprache und Datumsformat</span>
								<select
									value={data.preferences.locale}
									disabled={!hydrated}
									onchange={(e) => setRegion({ locale: e.currentTarget.value })}
								>
									{#each LOCALES as l (l.value)}<option value={l.value}>{l.label}</option>{/each}
								</select>
							</label>
							<label>
								<span>Zeitzone</span>
								<select
									value={data.preferences.timezone}
									disabled={!hydrated}
									onchange={(e) => setRegion({ timezone: e.currentTarget.value })}
								>
									{#each timezones as tz (tz)}<option value={tz}>{tz}</option>{/each}
								</select>
							</label>
						</div>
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

		{#if swState.updateReady && !ui.editing && !ui.busy}
			<div class="update" role="status">
				<span>Eine neue Version des Dashboards ist verfügbar.</span>
				<button type="button" class="btn" onclick={applyUpdate}>Neu laden</button>
			</div>
		{/if}

		{#if isMobile && !standalone && !data.embed && !installNoteDismissed}
			<InstallNote
				{isIos}
				onInstall={installEvent ? install : undefined}
				onDismiss={() => {
					void dismissInstallNote();
					// The focused button disappears with the note.
					document.getElementById('main')?.focus({ preventScroll: true });
				}}
			/>
		{/if}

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
	.update {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 12px;
		flex-wrap: wrap;
		padding: 8px 16px;
		background: var(--surface-2);
		font-size: var(--text-sm);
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
	.dashboards {
		margin: 0;
		padding: 8px 0;
		border: 0;
		border-top: 1px solid var(--line);
	}
	.dashboards legend {
		float: left;
		width: 100%;
		padding: 0;
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.dashboards label {
		clear: both;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		cursor: pointer;
	}
	.dashboards input {
		width: 20px;
		height: 20px;
		margin: 0;
		accent-color: var(--primary);
	}
	.dashboards small {
		display: block;
		font-size: var(--text-xs);
	}
	.dashboards .error {
		margin: 4px 0;
		font-size: var(--text-sm);
		color: var(--err);
	}
	.region {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 8px 0;
		margin-bottom: 4px;
		border-top: 1px solid var(--line);
		border-bottom: 1px solid var(--line);
	}
	.region label {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: var(--text-xs);
		font-weight: 600;
	}
	.region select {
		min-height: 40px;
		padding: 6px 8px;
		border: 1px solid var(--line-strong);
		border-radius: var(--radius-sm);
		background: var(--surface);
		color: var(--ink);
		font: inherit;
		font-weight: 400;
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
