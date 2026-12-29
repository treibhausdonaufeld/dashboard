<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/client/api.ts';
	import { formatFull, relative, type Fmt } from '#lib/client/format.ts';
	import { announce, ui } from '#lib/client/ui.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import {
		WIDGETS,
		isWidgetType,
		type WidgetDataResponse,
		type WidgetInstance
	} from '#lib/widgets/meta.ts';
	import WidgetBody from './WidgetBody.svelte';

	interface Props {
		widget: WidgetInstance;
		index: number;
		fmt: Fmt;
		/** Missing when the user may not change this widget (shared dashboard). */
		onConfigure?: () => void;
		onDuplicate: () => void;
		onRemove: () => void;
		onKeyMove: (event: KeyboardEvent) => void;
	}
	let { widget, index, fmt, onConfigure, onDuplicate, onRemove, onKeyMove }: Props = $props();

	const meta = $derived(isWidgetType(widget.type) ? WIDGETS[widget.type] : null);
	let response = $state<WidgetDataResponse | null>(null);
	let loading = $state(true);
	let refreshing = $state(false);
	let requestError = $state<string | null>(null);
	let lastLoaded = 0;
	let announcedFailure = false;
	let loadingFirst = true;
	let controller: AbortController | null = null;
	let now = $state(Date.now());

	const refreshMs = $derived(
		Math.max(
			Number(widget.settings.refreshSeconds ?? meta?.minRefreshSeconds ?? 300),
			meta?.minRefreshSeconds ?? 60
		) * 1000
	);
	const settingsKey = $derived(JSON.stringify(widget.settings));

	async function load(force = false) {
		if (!meta || !widget.supported) {
			loading = false;
			return;
		}
		controller?.abort();
		const current = (controller = new AbortController());
		refreshing = true;
		try {
			response = await api<WidgetDataResponse>(
				`/api/v1/widgets/${widget.id}/data${force ? '?force=1' : ''}`,
				{
					signal: current.signal
				}
			);
			requestError = null;
			lastLoaded = Date.now();
			// Announce failures (once per transition) so screen-reader users notice them.
			const failed = response.status !== 'ready' && response.status !== 'empty';
			if (failed && !announcedFailure && !loadingFirst)
				announce(`${widget.title}: ${response.error?.message ?? 'Fehler'}`);
			if (response.stale && !announcedFailure) announce(`${widget.title}: zeigt ältere Daten`);
			announcedFailure = failed || response.stale;
		} catch (error) {
			if ((error as Error).name === 'AbortError') return;
			requestError = error instanceof ApiError ? error.message : 'Keine Verbindung zum Dashboard.';
		} finally {
			// An aborted load was replaced by a newer one, which owns this state now.
			if (controller === current) {
				loading = false;
				refreshing = false;
				loadingFirst = false;
			}
		}
	}

	onMount(() => {
		// Stagger the first loads so the dashboard does not burst upstreams.
		const first = setTimeout(() => load(), Math.min(index, 12) * 120);
		const tick = setInterval(() => {
			now = Date.now();
			if (!document.hidden && Date.now() - lastLoaded >= refreshMs) void load();
		}, 15_000);
		const onVisible = () => {
			if (!document.hidden && lastLoaded && Date.now() - lastLoaded >= refreshMs) void load();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(first);
			clearInterval(tick);
			document.removeEventListener('visibilitychange', onVisible);
			controller?.abort();
		};
	});

	// Global refresh button and settings changes trigger a reload.
	let seenTick = ui.refreshTick;
	$effect(() => {
		if (ui.refreshTick !== seenTick) {
			seenTick = ui.refreshTick;
			void load(true);
		}
	});
	let seenSettings: string | undefined;
	$effect(() => {
		const key = settingsKey;
		if (seenSettings !== undefined && key !== seenSettings) void load(true);
		seenSettings = key;
	});

	const status = $derived(!widget.supported || !meta ? 'unsupported' : (response?.status ?? null));
	const titleId = $derived(`w-${widget.id}-title`);
</script>

<section
	class="widget card"
	class:editing={ui.editing}
	aria-labelledby={titleId}
	aria-busy={loading || refreshing}
