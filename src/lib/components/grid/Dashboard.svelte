<script lang="ts">
	import { onMount } from 'svelte';
	import { api, ApiError } from '#lib/client/api.ts';
	import type { Fmt } from '#lib/client/format.ts';
	import { MutationQueue, mergeChanges } from '#lib/client/mutations.ts';
	import { announce, ui } from '#lib/client/ui.svelte.ts';
	import Icon from '#lib/components/ui/Icon.svelte';
	import AddWidgetDialog from '#lib/components/widgets/AddWidgetDialog.svelte';
	import ConfigDialog from '#lib/components/widgets/ConfigDialog.svelte';
	import WidgetFrame from '#lib/components/widgets/WidgetFrame.svelte';
	import {
		breakpointForWidth,
		type Breakpoint,
		type LayoutRect,
		type WidgetInstance,
		type WidgetType
	} from '#lib/widgets/meta.ts';
	import WidgetGrid, { type RectChange } from './WidgetGrid.svelte';

	interface DashboardView {
		id: string;
		name: string;
		shared: boolean;
		revision: number;
		widgets: WidgetInstance[];
	}

	let {
		initial,
		fmt,
		widgetTypes,
		maxWidgets,
		canEdit
	}: {
		initial: DashboardView;
		fmt: Fmt;
		widgetTypes: WidgetType[];
		maxWidgets: number;
		canEdit: boolean;
	} = $props();

	// svelte-ignore state_referenced_locally
	let dashboard: DashboardView = $state(structuredClone(initial));
	/** Outside edit mode, widgets of the shared dashboard cannot be changed by accident. */
	const configurable = $derived(canEdit && (!dashboard.shared || ui.editing));
	let breakpoint: Breakpoint = $state('desktop');
	let mounted = $state(false);
	let gridRef: WidgetGrid | undefined = $state();
	let configDialog: ConfigDialog | undefined = $state();
	let addDialog: AddWidgetDialog | undefined = $state();
	let conflict = $state(false);
	let undo = $state<{ widget: WidgetInstance; timer: ReturnType<typeof setTimeout> } | null>(null);

	const queue = new MutationQueue();
	let pendingLayout: { widgetId: string; breakpoint: Breakpoint; rect: LayoutRect }[] = [];
	let saveTimer: ReturnType<typeof setTimeout> | undefined;
	let savedTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		const update = () => (breakpoint = breakpointForWidth(window.innerWidth));
		update();
		ui.saveState = 'idle';
		ui.busy = false;
		mounted = true;
		window.addEventListener('resize', update);
		const beforeUnload = (event: BeforeUnloadEvent) => {
			if (pendingLayout.length || queue.busy) event.preventDefault();
		};
		window.addEventListener('beforeunload', beforeUnload);
		return () => {
			window.removeEventListener('resize', update);
			window.removeEventListener('beforeunload', beforeUnload);
		};
	});

	function setSaveState(state: typeof ui.saveState) {
		ui.saveState = state;
		clearTimeout(savedTimer);
		if (state === 'saved') savedTimer = setTimeout(() => (ui.saveState = 'idle'), 2000);
	}

	/** Runs a mutation that returns the new revision; maps conflicts to the conflict banner. */
	async function mutate<T extends { revision: number }>(task: () => Promise<T>): Promise<T> {
		ui.busy = true;
		setSaveState('saving');
		try {
			const result = await queue.run(task);
			dashboard.revision = result.revision;
			setSaveState('saved');
			return result;
		} catch (error) {
			if (error instanceof ApiError && error.status === 409) {
				conflict = true;
				setSaveState('conflict');
			} else setSaveState('error');
			throw error;
		} finally {
			ui.busy = queue.busy || pendingLayout.length > 0;
		}
	}

	function onLayoutChange(changes: RectChange[]) {
		const bp = breakpoint;
		for (const { widgetId, rect } of changes) {
			const widget = dashboard.widgets.find((w) => w.id === widgetId);
			if (widget) widget.layouts[bp] = rect;
		}
		pendingLayout = mergeChanges(
			pendingLayout,
			changes.map((c) => ({ ...c, breakpoint: bp }))
		);
		ui.busy = true;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(flushLayout, 600);
	}

	function flushLayout() {
		if (!pendingLayout.length || conflict) return;
		const changes = pendingLayout;
		pendingLayout = [];
		mutate(() =>
			api<{ revision: number; layouts: Record<string, Partial<WidgetInstance['layouts']>> }>(
				`/api/v1/dashboards/${dashboard.id}/layout`,
				{ method: 'PUT', body: { revision: dashboard.revision, changes } }
			)
		)
			.then(({ layouts }) => {
				// A new order on the big screen also rearranges the smaller ones.
				for (const widget of dashboard.widgets) Object.assign(widget.layouts, layouts[widget.id]);
				if (breakpoint !== 'desktop' && Object.keys(layouts).length) gridRef?.applyLayout();
			})
			.catch(() => {
				if (!conflict) pendingLayout = mergeChanges(changes, pendingLayout);
			});
	}

	async function reload() {
		dashboard = await api<DashboardView>(`/api/v1/dashboards/${dashboard.id}`);
		pendingLayout = [];
		conflict = false;
		setSaveState('idle');
		ui.busy = false;
		announce('Dashboard neu geladen');
	}

	async function addWidget(type: WidgetType) {
		const result = await mutate(() =>
			api<{ revision: number; widget: WidgetInstance }>(
				`/api/v1/dashboards/${dashboard.id}/widgets`,
				{
					method: 'POST',
					body: { type }
				}
			)
		);
		dashboard.widgets.push(result.widget);
		announce(`${result.widget.title} hinzugefügt`);
		requestAnimationFrame(() =>
			document.getElementById(`w-${result.widget.id}-title`)?.scrollIntoView({ block: 'center' })
		);
	}

	async function duplicate(widget: WidgetInstance) {
		const result = await mutate(() =>
			api<{ revision: number; widget: WidgetInstance }>(
				`/api/v1/dashboards/${dashboard.id}/widgets`,
				{
					method: 'POST',
					body: {
						type: widget.type,
						title: widget.title,
						settings: $state.snapshot(widget.settings)
					}
				}
			)
		);
		dashboard.widgets.push(result.widget);
		announce(`${widget.title} dupliziert`);
	}

	async function remove(widget: WidgetInstance) {
		const snapshot = $state.snapshot(widget) as WidgetInstance;
		await mutate(() =>
			api<{ revision: number }>(`/api/v1/widgets/${widget.id}`, { method: 'DELETE' })
		);
		dashboard.widgets = dashboard.widgets.filter((w) => w.id !== widget.id);
		if (undo) clearTimeout(undo.timer);
		undo = { widget: snapshot, timer: setTimeout(() => (undo = null), 10_000) };
		announce(`${widget.title} entfernt. Rückgängig möglich.`);
	}

	async function undoRemove() {
		if (!undo) return;
		const { widget, timer } = undo;
		clearTimeout(timer);
		undo = null;
		const result = await mutate(() =>
			api<{ revision: number; widget: WidgetInstance }>(
				`/api/v1/dashboards/${dashboard.id}/widgets`,
				{
					method: 'POST',
					body: {
						type: widget.type,
						title: widget.title,
						settings: widget.settings,
						layouts: widget.layouts
					}
				}
			)
		);
		dashboard.widgets.push(result.widget);
		announce(`${widget.title} wiederhergestellt`);
	}

	async function saveConfig(
		widget: WidgetInstance,
		patch: { title: string; settings: Record<string, unknown> }
	) {
		const result = await mutate(() =>
			api<{ revision: number; widget: WidgetInstance }>(`/api/v1/widgets/${widget.id}`, {
				method: 'PATCH',
				body: patch
			})
		);
		const target = dashboard.widgets.find((w) => w.id === widget.id);
		if (target) {
			target.title = result.widget.title;
			target.settings = result.widget.settings;
		}
		announce('Einstellungen gespeichert');
	}

	async function resetLayout() {
		if (!confirm('Anordnung aller Widgets zurücksetzen? Einstellungen bleiben erhalten.')) return;
		clearTimeout(saveTimer);
		pendingLayout = [];
		const view = await mutate(() =>
			api<DashboardView>(`/api/v1/dashboards/${dashboard.id}/reset-layout`, { method: 'POST' })
		);
		dashboard = view;
		announce('Anordnung zurückgesetzt');
	}

	function keyMove(widget: WidgetInstance, event: KeyboardEvent) {
		const delta: Record<string, [number, number]> = {
			ArrowLeft: [-1, 0],
			ArrowRight: [1, 0],
			ArrowUp: [0, -1],
			ArrowDown: [0, 1]
		};
		const d = delta[event.key];
		if (!d) return;
		event.preventDefault();
		gridRef?.nudge(widget.id, d[0], d[1], event.shiftKey);
		requestAnimationFrame(() => {
			const r = dashboard.widgets.find((w) => w.id === widget.id)?.layouts[breakpoint];
			if (r)
				announce(event.shiftKey ? `Größe ${r.w} × ${r.h}` : `Spalte ${r.x + 1}, Zeile ${r.y + 1}`);
		});
	}

	// Leaving edit mode flushes pending layout changes immediately.
	$effect(() => {
		if (!ui.editing && pendingLayout.length) {
			clearTimeout(saveTimer);
			flushLayout();
		}
	});