>
	<header class="head">
		{#if ui.editing}
			<button
				type="button"
				class="icon-btn handle"
				aria-label="{widget.title} verschieben. Pfeiltasten bewegen, Umschalt und Pfeiltasten ändern die Größe."
				title="Ziehen oder Pfeiltasten"
				onkeydown={onKeyMove}
			>
				<Icon name="grip-vertical" size={18} />
			</button>
		{/if}
		<span class="icon" aria-hidden="true">
			<Icon name={meta?.icon ?? 'layout-grid'} size={18} />
		</span>
		<h2 id={titleId}>{widget.title}</h2>
		<div class="tools">
			{#if ui.editing}
				<button
					type="button"
					class="icon-btn"
					onclick={onConfigure}
					aria-label="{widget.title} einstellen"
					title="Einstellen"
				>
					<Icon name="settings" size={18} />
				</button>
				<button
					type="button"
					class="icon-btn"
					onclick={onDuplicate}
					aria-label="{widget.title} duplizieren"
					title="Duplizieren"
				>
					<Icon name="copy" size={18} />
				</button>
				<button
					type="button"
					class="icon-btn danger"
					onclick={onRemove}
					aria-label="{widget.title} entfernen"
					title="Entfernen"
				>
					<Icon name="trash-2" size={18} />
				</button>
			{:else}
				<button
					type="button"
					class="icon-btn"
					class:spin={refreshing}
					onclick={() => load(true)}
					aria-label="{widget.title} aktualisieren"
					title="Aktualisieren"
					disabled={refreshing}
				>
					<Icon name="refresh-cw" size={16} />
				</button>
				{#if onConfigure}
					<button
						type="button"
						class="icon-btn"
						onclick={onConfigure}
						aria-label="{widget.title} einstellen"
						title="Einstellen"
					>
						<Icon name="settings" size={16} />
					</button>
				{/if}
			{/if}
		</div>
	</header>

	<div class="content">
		{#if loading && !response}
			<div class="skeleton" role="status">
				<span class="sr-only">Lädt…</span>
				{#each [0, 1, 2] as i (i)}<span class="bar" aria-hidden="true"></span>{/each}
			</div>
		{:else if status === 'unsupported'}
			<div class="state">
				<Icon name="circle-alert" />
				<p>
					{response?.error?.message ??
						'Dieses Widget wird nicht mehr unterstützt. Du kannst es entfernen.'}
				</p>
			</div>
		{:else if requestError && !response}
			<div class="state">
				<Icon name="circle-alert" />
				<p>{requestError}</p>
				<button class="btn" type="button" onclick={() => load(true)}>Erneut versuchen</button>
			</div>
		{:else if response}
			{#if response.stale}
				<p class="banner" role="status">
					Daten von {relative(response.fetchedAt, fmt, now)} – die Quelle ist gerade nicht erreichbar.
				</p>
			{/if}
			{#if onConfigure && response.data && 'invalidSelections' in response.data && response.data.invalidSelections.length}
				<p class="banner" role="status">
					Einige gewählte Quellen gibt es nicht mehr. <button
						type="button"
						class="link"
						onclick={onConfigure}
					>
						Einstellungen prüfen
					</button>
				</p>
			{/if}
			{#if status === 'ready' && response.data}
				<WidgetBody type={widget.type} data={response.data} settings={widget.settings} {fmt} />
			{:else if status === 'empty'}
				<div class="state empty">
					<Icon name="check" />
					<p>Nichts Neues – alles erledigt.</p>
				</div>
			{:else if status === 'not_configured'}
				<div class="state">
					<Icon name="settings" />
					<p>
						{onConfigure
							? response.error?.message
							: 'Die gewählten Quellen sind für dich nicht freigegeben.'}
					</p>
					{#if onConfigure}
						<button class="btn" type="button" onclick={onConfigure}>Einrichten</button>
					{/if}
				</div>
			{:else if status === 'unauthorized'}
				<div class="state">
					<Icon name="circle-alert" />
					<p>{response.error?.message}</p>
					<a class="btn" href="/auth/login?return_to=/">Neu anmelden</a>
				</div>
			{:else}
				<div class="state">
					<Icon name="circle-alert" />
					<p>{response.error?.message ?? 'Die Quelle ist gerade nicht erreichbar.'}</p>
					{#if response.error?.retryable}<button
							class="btn"
							type="button"
							onclick={() => load(true)}
						>
							Erneut versuchen
						</button>{/if}
					{#if response.error?.requestId}<small class="muted">
							Referenz: {response.error.requestId}
						</small>{/if}
				</div>
			{/if}
		{/if}
	</div>

	{#if response && meta}
		<footer class="foot">
			<a href={response.sourceUrl} target="_blank" rel="noopener noreferrer">
				{meta.sourceLabel} öffnen <Icon name="external-link" size={14} />
			</a>
			<time datetime={response.fetchedAt} title={formatFull(response.fetchedAt, fmt)}>
				{relative(response.fetchedAt, fmt, now)}
			</time>
		</footer>
	{/if}
</section>

<style>
	.widget {
		height: 100%;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.widget.editing {
		outline: 2px dashed var(--line-strong);
		outline-offset: -2px;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 8px 6px 14px;
		border-bottom: 1px solid var(--line);
	}
	.icon {
		color: var(--primary);
		display: inline-flex;
	}
	h2 {
		font-size: var(--text-body);
		font-weight: 700;
		flex: 1;
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tools {
		display: flex;
	}
	.tools .icon-btn {
		width: 36px;
		height: 36px;
		min-width: 36px;
	}
	.handle {
		cursor: grab;
		margin-left: -6px;
		/* Dragging the grip must not scroll the page, select text or open a menu. */
		touch-action: none;
		user-select: none;
		-webkit-touch-callout: none;
	}
	.danger {
		color: var(--err);
	}
	.spin :global(svg) {
		animation: spin 1s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	.content {
		flex: 1;
		overflow: auto;
		padding: 4px 12px;
		/* No overscroll-behavior: contain here: it stops swipes that start on a widget from scrolling the page. */
	}
	.state {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		gap: 8px;
		height: 100%;
		min-height: 120px;
		color: var(--muted);
		padding: 12px;
	}
	.state p {
		margin: 0;
	}
	.state.empty {
		color: var(--ok-ink);
	}
	.banner {
		margin: 8px 0 4px;
		padding: 6px 10px;
		font-size: var(--text-xs);
		border-radius: var(--radius-sm);
		background: var(--accent-soft);
		color: var(--accent-ink);
	}
	.link {
		background: none;
		border: 0;
		padding: 0;
		color: inherit;
		text-decoration: underline;
		font: inherit;
		cursor: pointer;
	}
	.skeleton {
		display: flex;
		flex-direction: column;
		gap: 12px;
		padding: 12px 0;
	}
	.skeleton .bar {
		display: block;
		height: 40px;
		border-radius: var(--radius-sm);
		background: var(--skeleton);
	}
	.foot {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 14px 8px;
		border-top: 1px solid var(--line);
		font-size: var(--text-xs);
		color: var(--muted);
	}
	.foot a {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	@media (prefers-reduced-motion: reduce) {
		.spin :global(svg) {
			animation: none;
		}
	}
</style>