</script>

{#if conflict}
	<div class="notice error" role="alert">
		<Icon name="circle-alert" />
		<span>
			Das Dashboard wurde in einem anderen Fenster geändert. Lade es neu, um weiterzumachen.
		</span>
		<button type="button" class="btn" onclick={reload}>Neu laden</button>
	</div>
{/if}

{#if ui.editing}
	{#if dashboard.shared}
		<div class="notice shared" role="note">
			<Icon name="users" />
			<span>
				Du bearbeitest das <strong>Standard-Dashboard</strong>. Änderungen gelten sofort für alle.
			</span>
		</div>
	{/if}
	<div class="edit-bar" role="toolbar" aria-label="Dashboard bearbeiten">
		<button type="button" class="btn btn-primary" onclick={() => addDialog?.open()}>
			<Icon name="plus" />Widget hinzufügen
		</button>
		<button type="button" class="btn btn-ghost" onclick={resetLayout}>
			<Icon name="rotate-ccw" />Anordnung zurücksetzen
		</button>
		<span class="muted hint">
			Ziehe Widgets am Griff oder nutze die Pfeiltasten. Die Reihenfolge am großen Bildschirm gilt
			auch für kleinere; Änderungen am Handy oder Tablet gelten nur dort.
		</span>
	</div>
{/if}

{#if !dashboard.widgets.length}
	<div class="empty card">
		<Icon name="layout-grid" size={32} />
		<h2>{dashboard.shared ? 'Das Standard-Dashboard ist leer' : 'Dein Dashboard ist leer'}</h2>
		{#if canEdit}
			<p class="muted">
				Füge Widgets hinzu, um Termine, Beschlüsse, Meldungen und mehr auf einen Blick zu sehen.
			</p>
			<button type="button" class="btn btn-primary" onclick={() => addDialog?.open()}>
				<Icon name="plus" />Widget hinzufügen
			</button>
		{:else}
			<p class="muted">Im Benutzermenü kannst du auf dein eigenes Dashboard wechseln.</p>
		{/if}
	</div>
{:else if mounted}
	<WidgetGrid
		bind:this={gridRef}
		widgets={dashboard.widgets}
		{breakpoint}
		editing={ui.editing}
		{onLayoutChange}
	>
		{#snippet item(widget: WidgetInstance, index: number)}
			<WidgetFrame
				{widget}
				{index}
				{fmt}
				onConfigure={configurable ? () => configDialog?.open(widget) : undefined}
				onDuplicate={() => duplicate(widget).catch(() => undefined)}
				onRemove={() => remove(widget).catch(() => undefined)}
				onKeyMove={(event) => keyMove(widget, event)}
			/>
		{/snippet}
	</WidgetGrid>
{/if}

{#if undo}
	<div class="toast card" role="status">
		<span>„{undo.widget.title}“ entfernt.</span>
		<button type="button" class="btn" onclick={() => undoRemove().catch(() => undefined)}>
			<Icon name="undo-2" />Rückgängig
		</button>
	</div>
{/if}

<ConfigDialog bind:this={configDialog} onSave={saveConfig} shared={dashboard.shared} />
<AddWidgetDialog
	bind:this={addDialog}
	onAdd={addWidget}
	types={widgetTypes}
	full={dashboard.widgets.length >= maxWidgets}
/>

<style>
	.edit-bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-bottom: 16px;
	}
	.hint {
		font-size: var(--text-sm);
	}
	.notice {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 14px;
		border-radius: var(--radius);
		margin-bottom: 16px;
		flex-wrap: wrap;
	}
	.notice.error {
		background: var(--err-bg);
		color: var(--err);
	}
	.notice.shared {
		background: var(--accent-soft);
		color: var(--accent-ink);
	}
	.notice span {
		flex: 1;
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 10px;
		padding: 48px 24px;
		color: var(--primary);
	}
	.empty h2 {
		color: var(--ink);
		font-size: var(--text-xl);
	}
	.toast {
		position: fixed;
		left: 50%;
		bottom: 24px;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 12px 10px 18px;
		box-shadow: var(--shadow-raised);
		z-index: 40;
	}
</style>
